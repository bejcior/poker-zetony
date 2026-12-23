import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, buildPots, createTable, findPlayer, legalActions, potTotal } from '../js/game.js';
import { currentLevel, MODES, modeSettings } from '../js/modes.js';

const settings = { stack: 1000, sb: 5, bb: 10, buyIn: 20 };

function table(stacks, custom = settings) {
  let state = createTable({ code: 'TEST1', settings: custom });
  stacks.forEach((_, i) => { state = applyAction(state, { type: 'join', name: `G${i + 1}`, by: null }); });
  stacks.forEach((stack, i) => { state.players[i].stack = state.players[i].invested = stack; });
  return applyAction(state, { type: 'start' });
}

const withMode = (variant, extra) => ({ ...modeSettings(variant), ...extra });
const move = (state, name, amount) =>
  applyAction(state, { type: 'act', playerId: state.hand.toAct, move: name, amount, by: null });
const moves = (state, ...list) => list.reduce((s, m) => (Array.isArray(m) ? move(s, ...m) : move(s, m)), state);
const stacks = (state) => state.players.map((p) => p.stack);
const award = (state, winners) => applyAction(state, { type: 'award', winners });

test('three players: blinds and order of play', () => {
  let s = table([1000, 1000, 1000]);
  assert.deepEqual(stacks(s), [1000, 995, 990]);
  assert.equal(s.hand.toAct, 'p1');
  s = moves(s, 'call', 'call');
  assert.equal(s.hand.toAct, 'p3', 'the big blind may still raise');
  s = move(s, 'check');
  assert.equal(s.hand.street, 1);
  assert.equal(s.hand.toAct, 'p2', 'the player after the dealer acts first on the flop');
  assert.equal(potTotal(s), 30);
});

test('heads-up: the dealer posts the small blind and acts first before the flop', () => {
  let s = table([1000, 1000]);
  assert.equal(s.hand.sbId, 'p1');
  assert.equal(s.hand.toAct, 'p1');
  s = moves(s, 'call', 'check');
  assert.equal(s.hand.toAct, 'p2');
});

test('when everyone folds, the last player wins the pot and the dealer button moves', () => {
  let s = moves(table([1000, 1000, 1000]), 'fold', 'fold');
  assert.equal(s.phase, 'done');
  assert.deepEqual(stacks(s), [1000, 995, 1005]);
  s = applyAction(s, { type: 'start' });
  assert.equal(s.dealerId, 'p2');
});

test('the minimum raise grows with the bet', () => {
  let s = move(table([1000, 1000, 1000]), 'raise', 40);
  assert.equal(legalActions(s, 'p2').minRaiseTo, 70);
  assert.throws(() => move(s, 'raise', 60), /70/);
  assert.throws(() => move(s, 'raise', 5000), /Największa/);
  assert.throws(() => move(s, 'check'), /dołożyć/);
});

test('an incomplete all-in does not reopen the betting', () => {
  let s = table([1000, 50, 1000]);
  s = moves(s, ['raise', 40], ['raise', 50]); // p2 is all-in for only 10 more
  s = move(s, 'call'); // p3
  assert.equal(s.hand.toAct, 'p1');
  assert.equal(legalActions(s, 'p1').canRaise, false);
  assert.equal(legalActions(s, 'p1').toCall, 10);
});

test('side pots with different all-ins', () => {
  let s = table([300, 100, 1000]);
  s = moves(s, ['raise', 300], 'call', 'call');
  assert.equal(s.phase, 'showdown');
  assert.deepEqual(s.hand.pots, [
    { amount: 300, eligible: ['p1', 'p2', 'p3'] },
    { amount: 400, eligible: ['p1', 'p3'] },
  ]);
  assert.throws(() => award(s, [['p2'], ['p2']]), /nie gra/);
  s = award(s, [['p2'], ['p1']]);
  assert.deepEqual(stacks(s), [400, 300, 700]);
});

test('an uncalled bet goes back to the player', () => {
  let s = table([1000, 200]);
  s = moves(s, ['raise', 1000], 'call');
  assert.deepEqual(stacks(s), [800, 0]);
  assert.equal(potTotal(s), 400);
});

test('stack too small for the big blind: nobody pays the full bet', () => {
  const s = table([1000, 3]);
  assert.equal(s.phase, 'showdown');
  assert.equal(potTotal(s), 6);
  assert.deepEqual(stacks(award(s, [['p2']])), [997, 6]);
});

test('split pot: the odd chip goes to the player after the dealer', () => {
  let s = table([1000, 1000, 1000]);
  s = moves(s, ['raise', 25], 'call', 'call');
  while (s.phase === 'betting') s = move(s, 'check');
  s = award(s, [['p1', 'p2']]);
  assert.deepEqual(stacks(s), [1012, 1013, 975]);
});

test('undo restores chips but does not remove new players', () => {
  const before = table([1000, 1000, 1000]);
  let s = move(before, 'raise', 100);
  s = applyAction(s, { type: 'join', name: 'Newcomer', uid: 'u9' });
  s = applyAction(s, { type: 'undo', by: null });
  assert.deepEqual(s.hand, before.hand);
  assert.equal(s.players.length, 4);
  assert.equal(s.log.some((entry) => entry.text.includes('podbija')), false);
});

test('permissions: only the host can act for someone else', () => {
  let s = createTable({ code: 'TEST1', hostName: 'Ala', uid: 'a', settings });
  s = applyAction(s, { type: 'join', name: 'Olek', uid: 'b' });
  s = applyAction(s, { type: 'start' });
  const act = { type: 'act', playerId: 'p1', move: 'call' };
  assert.throws(() => applyAction(s, { ...act, by: 'p2' }), /gospodarz/);
  assert.equal(applyAction(s, { ...act, by: 'p1' }).hand.toAct, 'p2');
  assert.throws(() => applyAction(s, { type: 'undo', by: 'p2' }), /gospodarz/);
});

test('rebuys only outside a hand', () => {
  let s = table([1000, 1000, 1000]);
  const rebuy = { type: 'rebuy', playerId: 'p1', amount: 500, by: null };
  assert.throws(() => applyAction(s, rebuy), /w trakcie/);
  s = applyAction(move(s, 'fold'), rebuy);
  assert.equal(findPlayer(s, 'p1').invested, 1500);
});

test('pot limit: at most the size of the pot after calling', () => {
  const s = table([1000, 1000, 1000], withMode('omaha'));
  const legal = legalActions(s, 'p1');
  assert.equal(legal.maxRaiseTo, 35); // 10 to call + 25 in the pot
  assert.equal(legal.canRaiseAllIn, false);
  assert.throws(() => move(s, 'raise', 36), /35/);
});

test('fixed limit: one bet size, four bets per round, doubled later', () => {
  let s = table([1000, 1000, 1000], withMode('fixedLimit'));
  s = moves(s, ['raise', 20], ['raise', 30], ['raise', 40]);
  assert.equal(legalActions(s, 'p1').canRaise, false);
  s = moves(s, 'call', 'call');
  assert.equal(legalActions(s, 'p2').minRaiseTo, 10);
  s = moves(s, 'check', 'check', 'check');
  const turn = legalActions(s, 'p2');
  assert.deepEqual([turn.minRaiseTo, turn.maxRaiseTo], [20, 20]);
});

test('an ante goes into the pot but does not lower the call', () => {
  const s = table([1000, 1000, 1000], withMode('shortDeck'));
  assert.equal(potTotal(s), 30);
  assert.equal(legalActions(s, 'p1').toCall, 10);
});

test('five-card draw has two betting rounds', () => {
  let s = moves(table([1000, 1000, 1000], withMode('draw')), 'call', 'call', 'check');
  assert.equal(s.hand.street, 1);
  s = moves(s, 'check', 'check', 'check');
  assert.equal(s.phase, 'showdown');
});

test('tournament blinds rise over time', () => {
  const at = (minutes) => currentLevel(withMode('tournament'), 1000, 1000 + minutes * 60_000);
  assert.deepEqual([at(0).bb, at(14.9).bb, at(15).bb, at(31).bb], [10, 10, 20, 30]);
  assert.equal(at(10).next.inMinutes, 5);

  let s = createTable({ code: 'TEST1', settings: withMode('tournament') });
  for (const name of ['A', 'B']) s = applyAction(s, { type: 'join', name, by: null });
  s = move(applyAction(s, { type: 'start', now: 1000 }), 'fold');
  s = applyAction(s, { type: 'start', now: 1000 + 16 * 60_000 });
  assert.equal(s.hand.rules.bb, 20);
});

test('changing the game takes effect from the next hand', () => {
  let s = table([1000, 1000, 1000]);
  s = applyAction(s, { type: 'setSettings', settings: modeSettings('omaha'), by: null });
  assert.equal(s.hand.rules.limit, 'none');
  s = applyAction(moves(s, 'fold', 'fold'), { type: 'start' });
  assert.equal(s.hand.rules.limit, 'pot');
});

test('a table saved before game modes were added still works', () => {
  const s = table([1000, 1000, 1000]);
  for (const key of ['variant', 'customName', 'ante', 'limit', 'rounds', 'levelMinutes']) delete s.settings[key];
  s.hand.bb = 10;
  delete s.hand.rules;
  delete s.hand.bets;
  assert.equal(moves(s, 'call', 'call', 'check').hand.street, 1);
});

test('10,000 random hands: chips never disappear', () => {
  let seed = 7;
  const random = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };

  for (let round = 0; round < 1000; round++) {
    const start = Array.from({ length: 2 + random(6) }, () => 1 + random(400));
    const total = start.reduce((a, b) => a + b, 0);
    const variant = Object.keys(MODES)[round % Object.keys(MODES).length];
    const custom = variant === 'custom' ? { limit: ['none', 'pot', 'fixed'][random(3)], rounds: 1 + random(6), ante: random(11) } : {};
    let s = table(start, withMode(variant, custom));
    for (let hand = 0; hand < 10; hand++) {
      for (let guard = 0; s.phase === 'betting'; guard++) {
        assert.ok(guard < 300, 'the betting never ends');
        const legal = legalActions(s, s.hand.toAct);
        assert.ok(legal, 'the player to act must have a move');
        const roll = random(10);
        if (roll < 2 && !legal.canCheck) s = move(s, 'fold');
        else if (roll < 5 && legal.canRaise) {
          s = move(s, 'raise', legal.minRaiseTo + random(legal.maxRaiseTo - legal.minRaiseTo + 1));
        } else s = move(s, legal.canCheck ? 'check' : 'call');
        const now = s.players.reduce((sum, p) => sum + p.stack, 0) + (s.phase === 'done' ? 0 : potTotal(s));
        assert.equal(now, total);
        assert.ok(s.players.every((p) => p.stack >= 0));
      }
      if (s.phase === 'showdown') {
        assert.equal(buildPots(s).reduce((sum, pot) => sum + pot.amount, 0), potTotal(s));
        s = award(s, s.hand.pots.map((pot) => [pot.eligible[random(pot.eligible.length)]]));
      }
      assert.equal(s.players.reduce((sum, p) => sum + p.stack, 0), total);
      if (s.players.filter((p) => p.stack > 0).length < 2) break;
      s = applyAction(s, { type: 'start' });
    }
  }
});
