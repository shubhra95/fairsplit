// Stage 2b: the scorer must report exactly the mistakes planted in a reading, or every later AI score is wrong.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { BillDraft } from '../../core/index';
import { score, scorecard } from './score';

const real = JSON.parse(readFileSync('evals/bills/real.json', 'utf8')) as { name: string; bill: BillDraft }[];
const truth = real.find((b) => b.name.startsWith('The Bangalore'))!.bill; // 7 dishes, service charge, GST, VAT on liquor
const copy = (): BillDraft => JSON.parse(JSON.stringify(truth));
const byName = (b: BillDraft, n: string) => b.items.find((i) => i.printedName === n)!;

describe('scorer', () => {
  it('a perfect reading scores perfect on every real bill', () => {
    for (const r of real) {
      const s = score(JSON.parse(JSON.stringify(r.bill)), r.bill);
      expect([r.name, s.perfectBill, s.shareCorrect, s.lines.missed, s.lines.madeUp, s.misplaced]).toEqual([r.name, true, true, [], [], []]);
    }
  });
  it('a missed line: recall 6 of 7, named, and someone\u2019s share changes', () => {
    const b = copy(); b.items = b.items.filter((i) => i.printedName !== 'BTR NAAN');
    const s = score(b, truth);
    expect([s.lines.paired, s.lines.missed, s.lines.madeUp, s.perfectBill, s.shareCorrect]).toEqual([6, ['BTR NAAN'], [], false, false]);
  });
  it('a made-up line is counted as made up, not as a misread', () => {
    const b = copy(); b.items.push({ ...b.items[0], id: 'x', printedName: 'GARLIC BREAD', amount: 15000, unitPrice: 15000 });
    const s = score(b, truth);
    expect([s.lines.paired, s.lines.madeUp, s.amountsRight, s.perfectBill]).toEqual([7, ['GARLIC BREAD'], 7, false]);
  });
  it('one amount misread: still paired by name, 6 of 7 amounts right, shares change', () => {
    const b = copy(); byName(b, 'CHKN BIRYANI').amount = 78000;
    const s = score(b, truth);
    expect([s.lines.paired, s.amountsRight, s.perfectBill, s.shareCorrect, s.shareDiff > 0]).toEqual([7, 6, false, false, true]);
  });
  it('a misread readable name costs nothing', () => {
    const b = copy(); byName(b, 'PNR TKA MSL').readableName = 'Paneer tikka munch';
    const s = score(b, truth);
    expect([s.perfectBill, s.shareCorrect]).toEqual([true, true]);
  });
  it('a quantity misread with the right amount: qty wrong, money right', () => {
    const b = copy(); byName(b, 'BTR NAAN').qty = 7;
    const s = score(b, truth);
    expect([s.qtyRight, s.amountsRight, s.perfectBill, s.shareCorrect]).toEqual([6, 7, true, true]);
  });
  it('a tax line read as a dish is "misplaced", not one missed and one made up', () => {
    const b = copy(); const c = b.charges.find((x) => x.type === 'cgst')!;
    b.charges = b.charges.filter((x) => x !== c);
    b.items.push({ ...b.items[0], id: 'tax', printedName: c.label, amount: c.amount, unitPrice: c.amount, qty: 1 });
    const s = score(b, truth);
    expect([s.misplaced.length, s.lines.madeUp, s.charges.missed, s.perfectBill]).toEqual([1, [], [], false]);
  });
  it('CGST labelled as plain GST: type wrong, shares unchanged', () => {
    const b = copy(); b.charges.find((x) => x.type === 'cgst')!.type = 'gst';
    const s = score(b, truth);
    expect([s.charges.paired, s.charges.typeRight, s.shareCorrect]).toEqual([5, 4, true]);
  });
  it('a beer tagged as food is put right by the tax arithmetic, so the effective tag scores right', () => {
    const b = copy(); byName(b, 'KF PREMIUM 650').kind = 'food';
    const s = score(b, truth);
    expect([s.kindChecked, s.kindRight, s.shareCorrect]).toEqual([7, 7, true]);
  });
  it('bill amount misread', () => {
    const b = copy(); b.totalPrinted = 378200;
    const s = score(b, truth);
    expect([s.totalRight, s.perfectBill]).toEqual([false, false]);
  });
  it('names shifted against prices: both lines pair by name with the wrong amounts', () => {
    const b = copy(); const [x, y] = [byName(b, 'CHKN BIRYANI'), byName(b, 'BTR NAAN')];
    [x.printedName, y.printedName] = [y.printedName, x.printedName]; [x.readableName, y.readableName] = [y.readableName, x.readableName];
    const s = score(b, truth);
    expect([s.lines.paired, s.amountsRight, s.shareCorrect]).toEqual([7, 5, false]);
  });
  it('the scorecard rolls bills up into the plan\u2019s metrics', () => {
    const miss = copy(); miss.items = miss.items.filter((i) => i.printedName !== 'BTR NAAN');
    const c = scorecard([score(copy(), truth), score(miss, truth)]);
    expect(c.bills).toBe(2);
    expect(c.shareCorrectRate).toBe(0.5);
    expect(c.perfectBillRate).toBe(0.5);
    expect(c.lineRecall).toBeCloseTo(13 / 14);
    expect(c.madeUpLineRate).toBe(0);
    expect(c.amountAccuracy).toBe(1);
  });
});
