// Reconciliation: does what we read add up to what the bill printed?
// The same function runs live in the browser and at confirm time on the server.
import type { BillDraft, FlagReason, Item, LineNote, Reconciliation } from './types';
import { analyze, printedRate } from './analyze';

/** ₹1 tolerance for unprinted rounding. */
export const TOLERANCE = 100;
/** qty × unit price may differ from the amount by up to ₹0.50 before we flag it. */
export const MATH_TOLERANCE = 50;
/** A line's printed tax must explain its gap to within 2 paise (PRD rule T20). */
export const LINE_TAX_TOLERANCE = 2;

const GST_TYPES = new Set(['gst', 'cgst', 'sgst']);

/**
 * Lines whose amount = qty × rate + that line's own tax (tax-inclusive line amounts, as on
 * quick-service bills). Only the bill's own numbers count, to the paisa, and the whole bill must agree.
 * Returns the explained lines, or the reason they can't be accepted.
 */
function explainLineTax(bill: BillDraft, active: Item[]): { notes: Record<string, LineNote>; twice: boolean } {
  const notes: Record<string, LineNote> = {};
  const gaps = active.filter((i) => i.amount !== null && i.unitPrice !== null
    && Math.abs(i.qty * i.unitPrice - i.amount) > MATH_TOLERANCE);
  if (!gaps.length) return { notes, twice: false };

  const base = (i: Item) => Math.round(i.qty * (i.unitPrice as number));
  const candidates: Record<string, LineNote> = {};

  // 1. The tax printed against the line itself.
  for (const i of gaps) {
    if (i.lineTax === null || i.lineTax === undefined) continue;
    const b = base(i);
    if (Math.abs(b + i.lineTax - (i.amount as number)) > LINE_TAX_TOLERANCE) continue;
    // If a rate is printed too, it must agree with the tax amount.
    if (i.lineTaxRate && Math.abs(i.lineTax - (b * i.lineTaxRate) / 100) > LINE_TAX_TOLERANCE) continue;
    candidates[i.id] = { base: b, tax: i.lineTax, rate: i.lineTaxRate ?? null, how: 'printed' };
  }

  // 2. A rate printed on the bill that explains every remaining gap the same way.
  // Lines with their own printed tax or rate that didn't fit are not rescued by a bill-wide rate.
  const rest = gaps.filter((i) => !candidates[i.id] && (i.lineTax ?? null) === null && !i.lineTaxRate);
  if (rest.length) {
    const rates = new Set<number>();
    for (const i of active) if (i.lineTaxRate) rates.add(i.lineTaxRate);
    const gst = bill.charges.filter((c) => GST_TYPES.has(c.type)).map((c) => printedRate(c.label)).filter((r): r is number => r !== null);
    if (gst.length) {
      // CGST 2.5 + SGST 2.5 = 5% on the line.
      const halves = bill.charges.some((c) => c.type === 'cgst') && bill.charges.some((c) => c.type === 'sgst');
      rates.add(halves ? Math.max(...gst) * 2 : Math.max(...gst));
    }
    for (const r of rates) {
      const fits = rest.map((i) => {
        const b = base(i);
        const tax = (i.amount as number) - b;
        return Math.abs(tax - (b * r) / 100) <= LINE_TAX_TOLERANCE ? { i, b, tax } : null;
      });
      if (fits.every(Boolean)) {
        for (const f of fits) candidates[f!.i.id] = { base: f!.b, tax: f!.tax, rate: r, how: 'pattern' };
        break;
      }
    }
  }
  if (!Object.keys(candidates).length) return { notes, twice: false };

  // 3. The whole bill must agree: pre-tax amounts match the printed subtotal, or line taxes match the tax lines.
  const preTax = active.reduce((s, i) => s + (candidates[i.id] ? candidates[i.id].base : (i.amount ?? 0)), 0);
  const lineTaxSum = Object.values(candidates).reduce((s, n) => s + n.tax, 0);
  const gstSum = bill.charges.filter((c) => GST_TYPES.has(c.type)).reduce((s, c) => s + (c.amount ?? 0), 0);
  const subtotalAgrees = bill.subtotalPrinted !== null && Math.abs(bill.subtotalPrinted - preTax) <= TOLERANCE;
  const taxAgrees = gstSum !== 0 && Math.abs(gstSum - lineTaxSum) <= TOLERANCE;
  const everyPrinted = Object.values(candidates).every((n) => n.how === 'printed');
  const noCrossCheck = bill.subtotalPrinted === null && gstSum === 0;
  if (!(subtotalAgrees || taxAgrees || (noCrossCheck && everyPrinted))) return { notes, twice: false };

  // 4. Tax already inside the line amounts, but the total adds the tax lines again: counted twice.
  const items = active.reduce((s, i) => s + (i.amount ?? 0), 0);
  const charges = bill.charges.reduce((s, c) => s + (c.amount ?? 0), 0);
  const total = bill.totalPrinted;
  if (total !== null && gstSum > TOLERANCE && Math.abs(total - (items + charges)) <= TOLERANCE
      && Math.abs(total - items) > TOLERANCE) {
    return { notes, twice: true };
  }
  return { notes: candidates, twice: false };
}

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
  const { notes: lineNotes, twice } = explainLineTax(bill, active);

  const flags: Record<string, FlagReason[]> = {};
  for (const item of active) {
    const reasons: FlagReason[] = [];
    if (!item.edited && item.confidence === 'low') reasons.push('low_confidence');
    if (item.amount === null) {
      reasons.push('missing_amount');
    } else if (item.unitPrice !== null && Math.abs(item.qty * item.unitPrice - item.amount) > MATH_TOLERANCE && !lineNotes[item.id]) {
      reasons.push(twice ? 'tax_twice' : 'math_mismatch');
    }
    if (showKind && unresolved.has(item.id)) reasons.push('kind_unclear');
    if (reasons.length) flags[item.id] = reasons;
  }

  // The printed subtotal is compared with the pre-tax amounts when line amounts include their tax.
  const preTaxSum = active.reduce((s, i) => s + (lineNotes[i.id] ? lineNotes[i.id].base : (i.amount ?? 0)), 0);
  let subtotalGap: number | null = null;
  if (bill.subtotalPrinted !== null && Math.abs(bill.subtotalPrinted - itemsSum) > TOLERANCE
      && Math.abs(bill.subtotalPrinted - preTaxSum) > TOLERANCE) {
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

  return { state, itemsSum, chargesSum, computedTotal, gap, subtotalGap, flags, suggested, showKind, lineNotes, mode, analysis };
}

/**
 * The amount that will be split. When our calculation matches the bill (within ₹1), it's the bill's
 * amount and the rounding is shared; otherwise it's our calculation, and the mismatch is shown.
 */
export function finalAmount(r: Reconciliation, billAmount: number | null): { amount: number; basis: 'bill' | 'ours'; rounding: number } {
  if (billAmount !== null && r.state === 'ok') return { amount: billAmount, basis: 'bill', rounding: billAmount - r.computedTotal };
  return { amount: r.computedTotal, basis: 'ours', rounding: 0 };
}
