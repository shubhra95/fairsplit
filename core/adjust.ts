// Editing the totals in the final summary (PRD: final amount block). A typed total becomes one visible
// adjustment line, so the lists above always add up to what the payer typed.
import type { BillDraft, Charge, Item } from './types';
import { newId } from './normalize';

export const ITEMS_ADJ = 'Adjustment to items';
export const CHARGES_ADJ = 'Adjustment to taxes and charges';

export const isItemsAdj = (i: Item) => i.source === 'user' && i.printedName === ITEMS_ADJ;
export const isChargesAdj = (c: Charge) => c.source === 'user' && c.label === CHARGES_ADJ;

/** Set the items total to `target` by adding or updating one visible adjustment line. */
export function withItemsTotal(d: BillDraft, target: number): BillDraft {
  const others = d.items.filter((i) => !isItemsAdj(i) && !i.isVoid).reduce((s, i) => s + (i.amount ?? 0), 0);
  const diff = target - others;
  const rest = d.items.filter((i) => !isItemsAdj(i));
  if (diff === 0) return { ...d, items: rest };
  const old = d.items.find(isItemsAdj);
  const adj: Item = {
    id: old?.id ?? newId('i'), printedName: ITEMS_ADJ, readableName: null, qty: 1, unitPrice: null, amount: diff,
    kind: 'food', confidence: 'high', isVoid: false, source: 'user', edited: true, kindBy: 'ai',
  };
  return { ...d, items: [...rest, adj] };
}

/** Set the taxes-and-charges total to `target` by adding or updating one visible adjustment line. */
export function withChargesTotal(d: BillDraft, target: number): BillDraft {
  const others = d.charges.filter((c) => !isChargesAdj(c)).reduce((s, c) => s + (c.amount ?? 0), 0);
  const diff = target - others;
  const rest = d.charges.filter((c) => !isChargesAdj(c));
  if (diff === 0) return { ...d, charges: rest };
  const old = d.charges.find(isChargesAdj);
  const adj: Charge = { id: old?.id ?? newId('c'), label: CHARGES_ADJ, type: 'other', amount: diff, confidence: 'high', source: 'user', edited: true };
  return { ...d, charges: [...rest, adj] };
}

