import type { BillDraft, Charge, Item, ItemClaim, RoomPerson } from '../../core';
import { reconcile, roomShares, roomStatus } from '../../core';
import { sha256 } from './auth';
import { ApiError } from './http';
import type { Env } from './env';

export interface BillRow {
  id: string;
  creator_token_hash: string;
  status: 'draft' | 'reading' | 'review' | 'confirmed' | 'failed';
  rev: number;
  restaurant: string | null;
  bill_date: string | null;
  subtotal_printed: number | null;
  total_printed: number | null;
  reconciliation: string | null;
  gap_paise: number | null;
  is_sample: number;
  created_at: number;
  updated_at: number;
  confirmed_at: number | null;
  expires_at: number;
  head_count: number | null;
  published_at: number | null;
}

export interface ParticipantRow {
  id: string;
  bill_id: string;
  name: string;
  name_key: string;
  token_hash: string;
  is_owner: number;
  submitted_at: number | null;
  approved_total: number | null;
  approved_at: number | null;
  created_at: number;
  updated_at: number;
}

export interface PhotoRow {
  id: string;
  bill_id: string;
  position: number;
  r2_key: string;
  bytes: number;
  mime: string;
  deleted_at: number | null;
}

export const DAY = 86_400_000;
export const BILL_TTL = 90 * DAY;
export const PHOTO_TTL = 30 * DAY;

export async function getBillRow(env: Env, id: string): Promise<BillRow> {
  const row = await env.DB.prepare('SELECT * FROM bills WHERE id = ?').bind(id).first<BillRow>();
  if (!row || row.expires_at < Date.now()) throw new ApiError('not_found', "This bill doesn't exist or was deleted.");
  return row;
}

export async function getPhotos(env: Env, billId: string): Promise<PhotoRow[]> {
  const { results } = await env.DB.prepare('SELECT * FROM photos WHERE bill_id = ? ORDER BY position').bind(billId).all<PhotoRow>();
  return results;
}

export async function getDraft(env: Env, bill: BillRow): Promise<BillDraft> {
  const [items, charges] = await env.DB.batch([
    env.DB.prepare('SELECT * FROM items WHERE bill_id = ? ORDER BY position').bind(bill.id),
    env.DB.prepare('SELECT * FROM charges WHERE bill_id = ? ORDER BY position').bind(bill.id),
  ]);
  return {
    restaurant: bill.restaurant,
    billDate: bill.bill_date,
    subtotalPrinted: bill.subtotal_printed,
    totalPrinted: bill.total_printed,
    items: (items.results as any[]).map((r): Item => ({
      id: r.id,
      printedName: r.printed_name,
      readableName: r.readable_name,
      qty: r.qty,
      unitPrice: r.unit_price,
      amount: r.amount,
      kind: r.kind,
      confidence: r.confidence,
      isVoid: !!r.is_void,
      source: r.source,
      edited: !!r.edited,
      kindBy: r.kind_by === 'user' ? 'user' : 'ai',
      lineTax: r.line_tax ?? null,
      lineTaxRate: r.line_tax_rate ?? null,
    })),
    charges: (charges.results as any[]).map((r): Charge => ({
      id: r.id,
      label: r.label,
      type: r.type,
      amount: r.amount,
      confidence: r.confidence,
      source: r.source,
      edited: !!r.edited,
    })),
  };
}

/** Replace a bill's items, charges and header fields in one batch. Checks the revision when given. */
export async function saveDraft(
  env: Env,
  billId: string,
  draft: BillDraft,
  opts: { expectRev?: number; status?: BillRow['status'] } = {},
): Promise<number> {
  const now = Date.now();
  const header = opts.expectRev !== undefined
    ? env.DB.prepare(
        `UPDATE bills SET restaurant=?, bill_date=?, subtotal_printed=?, total_printed=?, status=COALESCE(?, status),
         rev = rev + 1, updated_at=? WHERE id=? AND rev=?`,
      ).bind(draft.restaurant, draft.billDate, draft.subtotalPrinted, draft.totalPrinted, opts.status ?? null, now, billId, opts.expectRev)
    : env.DB.prepare(
        `UPDATE bills SET restaurant=?, bill_date=?, subtotal_printed=?, total_printed=?, status=COALESCE(?, status),
         rev = rev + 1, updated_at=? WHERE id=?`,
      ).bind(draft.restaurant, draft.billDate, draft.subtotalPrinted, draft.totalPrinted, opts.status ?? null, now, billId);

  // Check the revision first so a stale save changes nothing.
  const first = await header.run();
  if (first.meta.changes === 0) throw new ApiError('conflict', 'This bill was changed on another device.');

  const stmts: D1PreparedStatement[] = [
    env.DB.prepare('DELETE FROM items WHERE bill_id = ?').bind(billId),
    env.DB.prepare('DELETE FROM charges WHERE bill_id = ?').bind(billId),
  ];
  draft.items.forEach((i, pos) => {
    stmts.push(env.DB.prepare(
      `INSERT INTO items (id, bill_id, position, printed_name, readable_name, qty, unit_price, amount, kind, confidence, is_void, source, edited, kind_by, line_tax, line_tax_rate)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).bind(i.id, billId, pos, i.printedName, i.readableName, i.qty, i.unitPrice, i.amount, i.kind, i.confidence, i.isVoid ? 1 : 0, i.source, i.edited ? 1 : 0, i.kindBy === 'user' ? 'user' : 'ai', i.lineTax ?? null, i.lineTaxRate ?? null));
  });
  draft.charges.forEach((c, pos) => {
    stmts.push(env.DB.prepare(
      `INSERT INTO charges (id, bill_id, position, label, type, amount, confidence, source, edited) VALUES (?,?,?,?,?,?,?,?,?)`,
    ).bind(c.id, billId, pos, c.label, c.type, c.amount, c.confidence, c.source, c.edited ? 1 : 0));
  });
  await env.DB.batch(stmts);
  const row = await env.DB.prepare('SELECT rev FROM bills WHERE id = ?').bind(billId).first<{ rev: number }>();
  return row?.rev ?? 0;
}

export async function setStatus(env: Env, billId: string, status: BillRow['status']): Promise<void> {
  await env.DB.prepare('UPDATE bills SET status=?, updated_at=? WHERE id=?').bind(status, Date.now(), billId).run();
}

export async function logEvent(env: Env, billId: string | null, name: string, data: Record<string, unknown> = {}): Promise<void> {
  try {
    await env.DB.prepare('INSERT INTO events (bill_id, name, data, created_at) VALUES (?,?,?,?)')
      .bind(billId, name, JSON.stringify(data), Date.now()).run();
  } catch (e) {
    console.error('event log failed', e);
  }
}

export async function getRoom(env: Env, billId: string): Promise<{ people: ParticipantRow[]; claims: ItemClaim[] }> {
  const [p, c] = await env.DB.batch([
    env.DB.prepare('SELECT * FROM participants WHERE bill_id = ? ORDER BY created_at').bind(billId),
    env.DB.prepare('SELECT participant_id, item_id, units FROM claims WHERE bill_id = ?').bind(billId),
  ]);
  return {
    people: p.results as unknown as ParticipantRow[],
    claims: (c.results as { participant_id: string; item_id: string; units: number | null }[])
      .map((r) => ({ participantId: r.participant_id, itemId: r.item_id, units: r.units })),
  };
}

export function toPersons(people: ParticipantRow[]): RoomPerson[] {
  return people.map((p) => ({ id: p.id, name: p.name, isOwner: !!p.is_owner, submittedAt: p.submitted_at, approvedTotal: p.approved_total }));
}

/** This person's current share total, as the room computes it. */
export function currentShare(draft: BillDraft, people: ParticipantRow[], claims: ItemClaim[], pid: string): number {
  return roomShares(draft, toPersons(people), claims).people[pid]?.total ?? 0;
}

/** The participant this request comes from, by their device token, if any. */
export async function participantFor(request: Request, people: ParticipantRow[]): Promise<ParticipantRow | null> {
  const token = request.headers.get('x-participant-token');
  if (!token || token.length > 100) return null;
  const h = await sha256(token);
  return people.find((p) => p.token_hash === h) ?? null;
}

/** The public view of a bill. */
export async function billView(env: Env, bill: BillRow, creator: boolean, request?: Request) {
  const photos = await getPhotos(env, bill.id);
  const showContent = creator || bill.status === 'confirmed';
  const draft = showContent ? await getDraft(env, bill) : null;
  let room = null;
  if (showContent) {
    const { people, claims } = await getRoom(env, bill.id);
    const me = request ? await participantFor(request, people) : null;
    const persons = toPersons(people);
    room = {
      headCount: bill.head_count,
      publishedAt: bill.published_at,
      people: persons,
      claims: claims.map((c) => ({ participantId: c.participantId, itemId: c.itemId })),
      me: me?.id ?? null,
      status: draft ? roomStatus(draft, persons, claims, bill.head_count, bill.published_at) : null,
    };
  }
  return {
    id: bill.id,
    status: bill.status,
    rev: bill.rev,
    isCreator: creator,
    isSample: !!bill.is_sample,
    restaurant: bill.restaurant,
    createdAt: bill.created_at,
    confirmedAt: bill.confirmed_at,
    photos: photos.map((p) => ({ position: p.position, expired: p.deleted_at !== null })),
    draft,
    reconciliation: draft ? reconcile(draft) : null,
    room,
  };
}
