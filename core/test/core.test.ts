import { describe, expect, it } from 'vitest';
import { formatINR, toPaise, toQty, reconcile, normalizeExtraction, validateDraft, SAMPLE_READING, type BillDraft } from '../index';

function sampleBill(): BillDraft {
  const r = normalizeExtraction(SAMPLE_READING);
  if (!r.ok) throw new Error('sample failed');
  return r.bill;
}

describe('money', () => {
  it('parses rupees to paise', () => {
    expect(toPaise(480)).toBe(48000);
    expect(toPaise('1,250.50')).toBe(125050);
    expect(toPaise('₹ 99')).toBe(9900);
    expect(toPaise('-0.40')).toBe(-40);
    expect(toPaise('abc')).toBeNull();
    expect(toPaise(null)).toBeNull();
    expect(toPaise(0.1 + 0.2)).toBe(30); // no float drift
  });
  it('parses quantities with a default of 1', () => {
    expect(toQty(3)).toBe(3);
    expect(toQty('0.5')).toBe(0.5);
    expect(toQty(undefined)).toBe(1);
    expect(toQty(-2)).toBe(1);
  });
  it('formats Indian rupees', () => {
    expect(formatINR(12345600)).toBe('₹1,23,456');
    expect(formatINR(16850)).toBe('₹168.50');
    expect(formatINR(null)).toBe('—');
  });
});

describe('normalizeExtraction', () => {
  it('reads the sample bill', () => {
    const b = sampleBill();
    expect(b.items).toHaveLength(7);
    expect(b.charges).toHaveLength(6);
    expect(b.totalPrinted).toBe(345000);
  });
  it('rejects non-bills with the model reason (S5)', () => {
    const r = normalizeExtraction({ is_bill: false, reason: 'This is a menu.' });
    expect(r).toEqual({ ok: false, reason: 'This is a menu.' });
  });
  it('rejects a total-only slip (S6)', () => {
    const r = normalizeExtraction({ is_bill: true, items: [], total: 4200 });
    expect(r.ok).toBe(false);
  });
  it('drops summary lines that look like items (S11)', () => {
    const r = normalizeExtraction({
      is_bill: true, subtotal: 500, total: 525,
      items: [
        { printed_name: 'Dosa', qty: 1, amount: 500 },
        { printed_name: 'Sub Total', qty: 1, amount: 500 },
        { printed_name: 'Grand total', amount: 525 },
      ],
    });
    expect(r.ok && r.bill.items.map((i) => i.printedName)).toEqual(['Dosa']);
    expect(r.ok && r.dropped).toEqual(['Sub Total', 'Grand total']);
  });
  it('drops a sum line hiding under a menu-like name, keeps a one-item bill', () => {
    const r = normalizeExtraction({
      is_bill: true, subtotal: 700, total: 735,
      items: [
        { printed_name: 'Idli', amount: 200 },
        { printed_name: 'Vada', amount: 500 },
        { printed_name: 'FOOD', amount: 700 },
      ],
    });
    expect(r.ok && r.bill.items.map((i) => i.printedName)).toEqual(['Idli', 'Vada']);
    const one = normalizeExtraction({ is_bill: true, subtotal: 500, total: 525, items: [{ printed_name: 'Biryani', amount: 500 }] });
    expect(one.ok && one.bill.items).toHaveLength(1);
  });
  it('keeps duplicate lines separate (S12) and marks void lines (S13)', () => {
    const r = normalizeExtraction({
      is_bill: true, total: 640,
      items: [
        { printed_name: 'Beer', amount: 320 },
        { printed_name: 'Beer', amount: 320 },
        { printed_name: 'Fries', amount: 150, is_void: true },
      ],
    });
    expect(r.ok && r.bill.items).toHaveLength(3);
    expect(r.ok && r.bill.items[2].isVoid).toBe(true);
  });
  it('forces discounts negative and infers charge types from labels', () => {
    const r = normalizeExtraction({
      is_bill: true, items: [{ printed_name: 'Thali', amount: 300 }],
      charges: [{ label: 'Discount 10%', amount: 30 }, { label: 'CGST @2.5', amount: 7.5 }, { label: 'Liquor VAT', amount: 12 }],
    });
    expect(r.ok && r.bill.charges.map((c) => [c.type, c.amount])).toEqual([
      ['discount', -3000], ['cgst', 750], ['vat', 1200],
    ]);
  });
});

describe('reconcile', () => {
  it('verifies the sample bill', () => {
    const r = reconcile(sampleBill());
    expect(r.state).toBe('ok');
    expect(r.itemsSum).toBe(337000);
    expect(r.computedTotal).toBe(345000);
    expect(r.subtotalGap).toBeNull();
    expect(r.showKind).toBe(true);
    expect(Object.keys(r.flags)).toHaveLength(1); // the low-confidence naan line
  });
  it('reports money missing when a line is dropped (S16)', () => {
    const b = sampleBill();
    const naan = b.items.find((i) => i.printedName === 'BTR GRLC NAAN')!;
    b.items = b.items.filter((i) => i !== naan);
    const r = reconcile(b);
    expect(r.state).toBe('missing');
    expect(r.gap).toBe(36000);
    expect(r.subtotalGap).toBe(36000);
  });
  it('reports extra money when a line is invented (S15)', () => {
    const b = sampleBill();
    b.items.push({ ...b.items[0], id: 'x', printedName: 'Ghost dish', amount: 25000, confidence: 'high' });
    const r = reconcile(b);
    expect(r.state).toBe('extra');
    expect(r.gap).toBe(-25000);
  });
  it('allows ₹1 of unprinted rounding', () => {
    const b = sampleBill();
    b.charges = b.charges.filter((c) => c.type !== 'round_off');
    expect(reconcile(b).state).toBe('ok'); // 50 paise off
  });
  it('flags qty × price mismatches (S10)', () => {
    const b = sampleBill();
    b.items[2].amount = 30000; // 2 × 180 ≠ 300
    const r = reconcile(b);
    expect(r.flags[b.items[2].id]).toContain('math_mismatch');
  });
  it('is unverified without a printed total (S17), empty without items', () => {
    const b = sampleBill();
    b.totalPrinted = null;
    expect(reconcile(b).state).toBe('unverified');
    b.items = [];
    expect(reconcile(b).state).toBe('empty');
  });
  it('ignores void lines in the sum', () => {
    const b = sampleBill();
    b.items.push({ ...b.items[0], id: 'v', amount: 99900, isVoid: true });
    expect(reconcile(b).state).toBe('ok');
  });
  it('keeps kind tags when there is no VAT line but GST covers only the food (rule 9)', () => {
    const b = sampleBill();
    b.charges = b.charges.filter((c) => c.type !== 'vat');
    expect(reconcile(b).showKind).toBe(true);
  });
  it('clears the low-confidence flag once a line is edited', () => {
    const b = sampleBill();
    const naan = b.items.find((i) => i.confidence === 'low')!;
    naan.edited = true;
    expect(reconcile(b).flags[naan.id]).toBeUndefined();
  });
});

describe('validateDraft', () => {
  it('accepts the sample and rejects bad input', () => {
    const b = sampleBill();
    expect(validateDraft(b)).toBeNull();
    expect(validateDraft({ ...b, totalPrinted: 1.5 })).toBe('Invalid total.');
    expect(validateDraft({ ...b, items: [{ ...b.items[0], qty: 0 }] })).toBe('Invalid quantity.');
  });
});
