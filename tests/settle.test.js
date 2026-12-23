import test from 'node:test';
import assert from 'node:assert/strict';
import { settle, toCents } from '../js/settle.js';

const entries = (...amounts) => amounts.map((amount, i) => ({ name: `G${i + 1}`, amount }));

// After all transfers everyone has to end up at zero.
function check(list) {
  const transfers = settle(list);
  const left = Object.fromEntries(list.map((p) => [p.name, p.amount]));
  for (const { from, to, amount } of transfers) {
    assert.ok(amount > 0);
    left[from] += amount;
    left[to] -= amount;
  }
  assert.ok(Object.values(left).every((value) => value === 0));
  return transfers;
}

test('one loser pays two winners', () => {
  assert.equal(check(entries(-30, 10, 20)).length, 2);
});

test('groups that balance out are settled separately', () => {
  assert.equal(check(entries(-50, -30, 30, 50)).length, 2);
  assert.equal(check(entries(5, -3, -2, 7, -4, -3)).length, 4);
});

test('a tie means no transfers', () => {
  assert.deepEqual(settle(entries(0, 0, 0)), []);
});

test('amounts rounded to grosze add up to zero', () => {
  const rows = toCents([{ net: 1 }, { net: 1 }, { net: -2 }], { stack: 300, buyIn: 20 });
  assert.equal(rows.reduce((sum, row) => sum + row.cents, 0), 0);
});
