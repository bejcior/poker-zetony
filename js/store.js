// Two ways of keeping a table: in the memory of one phone or in Firebase.
// Both have the same methods, so the rest of the app does not need to tell them apart.

import { firebaseConfig } from './config.js';
import { GameError } from './game.js';

const SDK = 'https://www.gstatic.com/firebasejs/13.5.1';
const LOCAL_KEY = 'poker-zetony:table';
const OLD_LOCAL_KEY = 'poker-zetony:stol'; // name used before the code was moved to English
const TWO_DAYS = 2 * 24 * 60 * 60 * 1000;

export const onlineReady = Boolean(firebaseConfig.apiKey && firebaseConfig.databaseURL);

// ---------- Single phone ----------

export const localStore = {
  uid: null,

  async create(code, state) {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(state));
  },

  subscribe(code, { onState, onConnection }) {
    onConnection(true);
    onState(readLocal());
    // The same table open in another tab.
    const listener = (event) => { if (event.key === LOCAL_KEY) onState(readLocal()); };
    addEventListener('storage', listener);
    this.notify = onState;
    return () => removeEventListener('storage', listener);
  },

  async update(code, change) {
    const next = change(readLocal());
    localStorage.setItem(LOCAL_KEY, JSON.stringify(next));
    this.notify?.(next);
  },
};

function readLocal() {
  try {
    return JSON.parse(localStorage.getItem(LOCAL_KEY) ?? localStorage.getItem(OLD_LOCAL_KEY));
  } catch {
    return null;
  }
}

export const hasLocalTable = () => readLocal() !== null;

// ---------- Firebase ----------

let connecting = null;

export function getOnlineStore() {
  connecting ??= connect().catch((error) => {
    connecting = null; // the next attempt starts from scratch
    console.error(error);
    throw new GameError('Nie udało się połączyć. Sprawdź internet i spróbuj ponownie.');
  });
  return connecting;
}

async function connect() {
  const [{ initializeApp, getApps }, authSdk, db] = await Promise.all([
    import(`${SDK}/firebase-app.js`),
    import(`${SDK}/firebase-auth.js`),
    import(`${SDK}/firebase-database.js`),
  ]);
  const app = getApps()[0] ?? initializeApp(firebaseConfig);
  const auth = authSdk.getAuth(app);
  await auth.authStateReady();
  // The anonymous account stays in the browser, so you get your seat back after a refresh.
  const user = auth.currentUser ?? (await authSdk.signInAnonymously(auth)).user;
  return createOnlineStore(db, db.getDatabase(app), user.uid);
}

function createOnlineStore(db, database, uid) {
  const at = (code, path) => db.ref(database, `tables/${code}/${path}`);
  const pack = (state) => ({ json: JSON.stringify(state), at: db.serverTimestamp() });
  const unpack = (value) => (value ? JSON.parse(value.json) : null);

  const becomeMember = (code) => db.set(at(code, `members/${uid}`), true);

  return {
    uid,

    async create(code, state) {
      await becomeMember(code);
      const { committed } = await db.runTransaction(at(code, 'state'), (existing) => {
        const taken = existing && existing.at > Date.now() - TWO_DAYS;
        return taken ? undefined : pack(state);
      });
      if (!committed) throw new GameError('Ten kod jest zajęty.');
    },

    subscribe(code, { onState, onOnline, onConnection, onError }) {
      const mine = at(code, `online/${uid}`);
      const stops = [
        db.onValue(at(code, 'state'), (snap) => onState(unpack(snap.val())), onError),
        db.onValue(at(code, 'online'), (snap) => onOnline(new Set(Object.keys(snap.val() ?? {}))), onError),
        db.onValue(db.ref(database, '.info/connected'), (snap) => {
          onConnection(snap.val() === true);
          if (snap.val() !== true) return;
          db.onDisconnect(mine).remove(); // the server does this on its own when the phone disappears
          db.set(mine, true);
        }),
      ];
      return () => {
        stops.forEach((stop) => stop());
        db.remove(mine);
      };
    },

    // A transaction: when two people click at once, the second change builds on the first one.
    async update(code, change) {
      await becomeMember(code);
      let problem = null;
      const result = await db.runTransaction(at(code, 'state'), (value) => {
        problem = null;
        if (value === null) return null; // no data yet, Firebase will retry with the current value
        try {
          return pack(change(unpack(value)));
        } catch (error) {
          problem = error;
          return undefined;
        }
      }, { applyLocally: false });
      if (problem) throw problem;
      if (!result.snapshot.exists()) throw new GameError('Ten stół już nie istnieje.');
    },
  };
}
