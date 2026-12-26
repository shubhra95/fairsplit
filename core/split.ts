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
 * and add up exactly. Ties go to the earlier person. Zero weights everywhere means an equal split.
 */
export function allocate(amount: number, weights: number[]): number[] {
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
  const order = exact.map((e, i) => ({ i, r: e - floors[i] })).sort((a, b) => b.r - a.r || a.i - b.i);
  for (let k = 0; left > 0; k = (k + 1) % n, left--) floors[order[k].i] += 1;
  return floors.map((x) => x * sign);
}

export function splitBill(bill: BillDraft, claims: Claim[], people: string[]): SplitResult {
  const recon = reconcile(bill);
  const { analysis } = recon;
  const zero = (): Record<Group, number> => ({ food: 0, alcohol: 0, all: 0 });
  const out: Record<string, PersonShare> = {};
  for (const p of people) out[p] = { items: 0, charges: {}, rounding: 0, total: 0, groups: zero() };

  const unclaimed: string[] = [];
  for (const item of bill.items.filter((i) => !i.isVoid && i.amount !== null)) {
    const mine = claims.filter((c) => c.itemId === item.id && out[c.personId] && c.weight > 0);
    if (!mine.length) { unclaimed.push(item.id); continue; }
    const parts = allocate(item.amount as number, mine.map((c) => c.weight));
    const kind = analysis.kinds[item.id] ?? 'food';
    mine.forEach((c, k) => {
      const s = out[c.personId];
      s.items += parts[k];
      s.groups[kind] += parts[k];
      s.groups.all += parts[k];
    });
  }

  const weightsFor = (g: Group) => {
    const w = people.map((p) => out[p].groups[g]);
    // Nobody had anything in this group (e.g. VAT but no drinks claimed): share across everything.
    return w.some((x) => x > 0) ? w : people.map((p) => out[p].groups.all);
  };

  if (analysis.mode === 'added') {
    for (const c of bill.charges) {
      const a = analysis.charges[c.id];
      if (!a) continue;
      for (const part of a.parts) {
        const parts = allocate(part.amount, weightsFor(part.group));
        people.forEach((p, k) => { out[p].charges[c.id] = (out[p].charges[c.id] ?? 0) + parts[k]; });
      }
    }
  }

  // Unprinted rounding (within ₹1) is shared across everything, so shares add up to the printed total.
  if (bill.totalPrinted !== null && unclaimed.length === 0) {
    const gap = bill.totalPrinted - (recon.computedTotal);
    if (gap !== 0 && Math.abs(gap) <= TOLERANCE) {
      const parts = allocate(gap, weightsFor('all'));
      people.forEach((p, k) => { out[p].rounding = parts[k]; });
    }
  }

  let total = 0;
  for (const p of people) {
    const s = out[p];
    s.total = s.items + Object.values(s.charges).reduce((a, b) => a + b, 0) + s.rounding;
    total += s.total;
  }
  return { people: out, unclaimed, total };
}

/** The "split everything equally" shortcut. */
export function splitEqually(total: number, people: string[]): Record<string, number> {
  const parts = allocate(total, people.map(() => 1));
  return Object.fromEntries(people.map((p, k) => [p, parts[k]]));
}
