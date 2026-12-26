// Rule T20: line amounts that include their own tax (BBSR Maggi 2, Bhubaneswar airport, 26 Dec 2026, real bill).
import { describe, expect, it } from 'vitest';
import { reconcile, type BillDraft, type Item, type Charge } from '../index';

let n = 0;
const line = (name: string, qty: number, rate: number, amount: number, tax: number | null, taxRate: number | null = null): Item => ({
  id: `l${++n}`, printedName: name, readableName: null, qty, unitPrice: Math.round(rate * 100), amount: Math.round(amount * 100),
  kind: 'food', confidence: 'high', isVoid: false, source: 'ai', edited: false, kindBy: 'ai',
  lineTax: tax === null ? null : Math.round(tax * 100), lineTaxRate: taxRate,
});
const charge = (label: string, type: Charge['type'], amount: number): Charge => ({
  id: `c${++n}`, label, type, amount: Math.round(amount * 100), confidence: 'high', source: 'ai', edited: false,
});
const maggi = (opts: { tax?: boolean; noodle?: number; subtotal?: number | null; charges?: Charge[]; total?: number } = {}): BillDraft => ({
  restaurant: 'BBSR MAGGI 2', billDate: '2026-12-26',
  items: [
    line('MAG SPECIAL MASALA NOODLE', 2, 219.05, opts.noodle ?? 460.01, opts.tax === false ? null : 21.91, opts.tax === false ? null : 5),
    line('MAG ADD ON VEG', 2, 19.05, 40.01, opts.tax === false ? null : 1.91, opts.tax === false ? null : 5),
    line('MAG ADD ON CORN', 2, 28.57, 60.0, opts.tax === false ? null : 2.86, opts.tax === false ? null : 5),
  ],
  charges: opts.charges ?? [charge('SGST 2.5', 'sgst', 13.33), charge('CGST 2.5', 'cgst', 13.33), charge('Round-', 'round_off', -0.01)],
  subtotalPrinted: opts.subtotal === null ? null : Math.round((opts.subtotal ?? 533.34) * 100),
  totalPrinted: Math.round((opts.total ?? 560) * 100),
});

describe('BBSR Maggi 2 airport bill: each line amount includes its own tax', () => {
  it('adds up, and no line is flagged', () => {
    const r = reconcile(maggi());
    expect(r.state).toBe('ok');
    expect(r.mode).toBe('inclusive');
    expect(r.flags).toEqual({});
  });
  it('explains each line: ₹438.10 + ₹21.91 tax (5%) = ₹460.01', () => {
    const b = maggi();
    const r = reconcile(b);
    expect(r.lineNotes[b.items[0].id]).toEqual({ base: 43810, tax: 2191, rate: 5, how: 'printed' });
    expect(Object.keys(r.lineNotes).length).toBe(3);
  });
  it('the printed subtotal ₹533.34 is matched to the pre-tax amounts, not reported as a gap', () => {
    expect(reconcile(maggi({ total: 600 })).subtotalGap).toBeNull();
  });
  it('a misread amount (466.01 instead of 460.01) is still flagged', () => {
    const b = maggi({ noodle: 466.01, total: 566 });
    const r = reconcile(b);
    expect(r.flags[b.items[0].id]).toContain('math_mismatch');
    expect(r.lineNotes[b.items[0].id]).toBeUndefined();
  });
  it('with no per-line tax read, one printed rate (CGST 2.5 + SGST 2.5) explaining every line is accepted', () => {
    const b = maggi({ tax: false });
    const r = reconcile(b);
    expect(r.flags).toEqual({});
    expect(Object.values(r.lineNotes).every((x) => x.how === 'pattern' && x.rate === 5)).toBe(true);
  });
  it('with no rate printed anywhere and nothing to cross-check, the lines stay flagged', () => {
    const b = maggi({ tax: false, subtotal: null, charges: [] });
    expect(Object.keys(reconcile(b).flags).length).toBe(3);
  });
  it('a line tax that disagrees with its printed rate is not accepted', () => {
    const b = maggi();
    b.items[0] = { ...b.items[0], lineTaxRate: 18 };
    expect(reconcile(b).flags[b.items[0].id]).toContain('math_mismatch');
  });
  it('tax inside the prices AND added again on top: flagged as counted twice', () => {
    const b = maggi({ total: 586.66 });
    const r = reconcile(b);
    expect(r.flags[b.items[0].id]).toContain('tax_twice');
  });
});
