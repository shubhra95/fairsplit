// A hand-worked case for each PRD tax rule that had none, and the odd inputs random bills rarely hit
// (eval plan, Layer 2 §3–4). Every expected number is worked out by hand in the comment beside it.
import { describe, expect, it } from 'vitest';
import { reconcile, roomShares, type BillDraft, type Charge, type Item, type RoomPerson } from '../index';

let n = 0;
const item = (name: string, rupees: number, kind: Item['kind'] = 'food'): Item => ({
  id: `i${++n}`, printedName: name, readableName: null, qty: 1, unitPrice: Math.round(rupees * 100), amount: Math.round(rupees * 100),
  kind, confidence: 'high', isVoid: false, source: 'ai', edited: false, kindBy: 'ai',
});
const charge = (label: string, type: Charge['type'], rupees: number): Charge => ({
  id: `c${++n}`, label, type, amount: Math.round(rupees * 100), confidence: 'high', source: 'ai', edited: false,
});
const bill = (items: Item[], charges: Charge[], total: number): BillDraft => ({
  restaurant: 'Worked case', billDate: null, items, charges, subtotalPrinted: null, totalPrinted: Math.round(total * 100),
});
const people = (...names: string[]): RoomPerson[] => names.map((id, k) => ({ id, name: id, isOwner: k === 0, submittedAt: 1 }));
/** ticks: [item, ...people who ticked it] */
const split = (b: BillDraft, names: string[], ticks: [Item, ...string[]][]) => {
  const r = roomShares(b, people(...names), ticks.flatMap(([i, ...who]) => who.map((p) => ({ itemId: i.id, participantId: p }))));
  return { r, rupees: Object.fromEntries(names.map((p) => [p, r.people[p].total / 100])) };
};

describe('PRD tax rules, worked by hand', () => {
  it('T6: discount, packaging and round off are shared across everything, by item share', () => {
    // Items 1,000 (A) and 3,000 (B): A has 1/4. Discount -400 → -100 / -300. Packaging 40 → 10 / 30.
    // Round off -0.40 → -0.10 / -0.30. A = 1000 - 100 + 10 - 0.10 = 909.90; B = 3000 - 300 + 30 - 0.30 = 2729.70.
    const a = item('PANEER TIKKA', 1000), b = item('THALI', 3000);
    const bl = bill([a, b], [charge('Discount 10%', 'discount', -400), charge('Packaging', 'packaging', 40), charge('Round Off', 'round_off', -0.4)], 3639.6);
    expect(split(bl, ['A', 'B'], [[a, 'A'], [b, 'B']]).rupees).toEqual({ A: 909.9, B: 2729.7 });
  });

  it('T8: GST wrongly charged on a drink is split as printed, and VAT still goes only to the drinker', () => {
    // Food 1,000 (A), beer 1,000 (B). CGST 2.5% and SGST 2.5% printed on all 2,000 = 50 each, so each line
    // covers both: 25 + 25 to each. VAT 10% on the beer = 100, all to B.
    // A = 1000 + 25 + 25 = 1050; B = 1000 + 25 + 25 + 100 = 1150. Total 2,200.
    const f = item('DAL MAKHANI', 1000), beer = item('KF ULTRA', 1000, 'alcohol');
    const bl = bill([f, beer], [charge('CGST @ 2.5%', 'cgst', 50), charge('SGST @ 2.5%', 'sgst', 50), charge('VAT @ 10%', 'vat', 100)], 2200);
    expect(split(bl, ['A', 'B'], [[f, 'A'], [beer, 'B']]).rupees).toEqual({ A: 1050, B: 1150 });
  });

  it('T9: a rate we have never seen is used as printed (VAT @ 18%)', () => {
    // Wine 1,000 (B), food 500 (A). VAT 18% of 1,000 = 180, all to B. A = 500; B = 1,180.
    const f = item('NACHOS', 500), wine = item('SULA RED', 1000, 'alcohol');
    const bl = bill([f, wine], [charge('VAT @ 18%', 'vat', 180)], 1680);
    expect(split(bl, ['A', 'B'], [[f, 'A'], [wine, 'B']]).rupees).toEqual({ A: 500, B: 1180 });
  });

  it('T11: one combined "Tax" line that the arithmetic matches to the food', () => {
    // Food 1,000 (A), beer 1,000 (B). "Tax" 50 = 5% of the food only, so all to A. A = 1,050; B = 1,000.
    const f = item('BIRYANI', 1000), beer = item('BUDWEISER', 1000, 'alcohol');
    const bl = bill([f, beer], [charge('Tax', 'gst', 50)], 2050);
    expect(split(bl, ['A', 'B'], [[f, 'A'], [beer, 'B']]).rupees).toEqual({ A: 1050, B: 1000 });
  });

  it('T11: a combined "Tax" line that matches no group is shared across everything', () => {
    // Food 1,000 (A), food 1,000 (B), "Tax" 77 matches no known rate: 38.50 each.
    const a = item('PIZZA', 1000), b = item('PASTA', 1000);
    const bl = bill([a, b], [charge('Tax', 'other', 77)], 2077);
    expect(split(bl, ['A', 'B'], [[a, 'A'], [b, 'B']]).rupees).toEqual({ A: 1038.5, B: 1038.5 });
  });

  it('T15: a ₹0 line (1+1 offer) can be ticked and costs nothing', () => {
    // Pizza 600 (A), "PIZZA 1+1 FREE" 0 (B). A = 600; B = 0. Total 600.
    const p = item('PIZZA', 600), free = item('PIZZA 1+1 FREE', 0);
    const bl = bill([p, free], [], 600);
    const { rupees, r } = split(bl, ['A', 'B'], [[p, 'A'], [free, 'B']]);
    expect(rupees).toEqual({ A: 600, B: 0 });
    expect(r.total).toBe(60000);
  });
});

describe('Odd inputs', () => {
  it('a 1 paisa bill shared by two: 1 paisa and 0, adding up', () => {
    const t = item('TOFFEE', 0.01);
    const { r } = split(bill([t], [], 0.01), ['A', 'B'], [[t, 'A', 'B']]);
    expect([r.people.A.total, r.people.B.total].sort()).toEqual([0, 1]);
  });

  it('a ₹10 lakh bill with GST, three people: ₹3,50,000 each', () => {
    // 10,00,000 + 25,000 + 25,000 = 10,50,000; / 3 = 3,50,000.
    const big = item('WEDDING BUFFET', 1000000);
    const bl = bill([big], [charge('CGST @ 2.5%', 'cgst', 25000), charge('SGST @ 2.5%', 'sgst', 25000)], 1050000);
    expect(split(bl, ['A', 'B', 'C'], [[big, 'A', 'B', 'C']]).rupees).toEqual({ A: 350000, B: 350000, C: 350000 });
  });

  it('twenty people on one ₹100 item: ₹5 each', () => {
    const names = [...Array(20).keys()].map((k) => `P${k}`);
    const cake = item('CAKE', 100);
    const { rupees } = split(bill([cake], [], 100), names, [[cake, ...names]]);
    expect(new Set(Object.values(rupees))).toEqual(new Set([5]));
  });

  it('seven people on ₹100: four pay ₹14.29 and three pay ₹14.28', () => {
    const names = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
    const x = item('PIZZA', 100);
    const { r } = split(bill([x], [], 100), names, [[x, ...names]]);
    const t = names.map((p) => r.people[p].total);
    expect(t.reduce((a, b) => a + b, 0)).toBe(10000);
    expect(t.filter((v) => v === 1429).length).toBe(4);
    expect(t.filter((v) => v === 1428).length).toBe(3);
  });

  it('nothing ticked yet: everyone at ₹0 and the whole bill held as unclaimed', () => {
    const a = item('NAAN', 60), b = item('PANEER', 300);
    const bl = bill([a, b], [charge('CGST @ 2.5%', 'cgst', 9), charge('SGST @ 2.5%', 'sgst', 9)], 378);
    const { r, rupees } = split(bl, ['A', 'B'], []);
    expect(rupees).toEqual({ A: 0, B: 0 });
    expect(r.unclaimed?.total).toBe(37800);
  });

  it('a discount bigger than one person’s items still leaves their share positive', () => {
    // Items 100 (A) and 900 (B), discount -150 shared 1 : 9 → -15 / -135. A = 85; B = 765.
    const a = item('SOUP', 100), b = item('STEAK', 900);
    const bl = bill([a, b], [charge('Discount', 'discount', -150)], 850);
    expect(split(bl, ['A', 'B'], [[a, 'A'], [b, 'B']]).rupees).toEqual({ A: 85, B: 765 });
  });

  it('the same item printed twice stays two separate lines', () => {
    const c1 = item('COKE', 60), c2 = item('COKE', 60);
    expect(split(bill([c1, c2], [], 120), ['A', 'B'], [[c1, 'A'], [c2, 'B']]).rupees).toEqual({ A: 60, B: 60 });
  });

  it('two identical ₹420 lines, one tagged wrongly: the AI’s guess stands, both marked for the payer to check', () => {
    // Food 1,000 + two ₹420 lines, AI tagged both as food. CGST/SGST 2.5% of 1,420 = 35.50 each and VAT 10% of 420
    // = 42 prove one of them is a drink, but not which one.
    const f = item('THALI', 1000), x = item('SPECIAL 1', 420), y = item('SPECIAL 2', 420);
    const bl = bill([f, x, y], [charge('CGST @ 2.5%', 'cgst', 35.5), charge('SGST @ 2.5%', 'sgst', 35.5), charge('VAT @ 10%', 'vat', 42)], 1953);
    const a = reconcile(bl).analysis;
    expect(a.unresolved).toEqual([]);
    expect(a.doubtful.sort()).toEqual([x.id, y.id].sort());
  });
});
