// Stage 2a: how well the "Adds up" checks catch a misread. Plant one realistic mistake at a time into bills whose
// truth is known, run the same reconciliation the review screen runs, and record what the payer would see.
//   caught   = the banner is not "Adds up", or some line is marked
//   pointed  = the line that was changed is the one marked (or listed first to check)
// Report: evals/stage2/report.json, and a table on the console.
import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { moveTaxLines, reconcile, roomShares, type BillDraft, type Item, type RoomPerson } from '../../core/index';

// ---------------------------------------------------------------- truth bills
interface Truth { name: string; source: string; bill: BillDraft }
const real: Truth[] = JSON.parse(readFileSync('evals/bills/real.json', 'utf8'));
const randomCases = JSON.parse(readFileSync('evals/money/cases.json', 'utf8')).cases as { id: number; bill: BillDraft & { items: (Item & { trueKind?: Item['kind'] })[] } }[];
const randomBills: Truth[] = randomCases.map((c) => {
  const items = c.bill.items.map(({ trueKind, ...i }) => ({ ...i, kind: trueKind ?? i.kind }));
  return { name: `random ${c.id}`, source: 'random', bill: { ...c.bill, items } };
});
const all = [...real, ...randomBills];

// ---------------------------------------------------------------- helpers
let seed = 20261229;
const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];
const clone = (b: BillDraft): BillDraft => JSON.parse(JSON.stringify(b));
const active = (b: BillDraft) => b.items.filter((i) => !i.isVoid && i.amount !== null);
const TAX = new Set(['cgst', 'sgst', 'gst', 'vat', 'cess']);

// Digits an OCR model typically confuses on thermal paper.
const LOOKALIKE: Record<string, string[]> = {
  0: ['8', '6', '9'], 1: ['7', '4'], 2: ['7', '3'], 3: ['8', '5'], 4: ['9', '1'], 5: ['6', '3'], 6: ['5', '8', '0'], 7: ['1', '2'], 8: ['3', '0', '6'], 9: ['4', '0'],
};
/** Change one rupee digit to a lookalike; never the leading digit to 0. Returns null if nothing to change. */
function misreadPaise(p: number): number | null {
  const neg = p < 0;
  const rupees = String(Math.floor(Math.abs(p) / 100)), paise = Math.abs(p) % 100;
  const spots = [...rupees].map((d, k) => ({ d, k })).filter(({ k }) => !(k === 0 && rupees.length === 1 && rupees[0] === '0'));
  if (!spots.length) return null;
  const { d, k } = pick(spots);
  const alts = LOOKALIKE[d].filter((x) => !(k === 0 && x === '0'));
  if (!alts.length) return null;
  const r = Number(rupees.slice(0, k) + pick(alts) + rupees.slice(k + 1)) * 100 + paise;
  return neg ? -r : r;
}

interface Outcome { caught: boolean; pointed: boolean | null; visible: string; hiddenTaxSignal: boolean; shown: number }

// Three friends, who tick what they ate BY NAME: on the true bill line k goes to friend (k mod 3); on the misread
// bill each friend ticks the lines carrying their dishes' names. A line not on the true bill goes to friend 0.
const FRIENDS: RoomPerson[] = ['f0', 'f1', 'f2'].map((id) => ({ id, name: id, isOwner: id === 'f0', submittedAt: 1 }));
function sharesOf(b: BillDraft, truth: BillDraft): number[] {
  const byName = new Map<string, number>();
  truth.items.forEach((i, k) => { if (!byName.has(i.printedName)) byName.set(i.printedName, k % 3); });
  const pos = new Map(truth.items.map((i, k) => [i.id, k % 3]));
  const claims = b.items.filter((i) => !i.isVoid).map((i) => ({ itemId: i.id, participantId: `f${byName.get(i.printedName) ?? pos.get(i.id) ?? 0}` }));
  const r = roomShares(b, FRIENDS, claims);
  return FRIENDS.map((f) => r.people[f.id].total);
}
/** Does the mistake move anyone's share by more than ₹1, compared with the true bill? */
const harms = (b: BillDraft, truth: BillDraft) => {
  // a line the clean-up moved to the taxes is ticked by nobody
  const a = sharesOf(truth, truth), z = sharesOf(moveTaxLines(b), truth);
  return a.some((x, k) => Math.abs(x - z[k]) > 100);
};

/** What the review screen would show. `target` is the changed item id (null when the change isn't one line). */
function look(b0: BillDraft, target: string | null, cleanHow: Record<string, string>): Outcome {
  // The reading passes through the same clean-up the app runs on every AI reading (tax lines out of the dishes).
  const b = moveTaxLines(b0);
  if (target && !b.items.some((i) => i.id === target)) return { caught: true, pointed: true, visible: 'fixed', hiddenTaxSignal: false, shown: 0 };
  const r = reconcile(b);
  const marked = Object.entries(r.flags).filter(([, rs]) => rs.some((x) => x !== 'kind_unclear')).map(([id]) => id);
  const caught = r.state !== 'ok' || marked.length > 0 || r.taxNotes.length > 0;
  const twin = target === 'dup' ? b.items.find((i) => i.id !== 'dup' && i.printedName === b.items.find((x) => x.id === 'dup')?.printedName)?.id : undefined;
  const hit = (id: string | undefined) => !!id && (marked.includes(id) || r.suggested.includes(id));
  const pointed = target === null ? null : hit(target) || hit(twin);
  // A tax line with a printed rate that matched its group on the true bill but no longer does: the code knows
  // something is off, but nothing on screen says so.
  const hiddenTaxSignal = Object.entries(r.analysis.charges).some(([id, a]) => cleanHow[id] === 'math' && a.how !== 'math');
  return { caught, pointed, visible: r.state, hiddenTaxSignal, shown: new Set([...marked, ...r.suggested]).size };
}

type Mutation = (b: BillDraft) => { bill: BillDraft; target: string | null } | null;

const MUTATIONS: Record<string, { label: string; m: Mutation }> = {
  amount_digit: { label: 'One digit of an item amount misread (rate and qty right)', m: (b0) => {
    const b = clone(b0); const it = pick(active(b)); const a = misreadPaise(it.amount as number);
    if (a === null || a === it.amount) return null; it.amount = a; return { bill: b, target: it.id };
  } },
  rate_and_amount_digit: { label: 'Rate misread and amount read to match it (line looks consistent)', m: (b0) => {
    const b = clone(b0); const it = pick(active(b).filter((i) => i.unitPrice !== null && !i.lineTax)); if (!it) return null;
    const u = misreadPaise(it.unitPrice as number); if (u === null || u === it.unitPrice) return null;
    it.unitPrice = u; it.amount = Math.round(it.qty * u); return { bill: b, target: it.id };
  } },
  qty_misread: { label: 'Quantity misread (1 as 7, 3 as 8 ...), amount right', m: (b0) => {
    const b = clone(b0); const it = pick(active(b).filter((i) => i.unitPrice !== null)); if (!it) return null;
    const q = Number(pick(LOOKALIKE[String(it.qty % 10)] ?? ['2']));
    if (!q || q === it.qty) return null; it.qty = q; return { bill: b, target: it.id };
  } },
  qty_and_amount: { label: 'Quantity misread and amount read to match it', m: (b0) => {
    const b = clone(b0); const it = pick(active(b).filter((i) => i.unitPrice !== null && !i.lineTax)); if (!it) return null;
    const q = it.qty + 1; it.qty = q; it.amount = Math.round(q * (it.unitPrice as number)); return { bill: b, target: it.id };
  } },
  decimal_shift: { label: 'Decimal point lost on a line (₹46.00 read as ₹460.0)', m: (b0) => {
    const b = clone(b0); const it = pick(active(b)); it.amount = (it.amount as number) * 10;
    if (it.unitPrice !== null) it.unitPrice = it.unitPrice * 10; return { bill: b, target: it.id };
  } },
  drop_line: { label: 'A line missed', m: (b0) => {
    const b = clone(b0); if (active(b).length < 2) return null; const it = pick(active(b));
    b.items = b.items.filter((i) => i.id !== it.id); return { bill: b, target: null };
  } },
  fake_line: { label: 'A line made up (not on the bill)', m: (b0) => {
    const b = clone(b0); const src = pick(active(b)); const amt = Math.max(1000, Math.round((src.amount as number) * (0.5 + rnd()) / 1000) * 1000);
    const it: Item = { ...src, id: 'fake', printedName: 'GARLIC BREAD', readableName: null, qty: 1, unitPrice: amt, amount: amt, lineTax: null, lineTaxRate: null };
    b.items.push(it); return { bill: b, target: 'fake' };
  } },
  duplicate_line: { label: 'A line read twice', m: (b0) => {
    const b = clone(b0); const src = pick(active(b)); b.items.push({ ...src, id: 'dup' }); return { bill: b, target: 'dup' };
  } },
  tax_as_item: { label: 'A tax line read as a dish instead of a tax', m: (b0) => {
    const b = clone(b0); const c = pick(b.charges.filter((x) => TAX.has(x.type))); if (!c) return null;
    b.charges = b.charges.filter((x) => x.id !== c.id);
    b.items.push({ id: 'taxitem', printedName: c.label, readableName: null, qty: 1, unitPrice: c.amount, amount: c.amount, kind: 'food', confidence: 'high', isVoid: false, source: 'ai', edited: false, kindBy: 'ai' });
    return { bill: b, target: 'taxitem' };
  } },
  tax_twice: { label: 'A tax line read as a dish and also as a tax', m: (b0) => {
    const b = clone(b0); const c = pick(b.charges.filter((x) => TAX.has(x.type))); if (!c) return null;
    b.items.push({ id: 'taxitem', printedName: c.label, readableName: null, qty: 1, unitPrice: c.amount, amount: c.amount, kind: 'food', confidence: 'high', isVoid: false, source: 'ai', edited: false, kindBy: 'ai' });
    return { bill: b, target: 'taxitem' };
  } },
  charge_digit: { label: 'One digit of a tax or charge misread', m: (b0) => {
    const b = clone(b0); const c = pick(b.charges.filter((x) => Math.abs(x.amount ?? 0) >= 100)); if (!c) return null;
    const a = misreadPaise(c.amount as number); if (a === null || a === c.amount) return null; c.amount = a; return { bill: b, target: null };
  } },
  total_digit: { label: 'Bill amount misread', m: (b0) => {
    const b = clone(b0); const t = misreadPaise(b.totalPrinted as number); if (t === null || t === b.totalPrinted) return null;
    b.totalPrinted = t; return { bill: b, target: null };
  } },
  item_and_total: { label: 'Item amount and bill amount both misread by the same rupees (cancels out)', m: (b0) => {
    const b = clone(b0); const it = pick(active(b).filter((i) => !i.lineTax)); if (!it) return null;
    const u0 = it.unitPrice ?? it.amount as number; const u = misreadPaise(u0); if (u === null || u === u0) return null;
    const old = it.amount as number; it.unitPrice = u; it.amount = Math.round(it.qty * u);
    b.totalPrinted = (b.totalPrinted as number) + (it.amount - old); return { bill: b, target: it.id };
  } },
  row_shift: { label: 'Names shifted against their prices (sum unchanged)', m: (b0) => {
    const b = clone(b0); const xs = active(b); if (xs.length < 2) return null;
    const k = Math.floor(rnd() * (xs.length - 1)); const [a, c] = [xs[k], xs[k + 1]];
    if (a.amount === c.amount) return null;
    [a.printedName, c.printedName] = [c.printedName, a.printedName];
    [a.readableName, c.readableName] = [c.readableName, a.readableName];
    [a.kind, c.kind] = [c.kind, a.kind];
    return { bill: b, target: a.id };
  } },
};

// ---------------------------------------------------------------- run
interface Row { type: string; label: string; n: number; caught: number; pointedN: number; pointed: number; hidden: number; realN: number; realCaught: number; harmful: number; silentHarm: number; shown: number; pointedOf: number }
function run(): { rows: Row[]; falseAlarms: string[]; misses: Record<string, string[]> } {
  const rows: Row[] = [];
  const misses: Record<string, string[]> = {};
  const falseAlarms = all.filter((t) => look(t.bill, null, {}).caught).map((t) => t.name);
  const cleanHow = new Map(all.map((t) => [t, Object.fromEntries(Object.entries(reconcile(t.bill).analysis.charges).map(([id, a]) => [id, a.how]))]));
  for (const [type, { label, m }] of Object.entries(MUTATIONS)) {
    const row: Row = { type, label, n: 0, caught: 0, pointedN: 0, pointed: 0, hidden: 0, realN: 0, realCaught: 0, harmful: 0, silentHarm: 0, shown: 0, pointedOf: 0 };
    misses[type] = [];
    for (const t of all) {
      const tries = t.source === 'random' ? 1 : 25; // real bills: many plants each
      for (let k = 0; k < tries; k++) {
        const x = m(t.bill); if (!x) continue;
        const o = look(x.bill, x.target, cleanHow.get(t)!);
        row.n++; if (o.caught) row.caught++;
        const h = harms(x.bill, t.bill); if (h) row.harmful++; if (h && !o.caught) row.silentHarm++;
        if (o.pointed !== null) { row.pointedN++; if (o.pointed) { row.pointed++; row.shown += o.shown; row.pointedOf++; } }
        if (!o.caught && o.hiddenTaxSignal) row.hidden++;
        if (t.source !== 'random') { row.realN++; if (o.caught) row.realCaught++; else if (misses[type].length < 4) misses[type].push(t.name); }
      }
    }
    rows.push(row);
  }
  return { rows, falseAlarms, misses };
}

const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)}%` : '—');

describe('Stage 2a: planted mistakes vs the "Adds up" checks', () => {
  const { rows, falseAlarms, misses } = run();
  it('reports', () => {
    const table = rows.map((r) => ({
      mistake: r.label, plants: r.n, caught: pct(r.caught, r.n), 'points at the line': pct(r.pointed, r.pointedN), 'lines marked': r.pointedOf ? (r.shown / r.pointedOf).toFixed(1) : '—',
      'missed AND changes a share': pct(r.silentHarm, r.n), 'of those, taxes disagree': pct(r.hidden, r.n - r.caught),
    }));
    console.table(table);
    console.log('false alarms on true bills:', falseAlarms.length, falseAlarms.slice(0, 5));
    writeFileSync('evals/stage2/report.json', JSON.stringify({ rows, falseAlarms, misses }, null, 1));
    expect(rows.length).toBeGreaterThan(0);
  });
});
