// Room status bookkeeping and name rules, case by case (eval plan, Layer 3 stage rules; PRD R1–R12, C10).
import { describe, expect, it } from 'vitest';
import { claimWeights, cleanName, claimedAmount, checkClaims, nameKey, roomShares, roomStatus, UNCLAIMED, type BillDraft, type Item, type RoomPerson } from '../index';

const item = (id: string, rupees: number, extra: Partial<Item> = {}): Item => ({
  id, printedName: id.toUpperCase(), readableName: null, qty: 1, unitPrice: rupees * 100, amount: rupees * 100,
  kind: 'food', confidence: 'high', isVoid: false, source: 'ai', edited: false, kindBy: 'ai', ...extra,
});
const bill = (items: Item[]): BillDraft => ({
  restaurant: 'R', billDate: null, items, charges: [], subtotalPrinted: null, totalPrinted: items.filter((i) => !i.isVoid).reduce((a, i) => a + (i.amount ?? 0), 0),
});
const person = (id: string, submitted = true, approvedTotal?: number | null): RoomPerson => ({ id, name: id.toUpperCase(), isOwner: id === 'a', submittedAt: submitted ? 1 : null, approvedTotal });
const b = bill([item('x', 100), item('y', 200), item('free', 0), item('gone', 50, { isVoid: true })]);
const all = [{ itemId: 'x', participantId: 'a' }, { itemId: 'y', participantId: 'b' }];

describe('room status', () => {
  it('head count not set: people never counted as complete, no extra people', () => {
    const s = roomStatus(b, [person('a'), person('b')], all, null);
    expect([s.peopleOk, s.extraPeople, s.complete, s.stage]).toEqual([false, 0, false, 'collecting']);
  });
  it('submitted exactly the head count is enough; one short is not', () => {
    expect(roomStatus(b, [person('a'), person('b')], all, 2).peopleOk).toBe(true);
    expect(roomStatus(b, [person('a'), person('b', false)], all, 2).peopleOk).toBe(false);
  });
  it('lists who is still ticking, by name, and counts people beyond the head count', () => {
    const s = roomStatus(b, [person('a'), person('b', false), person('c', false)], all, 2);
    expect(s.waitingFor).toEqual(['B', 'C']);
    expect(s.extraPeople).toBe(1);
    expect(s.joined).toBe(3);
    expect(s.submitted).toBe(1);
  });
  it('₹0 and void lines are not items to claim', () => {
    const s = roomStatus(b, [person('a'), person('b')], all, 2);
    expect(Object.keys(s.items).sort()).toEqual(['x', 'y']);
    expect([s.itemsOk, s.claimedPct, s.unclaimed]).toEqual([true, 100, []]);
  });
  it('an empty bill is never "all claimed"', () => {
    expect(roomStatus(bill([]), [person('a')], [], 1).itemsOk).toBe(false);
  });
  it('a check counts only when it matches the current share exactly; missing or old checks do not', () => {
    const ppl = [person('a', true, 10000), person('b', true, null)];
    const s1 = roomStatus(b, ppl, all, 2);
    expect([s1.checked, s1.notChecked, s1.stage]).toEqual([1, ['B'], 'checking']);
    const s2 = roomStatus(b, [person('a', true, 10000), person('b', true, 20000)], all, 2);
    expect([s2.checked, s2.stage]).toEqual([2, 'ready']);
    const s3 = roomStatus(b, [person('a', true, 10001), person('b', true, 20000)], all, 2);
    expect([s3.checked, s3.notChecked]).toEqual([1, ['A']]);
    expect(roomStatus(b, [person('a', true, undefined)], all, 1).checked).toBe(0);
  });
  it('published wins over every other stage', () => {
    expect(roomStatus(b, [person('a', false)], [], 5, 123).stage).toBe('published');
  });
  it('claimers are listed in the order people joined, not the order they ticked', () => {
    const s = roomStatus(b, [person('a'), person('b'), person('c')], [{ itemId: 'x', participantId: 'c' }, { itemId: 'x', participantId: 'a' }], 3);
    expect(s.items.x.claimedBy).toEqual(['a', 'c']);
    expect(s.items.x.each).toBe(5000);
  });
});

describe('claims and shares plumbing', () => {
  it('unclaimed items go to the reserved holder only when asked', () => {
    expect(claimWeights(b, [], false)).toEqual([]);
    expect(claimWeights(b, [], true).map((c) => [c.itemId, c.personId])).toEqual([['x', UNCLAIMED], ['y', UNCLAIMED], ['free', UNCLAIMED]]);
  });
  it('the unclaimed holder disappears once everything is claimed', () => {
    expect(roomShares(b, [person('a'), person('b')], all).unclaimed).toBeNull();
    const open = roomShares(b, [person('a'), person('b')], [all[0]]);
    expect(open.unclaimed?.total).toBe(20000);
    expect(open.unclaimed?.lines.map((l) => [l.itemId, l.sharedBy])).toEqual([['y', 1]]);
  });
  it('share lines name the item, how many shared it and each person’s part; taxes are the rest', () => {
    const r = roomShares(b, [person('a'), person('b')], [...all, { itemId: 'x', participantId: 'b' }]);
    expect(r.people.b.lines.map((l) => [l.name, l.sharedBy, l.mine])).toEqual([['X', 2, 5000], ['Y', 1, 20000]]);
    expect(r.people.b.taxes).toBe(r.people.b.total - r.people.b.items);
  });
  it('claimed amount: what a person has ticked so far, before taxes', () => {
    expect(claimedAmount(b, [...all, { itemId: 'x', participantId: 'b' }], 'b')).toBe(25000);
    expect(claimedAmount(b, all, 'nobody')).toBe(0);
  });
  it('ticks on void or unknown items, and double ticks, are refused', () => {
    expect(checkClaims(b, [{ itemId: 'gone', participantId: 'a' }])).toMatch(/no longer on the bill/);
    expect(checkClaims(b, [{ itemId: 'x', participantId: 'a' }, { itemId: 'x', participantId: 'a' }])).toMatch(/twice/);
    expect(checkClaims(b, [{ itemId: 'x', participantId: 'a' }])).toBeNull();
  });
});

describe('names', () => {
  it.each([
    ['  Ram   K  ', 'Ram K'], ['<b>Riya</b>', 'bRiya/b'], ['Zoë', 'Zoë'], ['आदित्य', 'आदित्य'], ['A'.repeat(20), 'A'.repeat(20)],
  ])('%s → %s', (raw, out) => expect(cleanName(raw)).toBe(out));
  it.each([[''], ['   '], ['A'.repeat(21)], ['123'], ['!!'], [null], [42]])('%s is refused', (raw) => expect(cleanName(raw)).toBeNull());
  it('control characters are stripped', () => expect(cleanName('Ri\u0007ya')).toBe('Riya'));
  it('names match ignoring case, spaces and dots', () => {
    expect(nameKey('Rahul K.')).toBe(nameKey('rahulk'));
    expect(nameKey('Rahul K')).not.toBe(nameKey('Rahul J'));
  });
});
