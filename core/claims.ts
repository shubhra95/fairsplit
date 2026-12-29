// Claiming items in the bill room, live shares, and the check before publishing
// (PRD: claiming C1, C3, C10, C15; room R1–R12). Pure and deterministic: the browser shows it live,
// the server enforces it.
//
// Claiming is tick-only: whoever ticks an item shares its whole amount (all its quantity) equally.
import type { BillDraft, Item } from './types';
import { allocate, splitBill, type Claim, type PersonShare } from './split';
import type { Group } from './analyze';

/** One person's tick on one item. `units` is kept for older rows and always ignored: a tick is an equal share. */
export interface ItemClaim { participantId: string; itemId: string; units?: number | null }

export interface RoomPerson {
  id: string;
  name: string;
  isOwner: boolean;
  submittedAt: number | null;
  /** The share total (paise) this person confirmed with "My share looks right", or null. */
  approvedTotal?: number | null;
}

export interface ItemClaimStatus {
  claimedBy: string[];   // participant ids, in the order they joined
  each: number;          // paise per person (before taxes), for display
}

export type RoomStage = 'collecting' | 'checking' | 'ready' | 'published';

export interface RoomStatus {
  headCount: number | null;
  joined: number;
  submitted: number;
  waitingFor: string[];        // joined but not submitted (names)
  peopleOk: boolean;           // submitted >= head count
  extraPeople: number;         // joined beyond the head count
  items: Record<string, ItemClaimStatus>;
  unclaimed: string[];         // item ids nobody has ticked
  itemsOk: boolean;
  claimedPct: number;          // share of the item amount claimed so far, 0–100 (whole number, 100 only when all claimed)
  checked: number;             // people whose "looks right" still matches their share
  notChecked: string[];        // names of people who haven't checked, or whose share changed since
  complete: boolean;           // everyone expected has submitted AND every item is claimed
  stage: RoomStage;
}

export const MAX_PEOPLE = 20;
export const MAX_NAME = 20;
/** The pseudo-person who holds unclaimed items, so their taxes aren't pushed onto others while claiming is open. */
export const UNCLAIMED = '__unclaimed';

const activeItems = (bill: BillDraft) => bill.items.filter((i) => !i.isVoid && (i.amount ?? 0) !== 0);

export function itemClaimStatus(item: Item, claims: ItemClaim[], order: string[] = []): ItemClaimStatus {
  const ids = [...new Set(claims.filter((c) => c.itemId === item.id).map((c) => c.participantId))];
  ids.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return { claimedBy: ids, each: ids.length ? Math.round((item.amount ?? 0) / ids.length) : 0 };
}

/** Claims as equal weights for the split engine (core/split.ts). Unclaimed items go to UNCLAIMED when asked. */
export function claimWeights(bill: BillDraft, claims: ItemClaim[], withUnclaimed = false, order: string[] = []): Claim[] {
  const out: Claim[] = [];
  for (const i of bill.items.filter((x) => !x.isVoid)) {
    const s = itemClaimStatus(i, claims, order);
    for (const p of s.claimedBy) out.push({ itemId: i.id, personId: p, weight: 1 });
    if (!s.claimedBy.length && withUnclaimed) out.push({ itemId: i.id, personId: UNCLAIMED, weight: 1 });
  }
  return out;
}

export interface ShareLine { itemId: string; name: string; amount: number; sharedBy: number; mine: number }

export interface RoomShare extends PersonShare {
  lines: ShareLine[];       // the items this person's share comes from
  taxes: number;            // their part of all taxes and charges, plus rounding
}

export interface RoomShares {
  people: Record<string, RoomShare>;
  unclaimed: RoomShare | null;   // what nobody has claimed yet, with its taxes
  total: number;                 // equals the final amount to split
}

/**
 * Everyone's share right now: items they ticked (split equally with whoever else ticked them) plus their
 * proportional part of each tax and charge (PRD tax rules). Unclaimed items are held separately with their
 * own taxes, so others' shares don't jump around while claiming is still open.
 */
export function roomShares(bill: BillDraft, people: RoomPerson[], claims: ItemClaim[]): RoomShares {
  const ids = people.map((p) => p.id);
  const known = claims.filter((c) => ids.includes(c.participantId));
  const s = splitBill(bill, claimWeights(bill, known, true, ids), [...ids, UNCLAIMED]);
  const order = ids;
  const lines = (pid: string): ShareLine[] => {
    const out: ShareLine[] = [];
    for (const i of activeItems(bill)) {
      const st = itemClaimStatus(i, known, order);
      const holders = st.claimedBy.length ? st.claimedBy : [UNCLAIMED];
      if (!holders.includes(pid)) continue;
      out.push({ itemId: i.id, name: i.readableName || i.printedName || 'Item', amount: i.amount ?? 0, sharedBy: holders.length, mine: 0 });
    }
    return out;
  };
  const build = (pid: string): RoomShare => {
    const ps = s.people[pid];
    const ls = lines(pid);
    // Exact item parts come from the split engine (largest remainder per item); show them per line.
    const perItem = itemParts(bill, known, ids, pid);
    for (const l of ls) l.mine = perItem[l.itemId] ?? 0;
    const taxes = ps.total - ps.items;
    return { ...ps, lines: ls, taxes };
  };
  const out: Record<string, RoomShare> = {};
  for (const p of ids) out[p] = build(p);
  const un = build(UNCLAIMED);
  return { people: out, unclaimed: un.total !== 0 || un.lines.length ? un : null, total: s.total };
}

/** Each person's exact paise of each item, using the same allocation as the split engine. */
function itemParts(bill: BillDraft, claims: ItemClaim[], ids: string[], pid: string): Record<string, number> {
  // Same split as the engine (core/split.ts): equal parts, spare paise going round from the item's turn.
  const out: Record<string, number> = {};
  bill.items.filter((i) => !i.isVoid && i.amount !== null).forEach((i, turn) => {
    if ((i.amount ?? 0) === 0) return;
    const st = itemClaimStatus(i, claims, ids);
    const holders = st.claimedBy.length ? st.claimedBy : [UNCLAIMED];
    const k = holders.indexOf(pid);
    if (k < 0) return;
    out[i.id] = allocate(i.amount as number, holders.map(() => 1), turn % holders.length)[k];
  });
  return out;
}

export function roomStatus(
  bill: BillDraft, people: RoomPerson[], claims: ItemClaim[], headCount: number | null, publishedAt: number | null = null,
): RoomStatus {
  const ids = people.map((p) => p.id);
  const known = claims.filter((c) => ids.includes(c.participantId));
  const active = activeItems(bill);
  const items: Record<string, ItemClaimStatus> = {};
  for (const i of active) items[i.id] = itemClaimStatus(i, known, ids);
  const unclaimed = active.filter((i) => !items[i.id].claimedBy.length).map((i) => i.id);
  const total = active.reduce((s, i) => s + Math.abs(i.amount ?? 0), 0);
  const claimedAmt = active.filter((i) => items[i.id].claimedBy.length).reduce((s, i) => s + Math.abs(i.amount ?? 0), 0);
  const itemsOk = unclaimed.length === 0 && active.length > 0;
  // 100% only when truly everything is claimed; otherwise round down so 99.6% shows as 99%.
  const claimedPct = itemsOk ? 100 : total ? Math.min(99, Math.floor((claimedAmt * 100) / total)) : 0;
  const submitted = people.filter((p) => p.submittedAt !== null).length;
  const peopleOk = headCount !== null && submitted >= headCount;
  const shares = roomShares(bill, people, known);
  const isChecked = (p: RoomPerson) => p.approvedTotal !== null && p.approvedTotal !== undefined && p.approvedTotal === shares.people[p.id]?.total;
  const checked = people.filter(isChecked).length;
  const complete = peopleOk && itemsOk;
  const stage: RoomStage = publishedAt ? 'published' : !complete ? 'collecting' : checked < people.length ? 'checking' : 'ready';
  return {
    headCount,
    joined: people.length,
    submitted,
    waitingFor: people.filter((p) => p.submittedAt === null).map((p) => p.name),
    peopleOk,
    extraPeople: headCount === null ? 0 : Math.max(0, people.length - headCount),
    items,
    unclaimed,
    itemsOk,
    claimedPct,
    checked,
    notChecked: people.filter((p) => !isChecked(p)).map((p) => p.name),
    complete,
    stage,
  };
}

/** The item amount a person has claimed so far (before taxes and charges). */
export function claimedAmount(bill: BillDraft, claims: ItemClaim[], personId: string): number {
  return Object.values(itemParts(bill, claims, [...new Set(claims.map((c) => c.participantId))], personId))
    .reduce((s, x) => s + x, 0);
}

/** Name rules (C10, PRD privacy): trimmed, 1–20 characters, plain text; unique per bill ignoring case and spaces. */
export function cleanName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const name = raw.replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim();
  if (name.length < 1 || name.length > MAX_NAME) return null;
  if (!/\p{L}/u.test(name)) return null; // must contain a letter
  return name;
}
export const nameKey = (name: string) => name.toLowerCase().replace(/[\s.]+/g, '');

/** Check a person's new set of ticks. Returns an error message, or null when it's fine. */
export function checkClaims(bill: BillDraft, mine: ItemClaim[]): string | null {
  const ids = new Set(bill.items.filter((i) => !i.isVoid).map((i) => i.id));
  const seen = new Set<string>();
  for (const c of mine) {
    if (!ids.has(c.itemId)) return 'One of these items is no longer on the bill. Refresh the page.';
    if (seen.has(c.itemId)) return 'An item was ticked twice.';
    seen.add(c.itemId);
  }
  return null;
}

export type { Group };
