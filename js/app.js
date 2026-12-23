// Ties everything together: page address, table data, rendering and clicks.

import { applyAction, createTable, findPlayer, GameError, legalActions, upgradeState } from './game.js';
import { MODES, modeSettings } from './modes.js';
import { keepAwake, signalYourTurn, toggleSound, unlockSound } from './signals.js';
import { getOnlineStore, hasLocalTable, localStore, onlineReady } from './store.js';
import { clockText, joinView, lobbyView, messageView, sheetView, startView, tableView } from './views.js';

const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no I, O, 0 or 1, they are easy to mix up
const LOCAL_CODE = 'DEVICE';
const NICK_KEY = 'poker-zetony:nick';
const TAP_GUARD_MS = 400;

const screen = document.querySelector('#screen');
const sheet = document.querySelector('#sheet');
const toast = document.querySelector('#toast');

const ui = {
  store: null,
  code: null,
  state: undefined, // undefined: loading, null: no such table
  online: new Set(),
  connected: true,
  failure: null,
  busy: false,
  raiseTo: null, // amount in the raise panel, null when closed
  winners: {},
  proxyTurn: null, // turn in which the host plays for someone else
  sheet: null,
  sheetPlayer: null,
};

let leaveTable = null;
let panelChangedAt = 0;

// ---------- Who is looking at the screen ----------

const isLocal = () => ui.store === localStore;
const me = () => (isLocal() ? null : ui.state?.players.find((p) => p.uid === ui.store.uid));
const actor = () => (isLocal() ? null : me()?.id); // null: single-phone game
const isHost = () => isLocal() || (me() && me().id === ui.state.hostId);
const inviteLink = () => `${location.origin}${location.pathname}#${ui.code}`;

// Identifies one specific turn in one specific hand.
const turnKey = (state) => (state?.hand?.toAct ? `${state.handNo}:${state.hand.street}:${state.hand.toAct}:${state.nextLog}` : null);

function controlledPlayer() {
  const { state } = ui;
  const id = state.hand?.toAct;
  if (!id) return null;
  if (isLocal() || id === me()?.id) return id;
  const withoutPhone = !findPlayer(state, id).uid;
  return isHost() && (withoutPhone || ui.proxyTurn === turnKey(state)) ? id : null;
}

function context() {
  const { state } = ui;
  return {
    state,
    me: me(),
    isLocal: isLocal(),
    isHost: isHost(),
    canPlay: isLocal() || Boolean(me()),
    online: ui.online,
    link: inviteLink(),
    controls: controlledPlayer(),
    myTurn: Boolean(me() && state.hand?.toAct === me().id),
    raiseTo: ui.raiseTo,
    winners: ui.winners,
    playerId: ui.sheetPlayer,
  };
}

// ---------- Rendering ----------

function render() {
  const state = ui.state;
  let html;
  let myTurn = false;

  if (!ui.code) {
    html = startView({ nick: savedNick(), onlineReady, hasLocalTable: hasLocalTable(), busy: ui.busy });
  } else if (ui.failure) {
    html = messageView(ui.failure);
  } else if (state === undefined) {
    html = messageView('Szukam stołu…', false);
  } else if (state === null) {
    html = messageView(`Nie ma stołu ${ui.code}. Sprawdź kod albo poproś o nowy link.`);
  } else if (!isLocal() && !me()) {
    html = joinView({ state, nick: savedNick(), online: ui.online, busy: ui.busy });
  } else {
    const ctx = context();
    myTurn = ctx.myTurn;
    html = state.phase === 'lobby' ? lobbyView(ctx) : tableView(ctx);
  }

  replaceContent(screen, html);
  document.body.classList.toggle('my-turn', myTurn);
  document.title = myTurn ? 'Twój ruch!' : 'Żetony – licznik do pokera';
  renderSheet();
  showToast.offline(ui.code && !ui.connected);
}

function renderSheet() {
  if (!ui.sheet || !ui.state) {
    if (sheet.open) sheet.close();
    return;
  }
  replaceContent(sheet, sheetView(ui.sheet, context()));
  if (!sheet.open) sheet.showModal();
}

// Replaces the HTML but keeps whatever the user is typing.
function replaceContent(root, html) {
  const typed = new Map([...root.querySelectorAll('input[id]:not([type="radio"])')]
    .filter((input) => input.value !== input.defaultValue && !input.id.startsWith('raise'))
    .map((input) => [input.id, input.value]));
  const game = readGameChoice(root);
  const focused = root.contains(document.activeElement) ? document.activeElement : null;
  const focusSelector = focused?.id ? `#${focused.id}`
    : focused?.dataset.do ? `[data-do="${focused.dataset.do}"][data-arg="${focused.dataset.arg}"]` : null;
  const caret = focused?.selectionStart;
  const scroll = root.scrollTop;

  root.innerHTML = html;

  for (const [id, value] of typed) {
    const input = root.querySelector(`#${id}`);
    if (input) input.value = value;
  }
  if (game) restoreGameChoice(root, game);
  const target = focusSelector && root.querySelector(focusSelector);
  target?.focus({ preventScroll: true });
  if (target?.type === 'text' && caret != null) target.setSelectionRange(caret, caret);
  root.scrollTop = scroll;
}

// The selected mode and limit are not text fields, so they are saved separately.
function readGameChoice(root) {
  const mode = root.querySelector('[name="variant"]:checked');
  if (!mode) return null;
  return {
    mode: mode.id,
    limit: root.querySelector('#limit').value,
    open: root.querySelector('#moreSettings').open,
  };
}

function restoreGameChoice(root, { mode, limit, open }) {
  const radio = root.querySelector(`#${mode}`);
  if (!radio) return;
  radio.checked = true;
  root.querySelector('#limit').value = limit;
  root.querySelector('#moreSettings').open = open;
  root.querySelector('[data-mode-about]').textContent = MODES[radio.value].about;
}

// Fills in the typical rules of a mode. Leaves chips, buy-in and blinds alone.
function applyMode(form, variant) {
  const { limit, ante, rounds, levelMinutes } = modeSettings(variant);
  const bigBlind = readInteger(form.elements.bb.value) || 10;
  const values = { limit, ante: ante && Math.ceil(bigBlind / 2), rounds, levelMinutes };
  for (const [name, value] of Object.entries(values)) form.elements[name].value = value;
  form.querySelector('[data-mode-about]').textContent = MODES[variant].about;
  form.querySelector('#moreSettings').open = variant === 'custom';
}

let toastTimer;
function showToast(text) {
  clearTimeout(toastTimer);
  toast.textContent = text;
  toast.className = 'visible';
  // An open dialog sits on top of the page, so the message has to go inside it.
  (sheet.open ? sheet : document.body).append(toast);
  toastTimer = setTimeout(() => { toast.className = ''; }, 3500);
}
showToast.offline = (isOffline) => document.body.classList.toggle('offline', Boolean(isOffline));

// ---------- Table connection ----------

async function openFromAddress() {
  leaveTable?.();
  leaveTable = null;
  const code = location.hash.slice(1).toUpperCase();
  Object.assign(ui, {
    code: code || null, state: undefined, store: null, failure: null, connected: true,
    raiseTo: null, winners: {}, sheet: null, online: new Set(), busy: false,
  });
  keepAwake(Boolean(code));
  render();
  if (!code) return;

  if (code === LOCAL_CODE) {
    ui.store = localStore;
  } else if (!onlineReady) {
    ui.failure = 'Stoły na kilka telefonów są jeszcze wyłączone.';
    return render();
  } else {
    try {
      const store = await getOnlineStore();
      if (ui.code !== code) return; // the user has already navigated elsewhere
      ui.store = store;
    } catch (error) {
      if (ui.code === code) ui.failure = error.message;
      return render();
    }
  }

  leaveTable = ui.store.subscribe(code, {
    onState: receiveState,
    onOnline: (online) => { ui.online = online; render(); },
    onConnection: (connected) => { ui.connected = connected; render(); },
    onError: () => { ui.failure = 'Brak dostępu do tego stołu. Odśwież stronę.'; render(); },
  });
}

function receiveState(next) {
  const before = ui.state;
  ui.state = upgradeState(next);
  if (turnKey(before) !== turnKey(next)) {
    ui.raiseTo = null;
    if (before) panelChangedAt = performance.now();
  }
  if (before?.phase !== next?.phase) ui.winners = {};
  const nowMine = me() && next?.hand?.toAct === me().id;
  if (nowMine && turnKey(before) !== turnKey(next)) {
    ui.sheet = null;
    signalYourTurn();
  }
  render();
}

async function send(action) {
  if (ui.busy) return false;
  if (!ui.connected) {
    showToast('Brak połączenia. Spróbuj, gdy wróci internet.');
    return false;
  }
  ui.busy = true;
  try {
    await ui.store.update(ui.code, (state) => {
      if (!state) throw new GameError('Ten stół już nie istnieje.');
      return applyAction(state, { by: actor(), now: Date.now(), ...action });
    });
    return true;
  } catch (error) {
    if (!(error instanceof GameError)) console.error(error);
    showToast(error instanceof GameError ? error.message : 'Nie udało się zapisać. Spróbuj ponownie.');
    return false;
  } finally {
    ui.busy = false;
  }
}

const play = (move, amount) => send({ type: 'act', playerId: ui.state.hand.toAct, move, amount });

// ---------- Clicks ----------

const clicks = {
  home() { location.hash = ''; },
  local() {
    // A new single-phone table takes its settings from the form.
    const settings = readSettings(new FormData(screen.querySelector('[data-form="create"]')));
    if (hasLocalTable() && !confirm('Zacząć nowy stół? Poprzedni stół z tego telefonu zniknie.')) return;
    const state = createTable({ code: LOCAL_CODE, settings });
    localStore.create(LOCAL_CODE, state).then(() => { location.hash = LOCAL_CODE; });
  },
  resumeLocal() { location.hash = LOCAL_CODE; },
  claim: (playerId) => send({ type: 'claimSeat', playerId, uid: ui.store.uid }),

  async share() {
    const url = inviteLink();
    if (navigator.share) {
      try { return await navigator.share({ title: 'Poker', text: `Dosiądź się do stołu ${ui.code}`, url }); }
      catch (error) { if (error.name === 'AbortError') return; }
    }
    try {
      await navigator.clipboard.writeText(url);
      showToast('Skopiowano link.');
    } catch {
      showToast(url);
    }
  },

  move: (playerId) => send({ type: 'movePlayer', playerId }),
  remove: (playerId) => send({ type: 'removePlayer', playerId }),
  start: () => send({ type: 'start' }),

  fold: () => play('fold'),
  check: () => play('check'),
  call: () => play('call'),
  allIn() {
    const { maxRaiseTo } = legalActions(ui.state, ui.state.hand.toAct);
    if (confirm('Na pewno all-in?')) play('raise', maxRaiseTo);
  },
  openRaise() {
    ui.raiseTo = legalActions(ui.state, ui.state.hand.toAct).minRaiseTo;
    render();
  },
  raiseFixed: (amount) => play('raise', Number(amount)),
  closeRaise() { ui.raiseTo = null; render(); },
  preset(value) { ui.raiseTo = Number(value); render(); },
  proxy() { ui.proxyTurn = turnKey(ui.state); render(); },

  pickWinner(arg) {
    const [pot, id] = arg.split(':');
    const chosen = ui.winners[pot] ?? [];
    ui.winners[pot] = chosen.includes(id) ? chosen.filter((other) => other !== id) : [...chosen, id];
    render();
  },
  award() {
    const winners = ui.state.hand.pots.map((_, index) => ui.winners[index] ?? []);
    send({ type: 'award', winners });
  },
  async undo() { if (await send({ type: 'undo' })) closeSheet(); },

  open(name) { ui.sheet = name; render(); sheet.scrollTop = 0; },
  openPlayer(id) { ui.sheetPlayer = id; clicks.open('player'); },
  closeSheet() { closeSheet(); },
  async toggleAway(playerId) {
    const { away } = findPlayer(ui.state, playerId);
    if (await send({ type: 'setAway', playerId, away: !away })) closeSheet();
  },
  toggleSound() { toggleSound(); render(); },
};

const forms = {
  async create(data) {
    const nick = readNick(data);
    const settings = readSettings(data);
    if (!onlineReady) throw new GameError('Na razie działa tylko gra na jednym telefonie.');
    ui.busy = true;
    render();
    try {
      const store = await getOnlineStore();
      const code = Array.from(crypto.getRandomValues(new Uint8Array(5)), (n) => CODE_LETTERS[n % CODE_LETTERS.length]).join('');
      await store.create(code, createTable({ code, hostName: nick, uid: store.uid, settings }));
      location.hash = code;
    } finally {
      ui.busy = false;
      render();
    }
  },
  find(data) {
    const code = data.get('code').trim().toUpperCase();
    if (!/^[A-Z0-9]{5}$/.test(code)) throw new GameError('Kod stołu ma pięć znaków.');
    location.hash = code;
  },
  join: (data) => send({ type: 'join', name: readNick(data), uid: ui.store.uid }),
  async addPlayer(data, form) {
    const name = data.get('name');
    form.reset();
    if (!await send({ type: 'join', name })) screen.querySelector('#newPlayer').value = name;
    screen.querySelector('#newPlayer')?.focus();
  },
  raise: (data) => play('raise', readInteger(data.get('raiseTo'))),
  async rebuy(data) {
    if (await send({ type: 'rebuy', playerId: ui.sheetPlayer, amount: readInteger(data.get('amount')) })) closeSheet();
  },
  async correct(data) {
    if (await send({ type: 'correct', playerId: ui.sheetPlayer, stack: readInteger(data.get('stack')) })) closeSheet();
  },
  async game(data) {
    const settings = readSettings(data);
    if (ui.state.phase !== 'lobby') {
      settings.stack = ui.state.settings.stack;
      settings.buyIn = ui.state.settings.buyIn;
    }
    if (await send({ type: 'setSettings', settings })) closeSheet();
  },
};

function closeSheet() {
  ui.sheet = null;
  render();
}

// Shows a readable error instead of failing silently.
async function guard(task) {
  try {
    await task();
  } catch (error) {
    if (!(error instanceof GameError)) console.error(error);
    showToast(error instanceof GameError ? error.message : 'Coś poszło nie tak. Spróbuj ponownie.');
  }
}

document.addEventListener('click', (event) => {
  unlockSound();
  if (event.target === sheet) return closeSheet(); // backdrop tap
  // Buttons may have just changed under the finger. Skipping a tap beats folding by accident.
  if (event.target.closest('.panel') && performance.now() - panelChangedAt < TAP_GUARD_MS) {
    event.preventDefault();
    return;
  }
  const target = event.target.closest('[data-do]');
  if (target) guard(() => clicks[target.dataset.do](target.dataset.arg));
});

document.addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.target;
  guard(() => forms[form.dataset.form](new FormData(form), form));
});

document.addEventListener('input', ({ target }) => {
  if (target.id !== 'raiseTo' && target.id !== 'raiseSlider') return;
  const value = readInteger(target.value);
  if (!Number.isInteger(value)) return;
  ui.raiseTo = value;
  const other = target.id === 'raiseTo' ? '#raiseSlider' : '#raiseTo';
  screen.querySelector(other).value = value;
  screen.querySelector('#raiseLabel').textContent = value.toLocaleString('pl-PL');
});

document.addEventListener('change', ({ target }) => {
  if (target.name === 'variant') applyMode(target.form, target.value);
});

setInterval(() => {
  const clock = document.querySelector('#clock');
  if (clock) clock.textContent = clockText(ui.state);
}, 5000);

sheet.addEventListener('cancel', () => { ui.sheet = null; });
addEventListener('hashchange', openFromAddress);

// ---------- Reading fields ----------

function readInteger(text) {
  const clean = String(text ?? '').replace(/\s/g, '');
  return /^\d+$/.test(clean) ? Number(clean) : NaN;
}

function readSettings(data) {
  const numbers = ['stack', 'sb', 'bb', 'ante', 'rounds', 'levelMinutes'];
  return {
    ...Object.fromEntries(numbers.map((name) => [name, readInteger(data.get(name))])),
    variant: data.get('variant'),
    customName: data.get('customName'),
    limit: data.get('limit'),
    buyIn: Number((data.get('buyIn') ?? '').replace(',', '.').trim() || 0),
  };
}

function readNick(data) {
  const nick = data.get('nick').trim();
  if (!nick) throw new GameError('Wpisz nick.');
  try { localStorage.setItem(NICK_KEY, nick); } catch { /* private mode */ }
  return nick;
}

function savedNick() {
  try { return localStorage.getItem(NICK_KEY) ?? ''; } catch { return ''; }
}

openFromAddress();
