// Stage 2 fixes: tax lines read as dishes, taxes that don't match their dishes, and pointing at the right line.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { looksLikeTax, moveTaxLines, reconcile, type BillDraft, type Charge, type Item } from '../index';

let n = 0;
const item = (name: string, rupees: number, kind: Item['kind'] = 'food', qty = 1): Item => ({
  id: `i${++n}`, printedName: name, readableName: null, qty, unitPrice: Math.round((rupees * 100) / qty), amount: Math.round(rupees * 100),
  kind, confidence: 'high', isVoid: false, source: 'ai', edited: false, kindBy: 'ai',
});
const charge = (label: string, type: Charge['type'], rupees: number): Charge => ({ id: `c${++n}`, label, type, amount: Math.round(rupees * 100), confidence: 'high', source: 'ai', edited: false });
const bill = (items: Item[], charges: Charge[], total: number): BillDraft => ({ restaurant: 'T', billDate: null, items, charges, subtotalPrinted: null, totalPrinted: Math.round(total * 100) });
const real = JSON.parse(readFileSync('evals/bills/real.json', 'utf8')) as { name: string; bill: BillDraft }[];

describe('a tax line read as a dish', () => {
  it.each(['CGST 2.5%', 'SGST @ 2.5%', 'C.GST 9%', 'GST', 'Service Charge 10%', 'SERC @ 10%', 'VAT @ 10%', 'Cess 1%'])('"%s" looks like a tax', (x) => expect(looksLikeTax(x)).toBe(true));
  it.each(['VAT 69', 'Scotch Egg', 'Gstaad Fondue', 'SC Special Thali', 'Cessna Burger', 'PANEER TIKKA'])('"%s" does not', (x) => expect(looksLikeTax(x)).toBe(false));

  it('moves to the taxes when the arithmetic confirms it', () => {
    // Food 1,000; "CGST 2.5%" 25 read as a dish; SGST 25 read right. Total 1,050.
    const f = item('THALI', 1000);
    const b = bill([f, item('CGST 2.5%', 25)], [charge('SGST 2.5%', 'sgst', 25)], 1050);
    const m = moveTaxLines(b);
    expect(m.items.map((i) => i.printedName)).toEqual(['THALI']);
    expect(m.charges.map((c) => [c.label, c.type, c.amount])).toEqual([['SGST 2.5%', 'sgst', 2500], ['CGST 2.5%', 'cgst', 2500]]);
    expect(reconcile(m).state).toBe('ok');
  });
  it('a service charge moves when it is its printed % of the dishes', () => {
    const b = bill([item('PIZZA', 800), item('Service Charge 10%', 80)], [], 880);
    expect(moveTaxLines(b).charges.map((c) => c.type)).toEqual(['service_charge']);
  });
  it('stays a dish, marked, when the arithmetic does not confirm it', () => {
    const b = bill([item('THALI', 1000), item('CGST 2.5%', 40)], [], 1040);
    const m = moveTaxLines(b);
    expect(m.items.length).toBe(2);
    const id = m.items[1].id;
    expect(reconcile(m).flags[id]).toContain('looks_like_tax');
  });
  it('VAT 69 whisky is left alone', () => {
    const w = item('VAT 69', 450, 'alcohol');
    const b = bill([item('FRIES', 200), w], [charge('VAT @ 10%', 'vat', 45)], 695);
    expect(moveTaxLines(b).items.length).toBe(2);
    expect(reconcile(b).flags[w.id]).toBeUndefined();
  });
});

describe('a tax that does not match its dishes', () => {
  it('shown when two misreads cancel out: the bill adds up, the GST does not', () => {
    // True: food 1,000 + 500, GST 2.5% each = 37.50, total 1,575. Read: 500 as 800 and total as 1,875.
    const a = item('DOSA', 1000), b2 = item('IDLI', 800);
    const r = reconcile(bill([a, b2], [charge('CGST 2.5%', 'cgst', 37.5), charge('SGST 2.5%', 'sgst', 37.5)], 1875));
    expect(r.state).toBe('ok');
    expect(r.taxNotes.length).toBe(2);
    expect(r.suggested).toEqual([b2.id]); // 800 - 300 = 500: one digit apart
  });
  it('never on the real bills, including those whose prices already include the tax', () => {
    for (const x of real) {
      const r = reconcile(x.bill);
      expect([x.name, r.taxNotes, Object.values(r.flags).flat()]).toEqual([x.name, [], []]);
    }
  });
  it('not for a few paise of restaurant rounding', () => {
    // GST printed 25.03 on 1,000 of food (2.5% would be 25.00).
    const r = reconcile(bill([item('THALI', 1000)], [charge('CGST 2.5%', 'cgst', 25.03), charge('SGST 2.5%', 'sgst', 25.03)], 1050.06));
    expect(r.taxNotes).toEqual([]);
  });
  it('not on a tax-inclusive bill, where the tax lines are only a breakdown', () => {
    // Prices include 5% GST: items 1,050, CGST/SGST 25 each printed, total 1,050.
    const r = reconcile(bill([item('THALI', 1050)], [charge('CGST 2.5%', 'cgst', 25), charge('SGST 2.5%', 'sgst', 25)], 1050));
    expect([r.mode, r.taxNotes]).toEqual(['inclusive', []]);
  });
});

describe('pointing at the right line when the bill does not add up', () => {
  it('a rate misread with the amount read to match: the line one digit away is the one marked', () => {
    // True: 2 × 120 = 240. Read: 2 × 170 = 340, so the bill is ₹100 extra.
    const x = item('LASSI', 340, 'food', 2), y = item('NAAN', 300), z = item('DAL', 450);
    const r = reconcile(bill([y, x, z], [], 990));
    expect([r.state, r.suggested]).toEqual(['extra', [x.id]]);
  });
  it('a quantity misread with the amount read to match', () => {
    // True: 1 × 260. Read: 2 × 260 = 520, so ₹260 extra; the soup line is the one whose qty explains it.
    const soup = item('SOUP', 520, 'food', 2), a = item('ROTI', 150), b2 = item('PANEER', 380);
    const r = reconcile(bill([a, soup, b2], [], 790));
    expect(r.suggested).toEqual([soup.id]);
  });
});
