// Reconciliation: does what we read add up to what the bill printed?
// The same function runs live in the browser and at confirm time on the server.
import type { BillDraft, FlagReason, Item, LineNote, Reconciliation } from './types';
import { looksLikeTax } from './taxname';
export { looksLikeTax } from './taxname';

// Digit pairs a reader typically confuses on thermal paper.
const LOOKALIKE = new Set(['08', '06', '09', '17', '14', '27', '23', '38', '35', '49', '56', '58', '68'].flatMap((p) => [p, p[1] + p[0]]));

/** Two whole-paise amounts that differ in exactly one digit: 0 if not, 1 if any digit, 2 if a lookalike pair. */
function digitApart(a: number, b: number): number {
  const x = String(Math.abs(a)), y = String(Math.abs(b));
  if (x.length !== y.length || a === b) return 0;
  let d = 0, pair = '';
  for (let k = 0; k < x.length; k++) if (x[k] !== y[k]) { d++; pair = x[k] + y[k]; }
  return d !== 1 ? 0 : LOOKALIKE.has(pair) ? 2 : 1;
}
const oneDigitApart = (a: number, b: number) => digitApart(a, b) > 0;

/**
 * When the bill is off by `err` (lines too high by err; negative = too low), which lines could explain it?
 * A line that IS the gap (made up or read twice), one whose amount fixed by the gap is one digit away, a lost
 * decimal point, a quantity or rate misread with the amount read to match. Tax lines that no longer match
 * their dishes point at that group. Highest score first; only lines with real evidence.
 */
function suspects(active: Item[], err: number, groupHit: Set<string>): string[] {
  const scored = active.filter((i) => i.amount !== null).map((i) => {
    const a = i.amount as number;
    const orig = a - err;
    let s = 0;
    if (err > 0 && Math.abs(a - err) <= TOLERANCE) s += 3;
    if (orig > 0) s += [0, 3, 4][digitApart(a, orig)];
    if (orig > 0 && (a === orig * 10 || orig === a * 10)) s += 3;
    if (orig > 0 && i.unitPrice) {
      const q = orig / i.unitPrice;
      if (Number.isInteger(q) && q >= 1 && q <= 99 && q !== i.qty) s += 2;
      // A rate misread only adds evidence when the quantity is more than 1 (else it is the amount check again).
      if (i.qty > 1 && Number.isInteger(orig / i.qty)) s += [0, 2, 3][digitApart(i.unitPrice, orig / i.qty)];
    }
    if (s > 0 && groupHit.has(i.id)) s += 1;
    return { id: i.id, s };
  }).filter((x) => x.s >= 2);
  if (!scored.length) return [];
  const best = Math.max(...scored.map((x) => x.s));
  return scored.filter((x) => x.s === best).map((x) => x.id);
}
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

const factorOf = (bill: BillDraft, items: number) => {
  const disc = bill.charges.filter((x) => x.type === 'discount').reduce((s, x) => s + (x.amount ?? 0), 0);
  return items > 0 ? (items + disc) / items : 1;
};

/**
 * Is this tax line off by more than rounding? Restaurants round per line or on a slightly different base, so a
 * few paise (V&RO's GST is 5 paise off a clean 2.5%) is normal. It counts as off only when the dishes it implies
 * differ from every plausible base by more than ₹5 and 0.5%.
 */
function taxOff(bill: BillDraft, active: Item[], analysis: Reconciliation['analysis'], cid: string): number | null {
  const c = bill.charges.find((x) => x.id === cid);
  const rate = c ? analysis.charges[cid]?.rate : null;
  if (!c || !rate || !c.amount) return null;
  const sumOf = (g: 'food' | 'alcohol' | 'all') => active.filter((i) => g === 'all' || analysis.kinds[i.id] === g).reduce((s, i) => s + (i.amount ?? 0), 0);
  const items = sumOf('all');
  const sc = bill.charges.filter((x) => x.type === 'service_charge').reduce((s, x) => s + (x.amount ?? 0), 0);
  const disc = bill.charges.filter((x) => x.type === 'discount').reduce((s, x) => s + (x.amount ?? 0), 0);
  const factor = items > 0 ? (items + disc) / items : 1;
  const implied = c.amount / (rate / 100);
  const bases = (['food', 'alcohol', 'all'] as const).flatMap((g) => {
    const b = sumOf(g);
    return [b, b * factor, b + sc, (b + sc) * factor];
  }).filter((b) => b > 0);
  if (!bases.length) return null;
  const nearest = bases.reduce((best, b) => (Math.abs(b - implied) < Math.abs(best - implied) ? b : best));
  // How far the dishes are from what the tax implies (positive: dishes read too high).
  return Math.abs(nearest - implied) > Math.max(500, 0.005 * nearest) ? nearest / factorOf(bill, items) - implied / factorOf(bill, items) : null;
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
    if (looksLikeTax(item.printedName)) reasons.push('looks_like_tax');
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

  // Tax lines with a printed rate that no grouping of the dishes explains. On a bill that still adds up this is
  // the only sign of two misreads that cancel out, so it's shown; on a bill that doesn't, it helps point.
  // Bills whose prices include the tax (the lines are only a breakdown) never get here: their mode is 'inclusive',
  // or their lines carry the tax themselves.
  const unexplained = (mode === 'added' && Object.keys(lineNotes).length === 0 ? analysis.unexplained : [])
    .filter((cid) => taxOff(bill, active, analysis, cid) !== null);
  const taxNotes = state === 'ok' || state === 'unverified' ? unexplained : [];
  const groupHit = new Set<string>();
  for (const cid of unexplained) {
    const c = bill.charges.find((x) => x.id === cid);
    const g = c?.type === 'vat' ? 'alcohol' : 'food';
    for (const i of active) if (analysis.kinds[i.id] === g) groupHit.add(i.id);
  }

  // When there's a gap, point at flagged lines first, then lines the gap itself explains, else the closest.
  let suggested: string[] = [];
  if (state === 'missing' || state === 'extra') {
    suggested = active.filter((i) => flags[i.id]?.some((r) => r === 'math_mismatch' || r === 'missing_amount' || r === 'tax_twice')).map((i) => i.id);
    if (suggested.length === 0) suggested = suspects(active, -gap, groupHit);
    if (suggested.length === 0) {
      const target = Math.abs(subtotalGap ?? gap);
      suggested = [...active]
        .filter((i) => i.amount !== null)
        .sort((a, b) => Math.abs((a.amount as number) - target) - Math.abs((b.amount as number) - target))
        .slice(0, 3)
        .map((i) => i.id);
    }
  }

  // The bill adds up but a tax line doesn't: its dishes are off by about `off`; point at a line that explains it.
  if (taxNotes.length && suggested.length === 0) {
    const cid = taxNotes[0];
    const off = Math.round(taxOff(bill, active, analysis, cid) ?? 0);
    const g = bill.charges.find((x) => x.id === cid)?.type === 'vat' ? 'alcohol' : 'food';
    const inGroup = active.filter((i) => analysis.kinds[i.id] === g);
    suggested = suspects(inGroup, off, new Set(inGroup.map((i) => i.id))).slice(0, 3);
  }
  return { state, itemsSum, chargesSum, computedTotal, gap, subtotalGap, flags, suggested, showKind, lineNotes, mode, analysis, taxNotes };
}

/**
 * The amount that will be split. When our calculation matches the bill (within ₹1), it's the bill's
 * amount and the rounding is shared; otherwise it's our calculation, and the mismatch is shown.
 */
export function finalAmount(r: Reconciliation, billAmount: number | null): { amount: number; basis: 'bill' | 'ours'; rounding: number } {
  if (billAmount !== null && r.state === 'ok') return { amount: billAmount, basis: 'bill', rounding: billAmount - r.computedTotal };
  return { amount: r.computedTotal, basis: 'ours', rounding: 0 };
}
