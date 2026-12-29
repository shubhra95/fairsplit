// Splitting a confirmed bill between people. PRD "Tax and charge rules" A.
// Every charge part is shared in proportion to what each person had in the group it covers;
// shares always add up to the bill exactly, to the paisa.
import type { BillDraft } from './types';
import { reconcile, TOLERANCE } from './reconcile';
import type { Group } from './analyze';

/** Who had an item, and how much of it (weights: 1 and 1 = half each; 1 and 2 = a third and two thirds). */
export interface Claim { itemId: string; personId: string; weight: number }

export interface PersonShare {
  items: number;                     // their part of the item prices
  charges: Record<string, number>;   // charge id -> their part
  rounding: number;                  // their part of unprinted rounding
  total: number;
  groups: Record<Group, number>;     // their item paise by group
}

export interface SplitResult {
  people: Record<string, PersonShare>;
  unclaimed: string[];   // item ids nobody has claimed (their amounts are not shared yet)
  total: number;         // sum of all shares
}

/**
 * Largest-remainder allocation: split `amount` paise by `weights`, so the parts are whole paise
 * and add up exactly. Ties go round the table from `start`. Zero weights everywhere means an equal split.
 */
export function allocate(amount: number, weights: number[], start = 0): number[] {
  const n = weights.length;
  if (n === 0) return [];
  const sign = amount < 0 ? -1 : 1;
  const abs = Math.abs(amount);
  let w = weights.map((x) => Math.max(0, x));
  let W = w.reduce((a, b) => a + b, 0);
  if (W === 0) { w = w.map(() => 1); W = n; }
  const exact = w.map((x) => (abs * x) / W);
  const floors = exact.map(Math.floor);
  let left = abs - floors.reduce((a, b) => a + b, 0);
  // Equal remainders: the spare paisa goes round the table, starting at `start`, so the same person
  // doesn't collect it on every line.
  // Seats count only the people actually sharing this line, so someone with nothing in it doesn't shift the turn.
  const sharing = w.map((x, i) => (x > 0 ? i : -1)).filter((i) => i >= 0);
  const m = sharing.length;
  const seat = (i: number) => (sharing.indexOf(i) - (start % m) + m) % m;
  const order = exact.map((e, i) => ({ i, r: e - floors[i] })).sort((a, b) => b.r - a.r || seat(a.i) - seat(b.i));
  for (let k = 0; left > 0; k = (k + 1) % n, left--) floors[order[k].i] += 1;
  return floors.map((x) => x * sign);
}

export function splitBill(bill: BillDraft, claims: Claim[], people: string[]): SplitResult {
  const recon = reconcile(bill);
  const { analysis } = recon;
  const zero = (): Record<Group, number> => ({ food: 0, alcohol: 0, all: 0 });
  const out: Record<string, PersonShare> = {};
  for (const p of people) out[p] = { items: 0, charges: {}, rounding: 0, total: 0, groups: zero() };
  // Exact (unrounded) item shares weight the taxes, so a paisa of item rounding never tilts a tax line.
  const exact: Record<string, Record<Group, number>> = Object.fromEntries(people.map((p) => [p, zero()]));
  const exactShare: Record<string, number> = Object.fromEntries(people.map((p) => [p, 0]));
  const spreadExact = (amount: number, w: number[]) => {
    const W = w.reduce((a, b) => a + Math.max(0, b), 0);
    people.forEach((p, k) => { exactShare[p] += W ? (amount * Math.max(0, w[k])) / W : amount / people.length; });
  };

  const unclaimed: string[] = [];
  let turn = 0; // every rounded split moves the starting seat on by one
  for (const item of bill.items.filter((i) => !i.isVoid && i.amount !== null)) {
    const mine = claims.filter((c) => c.itemId === item.id && out[c.personId] && c.weight > 0);
    const start = turn++;
    if (!mine.length) { unclaimed.push(item.id); continue; }
    const parts = allocate(item.amount as number, mine.map((c) => c.weight), start % mine.length);
    const kind = analysis.kinds[item.id] ?? 'food';
    const W = mine.reduce((a, c) => a + c.weight, 0);
    mine.forEach((c, k) => {
      const s = out[c.personId];
      s.items += parts[k];
      s.groups[kind] += parts[k];
      s.groups.all += parts[k];
      const e = ((item.amount as number) * c.weight) / W;
      exact[c.personId][kind] += e;
      exact[c.personId].all += e;
      exactShare[c.personId] += e;
    });
  }

  const weightsFor = (g: Group) => {
    const w = people.map((p) => exact[p][g]);
    // Nobody had anything in this group (e.g. VAT but no drinks claimed): share across everything.
    return w.some((x) => x > 0) ? w : people.map((p) => exact[p].all);
  };

  if (analysis.mode === 'added') {
    for (const c of bill.charges) {
      const a = analysis.charges[c.id];
      if (!a) continue;
      for (const part of a.parts) {
        const w = weightsFor(part.group);
        spreadExact(part.amount, w);
        const parts = allocate(part.amount, w, turn++);
        people.forEach((p, k) => { out[p].charges[c.id] = (out[p].charges[c.id] ?? 0) + parts[k]; });
      }
    }
  }

  // Unprinted rounding (within ₹1) is shared across everything, so shares add up to the printed total.
  if (bill.totalPrinted !== null && unclaimed.length === 0) {
    const gap = bill.totalPrinted - (recon.computedTotal);
    if (gap !== 0 && Math.abs(gap) <= TOLERANCE) {
      const w = weightsFor('all');
      spreadExact(gap, w);
      const parts = allocate(gap, w, turn++);
      people.forEach((p, k) => { out[p].rounding = parts[k]; });
    }
  }

  // Round once, at the end: each person's total is their exact share rounded so the totals add up, and
  // whatever the per-line paise missed goes in their rounding line. Twins pay the same within a paisa.
  const raw = people.map((p) => {
    const s = out[p];
    return s.items + Object.values(s.charges).reduce((a, b) => a + b, 0) + s.rounding;
  });
  const sumRaw = raw.reduce((a, b) => a + b, 0);
  const exactTotal = people.map((p) => exactShare[p]);
  const finals = roundTotals(exactTotal, sumRaw);
  let total = 0;
  people.forEach((p, k) => {
    const s = out[p];
    s.rounding += finals[k] - raw[k];
    s.total = finals[k];
    total += s.total;
  });
  return { people: out, unclaimed, total };
}

/**
 * Round exact (fractional) totals to whole paise that add up to `target`: floor each, then give the spare
 * paise to the largest fractions, earlier person first on a tie. Works for negative totals too.
 */
export function roundTotals(exact: number[], target: number): number[] {
  const eps = 1e-6;
  const floors = exact.map((e) => Math.floor(e + eps));
  let left = target - floors.reduce((a, b) => a + b, 0);
  const order = exact.map((e, i) => ({ i, r: e - floors[i] }))
    .sort((a, b) => (Math.abs(b.r - a.r) > eps ? b.r - a.r : a.i - b.i));
  const out = [...floors];
  for (let k = 0; left > 0 && order.length; k = (k + 1) % order.length, left--) out[order[k].i] += 1;
  for (let k = order.length - 1; left < 0 && order.length; k = (k - 1 + order.length) % order.length, left++) out[order[k].i] -= 1;
  return out;
}

/** The "split everything equally" shortcut. */
export function splitEqually(total: number, people: string[]): Record<string, number> {
  const parts = allocate(total, people.map(() => 1));
  return Object.fromEntries(people.map((p, k) => [p, parts[k]]));
}
