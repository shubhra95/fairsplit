// Bill room: claims, shared items, the head-count and items check.
import { describe, expect, it } from 'vitest';
import { checkClaims, claimedAmount, claimWeights, cleanName, itemClaimStatus, nameKey, roomStatus, splitBill,
  type BillDraft, type Item, type ItemClaim, type RoomPerson } from '../index';

const it_ = (id: string, name: string, qty: number, amount: number): Item => ({
  id, printedName: name, readableName: null, qty, unitPrice: Math.round((amount / qty) * 100), amount: amount * 100,
  kind: 'food', confidence: 'high', isVoid: false, source: 'ai', edited: false, kindBy: 'ai',
});
const bill: BillDraft = {
  restaurant: 'Test', billDate: null, subtotalPrinted: null, totalPrinted: 2100 * 100,
  items: [it_('pizza', 'PIZZA', 1, 600), it_('beer', 'KINGFISHER', 4, 1200), it_('naan', 'NAAN', 3, 300)],
  charges: [],
};
const c = (p: string, item: string, units: number | null = null): ItemClaim => ({ participantId: p, itemId: item, units });
const person = (id: string, submitted = true): RoomPerson => ({ id, name: id.toUpperCase(), isOwner: id === 'a', submittedAt: submitted ? 1 : null });

describe('claims on one item', () => {
  it('a single item ticked by two people is shared equally (C3)', () => {
    const s = itemClaimStatus(bill.items[0], [c('a', 'pizza'), c('b', 'pizza')]);
    expect(s.state).toBe('claimed');
    expect(s.byPerson).toEqual({ a: 0.5, b: 0.5 });
  });
  it('units on a quantity line: 1 + 2 of 4 is partly claimed (C2)', () => {
    const s = itemClaimStatus(bill.items[1], [c('a', 'beer', 1), c('b', 'beer', 2)]);
    expect(s.state).toBe('partly');
    expect(s.claimed).toBe(3);
  });
  it('"we shared these" splits what is left equally among the sharers', () => {
    const s = itemClaimStatus(bill.items[2], [c('a', 'naan', 1), c('b', 'naan'), c('c', 'naan')]);
    expect(s.state).toBe('claimed');
    expect(s.byPerson).toEqual({ a: 1, b: 1, c: 1 });
  });
  it('sharers with nothing left over is a conflict to fix', () => {
    expect(itemClaimStatus(bill.items[1], [c('a', 'beer', 4), c('b', 'beer')]).state).toBe('over');
  });
});

describe('room check: people and items', () => {
  const all = [c('a', 'pizza'), c('b', 'pizza'), c('a', 'beer', 1), c('b', 'beer', 3), c('c', 'naan')];
  it('complete only when the head count has submitted and every item is claimed', () => {
    const r = roomStatus(bill, [person('a'), person('b'), person('c')], all, 3);
    expect(r.complete).toBe(true);
  });
  it('one person short: items may be covered, but people are not', () => {
    const r = roomStatus(bill, [person('a'), person('b'), person('c', false)], all, 3);
    expect(r.peopleOk).toBe(false);
    expect(r.waitingFor).toEqual(['C']);
    expect(r.complete).toBe(false);
  });
  it('a free-rider who never claims leaves items unclaimed, even with the head count met', () => {
    const r = roomStatus(bill, [person('a'), person('b')], all.filter((x) => x.participantId !== 'c'), 2);
    expect(r.peopleOk).toBe(true);
    expect(r.unclaimed).toEqual(['naan']);
    expect(r.complete).toBe(false);
  });
  it('more people than the head count is pointed out', () => {
    expect(roomStatus(bill, [person('a'), person('b'), person('c')], all, 2).extraPeople).toBe(1);
  });
  it('no head count yet: never complete', () => {
    expect(roomStatus(bill, [person('a')], all, null).complete).toBe(false);
  });
});

describe('claims feed the split', () => {
  const all = [c('a', 'pizza'), c('b', 'pizza'), c('a', 'beer', 1), c('b', 'beer', 3), c('c', 'naan')];
  it('item amounts follow the claims and the split adds up', () => {
    expect(claimedAmount(bill, all, 'a')).toBe(30000 + 30000);
    expect(claimedAmount(bill, all, 'b')).toBe(30000 + 90000);
    const s = splitBill(bill, claimWeights(bill, all), ['a', 'b', 'c']);
    expect(s.unclaimed).toEqual([]);
    expect(s.total).toBe(210000);
  });
});

describe('server checks', () => {
  it('units cannot go past the quantity (C2)', () => {
    expect(checkClaims(bill, [c('b', 'beer', 3)], [c('a', 'beer', 2)])).toMatch(/Only 1 of the 4/);
    expect(checkClaims(bill, [c('b', 'beer', 3)], [c('a', 'beer', 1)])).toBeNull();
  });
  it('a single item takes a tick, not units', () => {
    expect(checkClaims(bill, [], [c('a', 'pizza', 1)])).toBe('Invalid claim.');
  });
  it('unknown items are refused', () => {
    expect(checkClaims(bill, [], [c('a', 'nope')])).toMatch(/no longer on the bill/);
  });
});

describe('names (C10)', () => {
  it('trims, caps at 20 characters and needs a letter', () => {
    expect(cleanName('  Riya  ')).toBe('Riya');
    expect(cleanName('<b>Riya</b>')).toBe('bRiya/b');
    expect(cleanName('x'.repeat(21))).toBeNull();
    expect(cleanName('1234')).toBeNull();
    expect(cleanName('')).toBeNull();
  });
  it('"Rahul K." and "rahul k" are the same name', () => {
    expect(nameKey('Rahul K.')).toBe(nameKey('rahul k'));
  });
});
