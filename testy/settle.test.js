import test from 'node:test';
import assert from 'node:assert/strict';
import { settle, toCents } from '../js/settle.js';

const entries = (...amounts) => amounts.map((amount, i) => ({ name: `G${i + 1}`, amount }));

// Po wykonaniu przelewów każdy musi wyjść na zero.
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

test('jeden przegrany płaci dwóm wygranym', () => {
  assert.equal(check(entries(-30, 10, 20)).length, 2);
});

test('grupy, które się zerują, rozliczane są osobno', () => {
  assert.equal(check(entries(-50, -30, 30, 50)).length, 2);
  assert.equal(check(entries(5, -3, -2, 7, -4, -3)).length, 4);
});

test('remis oznacza brak przelewów', () => {
  assert.deepEqual(settle(entries(0, 0, 0)), []);
});

test('zaokrąglenia do groszy sumują się do zera', () => {
  const rows = toCents([{ net: 1 }, { net: 1 }, { net: -2 }], { stack: 300, buyIn: 20 });
  assert.equal(rows.reduce((sum, row) => sum + row.cents, 0), 0);
});
