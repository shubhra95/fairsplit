// Rules that must hold on every bill (eval plan, Layer 2 §1), checked on thousands of random bills.
// fast-check shrinks any failure to the smallest bill that breaks the rule.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { allocate, reconcile, roomShares, roundTotals, UNCLAIMED, type BillDraft, type Charge, type Item, type ItemClaim, type RoomPerson } from '../index';

const RUNS = Number(process.env.PROP_RUNS ?? 400);

interface Spec {
  items: { amount: number; alcohol: boolean }[];
  people: number;
  ticks: number[][];          // per item: indexes of people who ticked it
  gst: boolean; vat: boolean; sc: number; discount: number; packaging: number; rounding: boolean;
}

const halfUp = (x: number) => Math.sign(x) * Math.floor(Math.abs(x) + 0.5);

function build(s: Spec, scale = 1): BillDraft {
  const items: Item[] = s.items.map((x, k) => ({
    id: `i${k}`, printedName: `ITEM ${k}`, readableName: null, qty: 1, unitPrice: x.amount * scale, amount: x.amount * scale,
    kind: x.alcohol ? 'alcohol' : 'food', confidence: 'high', isVoid: false, source: 'ai', edited: false, kindBy: 'ai',
  }));
  const charges: Charge[] = [];
  const add = (label: string, type: Charge['type'], amount: number) =>
    charges.push({ id: `c${charges.length}`, label, type, amount, confidence: 'high', source: 'ai', edited: false });
  const food = items.filter((i) => i.kind === 'food').reduce((a, i) => a + (i.amount as number), 0);
  const alc = items.filter((i) => i.kind === 'alcohol').reduce((a, i) => a + (i.amount as number), 0);
  const all = food + alc;
  let factor = 1;
  if (s.discount) {
    const d = -halfUp((all * s.discount) / 100);
    factor = (all + d) / all;
    add(`Discount ${s.discount}%`, 'discount', d);
  }
  if (s.sc) add(`Service Charge ${s.sc}%`, 'service_charge', halfUp((all * factor * s.sc) / 100));
  if (s.gst && food > 0) {
    const g = halfUp((food * factor * 2.5) / 100);
    add('CGST @ 2.5%', 'cgst', g);
    add('SGST @ 2.5%', 'sgst', g);
  }
  if (s.vat && alc > 0) add('VAT @ 10%', 'vat', halfUp((alc * factor * 10) / 100));
  if (s.packaging) add('Packaging', 'packaging', s.packaging * scale);
  const computed = all + charges.reduce((a, c) => a + (c.amount as number), 0);
  const total = s.rounding ? Math.round(computed / 100) * 100 : computed;
  return { restaurant: 'Prop', billDate: null, items, charges, subtotalPrinted: null, totalPrinted: total };
}

const spec: fc.Arbitrary<Spec> = fc.record({
  items: fc.array(fc.record({ amount: fc.integer({ min: 20, max: 1500 }).map((r) => r * 100), alcohol: fc.boolean() }), { minLength: 1, maxLength: 10 }),
  people: fc.integer({ min: 1, max: 8 }),
  gst: fc.boolean(), vat: fc.boolean(),
  sc: fc.constantFrom(0, 0, 5, 10), discount: fc.constantFrom(0, 0, 0, 10, 20),
  packaging: fc.constantFrom(0, 0, 0, 3000), rounding: fc.boolean(),
  ticks: fc.constant([] as number[][]),
}).chain((s) => fc.tuple(...s.items.map(() => fc.subarray([...Array(s.people).keys()]))).map((ticks) => ({ ...s, ticks })));

const persons = (n: number): RoomPerson[] => [...Array(n).keys()].map((k) => ({ id: `p${k}`, name: `P${k}`, isOwner: k === 0, submittedAt: 1 }));
const claimsOf = (s: Spec): ItemClaim[] => s.ticks.flatMap((who, k) => who.map((p) => ({ itemId: `i${k}`, participantId: `p${p}` })));
const shares = (b: BillDraft, people: RoomPerson[], claims: ItemClaim[]) => roomShares(b, people, claims);
const totalOf = (r: ReturnType<typeof shares>, id: string) => (id === UNCLAIMED ? r.unclaimed?.total ?? 0 : r.people[id].total);
// Each rounded split can move a share by at most 1 paisa: items + charge parts + rounding.
const slack = (b: BillDraft) => b.items.length + 2 * b.charges.length + 2;

const prop = (name: string, body: (s: Spec) => void) =>
  it(name, () => fc.assert(fc.property(spec, body), { numRuns: RUNS, seed: 20261229 }));

describe('Rules that must hold on every bill', () => {
  prop('nothing lost, nothing extra: shares plus unclaimed equal the bill amount, to the paisa', (s) => {
    const b = build(s);
    const r = shares(b, persons(s.people), claimsOf(s));
    const sum = Object.values(r.people).reduce((a, p) => a + p.total, 0) + (r.unclaimed?.total ?? 0);
    expect(sum).toBe(b.totalPrinted);
  });

  prop('one person ticks everything: their share is the whole bill', (s) => {
    const b = build(s);
    const claims = b.items.map((i) => ({ itemId: i.id, participantId: 'p0' }));
    const r = shares(b, persons(s.people), claims);
    expect(r.people.p0.total).toBe(b.totalPrinted);
  });

  prop('everyone ticks everything: shares are equal, within rounding', (s) => {
    const b = build(s);
    const ppl = persons(s.people);
    const claims = b.items.flatMap((i) => ppl.map((p) => ({ itemId: i.id, participantId: p.id })));
    const t = Object.values(shares(b, ppl, claims).people).map((p) => p.total);
    expect(Math.max(...t) - Math.min(...t)).toBeLessThanOrEqual(1);
  });

  prop('same ticks, same share, within rounding', (s) => {
    if (s.people < 2) return;
    const b = build(s);
    const twin = { ...s, people: s.people + 1, ticks: s.ticks.map((w) => (w.includes(0) ? [...w, s.people] : w)) };
    const r = shares(b, persons(twin.people), claimsOf(twin));
    expect(Math.abs(r.people.p0.total - r.people[`p${s.people}`].total)).toBeLessThanOrEqual(1);
  });

  prop('order of people does not matter, beyond rounding', (s) => {
    const b = build(s);
    const ppl = persons(s.people);
    const a = shares(b, ppl, claimsOf(s));
    const z = shares(b, [...ppl].reverse(), claimsOf(s));
    for (const p of ppl) expect(Math.abs(a.people[p.id].total - z.people[p.id].total)).toBeLessThanOrEqual(slack(b));
  });

  prop('order of items does not matter, beyond rounding', (s) => {
    const b = build(s);
    const flipped = { ...b, items: [...b.items].reverse() };
    const a = shares(b, persons(s.people), claimsOf(s));
    const z = shares(flipped, persons(s.people), claimsOf(s));
    for (const p of Object.keys(a.people)) expect(Math.abs(a.people[p].total - z.people[p].total)).toBeLessThanOrEqual(slack(b));
  });

  prop('no VAT without alcohol, no food GST without food', (s) => {
    const b = build(s);
    const r = shares(b, persons(s.people), claimsOf(s));
    const a = reconcile(b).analysis;
    const vat = b.charges.filter((c) => c.type === 'vat').map((c) => c.id);
    const gst = b.charges.filter((c) => c.type === 'cgst' || c.type === 'sgst').map((c) => c.id);
    s.ticks.forEach(() => undefined);
    for (const [pid, ps] of Object.entries(r.people)) {
      const mine = b.items.filter((i) => s.ticks[Number(i.id.slice(1))].includes(Number(pid.slice(1))));
      const kinds = new Set(mine.map((i) => a.kinds[i.id]));
      if (!kinds.has('alcohol')) for (const id of vat) expect(ps.charges[id] ?? 0).toBe(0);
      if (!kinds.has('food')) for (const id of gst) expect(ps.charges[id] ?? 0).toBe(0);
    }
  });

  prop('ticking one more item raises your share and lowers no one else who ticked it', (s) => {
    const b = build(s);
    const k = s.ticks.findIndex((w) => !w.includes(0));
    if (k < 0) return;
    const before = shares(b, persons(s.people), claimsOf(s));
    const more = { ...s, ticks: s.ticks.map((w, j) => (j === k ? [0, ...w] : w)) };
    const after = shares(b, persons(s.people), claimsOf(more));
    expect(after.people.p0.total).toBeGreaterThan(before.people.p0.total);
    for (const p of s.ticks[k]) expect(after.people[`p${p}`].total).toBeLessThanOrEqual(before.people[`p${p}`].total + slack(b));
  });

  prop('unclaimed items keep their own taxes: claiming them later leaves everyone else unchanged', (s) => {
    const b = build(s);
    const open = shares(b, persons(s.people), claimsOf(s));
    const late = s.people; // a new person who ticks exactly the unclaimed items
    const done = { ...s, people: s.people + 1, ticks: s.ticks.map((w) => (w.length ? w : [late])) };
    const closed = shares(b, persons(done.people), claimsOf(done));
    for (const p of Object.keys(open.people)) expect(closed.people[p].total).toBe(open.people[p].total);
    expect(closed.people[`p${late}`].total).toBe(totalOf(open, UNCLAIMED));
  });

  prop('prices scale: doubling every amount doubles every share, within rounding', (s) => {
    if (s.rounding) return; // a printed total rounded to the rupee does not double exactly
    const b1 = build(s), b2 = build(s, 2);
    const r1 = shares(b1, persons(s.people), claimsOf(s)), r2 = shares(b2, persons(s.people), claimsOf(s));
    for (const p of Object.keys(r1.people)) expect(Math.abs(r2.people[p].total - 2 * r1.people[p].total)).toBeLessThanOrEqual(2 * slack(b1));
  });

  prop('never negative without a discount', (s) => {
    if (s.discount) return;
    const r = shares(build(s), persons(s.people), claimsOf(s));
    for (const p of Object.values(r.people)) expect(p.total).toBeGreaterThanOrEqual(0);
  });

  prop('the breakdown adds up: each person\'s lines make their total, and each line is fully shared out', (s) => {
    const b = build(s);
    const r = shares(b, persons(s.people), claimsOf(s));
    const everyone = [...Object.values(r.people), ...(r.unclaimed ? [r.unclaimed] : [])];
    for (const p of everyone) {
      const charges = Object.values(p.charges).reduce((a, x) => a + x, 0);
      expect(p.items + charges + p.rounding).toBe(p.total);
      expect(p.lines.reduce((a, l) => a + l.mine, 0)).toBe(p.items);
      expect(Math.abs(p.rounding)).toBeLessThanOrEqual(100 + slack(b)); // a paisa per line, plus at most ₹1 of bill rounding
    }
    if (reconcile(b).mode === 'added') {
      for (const c of b.charges) expect(everyone.reduce((a, p) => a + (p.charges[c.id] ?? 0), 0)).toBe(c.amount);
    }
    for (const i of b.items) {
      const mine = everyone.flatMap((p) => p.lines.filter((l) => l.itemId === i.id).map((l) => l.mine));
      expect(mine.reduce((a, x) => a + x, 0)).toBe(i.amount);
    }
    const ex = (k: number) => Math.round((b.totalPrinted as number) - b.items.reduce((a, i) => a + (i.amount as number), 0) - b.charges.reduce((a, c) => a + (c.amount as number), 0)) * k;
    if (!r.unclaimed && reconcile(b).mode === 'added') expect(everyone.reduce((a, p) => a + p.rounding, 0)).toBe(ex(1));
  });
});

describe('Rounding helpers', () => {
  it('allocate: whole paise that add up, the spare paisa going round from the starting seat', () => {
    expect(allocate(100, [1, 1, 1], 0)).toEqual([34, 33, 33]);
    expect(allocate(100, [1, 1, 1], 1)).toEqual([33, 34, 33]);
    expect(allocate(100, [1, 1, 1], 2)).toEqual([33, 33, 34]);
    expect(allocate(101, [1, 1, 1], 2)).toEqual([34, 33, 34]);
    expect(allocate(-100, [1, 1, 1], 1)).toEqual([-33, -34, -33]);
    expect(allocate(0, [1, 1], 0)).toEqual([0, 0]);
    expect(allocate(5, [], 0)).toEqual([]);
  });
  it('allocate: people with nothing in the line are skipped when the turn goes round', () => {
    expect(allocate(101, [1, 0, 1], 0)).toEqual([51, 0, 50]);
    expect(allocate(101, [1, 0, 1], 1)).toEqual([50, 0, 51]);
  });
  it('allocate: by weight first, the turn only breaks ties', () => {
    expect(allocate(100, [2, 1], 1)).toEqual([67, 33]);
    expect(allocate(10, [0, 0], 0)).toEqual([5, 5]);
  });
  it('roundTotals: nearest whole paise that hit the target, largest fraction first, earlier person on a tie', () => {
    expect(roundTotals([1.5, 1.5], 3)).toEqual([2, 1]);
    expect(roundTotals([1.2, 1.8], 3)).toEqual([1, 2]);
    expect(roundTotals([-1.5, 4.5], 3)).toEqual([-1, 4]);
    expect(roundTotals([0.4, 0.4, 0.2], 1)).toEqual([1, 0, 0]);
    expect(roundTotals([2.9999999, 1], 4)).toEqual([3, 1]);
    expect(roundTotals([1.6, 1.6], 2)).toEqual([1, 1]);
    expect(roundTotals([1.1, 1.1], 1)).toEqual([1, 0]);
  });
});
