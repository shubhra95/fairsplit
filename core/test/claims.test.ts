// Bill room: tick-only claims, live shares, the room check and "looks right" approvals.
import { describe, expect, it } from 'vitest';
import { checkClaims, claimedAmount, cleanName, itemClaimStatus, nameKey, roomShares, roomStatus, UNCLAIMED,
  type BillDraft, type Charge, type Item, type ItemClaim, type RoomPerson } from '../index';

const it_ = (id: string, name: string, qty: number, amount: number, kind: Item['kind'] = 'food'): Item => ({
  id, printedName: name, readableName: null, qty, unitPrice: Math.round((amount / qty) * 100), amount: amount * 100,
  kind, confidence: 'high', isVoid: false, source: 'ai', edited: false, kindBy: 'ai',
});
const bill: BillDraft = {
  restaurant: 'Test', billDate: null, subtotalPrinted: null, totalPrinted: 2100 * 100,
  items: [it_('pizza', 'PIZZA', 1, 600), it_('beer', 'KINGFISHER', 4, 1200, 'alcohol'), it_('naan', 'NAAN', 3, 300)],
  charges: [],
};
const t = (p: string, item: string): ItemClaim => ({ participantId: p, itemId: item });
const person = (id: string, submitted = true, approvedTotal: number | null = null): RoomPerson =>
  ({ id, name: id.toUpperCase(), isOwner: id === 'a', submittedAt: submitted ? 1 : null, approvedTotal });
const people = [person('a'), person('b'), person('c')];

describe('tick-only claims', () => {
  it('the whole amount of an item, whatever its quantity, is split equally among those who ticked it', () => {
    const s = itemClaimStatus(bill.items[1], [t('a', 'beer'), t('b', 'beer'), t('c', 'beer')], ['a', 'b', 'c']);
    expect(s.claimedBy).toEqual(['a', 'b', 'c']);
    expect(s.each).toBe(40000);
  });
  it('claimed amounts add up to the item, to the paisa', () => {
    const odd: BillDraft = { ...bill, items: [it_('x', 'X', 1, 100)] };
    const cl = [t('a', 'x'), t('b', 'x'), t('c', 'x')];
    expect(['a', 'b', 'c'].map((p) => claimedAmount(odd, cl, p)).reduce((s, x) => s + x, 0)).toBe(10000);
  });
  it('units from older claims are ignored: a tick is a tick', () => {
    expect(itemClaimStatus(bill.items[1], [{ participantId: 'a', itemId: 'beer', units: 3 }, t('b', 'beer')]).each).toBe(60000);
  });
});

describe('live shares', () => {
  const taxed: BillDraft = {
    ...bill, totalPrinted: 2205 * 100,
    charges: [
      { id: 'g1', label: 'CGST 2.5%', type: 'cgst', amount: 2250, confidence: 'high', source: 'ai', edited: false },
      { id: 'g2', label: 'SGST 2.5%', type: 'sgst', amount: 2250, confidence: 'high', source: 'ai', edited: false },
      { id: 'v', label: 'VAT 5%', type: 'vat', amount: 6000, confidence: 'high', source: 'ai', edited: false },
    ] as Charge[],
  };
  it('shares add up to the bill, with lines showing how many shared each item', () => {
    const cl = [t('a', 'pizza'), t('b', 'pizza'), t('b', 'beer'), t('a', 'naan'), t('b', 'naan'), t('c', 'naan')];
    const s = roomShares(taxed, people, cl);
    expect(s.total).toBe(220500);
    expect(s.unclaimed).toBeNull();
    const b = s.people.b;
    expect(b.lines.map((l) => [l.itemId, l.sharedBy, l.mine])).toEqual([['pizza', 2, 30000], ['beer', 1, 120000], ['naan', 3, 10000]]);
    // Only B drank, so all of the VAT is B's; GST follows the food split (A 400, B 400, C 100).
    expect(b.charges.v).toBe(6000);
    expect(s.people.c.charges.g1).toBe(250);
  });
  it('while claiming is open, unclaimed items keep their own taxes instead of loading them on others', () => {
    const s = roomShares(taxed, people, [t('a', 'pizza'), t('b', 'naan')]);
    expect(s.unclaimed?.lines.map((l) => l.itemId)).toEqual(['beer']);
    expect(s.unclaimed?.charges.v).toBe(6000);
    expect(s.people.a.charges.v).toBe(0);
    expect(s.total).toBe(220500);
  });
});

describe('room check', () => {
  const all = [t('a', 'pizza'), t('b', 'pizza'), t('b', 'beer'), t('c', 'naan')];
  it('n of m submitted, claimed %, and complete only with both', () => {
    const r = roomStatus(bill, people, all, 3);
    expect(r.complete).toBe(true);
    expect(r.claimedPct).toBe(100);
    expect(r.stage).toBe('checking');
  });
  it('claimed % is by amount and never shows 100 until everything is claimed', () => {
    const r = roomStatus(bill, people, [t('a', 'pizza'), t('b', 'beer')], 3);
    expect(r.claimedPct).toBe(85);
    expect(r.unclaimed).toEqual(['naan']);
    expect(r.stage).toBe('collecting');
  });
  it('a free-rider who never ticks leaves items unclaimed, even with the head count met', () => {
    const r = roomStatus(bill, [person('a'), person('b')], all.filter((x) => x.participantId !== 'c'), 2);
    expect(r.peopleOk).toBe(true);
    expect(r.itemsOk).toBe(false);
  });
  it('"looks right" counts only while the share is unchanged', () => {
    const shares = roomShares(bill, people, all);
    const ok = people.map((p) => ({ ...p, approvedTotal: shares.people[p.id].total }));
    expect(roomStatus(bill, ok, all, 3).stage).toBe('ready');
    // C now also ticks the pizza: A's and B's shares change, so their checks expire; C's changes too.
    const r = roomStatus(bill, ok, [...all, t('c', 'pizza')], 3);
    expect(r.checked).toBe(0);
    expect(r.stage).toBe('checking');
  });
  it('a claim by someone who left the room is ignored', () => {
    expect(roomStatus(bill, people, [...all, t('ghost', 'naan')], 3).items.naan.claimedBy).toEqual(['c']);
  });
  it('published is its own stage', () => {
    expect(roomStatus(bill, people, all, 3, 123).stage).toBe('published');
  });
});

describe('server checks and names', () => {
  it('unknown items and double ticks are refused', () => {
    expect(checkClaims(bill, [t('a', 'nope')])).toMatch(/no longer on the bill/);
    expect(checkClaims(bill, [t('a', 'pizza'), t('a', 'pizza')])).toMatch(/twice/);
    expect(checkClaims(bill, [t('a', 'pizza')])).toBeNull();
  });
  it('names: trimmed, 20 characters, need a letter; "Rahul K." equals "rahul k"', () => {
    expect(cleanName('  Riya  ')).toBe('Riya');
    expect(cleanName('x'.repeat(21))).toBeNull();
    expect(cleanName('1234')).toBeNull();
    expect(nameKey('Rahul K.')).toBe(nameKey('rahul k'));
  });
  it('the unclaimed bucket has a reserved id', () => {
    expect(UNCLAIMED.startsWith('__')).toBe(true);
  });
});
