// Claiming items in the bill room (PRD: claiming C1–C3, C10, C15; room check R1–R6).
// Pure and deterministic: the browser shows it live, the server enforces it.
import type { BillDraft, Item } from './types';
import type { Claim } from './split';

/** One person's claim on one item. units = how many they had; null = "I shared this" (equal share). */
export interface ItemClaim { participantId: string; itemId: string; units: number | null }

export interface RoomPerson { id: string; name: string; isOwner: boolean; submittedAt: number | null }

export type ItemClaimState = 'unclaimed' | 'partly' | 'claimed' | 'over';

export interface ItemClaimStatus {
  state: ItemClaimState;
  qty: number;
  claimed: number;                  // units covered so far
  byPerson: Record<string, number>; // participant -> units (may be fractional when shared)
  sharers: string[];                // participants who ticked "shared"
}

export interface RoomStatus {
  headCount: number | null;
  joined: number;
  submitted: number;
  waitingFor: string[];     // joined but not submitted (names)
  peopleOk: boolean;        // submitted >= head count
  extraPeople: number;      // joined beyond the head count
  items: Record<string, ItemClaimStatus>;
  unclaimed: string[];      // item ids not fully claimed
  over: string[];           // item ids claimed past their quantity
  itemsOk: boolean;
  complete: boolean;        // everyone expected has submitted AND every item is fully claimed
}

export const MAX_PEOPLE = 20;
export const MAX_NAME = 20;

/** Items with a whole quantity above 1 are claimed by units with a stepper (C2); others by a tick. */
export const byUnits = (i: Item) => Number.isInteger(i.qty) && i.qty > 1;

const EPS = 1e-9;

export function itemClaimStatus(item: Item, claims: ItemClaim[]): ItemClaimStatus {
  const mine = claims.filter((c) => c.itemId === item.id);
  const byPerson: Record<string, number> = {};
  const qty = byUnits(item) ? item.qty : 1;
  if (!mine.length) return { state: 'unclaimed', qty, claimed: 0, byPerson, sharers: [] };

  if (!byUnits(item)) {
    // A single item ticked by several people is shared between them equally (C3).
    for (const c of mine) byPerson[c.participantId] = 1 / mine.length;
    return { state: 'claimed', qty, claimed: 1, byPerson, sharers: mine.map((c) => c.participantId) };
  }

  const units = mine.filter((c) => c.units !== null);
  const sharers = mine.filter((c) => c.units === null).map((c) => c.participantId);
  const counted = units.reduce((s, c) => s + (c.units as number), 0);
  for (const c of units) byPerson[c.participantId] = c.units as number;
  const rest = qty - counted;
  if (sharers.length && rest > EPS) for (const p of sharers) byPerson[p] = rest / sharers.length;
  else for (const p of sharers) byPerson[p] = 0;
  const claimed = counted + (sharers.length && rest > 0 ? rest : 0);
  let state: ItemClaimState;
  if (counted > qty + EPS || (sharers.length > 0 && rest <= EPS)) state = 'over';
  else if (Math.abs(claimed - qty) < EPS) state = 'claimed';
  else state = 'partly';
  return { state, qty, claimed: Math.min(claimed, qty), byPerson, sharers };
}

export function roomStatus(bill: BillDraft, people: RoomPerson[], claims: ItemClaim[], headCount: number | null): RoomStatus {
  const active = bill.items.filter((i) => !i.isVoid && (i.amount ?? 0) !== 0);
  const items: Record<string, ItemClaimStatus> = {};
  for (const i of active) items[i.id] = itemClaimStatus(i, claims);
  const unclaimed = active.filter((i) => items[i.id].state === 'unclaimed' || items[i.id].state === 'partly').map((i) => i.id);
  const over = active.filter((i) => items[i.id].state === 'over').map((i) => i.id);
  const submitted = people.filter((p) => p.submittedAt !== null).length;
  const peopleOk = headCount !== null && submitted >= headCount;
  const itemsOk = unclaimed.length === 0 && over.length === 0;
  return {
    headCount,
    joined: people.length,
    submitted,
    waitingFor: people.filter((p) => p.submittedAt === null).map((p) => p.name),
    peopleOk,
    extraPeople: headCount === null ? 0 : Math.max(0, people.length - headCount),
    items,
    unclaimed,
    over,
    itemsOk,
    complete: peopleOk && itemsOk,
  };
}

/** Claims as weights for the split engine (core/split.ts). */
export function claimWeights(bill: BillDraft, claims: ItemClaim[]): Claim[] {
  const out: Claim[] = [];
  for (const i of bill.items.filter((x) => !x.isVoid)) {
    const s = itemClaimStatus(i, claims);
    for (const [personId, weight] of Object.entries(s.byPerson)) if (weight > 0) out.push({ itemId: i.id, personId, weight });
  }
  return out;
}

/** The item amount a person has claimed so far (before taxes and charges). */
export function claimedAmount(bill: BillDraft, claims: ItemClaim[], personId: string): number {
  let total = 0;
  for (const i of bill.items.filter((x) => !x.isVoid && x.amount !== null)) {
    const s = itemClaimStatus(i, claims);
    const mine = s.byPerson[personId];
    if (mine) total += ((i.amount as number) * mine) / s.qty;
  }
  return Math.round(total);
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

/**
 * Check a person's new set of claims against everyone else's (C2: units can't go past the quantity).
 * Returns an error message, or null when it's fine.
 */
export function checkClaims(bill: BillDraft, others: ItemClaim[], mine: ItemClaim[]): string | null {
  const byId = new Map(bill.items.filter((i) => !i.isVoid).map((i) => [i.id, i]));
  const seen = new Set<string>();
  for (const c of mine) {
    const item = byId.get(c.itemId);
    if (!item) return 'One of these items is no longer on the bill. Refresh the page.';
    if (seen.has(c.itemId)) return 'An item was claimed twice.';
    seen.add(c.itemId);
    if (!byUnits(item)) {
      if (c.units !== null) return 'Invalid claim.';
      continue;
    }
    if (c.units === null) continue;
    if (!Number.isInteger(c.units) || c.units < 1 || c.units > item.qty) return 'Invalid number of units.';
    const taken = others.filter((o) => o.itemId === c.itemId && o.units !== null).reduce((s, o) => s + (o.units as number), 0);
    if (taken + c.units > item.qty) {
      const left = Math.max(0, item.qty - taken);
      return `Only ${left} of the ${item.qty} × ${item.printedName || 'item'} ${left === 1 ? 'is' : 'are'} left to claim. Someone else has the rest.`;
    }
  }
  return null;
}
