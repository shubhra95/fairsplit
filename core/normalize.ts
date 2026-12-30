// Turn a raw AI reading into a clean BillDraft. Every rule here is from the PRD (S5, S6, S10–S13).
import { CHARGE_TYPES, type BillDraft, type Charge, type ChargeType, type Item, type ItemKind } from './types';
import { toPaise, toQty } from './money';
import { analyze, printedRate } from './analyze';
import { looksLikeTax } from './taxname';

export interface RawExtraction {
  is_bill?: unknown;
  reason?: unknown;
  restaurant?: unknown;
  bill_date?: unknown;
  items?: unknown;
  charges?: unknown;
  subtotal?: unknown;
  total?: unknown;
}

export type NormalizeResult =
  | { ok: true; bill: BillDraft; dropped: string[] }
  | { ok: false; reason: string };

export const LIMITS = { items: 200, charges: 30, name: 120 };

const SUMMARY_NAME = /^\s*(sub\s*-?\s*total|total|grand\s*total|net\s*(amount|payable|total)?|amount\s*payable|bill\s*total)\b/i;
// Billing-software footer lines that are not items: "Food 0", "Soft Drinks 0", "Total Items: 60", "HSN/SAC", KOT numbers.
const FOOTER_NAME = /^\s*(total\s*items?|items?\s*count|hsn|sac|kot|food|soft\s*drinks?|liquor|beverages?|bar)\s*[:/\-]?\s*(sac)?\s*[:\-]?\s*\d*\s*$/i;

let counter = 0;
export function newId(prefix: string): string {
  counter = (counter + 1) % 1e6;
  return `${prefix}${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function str(v: unknown, max = LIMITS.name): string | null {
  if (typeof v !== 'string') return null;
  const s = v.replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, max) : null;
}

function kindOf(v: unknown): ItemKind {
  return v === 'food' || v === 'alcohol' ? v : 'unclear';
}

export function chargeTypeOf(v: unknown, label: string): ChargeType {
  if (typeof v === 'string' && (CHARGE_TYPES as string[]).includes(v)) return v as ChargeType;
  const l = label.toLowerCase();
  if (l.includes('cgst')) return 'cgst';
  if (l.includes('sgst') || l.includes('utgst')) return 'sgst';
  if (l.includes('gst')) return 'gst';
  if (l.includes('vat') || l.includes('liquor')) return 'vat';
  if (l.includes('service')) return 'service_charge';
  if (l.includes('pack')) return 'packaging';
  if (l.includes('cover')) return 'cover';
  if (l.includes('disc') || l.includes('off')) return 'discount';
  if (l.includes('round')) return 'round_off';
  if (l.includes('cess')) return 'cess';
  return 'other';
}

function isoDate(v: unknown): string | null {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
}

export function normalizeExtraction(raw: RawExtraction): NormalizeResult {
  if (!raw || typeof raw !== 'object') return { ok: false, reason: 'The reading came back empty.' };
  if (raw.is_bill === false) {
    return { ok: false, reason: str(raw.reason, 200) ?? "This doesn't look like an itemised bill." };
  }

  const subtotalPrinted = toPaise(raw.subtotal);
  const totalPrinted = toPaise(raw.total);
  const dropped: string[] = [];

  const rawItems = Array.isArray(raw.items) ? raw.items.slice(0, LIMITS.items) : [];
  let items: Item[] = [];
  for (const r of rawItems as Record<string, unknown>[]) {
    if (!r || typeof r !== 'object') continue;
    const printedName = str(r.printed_name) ?? str(r.name) ?? 'Item';
    const amount = toPaise(r.amount);
    // S11: summary lines that slipped into the items list, caught by name.
    if (SUMMARY_NAME.test(printedName) || (FOOTER_NAME.test(printedName) && !amount)) {
      dropped.push(printedName);
      continue;
    }
    const readable = str(r.readable_name);
    items.push({
      id: newId('i'),
      printedName,
      readableName: readable && readable.toLowerCase() !== printedName.toLowerCase() ? readable : null,
      qty: toQty(r.qty),
      unitPrice: toPaise(r.unit_price),
      amount,
      kind: kindOf(r.kind),
      confidence: r.confidence === 'low' ? 'low' : 'high',
      isVoid: r.is_void === true,
      source: 'ai',
      edited: false,
      kindBy: 'ai',
      lineTax: toPaise(r.line_tax),
      lineTaxRate: typeof r.line_tax_rate === 'number' && r.line_tax_rate > 0 && r.line_tax_rate < 100 ? r.line_tax_rate : null,
    });
  }

  // S11, second pass: a line equal to the printed subtotal or total AND to the sum of all
  // other lines is a summary line under a menu-like name. A single-item bill is left alone.
  items = items.filter((it) => {
    if (it.amount === null || it.isVoid) return true;
    if (it.amount !== subtotalPrinted && it.amount !== totalPrinted) return true;
    const others = items.filter((o) => o !== it && !o.isVoid);
    const othersSum = others.reduce((s, o) => s + (o.amount ?? 0), 0);
    if (others.length >= 2 && othersSum === it.amount) {
      dropped.push(it.printedName);
      return false;
    }
    return true;
  });

  if (items.length === 0) {
    return { ok: false, reason: 'No items found. This receipt may only show a total.' };
  }

  const rawCharges = Array.isArray(raw.charges) ? raw.charges.slice(0, LIMITS.charges) : [];
  const charges: Charge[] = [];
  for (const r of rawCharges as Record<string, unknown>[]) {
    if (!r || typeof r !== 'object') continue;
    const label = str(r.label) ?? 'Charge';
    const type = chargeTypeOf(r.type, label);
    let amount = toPaise(r.amount);
    // Discounts are always negative, whatever sign the AI gave.
    if (amount !== null && type === 'discount') amount = -Math.abs(amount);
    charges.push({
      id: newId('c'),
      label,
      type,
      amount,
      confidence: r.confidence === 'low' ? 'low' : 'high',
      source: 'ai',
      edited: false,
    });
  }

  const bill = moveTaxLines({
    restaurant: str(raw.restaurant),
    billDate: isoDate(raw.bill_date),
    items,
    charges,
    subtotalPrinted,
    totalPrinted,
  });
  return {
    ok: true,
    dropped,
    bill,
  };
}

/** Validate a draft sent by the browser before saving. Returns an error message or null. */
export function validateDraft(d: BillDraft): string | null {
  if (!d || !Array.isArray(d.items) || !Array.isArray(d.charges)) return 'Malformed bill.';
  if (d.items.length > LIMITS.items) return `At most ${LIMITS.items} items.`;
  if (d.charges.length > LIMITS.charges) return `At most ${LIMITS.charges} charges.`;
  const isInt = (n: unknown) => n === null || (typeof n === 'number' && Number.isInteger(n) && Math.abs(n) < 1e10);
  for (const i of d.items) {
    if (typeof i.printedName !== 'string' || i.printedName.length > LIMITS.name) return 'Item name too long.';
    if (!isInt(i.amount) || !isInt(i.unitPrice)) return 'Invalid amount.';
    if (typeof i.qty !== 'number' || !(i.qty > 0) || i.qty > 1000) return 'Invalid quantity.';
    if (!['food', 'alcohol', 'unclear'].includes(i.kind)) return 'Invalid item type.';
    if (i.kindBy !== undefined && i.kindBy !== 'ai' && i.kindBy !== 'user') return 'Invalid item type source.';
    if (i.lineTax !== undefined && !isInt(i.lineTax)) return 'Invalid line tax.';
    if (i.lineTaxRate !== undefined && i.lineTaxRate !== null && !(typeof i.lineTaxRate === 'number' && i.lineTaxRate > 0 && i.lineTaxRate < 100)) return 'Invalid line tax rate.';
  }
  for (const c of d.charges) {
    if (typeof c.label !== 'string' || c.label.length > LIMITS.name) return 'Charge label too long.';
    if (!isInt(c.amount)) return 'Invalid amount.';
    if (!(CHARGE_TYPES as string[]).includes(c.type)) return 'Invalid charge type.';
  }
  if (!isInt(d.subtotalPrinted) || !isInt(d.totalPrinted)) return 'Invalid total.';
  return null;
}

/**
 * A tax line the AI put among the dishes ("CGST 2.5%") moves to the taxes, but only when the arithmetic confirms
 * it: a tax that fits a group of dishes at its rate, or a service charge at its printed % of the items. Otherwise
 * it stays a dish and the review screen marks it "looks like a tax".
 */
export function moveTaxLines(bill: BillDraft): BillDraft {
  let b = bill;
  for (const it of bill.items) {
    if (it.isVoid || it.amount === null || !looksLikeTax(it.printedName)) continue;
    const type = chargeTypeOf(undefined, it.printedName);
    const charge: Charge = { id: newId('c'), label: it.printedName, type, amount: it.amount, confidence: it.confidence, source: 'ai', edited: false };
    const trial: BillDraft = { ...b, items: b.items.filter((x) => x.id !== it.id), charges: [...b.charges, charge] };
    let ok = false;
    if (type === 'service_charge') {
      const r = printedRate(it.printedName);
      const base = trial.items.filter((x) => !x.isVoid).reduce((s, x) => s + (x.amount ?? 0), 0);
      ok = r !== null && Math.abs(it.amount - (r / 100) * base) <= 100;
    } else if (type !== 'other') {
      ok = analyze(trial).charges[charge.id]?.how === 'math';
    }
    if (ok) b = trial;
  }
  return b;
}