// Tax and charge rules (PRD "Tax and charge rules"), tested on real bills and worked examples.
import { describe, expect, it } from 'vitest';
import { allocate, finalAmount, isChargesAdj, isItemsAdj, normalizeExtraction, reconcile, splitBill, splitEqually, withChargesTotal, withItemsTotal, SAMPLE_READING, type BillDraft, type Item, type Charge } from '../index';

let n = 0;
const item = (name: string, amount: number, kind: Item['kind'] = 'food', qty = 1): Item => ({
  id: `i${++n}`, printedName: name, readableName: null, qty, unitPrice: null, amount: Math.round(amount * 100),
  kind, confidence: 'high', isVoid: false, source: 'ai', edited: false, kindBy: 'ai',
});
const charge = (label: string, type: Charge['type'], amount: number): Charge => ({
  id: `c${++n}`, label, type, amount: Math.round(amount * 100), confidence: 'high', source: 'ai', edited: false,
});
const bill = (items: Item[], charges: Charge[], total: number | null): BillDraft => ({
  restaurant: 'Test', billDate: null, items, charges, subtotalPrinted: null, totalPrinted: total === null ? null : Math.round(total * 100),
});
const byName = (b: BillDraft, name: string) => b.items.find((i) => i.printedName === name)!.id;

describe('Hangover XI & Plan B, Bengaluru, 11 Jun 2022 (real bill, prices include charges)', () => {
  const items = [
    item('FISH N CHIPS', 550), item('SODA', 400, 'food', 4), item('CHICKEN 65', 450), item('MINERAL WATE', 200, 'food', 2),
    item('COSMOPOLITAN', 1650, 'alcohol', 3), item('KINGFISHER UL', 2800, 'alcohol', 7), item('ABSOLUT', 5000, 'alcohol', 10),
    item('GREY GOOSE', 750, 'alcohol'), item('JACK DANIELS', 800, 'alcohol'), item('JIM BEAM', 2700, 'alcohol', 6),
    item('BLACK DOG 8 Y', 3850, 'alcohol', 11), item("BLACK DOG 12 '", 6500, 'alcohol', 13),
  ];
  const b = bill(items, [
    charge('SERC @ 10%', 'service_charge', 2315.02), charge('State Gst @ 2.5%', 'sgst', 92.48),
    charge('Central Gst @ 2.5%', 'cgst', 92.48), charge('Round Off', 'round_off', 0.03),
  ], 25650);

  it('is recognised as tax-inclusive and adds up', () => {
    const r = reconcile(b);
    expect(r.mode).toBe('inclusive');
    expect(r.state).toBe('ok');
    expect(r.computedTotal).toBe(2565000);
    expect(Object.values(r.analysis.charges).every((c) => c.how === 'included')).toBe(true);
  });
  it('needs no food/alcohol tags: each person just pays for their items', () => {
    expect(reconcile(b).showKind).toBe(false);
    const claims = b.items.map((i, k) => ({ itemId: i.id, personId: k < 4 ? 'A' : 'B', weight: 1 }));
    const s = splitBill(b, claims, ['A', 'B']);
    expect(s.people.A.total).toBe(160000);
    expect(s.people.B.total).toBe(2405000);
    expect(s.total).toBe(2565000);
  });
});

describe('The Local Diners, Bengaluru, 6 Jun 2015 (real bill, the AI gets two tags wrong)', () => {
  const b = bill([
    item('FLAVOURED MOJITO', 330, 'alcohol'), item('LONG ISLAND (ELEC)', 680, 'alcohol', 2),
    item('CUCUMBER MINT', 170, 'unclear'), item('CRUNCHY SALAD', 160), item('ASSORTED SATAY', 260),
    item('TEQUILA CHICKEN', 320, 'alcohol'), item('FAJITAS CHICKEN', 300), item('SURF N TURF', 360),
  ], [
    charge('VAT @ 5.5%', 'vat', 55.55), charge('VAT @ 14.5%', 'vat', 227.65),
    charge('Service Charge @ 10%', 'service_charge', 258), charge('Service Tax @ 5.6%', 'other', 158.93),
  ], 3280);

  it('the arithmetic moves Tequila Chicken to food and settles Cucumber Mint', () => {
    const r = reconcile(b);
    expect(r.state).toBe('ok');
    const a = r.analysis;
    expect(a.kinds[byName(b, 'TEQUILA CHICKEN')]).toBe('food');
    expect(a.kinds[byName(b, 'CUCUMBER MINT')]).toBe('food');
    expect(a.kinds[byName(b, 'LONG ISLAND (ELEC)')]).toBe('alcohol');
    expect(a.moved).toEqual([byName(b, 'TEQUILA CHICKEN')]);
    expect(a.unresolved).toEqual([]);
    expect(a.kindVerified).toBe(true);
    expect(r.flags[byName(b, 'CUCUMBER MINT')]).toBeUndefined();
  });
  it('5.5% VAT covers the drinks and 14.5% VAT covers the food', () => {
    const a = reconcile(b).analysis;
    expect(a.charges[b.charges[0].id].parts.map((p) => p.group)).toEqual(['alcohol']);
    expect(a.charges[b.charges[1].id].parts.map((p) => p.group)).toEqual(['food']);
    expect(a.charges[b.charges[3].id].parts.map((p) => p.group)).toEqual(['all']);
  });
  it('a tag the payer set is never overridden', () => {
    const b2 = { ...b, items: b.items.map((i) => i.printedName === 'TEQUILA CHICKEN' ? { ...i, kindBy: 'user' as const } : i) };
    expect(reconcile(b2).analysis.kinds[byName(b, 'TEQUILA CHICKEN')]).toBe('alcohol');
  });
});

describe('Three friends, Mumbai-style bill (worked example)', () => {
  const asha = item('PANEER TIKKA', 600), rFood = item('PIZZA', 400), beer = item('KINGFISHER PINT', 300, 'alcohol');
  const kFood = item('BIRYANI', 570), cock = item('COCKTAILS', 710, 'alcohol', 2);
  const b = bill([asha, rFood, beer, kFood, cock], [
    charge('CGST @ 2.5%', 'cgst', 39.25), charge('SGST @ 2.5%', 'sgst', 39.25), charge('VAT @ 10%', 'vat', 101),
  ], 2759.5);
  const claims = [
    { itemId: asha.id, personId: 'Asha', weight: 1 }, { itemId: rFood.id, personId: 'Rohan', weight: 1 },
    { itemId: beer.id, personId: 'Rohan', weight: 1 }, { itemId: kFood.id, personId: 'Kabir', weight: 1 },
    { itemId: cock.id, personId: 'Kabir', weight: 1 },
  ];
  const s = splitBill(b, claims, ['Asha', 'Rohan', 'Kabir']);
  const gst = (p: string) => s.people[p].charges[b.charges[0].id] + s.people[p].charges[b.charges[1].id];
  it('GST follows the food split 600 : 400 : 570', () => {
    expect([gst('Asha'), gst('Rohan'), gst('Kabir')]).toEqual([3000, 2000, 2850]);
  });
  it('VAT follows the drinks split 300 : 710, and Asha pays none', () => {
    const vat = b.charges[2].id;
    expect([s.people.Asha.charges[vat], s.people.Rohan.charges[vat], s.people.Kabir.charges[vat]]).toEqual([0, 3000, 7100]);
  });
  it('shares add up to the printed total exactly', () => {
    expect(s.total).toBe(275950);
    expect(s.people.Asha.total).toBe(63000);
  });
});

describe('Service charge and the GST on it are shared by full-bill share', () => {
  const food = item('NACHOS', 1000), beer = item('PITCHER LAGER', 2000, 'alcohol');
  const b = bill([food, beer], [
    charge('Service Charge 10%', 'service_charge', 300), charge('CGST 2.5%', 'cgst', 32.5), charge('SGST 2.5%', 'sgst', 32.5),
  ], 3365);
  it('finds GST on food + service charge and splits it into two parts', () => {
    const a = reconcile(b).analysis;
    const parts = a.charges[b.charges[1].id].parts;
    expect(parts.map((p) => [p.group, p.amount])).toEqual([['food', 2500], ['all', 750]]);
  });
  it('the eater pays all the GST on food; both pay GST on the service charge by bill share', () => {
    const s = splitBill(b, [{ itemId: food.id, personId: 'A', weight: 1 }, { itemId: beer.id, personId: 'B', weight: 1 }], ['A', 'B']);
    expect(s.people.A.charges[b.charges[0].id]).toBe(10000);   // a third of the service charge
    expect(s.people.B.charges[b.charges[0].id]).toBe(20000);
    expect(s.people.A.charges[b.charges[1].id]).toBe(2500 + 250);
    expect(s.people.B.charges[b.charges[1].id]).toBe(500);
    expect(s.total).toBe(336500);
  });
});

describe('Rajasthan cow cess on liquor VAT (worked example)', () => {
  const b = bill([item('CORN FRITTERS', 600), item('FRIES', 400), item('BUDWEISER', 1650, 'alcohol', 6)], [
    charge('CGST 2.5%', 'cgst', 25), charge('SGST 2.5%', 'sgst', 25), charge('VAT 20%', 'vat', 330), charge('Cow Cess', 'cess', 66),
  ], 3096);
  it('the cess goes to the drinkers, because its base is the alcohol VAT', () => {
    const r = reconcile(b);
    expect(r.state).toBe('ok');
    expect(r.analysis.charges[b.charges[3].id]).toMatchObject({ how: 'math', parts: [{ group: 'alcohol', amount: 6600 }] });
  });
});

describe('When the arithmetic cannot decide', () => {
  it('two ₹300 items either of which could be the drink: ask the payer', () => {
    const b = bill([item('SPECIAL 1', 300, 'unclear'), item('SPECIAL 2', 300, 'unclear'), item('DAL', 200)],
      [charge('VAT 10%', 'vat', 30)], 830);
    const r = reconcile(b);
    expect(r.showKind).toBe(true);
    expect(r.analysis.unresolved.length).toBe(2);
    expect(r.flags[b.items[0].id]).toContain('kind_unclear');
  });
  it('a bill with no taxes needs no tags', () => {
    const b = bill([item('DOSA', 100), item('BEER', 300, 'unclear')], [], 400);
    expect(reconcile(b).showKind).toBe(false);
  });
  it('GST but no alcohol on the bill: no tags', () => {
    const b = bill([item('DOSA', 100), item('COFFEE', 100)], [charge('CGST 2.5%', 'cgst', 5), charge('SGST 2.5%', 'sgst', 5)], 210);
    expect(reconcile(b).showKind).toBe(false);
  });
  it('Karnataka pub, GST only, no VAT row: tags still matter', () => {
    const b = bill([item('WINGS', 400), item('KINGFISHER', 600, 'alcohol')], [charge('CGST 2.5%', 'cgst', 10), charge('SGST 2.5%', 'sgst', 10)], 1020);
    const r = reconcile(b);
    expect(r.showKind).toBe(true);
    expect(r.analysis.kindVerified).toBe(true);
  });
});

describe('Sample bill and helpers', () => {
  it('the sample bill still adds up, and its unlabelled VAT is matched to the drinks at 10%', () => {
    const res = normalizeExtraction(SAMPLE_READING);
    if (!res.ok) throw new Error('sample');
    const r = reconcile(res.bill);
    expect(r.state).toBe('ok');
    const vat = res.bill.charges.find((c) => c.type === 'vat')!;
    expect(r.analysis.charges[vat.id]).toMatchObject({ how: 'math', rate: 10, parts: [{ group: 'alcohol' }] });
  });
  it('footer lines like "Food 0" are not items', () => {
    const res = normalizeExtraction({ is_bill: true, items: [
      { printed_name: 'DOSA', qty: 1, amount: 100, kind: 'food', confidence: 'high', is_void: false },
      { printed_name: 'Food 0', qty: 1, amount: 0, kind: 'food', confidence: 'high', is_void: false },
      { printed_name: 'Soft Drinks 0', qty: 1, amount: null, kind: 'food', confidence: 'high', is_void: false },
    ], charges: [], subtotal: null, total: 100 });
    expect(res.ok && res.bill.items.map((i) => i.printedName)).toEqual(['DOSA']);
  });
  it('allocate gives whole paise that add up exactly', () => {
    expect(allocate(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocate(-100, [1, 1, 1])).toEqual([-34, -33, -33]);
    expect(allocate(1000, [0, 0])).toEqual([500, 500]);
    expect(Object.values(splitEqually(1001, ['a', 'b', 'c'])).reduce((a, b) => a + b, 0)).toBe(1001);
  });
});

describe('Final amount block: editable totals', () => {
  const base = () => bill([item('DOSA', 100), item('COFFEE', 50)], [charge('CGST 2.5%', 'cgst', 3.75), charge('SGST 2.5%', 'sgst', 3.75)], 157.5);
  it('matches the bill: the final amount is the bill amount', () => {
    const b = base();
    expect(finalAmount(reconcile(b), b.totalPrinted)).toEqual({ amount: 15750, basis: 'bill', rounding: 0 });
  });
  it('rounding within ₹1: split the bill amount, rounding shared', () => {
    const b = { ...base(), totalPrinted: 15800 };
    expect(finalAmount(reconcile(b), b.totalPrinted)).toMatchObject({ amount: 15800, basis: 'bill', rounding: 50 });
  });
  it('mismatch: our calculation is what gets split', () => {
    const b = { ...base(), totalPrinted: 20000 };
    expect(finalAmount(reconcile(b), b.totalPrinted)).toMatchObject({ amount: 15750, basis: 'ours' });
  });
  it('typing A adds one items adjustment, and typing it back removes it', () => {
    const b = withItemsTotal(base(), 20000);
    expect(b.items.filter(isItemsAdj).map((i) => i.amount)).toEqual([5000]);
    expect(reconcile(b).itemsSum).toBe(20000);
    expect(withItemsTotal(withItemsTotal(b, 22000), 15000).items.filter(isItemsAdj)).toEqual([]);
  });
  it('typing B adds one charges adjustment, shared by everyone', () => {
    const b = withChargesTotal(base(), 1000);
    const adj = b.charges.find(isChargesAdj)!;
    expect(adj.amount).toBe(250);
    expect(reconcile(b).analysis.charges[adj.id].parts[0].group).toBe('all');
  });
});
