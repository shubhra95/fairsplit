// The scorer on thousands of readings with exactly one planted mistake each: it must report exactly that mistake.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { BillDraft } from '../../core/index';
import { score, type Score } from './score';

const real = (JSON.parse(readFileSync('evals/bills/real.json', 'utf8')) as { bill: BillDraft }[]).map((r) => r.bill);
const rand = (JSON.parse(readFileSync('evals/money/cases.json', 'utf8')).cases as { bill: BillDraft & { items: any[] } }[]).map((c) => {
  // Random bills reuse a short list of dish names; give each line a distinct name so a pairing is well defined.
  const b: BillDraft = JSON.parse(JSON.stringify(c.bill));
  b.items.forEach((i: any, k) => { i.printedName = `${i.printedName} ${String.fromCharCode(65 + k)}`; if (i.trueKind) { i.kind = i.trueKind; delete i.trueKind; } });
  return b;
});
const bills = [...real, ...rand];
const clone = (b: BillDraft): BillDraft => JSON.parse(JSON.stringify(b));

const PLANTS: Record<string, { plant: (b: BillDraft) => BillDraft | null; expect: (s: Score) => boolean }> = {
  'one amount': {
    plant: (b0) => { const b = clone(b0); const it = b.items[b.items.length - 1]; it.amount = (it.amount as number) + 1000; return b; },
    expect: (s) => s.amountsRight === s.lines.paired - 1 && !s.lines.missed.length && !s.lines.madeUp.length && !s.perfectBill,
  },
  'missed line': {
    plant: (b0) => { if (b0.items.length < 2) return null; const b = clone(b0); b.items.splice(0, 1); return b; },
    expect: (s) => s.lines.missed.length === 1 && !s.lines.madeUp.length && s.lines.paired === s.lines.truth - 1,
  },
  'made-up line': {
    plant: (b0) => { const b = clone(b0); b.items.push({ ...b.items[0], id: 'new', printedName: 'ZZZ NEW DISH', amount: 12300, unitPrice: 12300, qty: 1 }); return b; },
    expect: (s) => s.lines.madeUp.length === 1 && !s.lines.missed.length,
  },
  'tax read as a dish': {
    plant: (b0) => { const b = clone(b0); const c = b.charges.find((x) => ['cgst', 'sgst', 'vat'].includes(x.type)); if (!c) return null;
      b.charges = b.charges.filter((x) => x !== c); b.items.push({ ...b.items[0], id: 'tax', printedName: c.label, amount: c.amount, unitPrice: c.amount, qty: 1 }); return b; },
    expect: (s) => s.misplaced.length === 1 && !s.lines.madeUp.length && !s.charges.missed.length,
  },
  'bill amount': {
    plant: (b0) => { const b = clone(b0); b.totalPrinted = (b.totalPrinted as number) + 10000; return b; },
    expect: (s) => !s.totalRight && s.amountsRight === s.lines.paired,
  },
  'names shifted': {
    plant: (b0) => { const b = clone(b0); const [x, y] = b.items; if (!y || x.amount === y.amount) return null;
      if (x.printedName.slice(0, -2) === y.printedName.slice(0, -2)) return null; // same dish twice: a swap is invisible
      [x.printedName, y.printedName] = [y.printedName, x.printedName]; return b; },
    expect: (s) => s.amountsRight === s.lines.paired - 2 && !s.shareCorrect,
  },
};

describe('scorer sweep: one planted mistake per reading', () => {
  for (const [name, p] of Object.entries(PLANTS)) {
    it(`${name}: reported exactly`, () => {
      const wrong: number[] = []; let n = 0;
      bills.forEach((b, k) => { const x = p.plant(b); if (!x) return; n++; if (!p.expect(score(x, b))) wrong.push(k); });
      console.log(`${name}: ${n - wrong.length}/${n} exact`);
      expect(wrong.slice(0, 5)).toEqual([]);
    });
  }
});
