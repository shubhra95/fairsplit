// Bill analysis: which items each charge line covers, and whether the bill's prices already
// include its charges. PRD "Tax and charge rules" A–D. Pure, deterministic, runs in browser and server.
//
// The bill is its own answer key: a tax line is a percentage of some group of items, so we work
// backwards from its amount to the group it must cover, and correct food/alcohol tags when the
// arithmetic proves them wrong.
import type { BillDraft, Charge, Item } from './types';
import { looksLikeTax } from './taxname';

export type Group = 'food' | 'alcohol' | 'all';
export type ChargeHow = 'math' | 'label' | 'default' | 'included';
export type KindHow = 'user' | 'math' | 'ai' | 'default';

export interface ChargePart { group: Group; amount: number; label: string }

export interface ChargeAnalysis {
  parts: ChargePart[];   // empty when included in prices
  how: ChargeHow;
  rate: number | null;   // percent, when known
}

export interface Analysis {
  mode: 'added' | 'inclusive';
  kinds: Record<string, 'food' | 'alcohol'>; // effective kind per active item
  kindHow: Record<string, KindHow>;
  moved: string[];        // items the arithmetic moved away from the AI's tag
  unresolved: string[];   // items still "food or alcohol?" when that matters (the AI said "unclear")
  doubtful: string[];     // the taxes say one of these confident tags is wrong but not which: the AI's guess stands, shown for a check
  unexplained: string[];  // tax lines with a printed rate that no grouping of the dishes explains (something is misread)
  charges: Record<string, ChargeAnalysis>;
  kindMatters: boolean;   // does food vs alcohol change anyone's share on this bill?
  kindVerified: boolean;  // every food- or alcohol-only tax line was confirmed by the arithmetic
}

export const TOL = 100; // ₹1, same as reconciliation

const RATES: Record<string, number[]> = {
  gst: [2.5, 5, 9, 18, 6, 12, 14],
  vat: [5, 5.5, 10, 14.5, 20, 25, 12.5, 6, 15, 22, 14, 4],
  cessOnTax: [20, 10, 1, 2, 5, 25],
};

const TAX_TYPES = new Set(['gst', 'cgst', 'sgst', 'vat', 'cess']);

export function printedRate(label: string): number | null {
  // "CGST @ 2.5%", "VAT 5.5%", or a bare rate right after a tax name: "SGST 2.5", "GST5 5".
  const m = label.match(/(\d{1,2}(?:\.\d{1,2})?)\s*%/)
    ?? label.match(/\b(?:[cs]gst|utgst|igst|gst|vat|cess)\s*@?\s*(\d{1,2}(?:\.\d{1,2})?)\s*$/i);
  if (!m) return null;
  const r = Number(m[1]);
  return r > 0 && r < 100 ? r : null;
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/** Effective printed charges sum, and whether the bill looks tax-inclusive. */
export function detectMode(bill: BillDraft, itemsSum: number, chargesSum: number): 'added' | 'inclusive' {
  if (bill.totalPrinted === null) return 'added';
  const addedGap = Math.abs(bill.totalPrinted - (itemsSum + chargesSum));
  if (addedGap <= TOL) return 'added';
  const nonRounding = bill.charges.filter((c) => c.type !== 'round_off' && c.type !== 'discount' && (c.amount ?? 0) !== 0);
  const real = sum(nonRounding.map((c) => Math.abs(c.amount ?? 0)));
  if (real > TOL && Math.abs(bill.totalPrinted - itemsSum) <= TOL) return 'inclusive';
  return 'added';
}

interface Ctx {
  items: Item[];                       // active items with an amount
  member: Map<string, 'food' | 'alcohol' | null>; // null = unclear
  fixed: Set<string>;                  // decided by the user or by an earlier line
  how: Map<string, KindHow>;
  sc: number;                          // service charge total
  factor: number;                      // (items + discounts) / items
}

const groupSum = (ctx: Ctx, g: 'food' | 'alcohol') =>
  sum(ctx.items.filter((i) => ctx.member.get(i.id) === g).map((i) => i.amount as number));

interface Tie { tie: string[] } // items the arithmetic says could be on either side

interface Fit {
  group: Group;
  rate: number;
  withSc: boolean;
  flips: Map<string, 'food' | 'alcohol'>; // item -> new kind
  cost: number;
  base: number;
}

/** Variants of the base a tax line may have been computed on. */
function variants(ctx: Ctx): { withSc: boolean; factor: number }[] {
  const v = [{ withSc: false, factor: 1 }];
  if (ctx.sc !== 0) v.push({ withSc: true, factor: 1 });
  if (ctx.factor !== 1) {
    v.push({ withSc: false, factor: ctx.factor });
    if (ctx.sc !== 0) v.push({ withSc: true, factor: ctx.factor });
  }
  return v;
}

const matches = (amount: number, rate: number, base: number) =>
  Math.abs(amount - (rate / 100) * base) <= 2 + rate; // printed to the paisa; base may be off by ~₹1

/**
 * Find which items the line covers. Tries the tags as they are first, then lets unclear items
 * fall either way, then flips up to two tagged items. Returns the cheapest unique fit, or
 * 'tie' when two different fits are equally good, or null.
 */
function fitLine(ctx: Ctx, amount: number, rates: number[], groups: Group[], allowFlips: boolean): Fit | Tie | null {
  const flexible = ctx.items.filter((i) => !ctx.fixed.has(i.id));
  const unclear = flexible.filter((i) => ctx.member.get(i.id) === null);
  const tagged = flexible.filter((i) => ctx.member.get(i.id) !== null);
  if (unclear.length > 8) return null;

  const all = sum(ctx.items.map((i) => i.amount as number));
  const fits: Fit[] = [];

  for (const g of groups) {
    for (const rate of rates) {
      for (const v of variants(ctx)) {
        const baseOf = (s: number) => (s + (v.withSc ? ctx.sc : 0)) * v.factor;
        if (g === 'all') {
          if (matches(amount, rate, baseOf(all))) fits.push({ group: g, rate, withSc: v.withSc, flips: new Map(), cost: 0, base: baseOf(all) });
          continue;
        }
        const other = g === 'food' ? 'alcohol' : 'food';
        const fixedIn = sum(ctx.items.filter((i) => ctx.fixed.has(i.id) && ctx.member.get(i.id) === g).map((i) => i.amount as number));
        const taggedIn = tagged.filter((i) => ctx.member.get(i.id) === g);
        const start = fixedIn + sum(taggedIn.map((i) => i.amount as number));
        const maxFlips = allowFlips ? 2 : 0;
        // Enumerate unclear assignments (in g or not), then flips of tagged items.
        for (let mask = 0; mask < 1 << unclear.length; mask++) {
          let s = start;
          const flips = new Map<string, 'food' | 'alcohol'>();
          unclear.forEach((u, k) => {
            const inG = (mask >> k) & 1;
            if (inG) s += u.amount as number;
            flips.set(u.id, inG ? g : other);
          });
          const tryFlips = (from: number, picked: Item[], cur: number) => {
            if (matches(amount, rate, baseOf(cur))) {
              const f = new Map(flips);
              picked.forEach((p) => f.set(p.id, ctx.member.get(p.id) === g ? other : g));
              fits.push({ group: g, rate, withSc: v.withSc, flips: f, cost: picked.length, base: baseOf(cur) });
            }
            if (picked.length >= maxFlips) return;
            for (let j = from; j < tagged.length; j++) {
              const t = tagged[j];
              const delta = ctx.member.get(t.id) === g ? -(t.amount as number) : (t.amount as number);
              tryFlips(j + 1, [...picked, t], cur + delta);
            }
          };
          tryFlips(0, [], s);
        }
      }
    }
  }
  if (!fits.length) return null;
  // Fewest re-tagged items wins; at equal cost, the earlier group in the list (GST on food before GST on
  // everything). A GST line printed on the whole bill must not "prove" that a beer is food (PRD T8).
  const best = Math.min(...fits.map((f) => f.cost));
  const firstGroup = groups.find((g) => fits.some((f) => f.cost === best && f.group === g));
  const top = fits.filter((f) => f.cost === best && f.group === firstGroup);
  // Different item sets at the same cost: the arithmetic can't choose (e.g. two ₹300 items).
  // Compare the resulting sides, not only what moved into the group: moving either of two ₹420 dishes out of
  // "food" are different answers too.
  const key = (f: Fit) => [...f.flips.entries()].map(([id, k]) => `${id}:${k}`).sort().join(',');
  const distinct = new Set(top.map(key));
  if (distinct.size > 1) return { tie: [...new Set(top.flatMap((f) => [...f.flips.keys()]))] };
  // Same items, several rates or bases fit within tolerance (e.g. 20% on drinks vs 14.5% on drinks + service
  // charge): take the one the printed amount matches most closely.
  const err = (f: Fit) => Math.abs(amount - (f.rate / 100) * f.base);
  // Equally close: the plainer reading wins (tax on the items alone, not on items + service charge).
  const rank = (f: Fit) => err(f) + (f.withSc ? 0.5 : 0);
  return top.reduce((a, b) => (rank(b) < rank(a) ? b : a));
}

function splitWithSc(amount: number, base: number, sc: number, group: Group, label: string): ChargePart[] {
  // GST on (items + service charge): the part on the service charge is shared like the service charge.
  if (sc === 0 || base <= 0) return [{ group, amount, label }];
  const scPart = Math.round((amount * sc) / base);
  return [
    { group, amount: amount - scPart, label },
    { group: 'all', amount: scPart, label: `${label} (on service charge)` },
  ];
}

export function analyze(bill: BillDraft): Analysis {
  const active = bill.items.filter((i) => !i.isVoid);
  const itemsSum = sum(active.map((i) => i.amount ?? 0));
  const chargesSum = sum(bill.charges.map((c) => c.amount ?? 0));
  const mode = detectMode(bill, itemsSum, chargesSum);

  const kinds: Record<string, 'food' | 'alcohol'> = {};
  const kindHow: Record<string, KindHow> = {};
  const charges: Record<string, ChargeAnalysis> = {};

  const ctx: Ctx = {
    items: active.filter((i) => i.amount !== null),
    member: new Map(),
    fixed: new Set(),
    how: new Map(),
    sc: sum(bill.charges.filter((c) => c.type === 'service_charge').map((c) => c.amount ?? 0)),
    factor: 1,
  };
  const discounts = sum(bill.charges.filter((c) => c.type === 'discount').map((c) => c.amount ?? 0));
  if (itemsSum > 0 && discounts !== 0) ctx.factor = (itemsSum + discounts) / itemsSum;

  for (const i of active) {
    // A line named like a tax ("CGST 2.5%") is never re-tagged to make the taxes fit: it is marked instead.
    const userSet = (i.kindBy === 'user' && i.kind !== 'unclear') || looksLikeTax(i.printedName);
    ctx.member.set(i.id, i.kind === 'unclear' ? null : i.kind);
    if (userSet) ctx.fixed.add(i.id);
    ctx.how.set(i.id, userSet ? 'user' : i.kind === 'unclear' ? 'default' : 'ai');
  }

  if (mode === 'inclusive') {
    for (const c of bill.charges) charges[c.id] = { parts: [], how: 'included', rate: printedRate(c.label) };
    for (const i of active) { kinds[i.id] = (ctx.member.get(i.id) ?? 'food'); kindHow[i.id] = ctx.how.get(i.id)!; }
    return { mode, kinds, kindHow, moved: [], unresolved: [], doubtful: [], unexplained: [], charges, kindMatters: false, kindVerified: false };
  }

  const amountOf = (c: Charge) => c.amount ?? 0;
  const ambiguous = new Set<string>();
  const unexplained: string[] = [];
  const resolvedGroup = new Map<string, Group>();

  // Tax lines with a printed rate first, then without; cess last (it may be a tax on a tax).
  const taxLines = bill.charges.filter((c) => TAX_TYPES.has(c.type) && amountOf(c) > 0);
  const order = [
    ...taxLines.filter((c) => c.type !== 'cess' && printedRate(c.label) !== null),
    ...taxLines.filter((c) => c.type !== 'cess' && printedRate(c.label) === null),
    ...taxLines.filter((c) => c.type === 'cess'),
  ];

  for (const c of order) {
    const amount = amountOf(c);
    const pr = printedRate(c.label);
    const isVat = c.type === 'vat';
    const label = c.label || c.type.toUpperCase();

    if (c.type === 'cess') {
      // A cess is usually a percentage of another tax line (e.g. cow cess = 20% of the liquor VAT).
      // Its parent is printed to the paisa, so take the closest match (CGST can come within tolerance by chance).
      let parent: Charge | null = null;
      let bestErr = Infinity;
      // A cess named for liquor (cow cess, excise, bar) sits on the VAT whenever the VAT fits.
      const liquor = /liquor|cow|bar|vat|excise/i.test(c.label);
      const vatFits = taxLines.some((t) => t.type === 'vat' && (pr !== null ? [pr] : RATES.cessOnTax).some((r) => matches(amount, r, amountOf(t))));
      for (const t of taxLines) {
        if (t.id === c.id || t.type === 'cess') continue;
        if (liquor && vatFits && t.type !== 'vat') continue;
        const rs = pr !== null ? [pr] : RATES.cessOnTax;
        for (const r of rs) {
          const e = Math.abs(amount - (r / 100) * amountOf(t));
          if (matches(amount, r, amountOf(t)) && (e < bestErr || (e === bestErr && t.type === 'vat'))) { parent = t; bestErr = e; }
        }
      }
      if (parent && charges[parent.id]) {
        const p = charges[parent.id];
        const main = p.parts[0]?.group ?? 'all';
        charges[c.id] = { parts: [{ group: main, amount, label }], how: p.how === 'math' ? 'math' : 'label', rate: pr };
      } else if (/liquor|cow|bar|vat|excise/i.test(c.label)) {
        charges[c.id] = { parts: [{ group: 'alcohol', amount, label }], how: 'label', rate: pr };
      } else {
        charges[c.id] = { parts: [{ group: 'all', amount, label }], how: 'default', rate: pr };
      }
      continue;
    }

    const groups: Group[] = isVat ? ['alcohol', 'food', 'all'] : ['food', 'all'];
    const rates = pr !== null ? [pr] : isVat ? RATES.vat : RATES.gst;
    // With a printed rate we may flip tags; without one, only accept a clean fit.
    let fit = fitLine(ctx, amount, rates, groups, pr !== null);
    if (fit === null && pr === null) fit = fitLine(ctx, amount, rates, groups, false);
    let tied = false;
    if (fit && 'tie' in fit) {
      // The arithmetic proves a tag is wrong but can't say which: keep the AI's confident guess, mark them for a check.
      for (const id of fit.tie) if (!ctx.fixed.has(id)) ambiguous.add(id);
      fit = null;
      tied = true;
    }
    if (!fit && !tied && pr !== null) unexplained.push(c.id);

    if (fit) {
      for (const [id, k] of fit.flips) ctx.member.set(id, k);
      if (fit.group !== 'all') {
        // The arithmetic decided every flexible item's side for this line.
        for (const i of ctx.items) {
          if (ctx.fixed.has(i.id)) continue;
          if (ctx.member.get(i.id) === null) ctx.member.set(i.id, fit.group === 'food' ? 'alcohol' : 'food');
          ctx.fixed.add(i.id);
          ctx.how.set(i.id, 'math');
        }
      }
      let parts: ChargePart[] = [{ group: fit.group, amount, label }];
      if (fit.withSc) {
        // Split by the actual base: the group's items plus the service charge.
        const gs = fit.group === 'all' ? sum(ctx.items.map((i) => i.amount as number)) : groupSum(ctx, fit.group);
        parts = splitWithSc(amount, gs + ctx.sc, ctx.sc, fit.group, label);
      }
      charges[c.id] = { parts, how: 'math', rate: fit.rate };
      resolvedGroup.set(c.id, fit.group);
    } else {
      const g: Group = isVat ? 'alcohol' : 'food';
      charges[c.id] = { parts: [{ group: g, amount, label }], how: 'label', rate: pr };
    }
  }

  // Everything else is shared across the whole bill.
  for (const c of bill.charges) {
    if (charges[c.id]) continue;
    charges[c.id] = { parts: [{ group: 'all', amount: amountOf(c), label: c.label || c.type }], how: 'default', rate: printedRate(c.label) };
  }

  const moved: string[] = [];
  const unresolved: string[] = [];
  const doubtful: string[] = [];
  for (const i of active) {
    const m = i.amount === null ? (i.kind === 'unclear' ? null : i.kind) : ctx.member.get(i.id) ?? null;
    kinds[i.id] = m ?? 'food';
    kindHow[i.id] = ctx.how.get(i.id) ?? 'default';
    if (kindHow[i.id] === 'math' && i.kind !== 'unclear' && m !== i.kind) moved.push(i.id);
    if (m === null) unresolved.push(i.id);
    else if (ambiguous.has(i.id) && kindHow[i.id] !== 'math' && kindHow[i.id] !== 'user') doubtful.push(i.id);
  }

  const partGroups = Object.values(charges).flatMap((a) => a.parts.map((p) => p.group));
  const hasSideTax = partGroups.some((g) => g !== 'all');
  const anyAlcohol = active.some((i) => kinds[i.id] === 'alcohol');
  const anyFood = active.some((i) => kinds[i.id] === 'food');
  const alcoholTax = partGroups.includes('alcohol');
  const kindMatters = hasSideTax && ((anyAlcohol && anyFood) || unresolved.length > 0 || (alcoholTax && !anyAlcohol));

  const sideLines = bill.charges.filter((c) => charges[c.id].parts.some((p) => p.group !== 'all') && TAX_TYPES.has(c.type));
  const kindVerified = kindMatters && sideLines.length > 0 && sideLines.every((c) => charges[c.id].how === 'math') && unresolved.length === 0;

  return { mode, kinds, kindHow, moved, unresolved, doubtful, unexplained, charges, kindMatters, kindVerified };
}
