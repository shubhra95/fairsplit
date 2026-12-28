// The bill room (PRD block 2): the payer sets the head count and shares the link; friends join with
// their real name, tick or count what they had, and submit. Everyone sees the room check live.
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  byUnits, claimedAmount, formatINR, itemClaimStatus, MAX_NAME, MAX_PEOPLE,
  type BillDraft, type Item, type ItemClaim, type RoomStatus,
} from '@core';
import { api, ApiErr, type BillView } from '../api';
import './room.css';

type Room = NonNullable<BillView['room']>;

function safeName(): string {
  try { return localStorage.getItem('my-name') ?? ''; } catch { return ''; }
}
function rememberName(n: string) {
  try { localStorage.setItem('my-name', n); } catch { /* fine */ }
}

/* ---------- Payer: open the room ---------- */

export function RoomSetup({ bill, onChange }: { bill: BillView; onChange: (b: BillView) => void }) {
  const room = bill.room!;
  const ownerIn = room.people.some((p) => p.isOwner);
  const [name, setName] = useState(safeName());
  const [count, setCount] = useState<string>(room.headCount ? String(room.headCount) : '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function open() {
    const n = Number(count);
    if (!ownerIn && !name.trim()) { setErr('Enter your name.'); return; }
    if (!Number.isInteger(n) || n < 1 || n > MAX_PEOPLE) { setErr(`Enter how many people are paying: 1 to ${MAX_PEOPLE}.`); return; }
    setBusy(true); setErr(null);
    try {
      let b = bill;
      if (!ownerIn) { b = await api.join(bill.id, name.trim()); rememberName(name.trim()); }
      b = await api.setHeadCount(bill.id, n);
      onChange(b);
    } catch (e) {
      setErr(e instanceof ApiErr ? e.message : 'Something went wrong.');
      setBusy(false);
    }
  }

  return (
    <section className="card room-setup" aria-labelledby="setup-h">
      <h2 id="setup-h">Share with the people who ate</h2>
      <p className="small muted">You'll get a link for the group. Everyone opens it, joins with their name and ticks what they had.</p>
      {!ownerIn && (
        <label className="field">
          <span>Your name</span>
          <input value={name} maxLength={MAX_NAME} autoComplete="given-name" onChange={(e) => setName(e.target.value)} placeholder="e.g. Riya" />
          <span className="small muted">Use your real name. You're in the room too, so you can tick your own items.</span>
        </label>
      )}
      <label className="field">
        <span>How many people are paying, including you?</span>
        <input inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value.replace(/\D/g, '').slice(0, 2))} placeholder="e.g. 4" className="count-input" />
        <span className="small muted">Don't count anyone who isn't paying, like the birthday person. We'll check that this many people have joined and submitted.</span>
      </label>
      {err && <p className="error-box small" role="alert">{err}</p>}
      <button className="btn primary block" onClick={open} disabled={busy}>{busy ? 'Opening…' : ownerIn ? 'Save' : 'Get the link'}</button>
    </section>
  );
}

export function ShareCard({ bill, onEditCount }: { bill: BillView; onEditCount: () => void }) {
  const [copied, setCopied] = useState(false);
  const url = `${location.origin}/b/${bill.id}`;
  const text = `${bill.restaurant ? `${bill.restaurant} bill: ` : ''}open this, join with your name and tick what you had. ${url}`;
  async function copy() {
    try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 2500); } catch { /* address bar still works */ }
  }
  async function share() {
    if (navigator.share) { try { await navigator.share({ title: 'FairSplit', text, url }); return; } catch { /* cancelled */ } }
    copy();
  }
  return (
    <section className="card share-card" aria-labelledby="share-h">
      <div className="row">
        <h2 id="share-h">Share the link</h2>
        <span className="spacer" />
        <button className="btn small ghost" onClick={onEditCount}>{bill.room?.headCount} paying · change</button>
      </div>
      <p className="share-url mono small">{url.replace(/^https?:\/\//, '')}</p>
      <div className="share-actions">
        <a className="btn primary" href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer">WhatsApp</a>
        <button className="btn" onClick={copy}>{copied ? 'Copied' : 'Copy link'}</button>
        {typeof navigator.share === 'function' && <button className="btn" onClick={share}>More</button>}
      </div>
    </section>
  );
}

/* ---------- Friend: join ---------- */

export function JoinCard({ bill, onChange }: { bill: BillView; onChange: (b: BillView) => void }) {
  const [name, setName] = useState(safeName());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const room = bill.room!;
  const full = room.people.length >= MAX_PEOPLE;

  async function join(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) { setErr('Enter your name.'); return; }
    setBusy(true); setErr(null);
    try { const b = await api.join(bill.id, name.trim()); rememberName(name.trim()); onChange(b); }
    catch (e2) { setErr(e2 instanceof ApiErr ? e2.message : 'Something went wrong.'); setBusy(false); }
  }

  return (
    <form className="card join-card" onSubmit={join} aria-labelledby="join-h">
      <h2 id="join-h">Join this bill</h2>
      <p className="small muted">Then tick what you had. It takes a minute.</p>
      <label className="field">
        <span>Your name</span>
        <input value={name} maxLength={MAX_NAME} autoComplete="given-name" onChange={(e) => setName(e.target.value)} placeholder="e.g. Arjun" required />
      </label>
      <p className="caution small">Please enter your real name, the one your friends know you by. The person who paid uses it to check that everyone has joined.</p>
      {room.people.length > 0 && (
        <p className="small muted">Already in: {room.people.map((p) => p.name).join(', ')}</p>
      )}
      {err && <p className="error-box small" role="alert">{err}</p>}
      <button className="btn primary block" disabled={busy || full}>{full ? `This bill is full (${MAX_PEOPLE} people)` : busy ? 'Joining…' : 'Join'}</button>
    </form>
  );
}

/* ---------- Everyone in the room: claim ---------- */

const sameClaims = (a: ItemClaim[], b: ItemClaim[]) =>
  a.length === b.length && a.every((x) => b.some((y) => y.itemId === x.itemId && y.units === x.units));

export function ClaimList({ bill, onChange }: { bill: BillView; onChange: (b: BillView) => void }) {
  const room = bill.room!;
  const me = room.me!;
  const draft = bill.draft!;
  const serverMine = useMemo(() => room.claims.filter((c) => c.participantId === me), [room.claims, me]);
  const [mine, setMine] = useState<ItemClaim[]>(serverMine);
  const [saving, setSaving] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [err, setErr] = useState<string | null>(null);
  const dirty = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const meP = room.people.find((p) => p.id === me);
  const submitted = !!meP?.submittedAt;

  // Take the server's copy of my claims unless I have unsaved taps.
  useEffect(() => { if (!dirty.current) setMine(serverMine); }, [serverMine]);

  const others = room.claims.filter((c) => c.participantId !== me);
  const all = [...others, ...mine];
  const nameOf = (id: string) => room.people.find((p) => p.id === id)?.name ?? 'Someone';
  const active = draft.items.filter((i) => !i.isVoid && (i.amount ?? 0) !== 0);
  const myTotal = claimedAmount(draft, all, me);

  async function save(next: ItemClaim[], submit = false) {
    setSaving('saving'); setErr(null);
    try {
      const b = await api.saveClaims(bill.id, next.map((c) => ({ itemId: c.itemId, units: c.units })), submit);
      dirty.current = false;
      onChange(b);
      setSaving('saved');
    } catch (e) {
      dirty.current = false;
      setErr(e instanceof ApiErr ? e.message : "Couldn't save. Check your connection and tap again.");
      setSaving('idle');
      try { onChange(await api.getBill(bill.id)); } catch { /* keep what we have */ }
    }
  }

  function change(next: ItemClaim[]) {
    dirty.current = true;
    setMine(next);
    setSaving('saving');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => save(next), 700);
  }
  function submit() {
    window.clearTimeout(timer.current);
    save(mine, true);
  }

  const setItem = (itemId: string, units: number | null | undefined) => {
    const rest = mine.filter((c) => c.itemId !== itemId);
    change(units === undefined ? rest : [...rest, { participantId: me, itemId, units }]);
  };

  return (
    <section className="claim-list" aria-labelledby="claim-h">
      <h2 id="claim-h">What did you have{meP ? `, ${meP.name}` : ''}?</h2>
      <p className="small muted">Tick what you had. If you shared something, tick it too: it's split equally with the others who ticked it.</p>
      <ul className="claims">
        {active.map((it) => (
          <ClaimRow key={it.id} item={it} me={me} mine={mine.find((c) => c.itemId === it.id)}
            all={all} nameOf={nameOf} onSet={(u) => setItem(it.id, u)} />
        ))}
      </ul>
      <div className="claim-bar">
        <div className="claim-sum">
          <span className="small muted">Your items</span>
          <strong>{formatINR(myTotal)}</strong>
          <span className="small muted">before taxes and charges</span>
        </div>
        <div className="claim-act">
          {err && <p className="error-box small" role="alert">{err}</p>}
          <button className={`btn block ${submitted && saving !== 'saving' ? '' : 'primary'}`} onClick={submit} disabled={saving === 'saving' && !dirty.current}>
            {submitted ? (saving === 'saving' ? 'Saving…' : 'Submitted ✓ · update') : 'Submit my items'}
          </button>
          <span className="small muted save-state" aria-live="polite">
            {saving === 'saving' ? 'Saving…' : submitted ? 'You can still change your items until the bill is closed.' : mine.length ? 'Saved. Tap Submit when you are done.' : ''}
          </span>
        </div>
      </div>
    </section>
  );
}

function ClaimRow({ item, me, mine, all, nameOf, onSet }: {
  item: Item; me: string; mine: ItemClaim | undefined; all: ItemClaim[];
  nameOf: (id: string) => string; onSet: (units: number | null | undefined) => void;
}) {
  const s = itemClaimStatus(item, all);
  const otherIds = Object.keys(s.byPerson).filter((p) => p !== me);
  const units = byUnits(item);
  const othersUnits = all.filter((c) => c.itemId === item.id && c.participantId !== me && c.units !== null)
    .reduce((t, c) => t + (c.units as number), 0);
  const maxMine = Math.max(0, item.qty - othersUnits);
  const myUnits = mine?.units ?? 0;
  const shared = mine !== undefined && mine.units === null;

  let who = '';
  if (otherIds.length) {
    who = otherIds.map((p) => {
      const c = all.find((x) => x.itemId === item.id && x.participantId === p);
      return units && c?.units ? `${nameOf(p)} ${c.units}` : nameOf(p);
    }).join(', ');
  }

  const pill = s.state === 'claimed' ? null
    : s.state === 'over' ? <span className="pill bad">Claimed more than {item.qty}</span>
    : s.state === 'partly' ? <span className="pill warn">{fmtUnits(s.claimed)} of {item.qty} claimed</span>
    : <span className="pill warn">Nobody yet</span>;

  return (
    <li className={`claim ${mine ? 'mine' : ''}`}>
      <div className="claim-top">
        <div className="claim-name">
          <span className="mono">{item.printedName || 'Item'}</span>
          {item.readableName && <span className="small muted">{item.readableName}</span>}
        </div>
        <div className="claim-amt">
          <strong>{formatINR(item.amount)}</strong>
          {item.qty !== 1 && <span className="small muted">{fmtUnits(item.qty)} × {formatINR(item.unitPrice)}</span>}
        </div>
      </div>
      <div className="claim-ctl">
        {!units ? (
          <button className={`tick ${mine ? 'on' : ''}`} aria-pressed={!!mine} onClick={() => onSet(mine ? undefined : null)}>
            <span className="box" aria-hidden="true">{mine ? '✓' : ''}</span>
            {mine ? (otherIds.length ? 'I shared this' : 'I had this') : 'I had this'}
          </button>
        ) : shared ? (
          <button className="tick on" aria-pressed onClick={() => onSet(undefined)}>
            <span className="box" aria-hidden="true">✓</span> We shared these
          </button>
        ) : (
          <div className="stepper" role="group" aria-label={`How many ${item.printedName} did you have?`}>
            <button className="step" aria-label="One fewer" disabled={myUnits <= 0} onClick={() => onSet(myUnits - 1 > 0 ? myUnits - 1 : undefined)}>−</button>
            <span className="step-n" aria-live="polite">{myUnits}</span>
            <button className="step" aria-label="One more" disabled={myUnits >= maxMine} onClick={() => onSet(myUnits + 1)}>+</button>
            <span className="small muted">of {item.qty}{maxMine < item.qty ? ` · ${maxMine - myUnits} left` : ''}</span>
          </div>
        )}
        {units && !shared && myUnits === 0 && maxMine > 0 && (
          <button className="link small" onClick={() => onSet(null)}>We shared these</button>
        )}
      </div>
      {(who || pill) && (
        <div className="claim-who small">
          {who && <span className="muted">{mine ? (units ? 'Also: ' : 'Shared with ') : 'Has it: '}{who}</span>}
          {pill}
        </div>
      )}
    </li>
  );
}

const fmtUnits = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/* ---------- Everyone: the room check (maker-checker) ---------- */

export function RoomCheck({ draft, room }: { draft: BillDraft; room: Room }) {
  const st: RoomStatus | null = room.status;
  if (!st) return null;
  const items = draft.items.filter((i) => !i.isVoid);
  const nameOfItem = (id: string) => items.find((i) => i.id === id)?.printedName || 'Item';
  const head = st.headCount;
  return (
    <section className={`card room-check ${st.complete ? 'done' : ''}`} aria-labelledby="check-h" aria-live="polite">
      <h2 id="check-h">{st.complete ? '✓ Everyone has submitted' : 'Waiting for everyone'}</h2>
      <ul className="checks">
        <li className={st.peopleOk ? 'ok' : ''}>
          <span className="mark" aria-hidden="true">{st.peopleOk ? '✓' : '…'}</span>
          <span>
            <strong>{st.submitted} of {head ?? '?'}</strong> people have submitted
            {head !== null && st.joined < head && <span className="muted"> · {head - st.joined} not joined yet</span>}
          </span>
        </li>
        <li className={st.itemsOk ? 'ok' : ''}>
          <span className="mark" aria-hidden="true">{st.itemsOk ? '✓' : '…'}</span>
          <span>
            {st.itemsOk ? <><strong>Every item</strong> is claimed</> : (
              <>
                <strong>{st.unclaimed.length + st.over.length} item{st.unclaimed.length + st.over.length === 1 ? '' : 's'}</strong> still to sort out
                <span className="muted">: {[...st.over, ...st.unclaimed].map(nameOfItem).slice(0, 4).join(', ')}{st.unclaimed.length + st.over.length > 4 ? '…' : ''}</span>
              </>
            )}
          </span>
        </li>
      </ul>
      {room.people.length > 0 && (
        <ul className="people">
          {room.people.map((p) => (
            <li key={p.id} className={p.submittedAt ? 'in' : ''}>
              {p.submittedAt ? '✓ ' : ''}{p.name}{p.isOwner ? ' (paid)' : ''}{p.id === room.me ? ' · you' : ''}
            </li>
          ))}
        </ul>
      )}
      {st.extraPeople > 0 && (
        <p className="small warn-text">{st.joined} people joined, but the bill is for {head}. Check that everyone in the list was at the table.</p>
      )}
      {st.peopleOk && !st.itemsOk && (
        <p className="small muted">Everyone expected has submitted, but some items aren't claimed. Someone may have missed an item, or someone hasn't joined.</p>
      )}
    </section>
  );
}
