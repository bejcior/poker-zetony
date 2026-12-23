// Game rules: betting, blinds, side pots, undo.
// This file knows nothing about the screen or the network. It takes a state and an action, and returns a new state.

import { currentLevel, DEFAULT_SETTINGS, gameName, LIMITS, MODES, streetInfo } from './modes.js';

export const MAX_PLAYERS = 10;
export const MAX_ROUNDS = 6;

const MAX_BETS_PER_ROUND = 4; // fixed limit: one bet and three raises

const UNDO_LIMIT = 15;
const LOG_LIMIT = 80;

export class GameError extends Error {}

// ---------- Creating a table ----------

export function createTable({ code, hostName, uid = null, settings }) {
  const state = {
    code,
    hostId: null,
    settings: checkSettings(settings),
    phase: 'lobby', // lobby | betting | showdown | done
    players: [],
    dealerId: null,
    clockStart: null, // when the clock for rising blinds started
    handNo: 0,
    hand: null,
    log: [],
    undo: [],
    nextPlayer: 1,
    nextLog: 1,
  };
  if (hostName) state.hostId = addPlayer(state, hostName, uid).id;
  return state;
}

function checkSettings(input) {
  const settings = { ...DEFAULT_SETTINGS, ...input };
  const { stack, sb, bb, ante, buyIn, rounds, levelMinutes } = settings;
  const between = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;

  if (!MODES[settings.variant] || !LIMITS[settings.limit]) throw new GameError('Nie ma takiego rodzaju gry.');
  if (![stack, sb, bb].every((n) => between(n, 1, 10_000_000))) {
    throw new GameError('Żetony i blindy muszą być liczbami całkowitymi większymi od zera.');
  }
  if (sb > bb) throw new GameError('Small blind nie może być większy niż big blind.');
  if (!between(ante, 0, bb)) throw new GameError('Ante może wynosić od zera do wysokości big blinda.');
  if (stack < bb + ante) throw new GameError('Żetonów na start musi wystarczyć na big blind i ante.');
  if (!between(rounds, 1, MAX_ROUNDS)) throw new GameError(`Rund licytacji może być od 1 do ${MAX_ROUNDS}.`);
  if (!between(levelMinutes, 0, 240)) {
    throw new GameError('Podaj, co ile minut rosną blindy, najwyżej 240. Zero wyłącza wzrost.');
  }
  if (!Number.isFinite(buyIn) || buyIn < 0 || buyIn > 1_000_000) {
    throw new GameError('Podaj wpisowe jako liczbę, np. 20. Zero wyłącza przeliczanie na złotówki.');
  }
  return {
    ...settings,
    customName: String(settings.customName ?? '').trim().slice(0, 24),
    // Only a custom game has a free number of rounds, the other modes define their own.
    rounds: MODES[settings.variant].streets?.length ?? rounds,
  };
}

// Fills in tables saved before game modes were added.
export function upgradeState(state) {
  if (!state) return state;
  state.settings = { ...DEFAULT_SETTINGS, ...state.settings };
  for (const hand of [state.hand, ...state.undo.map((saved) => saved.hand)]) {
    if (hand && !hand.rules) {
      hand.rules = { ...DEFAULT_SETTINGS, bb: hand.bb };
      hand.bets = 1;
    }
  }
  return state;
}

function addPlayer(state, rawName, uid) {
  const name = String(rawName ?? '').trim().slice(0, 16);
  if (!name) throw new GameError('Wpisz nick.');
  if (state.players.length >= MAX_PLAYERS) {
    throw new GameError(`Przy stole jest już ${MAX_PLAYERS} graczy.`);
  }
  if (findByName(state, name)) throw new GameError(`Nick „${name}” jest już zajęty.`);

  const player = {
    id: `p${state.nextPlayer++}`,
    name,
    uid,
    stack: state.settings.stack,
    invested: state.settings.stack, // all chips the player has bought
    away: false,
  };
  state.players.push(player);
  return player;
}

// ---------- Reading the state ----------

export const findPlayer = (state, id) => state.players.find((p) => p.id === id);

export const findByName = (state, name) => {
  const wanted = name.trim().toLocaleLowerCase('pl');
  return state.players.find((p) => p.name.toLocaleLowerCase('pl') === wanted);
};

export const isLive = (state, id) => {
  const seat = state.hand?.seats[id];
  return Boolean(seat && !seat.folded);
};

export const potTotal = (state) =>
  state.hand ? Object.values(state.hand.seats).reduce((sum, seat) => sum + seat.total, 0) : 0;

const readyPlayers = (state) => state.players.filter((p) => !p.away && p.stack > 0);
const liveIds = (state) => state.hand.order.filter((id) => isLive(state, id));
const canAct = (state, id) => isLive(state, id) && findPlayer(state, id).stack > 0;

export const canStartHand = (state) =>
  (state.phase === 'lobby' || state.phase === 'done') && readyPlayers(state).length >= 2;

// The bet a player has to match. When everyone else is all-in,
// what they actually put in counts, not the full big blind.
function betToMatch(state, id) {
  const others = liveIds(state).filter((other) => other !== id);
  if (others.some((other) => canAct(state, other))) return state.hand.currentBet;
  return Math.max(0, ...others.map((other) => state.hand.seats[other].bet));
}

function needsAction(state, id) {
  if (!canAct(state, id)) return false;
  const seat = state.hand.seats[id];
  if (seat.bet < betToMatch(state, id)) return true;
  const someoneCanAnswer = liveIds(state).some((other) => other !== id && canAct(state, other));
  return !seat.acted && someoneCanAnswer;
}

// What the player can do now and for how much.
export function legalActions(state, id) {
  if (state.phase !== 'betting' || state.hand.toAct !== id) return null;
  const { hand } = state;
  const player = findPlayer(state, id);
  const seat = hand.seats[id];
  const toCall = Math.max(0, betToMatch(state, id) - seat.bet);
  const max = seat.bet + player.stack;

  const opponentHasChips = liveIds(state).some((other) => other !== id && canAct(state, other));
  // An incomplete all-in does not reopen the betting for someone who has already acted.
  const bettingOpen = !seat.acted || hand.currentBet - seat.bet >= hand.minRaise;
  const { min: minRaiseTo, max: maxRaiseTo } = raiseRange(state, toCall, max);
  const canRaise = opponentHasChips && bettingOpen && max > hand.currentBet && !isBettingCapped(state);

  return {
    toCall: Math.min(toCall, player.stack),
    canCheck: toCall === 0,
    canRaise,
    minRaiseTo,
    maxRaiseTo,
    canRaiseAllIn: canRaise && maxRaiseTo === max,
  };
}

// Smallest and largest bet under the current limit. allIn is everything the player can bet.
function raiseRange(state, toCall, allIn) {
  const { hand } = state;
  const min = hand.currentBet + hand.minRaise;
  const max = {
    none: allIn,
    pot: Math.max(min, hand.currentBet + potTotal(state) + toCall),
    fixed: min,
  }[hand.rules.limit];
  return { min: Math.min(min, allIn), max: Math.min(max, allIn) };
}

// With fixed limits the number of raises is capped, unless only two players are left.
const isBettingCapped = (state) =>
  state.hand.rules.limit === 'fixed'
  && state.hand.bets >= MAX_BETS_PER_ROUND
  && liveIds(state).length > 2;

// With fixed limits bets double in the second half of the hand.
function smallestBet({ rules, street }) {
  const isLate = street >= rules.rounds / 2;
  return rules.limit === 'fixed' && isLate ? rules.bb * 2 : rules.bb;
}

// Splits the contributions into the main pot and side pots.
export function buildPots(state) {
  const seats = state.hand.order.map((id) => ({ id, ...state.hand.seats[id] }));
  const live = seats.filter((seat) => !seat.folded);
  const levels = [...new Set(live.map((seat) => seat.total))].filter(Boolean).sort((a, b) => a - b);
  const pots = [];
  let previous = 0;

  for (const [index, level] of levels.entries()) {
    const isLast = index === levels.length - 1;
    const cap = isLast ? Infinity : level;
    const amount = seats.reduce(
      (sum, seat) => sum + Math.max(0, Math.min(seat.total, cap) - previous), 0);
    const eligible = live.filter((seat) => seat.total >= level).map((seat) => seat.id);
    pots.push({ amount, eligible });
    previous = level;
  }
  return pots;
}

// ---------- Actions ----------

const handlers = {
  join, claimSeat, removePlayer, movePlayer, setAway, setSettings,
  start: startHand, act, award, rebuy, correct, undo,
};

// Actions that can be undone.
const UNDOABLE = new Set(['start', 'act', 'award', 'rebuy', 'correct']);

export function applyAction(current, action) {
  const handler = handlers[action.type];
  if (!handler) throw new GameError('Nieznana akcja.');
  const state = upgradeState(structuredClone(current));
  if (UNDOABLE.has(action.type)) saveForUndo(state);
  handler(state, action);
  return state;
}

function join(state, { name, uid = null, by }) {
  if (uid === null) requireHost(state, by);
  if (uid && state.players.some((p) => p.uid === uid)) return;
  const player = addPlayer(state, name, uid);
  state.hostId ??= player.id;
  addLog(state, `${player.name}: dosiada się do stołu`);
}

// Taking your seat back from another phone or browser.
function claimSeat(state, { playerId, uid }) {
  const player = requirePlayer(state, playerId);
  if (state.players.some((p) => p.uid === uid)) {
    throw new GameError('Masz już miejsce przy tym stole.');
  }
  player.uid = uid;
  addLog(state, `${player.name}: wraca z innego urządzenia`);
}

function removePlayer(state, { playerId, by }) {
  requireHost(state, by);
  if (state.phase !== 'lobby') throw new GameError('Graczy można usuwać tylko przed pierwszym rozdaniem.');
  if (playerId === state.hostId && by !== null) throw new GameError('Gospodarz nie może usunąć siebie.');
  state.players = state.players.filter((p) => p.id !== playerId);
}

function movePlayer(state, { playerId, by }) {
  requireHost(state, by);
  const index = state.players.findIndex((p) => p.id === playerId);
  if (index < 0) throw new GameError('Nie ma takiego gracza.');
  const [player] = state.players.splice(index, 1);
  // The player in the first seat moves to the end of the list.
  state.players.splice(index === 0 ? state.players.length : index - 1, 0, player);
}

function setAway(state, { playerId, away, by }) {
  requireSelfOrHost(state, by, playerId);
  const player = requirePlayer(state, playerId);
  player.away = Boolean(away);
  addLog(state, `${player.name}: ${away ? 'robi przerwę' : 'wraca do gry'}`);
}

function setSettings(state, { settings, by, now }) {
  requireHost(state, by);
  const next = checkSettings({ ...state.settings, ...settings });
  const inLobby = state.phase === 'lobby';
  if (!inLobby && (next.stack !== state.settings.stack || next.buyIn !== state.settings.buyIn)) {
    throw new GameError('Po rozpoczęciu gry nie można zmienić wpisowego ani żetonów na start.');
  }
  state.settings = next;
  if (inLobby) {
    for (const player of state.players) player.stack = player.invested = next.stack;
  } else {
    // New settings restart the clock.
    state.clockStart = now ?? null;
    addLog(state, `Od następnego rozdania: ${gameName(next)}, blindy ${next.sb}/${next.bb}`);
  }
}

function startHand(state, { now }) {
  if (state.phase === 'betting' || state.phase === 'showdown') {
    throw new GameError('To rozdanie jeszcze trwa.');
  }
  const ready = readyPlayers(state);
  if (ready.length < 2) throw new GameError('Do gry potrzeba co najmniej dwóch graczy z żetonami.');

  state.clockStart ??= now ?? null;
  const { sb, bb, ante } = currentLevel(state.settings, state.clockStart, now);
  const { variant, customName, limit, rounds } = state.settings;
  state.dealerId = nextDealer(state);
  state.handNo += 1;
  state.phase = 'betting';
  state.hand = {
    order: ready.map((p) => p.id),
    seats: Object.fromEntries(
      ready.map((p) => [p.id, { bet: 0, total: 0, folded: false, acted: false }])),
    street: 0,
    currentBet: bb,
    minRaise: bb,
    bets: 1, // the big blind counts as the first bet
    rules: { variant, customName, limit, rounds, sb, bb, ante },
    toAct: null,
    result: null,
  };
  addLog(state, `Rozdanie ${state.handNo}, ${gameName(state.settings)}`, 'hand');

  if (ante > 0) {
    for (const id of state.hand.order) putChips(state, id, ante, { isAnte: true });
    addLog(state, `Wszyscy wrzucają ante ${ante}`);
  }

  // Heads-up, the dealer posts the small blind and acts first before the flop.
  const { order } = state.hand;
  const dealer = order.indexOf(state.dealerId);
  const sbSeat = order.length === 2 ? dealer : (dealer + 1) % order.length;
  const bbSeat = (sbSeat + 1) % order.length;
  state.hand.sbId = order[sbSeat];
  state.hand.bbId = order[bbSeat];
  const paidSb = putChips(state, order[sbSeat], sb);
  const paidBb = putChips(state, order[bbSeat], bb);
  addLog(state, `${findPlayer(state, order[sbSeat]).name}: small blind ${paidSb}`);
  addLog(state, `${findPlayer(state, order[bbSeat]).name}: big blind ${paidBb}`);

  passTurn(state, order[bbSeat]);
}

function nextDealer(state) {
  const ready = readyPlayers(state);
  const from = state.players.findIndex((p) => p.id === state.dealerId);
  if (from < 0) return ready[0].id;
  for (let step = 1; step <= state.players.length; step++) {
    const candidate = state.players[(from + step) % state.players.length];
    if (ready.includes(candidate)) return candidate.id;
  }
  return ready[0].id;
}

function act(state, { playerId, move, amount, by }) {
  requireSelfOrHost(state, by, playerId);
  const legal = legalActions(state, playerId);
  if (!legal) throw new GameError('Teraz ruch ma ktoś inny.');

  const player = findPlayer(state, playerId);
  const seat = state.hand.seats[playerId];

  if (move === 'fold') {
    seat.folded = true;
    addLog(state, `${player.name}: pas`);
  } else if (move === 'check') {
    if (!legal.canCheck) throw new GameError(`Trzeba dołożyć ${legal.toCall}.`);
    addLog(state, `${player.name}: czeka`);
  } else if (move === 'call') {
    if (legal.canCheck) throw new GameError('Nie ma czego sprawdzać.');
    const paid = putChips(state, playerId, legal.toCall);
    addLog(state, `${player.name}: sprawdza ${paid}${player.stack === 0 ? ' (all-in)' : ''}`);
  } else if (move === 'raise') {
    raiseTo(state, player, seat, legal, amount);
  } else {
    throw new GameError('Nieznany ruch.');
  }

  seat.acted = true;
  passTurn(state, playerId);
}

function raiseTo(state, player, seat, legal, amount) {
  const { hand } = state;
  if (!legal.canRaise) throw new GameError('W tej chwili nie można podbić.');
  if (!Number.isInteger(amount)) throw new GameError('Kwota musi być liczbą całkowitą.');
  if (amount > legal.maxRaiseTo) throw new GameError(`Największa stawka to teraz ${legal.maxRaiseTo}.`);
  if (amount < legal.minRaiseTo) throw new GameError(`Najmniejsza stawka to ${legal.minRaiseTo}.`);

  const opening = hand.currentBet === 0;
  const raiseSize = amount - hand.currentBet;
  putChips(state, player.id, amount - seat.bet);
  if (raiseSize >= hand.minRaise) hand.bets += 1;
  if (hand.rules.limit !== 'fixed') hand.minRaise = Math.max(hand.minRaise, raiseSize);
  hand.currentBet = amount;
  const suffix = player.stack === 0 ? ' (all-in)' : '';
  addLog(state, `${player.name}: ${opening ? 'stawia' : 'podbija do'} ${amount}${suffix}`);
}

// An ante goes into the pot but does not count as a bet in this round.
function putChips(state, id, amount, { isAnte = false } = {}) {
  const player = findPlayer(state, id);
  const seat = state.hand.seats[id];
  const paid = Math.min(amount, player.stack);
  player.stack -= paid;
  if (!isAnte) seat.bet += paid;
  seat.total += paid;
  return paid;
}

// Finds the next player. Ends the round if nobody has to act anymore.
function passTurn(state, fromId) {
  const { hand } = state;
  if (liveIds(state).length === 1) return finishWithoutShowdown(state);

  const next = nextToAct(state, fromId);
  if (next) {
    hand.toAct = next;
    return;
  }

  hand.toAct = null;
  const playersWithChips = liveIds(state).filter((id) => canAct(state, id)).length;
  if (hand.street === hand.rules.rounds - 1 || playersWithChips <= 1) return openShowdown(state);

  hand.street += 1;
  hand.currentBet = 0;
  hand.minRaise = smallestBet(hand);
  hand.bets = 0;
  for (const seat of Object.values(hand.seats)) {
    seat.bet = 0;
    seat.acted = false;
  }
  addLog(state, `${capitalize(streetInfo(hand.rules, hand.street).name)}, w puli ${potTotal(state)}`, 'street');
  hand.toAct = nextToAct(state, state.dealerId);
}

function nextToAct(state, fromId) {
  const { order } = state.hand;
  const from = order.indexOf(fromId);
  for (let step = 1; step <= order.length; step++) {
    const id = order[(from + step) % order.length];
    if (needsAction(state, id)) return id;
  }
  return null;
}

function finishWithoutShowdown(state) {
  const [winnerId] = liveIds(state);
  returnUncalled(state);
  payOut(state, [{ amount: potTotal(state), winners: [winnerId] }]);
}

function openShowdown(state) {
  returnUncalled(state);
  state.phase = 'showdown';
  state.hand.toAct = null;
  state.hand.pots = buildPots(state);
  addLog(state, 'Wykładamy karty', 'street');
}

// The part of a bet that nobody called goes back to the player.
function returnUncalled(state) {
  const seats = Object.entries(state.hand.seats).sort(([, a], [, b]) => b.total - a.total);
  const [[topId, top], [, second]] = seats;
  const extra = top.total - second.total;
  if (extra === 0 || top.folded) return;
  top.total -= extra;
  top.bet = Math.max(0, top.bet - extra);
  const player = findPlayer(state, topId);
  player.stack += extra;
  addLog(state, `${player.name}: wraca ${extra}, nikt nie sprawdził`);
}

// winners: a list of winners for each pot, e.g. [['p1'], ['p2', 'p3']]
function award(state, { winners }) {
  if (state.phase !== 'showdown') throw new GameError('Ta pula została już rozdana.');
  const payouts = state.hand.pots.map((pot, index) => {
    const chosen = pot.eligible.length === 1 ? pot.eligible : (winners?.[index] ?? []);
    if (chosen.length === 0) throw new GameError('Wskaż zwycięzcę każdej puli.');
    if (chosen.some((id) => !pot.eligible.includes(id))) {
      throw new GameError('Ten gracz nie gra o tę pulę.');
    }
    return { amount: pot.amount, winners: [...new Set(chosen)] };
  });
  payOut(state, payouts);
}

function payOut(state, payouts) {
  const { order } = state.hand;
  const dealer = order.indexOf(state.dealerId);
  const distance = (id) => (order.indexOf(id) - dealer - 1 + order.length) % order.length;
  const won = {};

  for (const { amount, winners } of payouts) {
    const share = Math.floor(amount / winners.length);
    let oddChips = amount % winners.length;
    // Odd chips go to the winners closest to the dealer's left.
    for (const id of [...winners].sort((a, b) => distance(a) - distance(b))) {
      won[id] = (won[id] ?? 0) + share + (oddChips-- > 0 ? 1 : 0);
    }
  }
  for (const [id, amount] of Object.entries(won)) {
    const player = findPlayer(state, id);
    player.stack += amount;
    addLog(state, `${player.name}: wygrywa ${amount}`, 'win');
  }
  state.hand.result = won;
  state.hand.toAct = null;
  state.phase = 'done';
}

function rebuy(state, { playerId, amount, by }) {
  requireHost(state, by);
  const player = requirePlayer(state, playerId);
  requireOutsideHand(state, playerId);
  if (!Number.isInteger(amount) || amount < 1) throw new GameError('Podaj liczbę żetonów większą od zera.');
  player.stack += amount;
  player.invested += amount;
  addLog(state, `${player.name}: dokupuje ${amount}`);
}

function correct(state, { playerId, stack, by }) {
  requireHost(state, by);
  const player = requirePlayer(state, playerId);
  requireOutsideHand(state, playerId);
  if (!Number.isInteger(stack) || stack < 0) throw new GameError('Stan żetonów nie może być ujemny.');
  addLog(state, `${player.name}: poprawka z ${player.stack} na ${stack}`);
  player.stack = stack;
}

// ---------- Undo ----------

function saveForUndo(state) {
  const { phase, players, dealerId, handNo, hand, nextLog } = state;
  state.undo.push(structuredClone({ phase, players, dealerId, handNo, hand, nextLog }));
  if (state.undo.length > UNDO_LIMIT) state.undo.shift();
}

function undo(state, { by }) {
  requireHost(state, by);
  const saved = state.undo.pop();
  if (!saved) throw new GameError('Nie ma już czego cofać.');

  // Only chips are rolled back. Anyone who joined in the meantime stays at the table.
  for (const player of state.players) {
    const before = saved.players.find((p) => p.id === player.id);
    if (before) Object.assign(player, { stack: before.stack, invested: before.invested });
  }
  const { phase, dealerId, handNo, hand } = saved;
  Object.assign(state, { phase, dealerId, handNo, hand });
  state.log = state.log.filter((entry) => entry.id < saved.nextLog);
}

// ---------- Helpers ----------

function requirePlayer(state, id) {
  const player = findPlayer(state, id);
  if (!player) throw new GameError('Nie ma takiego gracza.');
  return player;
}

function requireHost(state, by) {
  // by === null means a single-phone game, where one person clicks everything.
  if (by !== null && by !== state.hostId) throw new GameError('To może zrobić tylko gospodarz.');
}

function requireSelfOrHost(state, by, playerId) {
  if (by !== playerId) requireHost(state, by);
}

function requireOutsideHand(state, playerId) {
  const handRunning = state.phase === 'betting' || state.phase === 'showdown';
  if (handRunning && isLive(state, playerId)) {
    throw new GameError('Ten gracz jest w trakcie rozdania. Zrób to po jego zakończeniu.');
  }
}

function addLog(state, text, kind = 'move') {
  state.log.push({ id: state.nextLog++, text, kind });
  if (state.log.length > LOG_LIMIT) state.log.shift();
}

const capitalize = (text) => text[0].toUpperCase() + text.slice(1);
