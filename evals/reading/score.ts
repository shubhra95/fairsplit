// Scores an AI reading of a bill against its answer key (eval plan, Layer 1). Pure; no AI calls.
// 1. Pair each AI line with a truth line: same amount and a close name first, then the closest name left.
// 2. Count what was found, missed, made up, misplaced, and every field right or wrong.
// 3. Share-correct: three friends tick the same dishes by name on both bills; do their shares match to the paisa?
import { reconcile, roomShares, type BillDraft, type Charge, type Item, type RoomPerson } from '../../core/index';

export interface Score {
  lines: { truth: number; read: number; paired: number; missed: string[]; madeUp: string[] };
  misplaced: string[];          // a tax read as a dish, or a dish read as a tax
  amountsRight: number; qtyRight: number; rateRight: number; rateChecked: number;
  kindRight: number; kindChecked: number;
  charges: { truth: number; paired: number; typeRight: number; amountRight: number; missed: string[]; madeUp: string[] };
  totalRight: boolean;
  perfectBill: boolean;         // every money field exactly right
  shareCorrect: boolean;        // nobody's share changes, to the paisa
  shareDiff: number;            // largest share difference, paise
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
function similarity(a: string, b: string): number {
  const x = norm(a), y = norm(b);
  if (!x.length && !y.length) return 1;
  const d: number[][] = Array.from({ length: x.length + 1 }, (_, i) => [i, ...Array(y.length).fill(0)]);
  for (let j = 1; j <= y.length; j++) d[0][j] = j;
  for (let i = 1; i <= x.length; i++) for (let j = 1; j <= y.length; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
  return 1 - d[x.length][y.length] / Math.max(x.length, y.length);
}

/** Greedy pairing by cost: the closest name first, an exact amount breaking near-ties. Returns [readIndex, truthIndex][]. */
function pair<T>(read: T[], truth: T[], name: (t: T) => string, amount: (t: T) => number | null, minSim = 0.4): [number, number][] {
  const cand: { r: number; t: number; cost: number }[] = [];
  read.forEach((a, r) => truth.forEach((b, t) => {
    const sim = similarity(name(a), name(b));
    const same = amount(a) === amount(b);
    if (sim < minSim && !(same && sim >= 0.2)) return;
    // The name decides; a matching amount only breaks near-ties (a shifted name must not pair by its price).
    cand.push({ r, t, cost: 2 * (1 - sim) + (same ? 0 : 0.5) });
  }));
  cand.sort((a, b) => a.cost - b.cost);
  const ur = new Set<number>(), ut = new Set<number>(), out: [number, number][] = [];
  for (const c of cand) if (!ur.has(c.r) && !ut.has(c.t)) { ur.add(c.r); ut.add(c.t); out.push([c.r, c.t]); }
  return out;
}

const FRIENDS: RoomPerson[] = ['f0', 'f1', 'f2'].map((id) => ({ id, name: id, isOwner: id === 'f0', submittedAt: 1 }));

export function score(read: BillDraft, truth: BillDraft): Score {
  const ri = read.items.filter((i) => !i.isVoid), ti = truth.items.filter((i) => !i.isVoid);
  const pairs = pair(ri, ti, (i) => i.printedName, (i) => i.amount);
  const pr = new Set(pairs.map(([r]) => r)), pt = new Set(pairs.map(([, t]) => t));
  let madeUpItems = ri.filter((_, k) => !pr.has(k));
  let missedItems = ti.filter((_, k) => !pt.has(k));

  const rc = read.charges, tc = truth.charges;
  const cp = pair(rc, tc, (c) => `${c.type} ${c.label}`, (c) => c.amount, 0.3);
  const cr = new Set(cp.map(([r]) => r)), ct = new Set(cp.map(([, t]) => t));
  let madeUpCharges = rc.filter((_, k) => !cr.has(k));
  let missedCharges = tc.filter((_, k) => !ct.has(k));

  // Misplaced: a line read in the wrong list (same amount, close label, other side).
  const misplaced: string[] = [];
  for (const it of [...madeUpItems]) {
    const c = missedCharges.find((x) => x.amount === it.amount);
    if (c) { misplaced.push(`${it.printedName} read as a dish`); madeUpItems = madeUpItems.filter((x) => x !== it); missedCharges = missedCharges.filter((x) => x !== c); }
  }
  for (const c of [...madeUpCharges]) {
    const it = missedItems.find((x) => x.amount === c.amount);
    if (it) { misplaced.push(`${it.printedName} read as a charge`); madeUpCharges = madeUpCharges.filter((x) => x !== c); missedItems = missedItems.filter((x) => x !== it); }
  }

  let amountsRight = 0, qtyRight = 0, rateRight = 0, rateChecked = 0, kindRight = 0, kindChecked = 0;
  const rKinds = reconcile(read).analysis.kinds, tKinds = reconcile(truth).analysis.kinds;
  for (const [r, t] of pairs) {
    const a = ri[r], b = ti[t];
    if (a.amount === b.amount) amountsRight++;
    if (a.qty === b.qty) qtyRight++;
    if (b.unitPrice !== null) { rateChecked++; if (a.unitPrice === b.unitPrice) rateRight++; }
    if (b.kind !== 'unclear') { kindChecked++; if ((rKinds[a.id] ?? a.kind) === (tKinds[b.id] ?? b.kind)) kindRight++; }
  }
  let typeRight = 0, chargeAmountRight = 0;
  for (const [r, t] of cp) { if (rc[r].type === tc[t].type) typeRight++; if (rc[r].amount === tc[t].amount) chargeAmountRight++; }
  const totalRight = read.totalPrinted === truth.totalPrinted;

  const perfectBill = madeUpItems.length === 0 && missedItems.length === 0 && misplaced.length === 0
    && amountsRight === pairs.length && madeUpCharges.length === 0 && missedCharges.length === 0
    && chargeAmountRight === cp.length && totalRight && kindRight === kindChecked;

  // Same dishes, ticked by name: truth line k → friend k mod 3; read lines follow the truth line they paired with.
  const who = new Map<string, string>();
  ti.forEach((b, k) => who.set(b.id, `f${k % 3}`));
  const tClaims = ti.map((b) => ({ itemId: b.id, participantId: who.get(b.id)! }));
  const pairedTo = new Map(pairs.map(([r, t]) => [ri[r].id, ti[t].id]));
  const rClaims = ri.map((a) => ({ itemId: a.id, participantId: who.get(pairedTo.get(a.id) ?? '') ?? 'f0' }));
  const ts = roomShares(truth, FRIENDS, tClaims), rs = roomShares(read, FRIENDS, rClaims);
  const shareDiff = Math.max(...FRIENDS.map((f) => Math.abs(ts.people[f.id].total - rs.people[f.id].total)));

  return {
    lines: { truth: ti.length, read: ri.length, paired: pairs.length, missed: missedItems.map((i) => i.printedName), madeUp: madeUpItems.map((i) => i.printedName) },
    misplaced, amountsRight, qtyRight, rateRight, rateChecked, kindRight, kindChecked,
    charges: { truth: tc.length, paired: cp.length, typeRight, amountRight: chargeAmountRight, missed: missedCharges.map((c) => c.label), madeUp: madeUpCharges.map((c) => c.label) },
    totalRight, perfectBill, shareCorrect: shareDiff === 0, shareDiff,
  };
}

/** Roll many bills up into the eval plan's metrics. */
export function scorecard(scores: Score[]) {
  const sum = (f: (s: Score) => number) => scores.reduce((a, s) => a + f(s), 0);
  const r = (a: number, b: number) => (b ? a / b : 1);
  const read = sum((s) => s.lines.read), truthLines = sum((s) => s.lines.truth);
  return {
    bills: scores.length,
    shareCorrectRate: r(sum((s) => +s.shareCorrect), scores.length),
    perfectBillRate: r(sum((s) => +s.perfectBill), scores.length),
    lineRecall: r(sum((s) => s.lines.paired), truthLines),
    madeUpLineRate: r(sum((s) => s.lines.madeUp.length), read),
    amountAccuracy: r(sum((s) => s.amountsRight), sum((s) => s.lines.paired)),
    qtyAccuracy: r(sum((s) => s.qtyRight), sum((s) => s.lines.paired)),
    rateAccuracy: r(sum((s) => s.rateRight), sum((s) => s.rateChecked)),
    itemOrChargeAccuracy: 1 - r(sum((s) => s.misplaced.length), truthLines + sum((s) => s.charges.truth)),
    chargeTypeAccuracy: r(sum((s) => s.charges.typeRight), sum((s) => s.charges.paired)),
    foodOrAlcoholAccuracy: r(sum((s) => s.kindRight), sum((s) => s.kindChecked)),
    printedTotalAccuracy: r(sum((s) => +s.totalRight), scores.length),
  };
}

export type { Charge, Item };
