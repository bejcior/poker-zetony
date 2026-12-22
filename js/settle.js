// Rozliczenie wieczoru: kto komu ile oddaje, w jak najmniejszej liczbie przelewów.

export function chipBalances(state) {
  // Po zakończonym rozdaniu żetony z puli są już u graczy.
  const handRunning = state.phase === 'betting' || state.phase === 'showdown';
  return state.players.map((player) => {
    const inPot = handRunning ? (state.hand.seats[player.id]?.total ?? 0) : 0;
    const chips = player.stack + inPot;
    return { id: player.id, name: player.name, chips, invested: player.invested, net: chips - player.invested };
  });
}

// Zamienia wynik w żetonach na grosze tak, żeby suma nadal wynosiła zero.
export function toCents(balances, { stack, buyIn }) {
  const centsPerChip = (buyIn * 100) / stack;
  const rows = balances.map((row) => ({ ...row, cents: Math.round(row.net * centsPerChip) }));
  const chipsAddUp = rows.reduce((sum, row) => sum + row.net, 0) === 0;
  const drift = rows.reduce((sum, row) => sum + row.cents, 0);
  if (chipsAddUp && drift !== 0) {
    const biggest = rows.reduce((a, b) => (Math.abs(b.cents) > Math.abs(a.cents) ? b : a));
    biggest.cents -= drift;
  }
  return rows;
}

// Każda grupa, która sama wychodzi na zero, oszczędza jeden przelew.
// Dlatego dzielimy graczy na jak najwięcej takich grup (najwyżej 2^10 kombinacji).
export function settle(entries) {
  const people = entries.filter((entry) => entry.amount !== 0);
  const full = (1 << people.length) - 1;
  const sums = new Array(full + 1).fill(0);
  const best = new Array(full + 1).fill(0);
  const last = new Array(full + 1).fill(-1);

  for (let mask = 1; mask <= full; mask++) {
    for (let i = 0; i < people.length; i++) {
      if (!(mask & (1 << i))) continue;
      const rest = mask ^ (1 << i);
      sums[mask] = sums[rest] + people[i].amount;
      if (last[mask] < 0 || best[rest] > best[mask]) {
        best[mask] = best[rest];
        last[mask] = i;
      }
    }
    if (sums[mask] === 0) best[mask] += 1;
  }

  const transfers = [];
  let group = [];
  for (let mask = full; mask > 0; mask ^= 1 << last[mask]) {
    if (sums[mask] === 0 && group.length) {
      transfers.push(...settleGroup(group));
      group = [];
    }
    group.push(people[last[mask]]);
  }
  return transfers.concat(settleGroup(group));
}

function settleGroup(group) {
  const debtors = group.filter((p) => p.amount < 0).map((p) => ({ ...p, left: -p.amount }));
  const creditors = group.filter((p) => p.amount > 0).map((p) => ({ ...p, left: p.amount }));
  const transfers = [];
  while (debtors.length && creditors.length) {
    const [from] = debtors;
    const [to] = creditors;
    const amount = Math.min(from.left, to.left);
    transfers.push({ from: from.name, to: to.name, amount });
    from.left -= amount;
    to.left -= amount;
    if (from.left === 0) debtors.shift();
    if (to.left === 0) creditors.shift();
  }
  return transfers;
}
