// App screens. Each function takes data and returns HTML.
// Buttons carry the action name in the data-do attribute, app.js handles them.

import qrcode from '../vendor/qrcode.mjs';
import { chipStacks } from './chips.js';
import { canStartHand, findPlayer, isLive, legalActions, MAX_ROUNDS, potTotal } from './game.js';
import { currentLevel, DEFAULT_SETTINGS, gameName, LIMITS, MODES, streetInfo } from './modes.js';
import { chipBalances, settle, toCents } from './settle.js';
import { isSoundOn } from './signals.js';

export const esc = (text) => String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const num = (n) => n.toLocaleString('pl-PL');
const money = (cents) => (cents / 100).toLocaleString('pl-PL', { style: 'currency', currency: 'PLN' });
const signed = (n, format = num) => (n > 0 ? '+' : n < 0 ? '−' : '') + format(Math.abs(n));

function button(label, action, { arg = '', kind = '', off = false } = {}) {
  return `<button type="button" class="${kind}" data-do="${action}" data-arg="${esc(arg)}" ${off ? 'disabled' : ''}>${label}</button>`;
}

// ---------- Start ----------

export function startView({ nick, onlineReady, hasLocalTable, busy }) {
  return `
    <section class="narrow">
      <h1>Żetony</h1>
      <p class="lead">Karty macie prawdziwe. Żetony, blindy i pule liczy telefon.</p>
      <form data-form="create" class="block">
        <label for="nick">Twój nick</label>
        <input id="nick" name="nick" maxlength="16" autocomplete="nickname" value="${esc(nick)}">
        ${gameFields(DEFAULT_SETTINGS)}
        <button class="main" ${busy ? 'disabled' : ''}>${busy ? 'Łączę…' : 'Utwórz stół'}</button>
        ${onlineReady ? '' : '<p class="note">Zapraszanie innych telefonów jest jeszcze wyłączone. Możesz grać na jednym telefonie.</p>'}
      </form>
      <form data-form="find" class="block inline">
        <label for="code">Masz kod stołu?</label>
        <input id="code" name="code" maxlength="5" autocapitalize="characters" autocomplete="off" spellcheck="false" placeholder="np. K7Q4X">
        <button>Dołącz</button>
      </form>
      <div class="block">
        ${button('Graj na jednym telefonie', 'local')}
        ${hasLocalTable ? button('Wróć do stołu na tym telefonie', 'resumeLocal', { kind: 'quiet' }) : ''}
      </div>
    </section>`;
}

// Choice of game and its settings. Shared by a new table and changing the game later.
function gameFields(settings, { started = false } = {}) {
  const field = (id, label, value, mode = 'numeric') => `
    <div><label for="${id}">${label}</label>
    <input id="${id}" name="${id}" inputmode="${mode}" autocomplete="off" value="${esc(value)}"></div>`;
  const modes = Object.entries(MODES).map(([id, mode]) => `
    <input type="radio" id="mode-${id}" name="variant" value="${id}" ${id === settings.variant ? 'checked' : ''}>
    <label for="mode-${id}">${mode.name}</label>`).join('');
  const limits = Object.entries(LIMITS).map(([id, name]) =>
    `<option value="${id}" ${id === settings.limit ? 'selected' : ''}>${name}</option>`).join('');

  return `
    <fieldset class="modes">
      <legend>Rodzaj gry</legend>
      <div>${modes}</div>
    </fieldset>
    <p class="note" data-mode-about>${MODES[settings.variant].about}</p>
    <div class="custom-only">${field('customName', 'Nazwa gry', settings.customName, 'text').replace('<input', '<input maxlength="24" placeholder="np. Czwartkowy poker"')}</div>
    <div class="settings">
      ${started ? '' : field('stack', 'Żetony na start', settings.stack) + field('buyIn', 'Wpisowe w zł', settings.buyIn, 'decimal')}
      ${field('sb', 'Small blind', settings.sb)}
      ${field('bb', 'Big blind', settings.bb)}
    </div>
    <details id="moreSettings" ${settings.variant === 'custom' ? 'open' : ''}>
      <summary>Więcej zasad</summary>
      <div class="settings">
        <div><label for="limit">Limit podbić</label><select id="limit" name="limit">${limits}</select></div>
        ${field('ante', 'Ante od każdego', settings.ante)}
        ${field('levelMinutes', 'Blindy rosną co (min)', settings.levelMinutes)}
        <div class="custom-only">${field('rounds', `Rundy licytacji (1–${MAX_ROUNDS})`, settings.rounds)}</div>
      </div>
      <p class="note">Zero wyłącza ante albo wzrost blindów.</p>
    </details>`;
}

// E.g. "Omaha, pot limit, blindy 5/10, ante 5"
function rulesSummary(settings, level) {
  const parts = [esc(gameName(settings))];
  if (settings.limit !== 'none') parts.push(LIMITS[settings.limit].toLowerCase());
  parts.push(`blindy ${num(level.sb)}/${num(level.bb)}`);
  if (level.ante) parts.push(`ante ${num(level.ante)}`);
  return parts.join(', ');
}

export function messageView(text, withBack = true) {
  return `<section class="narrow center"><p class="lead">${esc(text)}</p>${withBack ? button('Wróć na start', 'home') : ''}</section>`;
}

export function joinView({ state, nick, online, busy }) {
  const free = state.players.filter((p) => p.uid && !online.has(p.uid));
  return `
    <section class="narrow">
      <h1>Stół ${esc(state.code)}</h1>
      <p class="lead">${rulesSummary(state.settings, currentLevel(state.settings))}. Przy stole: ${state.players.map((p) => esc(p.name)).join(', ')}.</p>
      <form data-form="join" class="block">
        <label for="nick">Twój nick</label>
        <input id="nick" name="nick" maxlength="16" autocomplete="nickname" value="${esc(nick)}">
        <button class="main" ${busy ? 'disabled' : ''}>Dosiądź się</button>
        ${state.phase === 'lobby' ? '' : '<p class="note">Gra już trwa. Wejdziesz od następnego rozdania.</p>'}
      </form>
      ${free.length ? `
        <div class="block">
          <p>Grasz już przy tym stole, ale na innym telefonie? Wybierz siebie.</p>
          ${free.map((p) => button(esc(p.name), 'claim', { arg: p.id })).join('')}
        </div>` : ''}
    </section>`;
}

// ---------- Lobby ----------

export function lobbyView({ state, me, isHost, isLocal, online, link }) {
  const rows = state.players.map((p, index) => `
    <li>
      <span class="name">${esc(p.name)}${p.id === me?.id ? ' (Ty)' : ''}</span>
      <span class="status">${lobbyStatus(p, state, isLocal, online)}</span>
      ${isHost ? `
        <button type="button" class="icon" data-do="move" data-arg="${p.id}" aria-label="${esc(p.name)}: ${index === 0 ? 'przenieś na koniec' : 'przesuń wyżej'}">${index === 0 ? '↓' : '↑'}</button>
        ${p.id === state.hostId ? '<span class="icon"></span>' : `<button type="button" class="icon" data-do="remove" data-arg="${p.id}" aria-label="Usuń: ${esc(p.name)}">×</button>`}` : ''}
    </li>`).join('');

  return `
    ${topBar(state, isLocal)}
    <section class="narrow">
      ${isLocal ? '' : inviteBlock(state.code, link)}
      <h2>Gracze</h2>
      ${isHost ? '<p class="note">Ustaw ich w kolejności, w jakiej siedzicie, zgodnie z ruchem wskazówek zegara. Pierwszy zaczyna jako dealer.</p>' : ''}
      <ol class="seats">${rows || '<li class="status">Dodaj pierwszego gracza.</li>'}</ol>
      ${isHost ? `
        <form data-form="addPlayer" class="inline">
          <label for="newPlayer">${isLocal ? 'Nick gracza' : 'Dodaj gracza bez telefonu'}</label>
          <input id="newPlayer" name="name" maxlength="16" autocomplete="off">
          <button>Dodaj</button>
        </form>` : ''}
    </section>
    <footer class="panel">
      <p class="hint">${rulesSummary(state.settings, currentLevel(state.settings))}. Na start ${num(state.settings.stack)}.${state.settings.levelMinutes ? ` Blindy rosną co ${state.settings.levelMinutes} min.` : ''}</p>
      ${isHost
        ? button(canStartHand(state) ? 'Zacznij grę' : 'Czekamy na drugiego gracza', 'start', { kind: 'main', off: !canStartHand(state) })
        : '<p class="wait">Grę zacznie gospodarz.</p>'}
    </footer>`;
}

function lobbyStatus(player, state, isLocal, online) {
  if (isLocal) return '';
  if (player.id === state.hostId) return 'gospodarz';
  if (!player.uid) return 'bez telefonu';
  return online.has(player.uid) ? 'jest' : 'offline';
}

function inviteBlock(code, link) {
  const qr = qrcode(0, 'M');
  qr.addData(link);
  qr.make();
  return `
    <div class="invite">
      <div class="qr">${qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true, alt: 'Kod QR z linkiem do stołu' })}</div>
      <div>
        <p>Kod stołu</p>
        <strong class="code">${esc(code)}</strong>
        ${button('Wyślij link', 'share')}
      </div>
    </div>`;
}

// ---------- Table ----------

function topBar(state, isLocal) {
  return `
    <header class="top">
      <span>${isLocal ? 'Jeden telefon' : `Stół ${esc(state.code)}`}</span>
      <nav>${state.phase === 'lobby' ? '' : button('Historia', 'open', { arg: 'history', kind: 'quiet' })}${button('Menu', 'open', { arg: 'menu', kind: 'quiet' })}</nav>
    </header>`;
}

export function tableView(ctx) {
  const { state, isLocal } = ctx;
  const { hand } = state;
  const street = streetInfo(hand.rules, hand.street);
  const pot = state.phase === 'done'
    ? Object.values(hand.result).reduce((sum, n) => sum + n, 0)
    : potTotal(state);

  return `
    ${topBar(state, isLocal)}
    <section class="table">
      <p class="rules">${rulesSummary(hand.rules, hand.rules)}<span id="clock">${clockText(state)}</span></p>
      <div class="pot">
        ${chipStacks(pot)}
        <div>
          <p>${potLabel(state, street)}</p>
          <strong>${num(pot)}</strong>
        </div>
      </div>
      <ol class="players">${state.players.map((p) => playerRow(ctx, p)).join('')}</ol>
    </section>
    <footer class="panel">${panel(ctx, street)}</footer>`;
}

// Announces the next blinds. app.js refreshes it every few seconds.
export function clockText(state) {
  const { next } = currentLevel(state.settings, state.clockStart, Date.now());
  if (!next) return '';
  return `. Za ${next.inMinutes} min blindy ${num(next.sb)}/${num(next.bb)}`;
}

function potLabel(state, street) {
  if (state.phase === 'done') return `Koniec rozdania ${state.handNo}`;
  if (state.phase === 'showdown') return 'Pula do rozdania';
  return `Pula, ${street.name}`;
}

function playerRow({ state, me, isHost, online, isLocal }, player) {
  const { hand } = state;
  const seat = hand.seats[player.id];
  const onMove = hand.toAct === player.id;
  const classes = [onMove && 'on-move', !isLive(state, player.id) && 'out', hand.result?.[player.id] && 'won'];
  const offline = !isLocal && player.uid && !online.has(player.uid);
  const body = `
    <span class="dealer">${player.id === state.dealerId ? '<b title="Dealer">D</b>' : ''}</span>
    <span class="name">${esc(player.name)}${player.id === me?.id ? ' (Ty)' : ''}
      <small>${[playerStatus(state, player, seat), offline && 'offline'].filter(Boolean).join(', ')}</small></span>
    ${state.phase === 'betting' && seat?.bet ? `<span class="bet" title="Postawione w tej rundzie">${num(seat.bet)}</span>` : ''}
    <span class="stack-left">${num(player.stack)}</span>`;
  return `<li class="${classes.filter(Boolean).join(' ')}">${isHost
    ? `<button type="button" data-do="openPlayer" data-arg="${player.id}">${body}</button>`
    : `<div>${body}</div>`}</li>`;
}

function playerStatus(state, player, seat) {
  const { hand } = state;
  if (hand.result?.[player.id]) return `wygrywa ${num(hand.result[player.id])}`;
  if (player.away) return 'przerwa';
  if (!seat) return player.stack > 0 ? 'od następnego rozdania' : 'bez żetonów';
  if (seat.folded) return 'pas';
  if (player.stack === 0) return state.phase === 'done' ? 'bez żetonów' : 'all-in';
  if (hand.toAct === player.id) return 'na ruchu';
  if (state.phase === 'betting' && hand.street === 0 && !seat.acted) {
    if (player.id === hand.sbId) return 'small blind';
    if (player.id === hand.bbId) return 'big blind';
  }
  return '';
}

function panel(ctx, street) {
  const { state } = ctx;
  if (state.phase === 'showdown') return showdownPanel(ctx);
  if (state.phase === 'done') return donePanel(ctx);

  const active = findPlayer(state, state.hand.toAct);
  if (ctx.controls === active.id) {
    return ctx.raiseTo === null ? actionPanel(ctx, active, street) : raisePanel(ctx, active);
  }
  return `
    <p class="wait">Ruch: <b>${esc(active.name)}</b></p>
    ${ctx.isHost ? button(`Zagraj za: ${esc(active.name)}`, 'proxy', { arg: active.id, kind: 'quiet' }) : ''}`;
}

function actionPanel(ctx, active, street) {
  const { state } = ctx;
  const legal = legalActions(state, active.id);
  const roundJustStarted = state.hand.order.every((id) => !state.hand.seats[id].acted);
  const title = ctx.myTurn ? 'Twój ruch' : `Ruch: ${esc(active.name)}`;
  const callIsAllIn = legal.toCall >= active.stack;
  return `
    <p class="turn" role="status">${title}</p>
    ${roundJustStarted && street.hint ? `<p class="hint">${street.hint}</p>` : ''}
    <div class="actions">
      ${button('Pas', 'fold', { off: legal.canCheck })}
      ${legal.canCheck
        ? button('Czekam', 'check', { kind: 'main' })
        : button(callIsAllIn ? `All-in ${num(legal.toCall)}` : `Sprawdź ${num(legal.toCall)}`, 'call', { kind: 'main' })}
      ${raiseButton(state, legal)}
      ${legal.canRaiseAllIn && legal.minRaiseTo < legal.maxRaiseTo ? button(`All-in ${num(active.stack)}`, 'allIn') : ''}
    </div>`;
}

function raiseButton({ hand }, legal) {
  if (!legal.canRaise) return '';
  const opening = hand.currentBet === 0;
  // When only one amount is possible, there is nothing to choose.
  if (legal.minRaiseTo === legal.maxRaiseTo) {
    const label = legal.canRaiseAllIn ? 'All-in, stawka' : opening ? 'Postaw' : 'Podbij do';
    return button(`${label} ${num(legal.minRaiseTo)}`, legal.canRaiseAllIn ? 'allIn' : 'raiseFixed', { arg: legal.minRaiseTo });
  }
  return button(opening ? 'Postaw…' : 'Podbij…', 'openRaise');
}

function raisePanel({ state, raiseTo }, active) {
  const legal = legalActions(state, active.id);
  const { hand } = state;
  const afterCall = potTotal(state) + legal.toCall;
  const presets = [
    ['Minimum', legal.minRaiseTo],
    ['2× BB', hand.rules.bb * 2],
    ['½ puli', hand.currentBet + Math.round(afterCall / 2)],
    ['Pula', hand.currentBet + afterCall],
  ].filter(([, value], index) => index === 0 || (value > legal.minRaiseTo && value <= legal.maxRaiseTo));
  const verb = hand.currentBet === 0 ? 'Postaw' : 'Podbij do';
  return `
    <form data-form="raise" class="raise">
      <label for="raiseTo">${verb}</label>
      <input id="raiseTo" name="raiseTo" inputmode="numeric" autocomplete="off" value="${raiseTo}">
      <input id="raiseSlider" type="range" aria-label="Kwota" min="${legal.minRaiseTo}" max="${legal.maxRaiseTo}" step="1" value="${raiseTo}">
      <div class="presets">${presets.map(([label, value]) => button(label, 'preset', { arg: value })).join('')}</div>
      <div class="actions">
        ${button('Wróć', 'closeRaise')}
        <button class="main">${verb} <span id="raiseLabel">${num(raiseTo)}</span></button>
      </div>
    </form>`;
}

function showdownPanel({ state, winners, canPlay }) {
  const { pots } = state.hand;
  const open = pots.map((pot, index) => ({ ...pot, index })).filter((pot) => pot.eligible.length > 1);
  if (!canPlay) return '<p class="wait">Gracze wskazują zwycięzcę.</p>';
  const ready = open.every((pot) => winners[pot.index]?.length);
  return `
    <p class="turn">Kto wygrał?</p>
    <p class="hint">Wyłóżcie brakujące karty. Przy remisie zaznaczcie kilka osób.</p>
    ${open.map((pot) => `
      <fieldset>
        <legend>${open.length === 1 ? 'Pula' : pot.index === 0 ? 'Pula główna' : `Pula boczna ${pot.index}`}: ${num(pot.amount)}</legend>
        <div class="presets">${pot.eligible.map((id) => {
          const chosen = winners[pot.index]?.includes(id);
          return `<button type="button" aria-pressed="${Boolean(chosen)}" data-do="pickWinner" data-arg="${pot.index}:${id}">${esc(findPlayer(state, id).name)}</button>`;
        }).join('')}</div>
      </fieldset>`).join('')}
    ${button('Rozdaj pulę', 'award', { kind: 'main wide', off: !ready })}`;
}

function donePanel({ state, canPlay }) {
  const names = Object.keys(state.hand.result).map((id) => esc(findPlayer(state, id).name));
  const ready = canStartHand(state);
  return `
    <p class="turn">${names.length === 1 ? 'Wygrywa' : 'Wygrywają'} ${names.join(', ')}</p>
    ${ready ? '' : '<p class="hint">Do następnego rozdania potrzeba dwóch graczy z żetonami. Gospodarz może dodać dokupienie, dotykając gracza na liście.</p>'}
    <div class="actions">
      ${button('Rozliczenie', 'open', { arg: 'settlement' })}
      ${canPlay ? button('Następne rozdanie', 'start', { kind: 'main', off: !ready }) : ''}
    </div>`;
}

// ---------- Sheets ----------

export function sheetView(name, ctx) {
  const content = { menu: menuSheet, history: historySheet, settlement: settlementSheet, player: playerSheet, game: gameSheet, invite: inviteSheet }[name](ctx);
  return `<div class="sheet-body">${content}</div>${button('Zamknij', 'closeSheet', { kind: 'wide' })}`;
}

function menuSheet({ state, me, isHost, isLocal }) {
  const playing = state.phase !== 'lobby';
  const items = [
    playing && !isLocal && button('Zaproś kolejną osobę', 'open', { arg: 'invite' }),
    playing && button('Rozliczenie', 'open', { arg: 'settlement' }),
    playing && isHost && button('Cofnij ostatni ruch', 'undo', { off: state.undo.length === 0 }),
    isHost && button('Zmień grę lub blindy', 'open', { arg: 'game' }),
    playing && me && button(me.away ? 'Wracam do gry' : 'Robię przerwę', 'toggleAway', { arg: me.id }),
    button(isSoundOn() ? 'Wyłącz dźwięk i wibracje' : 'Włącz dźwięk i wibracje', 'toggleSound'),
    button('Wyjdź na ekran startowy', 'home'),
  ];
  return `<h2>Menu</h2><div class="list">${items.filter(Boolean).join('')}</div>
    <p class="note">Po wyjściu Twoje miejsce i żetony zostają przy stole.</p>`;
}

function inviteSheet({ state, link }) {
  return `<h2>Zaproś do stołu</h2>${inviteBlock(state.code, link)}
    <p class="note">Nowa osoba dostanie ${num(state.settings.stack)} żetonów i zagra od następnego rozdania.</p>`;
}

function historySheet({ state }) {
  const entries = [...state.log].reverse().map((entry) => `<li class="${entry.kind}">${esc(entry.text)}</li>`).join('');
  return `<h2>Historia</h2><ol class="history">${entries}</ol>`;
}

function gameSheet({ state }) {
  const started = state.phase !== 'lobby';
  return `<h2>Zmień grę</h2>
    <form data-form="game">
      ${gameFields(state.settings, { started })}
      ${started ? `<p class="note">Zmiany zadziałają od następnego rozdania.${state.settings.levelMinutes ? ' Czas do wzrostu blindów zacznie się od nowa.' : ''}</p>` : ''}
      <button class="main wide">Zapisz</button>
    </form>`;
}

function playerSheet({ state, playerId, isLocal }) {
  const player = findPlayer(state, playerId);
  if (!player) return '<p>Tego gracza nie ma już przy stole.</p>';
  const busy = ['betting', 'showdown'].includes(state.phase) && isLive(state, playerId);
  return `
    <h2>${esc(player.name)}</h2>
    <p>Ma ${num(player.stack)}, razem wykupione ${num(player.invested)}.</p>
    ${busy ? '<p class="note">Żetony można zmienić po zakończeniu rozdania.</p>' : `
      <form data-form="rebuy" class="inline">
        <label for="rebuyAmount">Dokupienie</label>
        <input id="rebuyAmount" name="amount" inputmode="numeric" value="${state.settings.stack}">
        <button>Dodaj</button>
      </form>
      <form data-form="correct" class="inline">
        <label for="correctStack">Popraw stan żetonów</label>
        <input id="correctStack" name="stack" inputmode="numeric" value="${player.stack}">
        <button>Zapisz</button>
      </form>`}
    <div class="list">
      ${button(player.away ? 'Wraca do gry' : 'Robi przerwę', 'toggleAway', { arg: player.id })}
      ${button('Przesiądź o jedno miejsce wcześniej', 'move', { arg: player.id })}
    </div>
    ${isLocal ? '' : '<p class="note">Zmiany widzą wszyscy w historii.</p>'}`;
}

function settlementSheet({ state }) {
  const { settings } = state;
  const inMoney = settings.buyIn > 0;
  const rows = toCents(chipBalances(state), settings).sort((a, b) => b.net - a.net);
  const difference = rows.reduce((sum, row) => sum + row.net, 0);
  const format = inMoney ? money : num;
  const value = (row) => (inMoney ? row.cents : row.net);
  const transfers = difference === 0
    ? settle(rows.map((row) => ({ name: row.name, amount: value(row) })))
    : [];

  let summary;
  if (difference !== 0) {
    summary = `<p class="warning">Przy stole jest o ${num(Math.abs(difference))} żetonów ${difference > 0 ? 'więcej' : 'mniej'}, niż wykupiono, bo ktoś poprawił stan ręcznie. Wyrównaj to przed rozliczeniem.</p>`;
  } else if (transfers.length === 0) {
    summary = '<p>Wszyscy są na zero. Nikt nikomu nic nie oddaje.</p>';
  } else {
    summary = `<ul class="transfers">${transfers.map((t) =>
      `<li><span><b>${esc(t.from)}</b> oddaje: <b>${esc(t.to)}</b></span><strong>${format(t.amount)}</strong></li>`).join('')}</ul>`;
  }

  return `
    <h2>Rozliczenie</h2>
    ${['betting', 'showdown'].includes(state.phase) ? '<p class="note">Rozdanie jeszcze trwa. Żetony z puli liczą się tym, którzy je postawili.</p>' : ''}
    <table>
      <thead><tr><th>Gracz</th><th>Wykupił</th><th>Ma</th><th>Wynik</th></tr></thead>
      <tbody>${rows.map((row) => `
        <tr><td>${esc(row.name)}</td><td>${num(row.invested)}</td><td>${num(row.chips)}</td><td><b>${signed(value(row), format)}</b></td></tr>`).join('')}
      </tbody>
    </table>
    ${summary}
    ${inMoney ? `<p class="note">${num(settings.stack)} żetonów = ${money(settings.buyIn * 100)}</p>` : ''}`;
}
