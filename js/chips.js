// Draws an amount as stacks of chips in the usual denomination colors.

const CHIPS = [
  [100000, 'gray'], [25000, 'orange'], [5000, 'blue'], [1000, 'yellow'],
  [500, 'violet'], [100, 'black'], [25, 'green'], [5, 'red'], [1, 'white'],
];
const MAX_STACKS = 5;
const MAX_HEIGHT = 7;

export function chipStacks(amount) {
  let rest = amount;
  const stacks = [];
  for (const [value, color] of CHIPS) {
    const count = Math.floor(rest / value);
    rest %= value;
    if (count > 0) stacks.push({ color, count: Math.min(count, MAX_HEIGHT) });
  }
  return `<div class="chips" aria-hidden="true">${stacks.slice(0, MAX_STACKS).map(({ color, count }) =>
    `<div class="stack">${`<i class="chip ${color}"></i>`.repeat(count)}</div>`).join('')}</div>`;
}
