// Reconciliation: does what we read add up to what the bill printed?
// The same function runs live in the browser and at confirm time on the server.
import type { BillDraft, FlagReason, Reconciliation } from './types';
import { analyze } from './analyze';

/** ₹1 tolerance for unprinted rounding. */
export const TOLERANCE = 100;
/** qty × unit price may differ from the amount by up to ₹0.50 before we flag it. */
export const MATH_TOLERANCE = 50;

export function reconcile(bill: BillDraft): Reconciliation {
  const active = bill.items.filter((i) => !i.isVoid);
  const itemsSum = active.reduce((s, i) => s + (i.amount ?? 0), 0);
  const chargesSum = bill.charges.reduce((s, c) => s + (c.amount ?? 0), 0);
  const analysis = analyze(bill);
  const mode = analysis.mode;
  // On a tax-inclusive bill the charge lines are a breakdown of the item prices, not extras.
  const computedTotal = mode === 'inclusive' ? itemsSum : itemsSum + chargesSum;
  const showKind = analysis.kindMatters;
  const unresolved = new Set(analysis.unresolved);

  const flags: Record<string, FlagReason[]> = {};
  for (const item of active) {
    const reasons: FlagReason[] = [];
    if (!item.edited && item.confidence === 'low') reasons.push('low_confidence');
    if (item.amount === null) {
      reasons.push('missing_amount');
    } else if (item.unitPrice !== null && Math.abs(item.qty * item.unitPrice - item.amount) > MATH_TOLERANCE) {
      reasons.push('math_mismatch');
    }
    if (showKind && unresolved.has(item.id)) reasons.push('kind_unclear');
    if (reasons.length) flags[item.id] = reasons;
  }

  let subtotalGap: number | null = null;
  if (bill.subtotalPrinted !== null && Math.abs(bill.subtotalPrinted - itemsSum) > TOLERANCE) {
    subtotalGap = bill.subtotalPrinted - itemsSum;
  }

  let state: Reconciliation['state'];
  let gap = 0;
  if (active.length === 0) {
    state = 'empty';
  } else if (bill.totalPrinted === null) {
    state = 'unverified';
  } else {
    gap = bill.totalPrinted - computedTotal;
    state = Math.abs(gap) <= TOLERANCE ? 'ok' : gap > 0 ? 'missing' : 'extra';
  }

  // When there's a gap, point at flagged lines first, else the lines closest to the gap.
  let suggested: string[] = [];
  if (state === 'missing' || state === 'extra') {
    suggested = active.filter((i) => flags[i.id]).map((i) => i.id);
    if (suggested.length === 0) {
      const target = Math.abs(subtotalGap ?? gap);
      suggested = [...active]
        .filter((i) => i.amount !== null)
        .sort((a, b) => Math.abs((a.amount as number) - target) - Math.abs((b.amount as number) - target))
        .slice(0, 3)
        .map((i) => i.id);
    }
  }

  return { state, itemsSum, chargesSum, computedTotal, gap, subtotalGap, flags, suggested, showKind, mode, analysis };
}
