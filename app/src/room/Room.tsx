// The bill room (PRD R1–R12). Layout: a live "table strip" (everyone at the table, how much is claimed),
// three tabs (Tick items / Shares / Bill), and one sticky bar with your share and your next step.
// All rules live in core/claims.ts; this file only presents them.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  formatINR, MAX_NAME, MAX_PEOPLE, roomShares,
  type BillDraft, type RoomPerson, type RoomShare,
} from '@core';
import { api, ApiErr, type BillView } from '../api';
import './room.css';

type Room = NonNullable<BillView['room']>;
type Change = (b: BillView) => void;

function safeName(): string {
  try { return localStorage.getItem('my-name') ?? ''; } catch { return ''; }
}
function rememberName(n: string) {
  try { localStorage.setItem('my-name', n); } catch { /* fine */ }
}
const errText = (e: unknown) => (e instanceof ApiErr ? e.message : 'Something went wrong. Check your connection and try again.');

/* ---------- People: one colour each, stable by join order ---------- */

const HUES = ['#c81d6b', '#ff8a00', '#0e9a72', '#3d5afe', '#8e44ad', '#00a3c4', '#e53935', '#6d9b1c', '#d81b9a', '#5d4037'];
export const colourOf = (room: Room, id: string) => HUES[Math.max(0, room.people.findIndex((p) => p.id === id)) % HUES.length];
const initials = (name: string) => name.trim().split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();

export function Avatar({ room, person, size = 36, state }: { room: Room; person: RoomPerson; size?: number; state?: 'waiting' | 'in' | 'checked' }) {
  const c = colourOf(room, person.id);
  return (
    <span className={`avatar ${state ?? ''}`} style={{ width: size, height: size, '--c': c } as React.CSSProperties}
      title={person.name} aria-hidden="true">
      <span>{initials(person.name)}</span>
      {state === 'checked' && <i className="badge">✓</i>}
    </span>
  );
}

function AvatarStack({ room, ids, max = 4 }: { room: Room; ids: string[]; max?: number }) {
  const people = ids.map((id) => room.people.find((p) => p.id === id)).filter(Boolean) as RoomPerson[];
  return (
    <span className="stack" aria-hidden="true">
      {people.slice(0, max).map((p) => <Avatar key={p.id} room={room} person={p} size={26} />)}
      {people.length > max && <span className="more">+{people.length - max}</span>}
    </span>
  );
}

/* ---------- Payer: open the room ---------- */

export function RoomSetup({ bill, onChange }: { bill: BillView; onChange: Change }) {
  const room = bill.room!;
  const ownerIn = room.people.some((p) => p.isOwner);
  const [name, setName] = useState(safeName());
  const [count, setCount] = useState<string>(room.headCount ? String(room.headCount) : '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function open(e: React.FormEvent) {
    e.preventDefault();
    const n = Number(count);
    if (!ownerIn && !name.trim()) { setErr('Enter your name.'); return; }
    if (!Number.isInteger(n) || n < 1 || n > MAX_PEOPLE) { setErr(`Enter how many people are paying: 1 to ${MAX_PEOPLE}.`); return; }
    setBusy(true); setErr(null);
    try {
      if (!ownerIn) { await api.join(bill.id, name.trim()); rememberName(name.trim()); }
      onChange(await api.setHeadCount(bill.id, n));
    } catch (e2) { setErr(errText(e2)); setBusy(false); }
  }

  return (
    <form className="card setup" onSubmit={open} aria-labelledby="setup-h">
      <h2 id="setup-h">{ownerIn ? 'How many people are paying?' : 'Now split it with your table'}</h2>
      {!ownerIn && <p className="muted small">You'll get one link for the group. Everyone joins, ticks what they had, and sees their share.</p>}
      {!ownerIn && (
        <label className="field">
          <span>Your name</span>
          <input value={name} maxLength={MAX_NAME} autoComplete="given-name" onChange={(e) => setName(e.target.value)} placeholder="Riya" />
        </label>
      )}
      <div className="field">
        <span id="count-l">People paying, including you</span>
        <span className="counter">
          <button type="button" className="round" aria-label="One fewer" onClick={() => setCount(String(Math.max(1, (Number(count) || 2) - 1)))}>−</button>
          <input inputMode="numeric" aria-labelledby="count-l" value={count} onChange={(e) => setCount(e.target.value.replace(/\D/g, '').slice(0, 2))} placeholder="?" />
          <button type="button" className="round" aria-label="One more" onClick={() => setCount(String(Math.min(MAX_PEOPLE, (Number(count) || 0) + 1)))}>+</button>
        </span>
        <span className="small muted">Leave out anyone who isn't paying, like the birthday person. We'll wait until this many people have joined and submitted.</span>
      </div>
      {err && <p className="error-box small" role="alert">{err}</p>}
      <button className="btn primary block" disabled={busy}>{busy ? 'Opening…' : ownerIn ? 'Save' : 'Get the group link'}</button>
    </form>
  );
}

/* ---------- Friend: join ---------- */

export function JoinCard({ bill, onChange }: { bill: BillView; onChange: Change }) {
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
    catch (e2) { setErr(errText(e2)); setBusy(false); }
  }

  return (
    <form className="card join" onSubmit={join} aria-labelledby="join-h">
      <h2 id="join-h">Join the table</h2>
      <p className="muted small">Tick what you had and see exactly what you owe.</p>
      <label className="field">
        <span>Your name</span>
        <input value={name} maxLength={MAX_NAME} autoComplete="given-name" onChange={(e) => setName(e.target.value)} placeholder="Arjun" required />
      </label>
      <p className="caution small">Use your real name, the one your friends know you by. It's how the person who paid checks that everyone has joined.</p>
      {err && <p className="error-box small" role="alert">{err}</p>}
      <button className="btn primary block" disabled={busy || full}>{full ? `This bill is full (${MAX_PEOPLE} people)` : busy ? 'Joining…' : 'Join'}</button>
    </form>
  );
}

/* ---------- The table strip: everyone, and how far along we are ---------- */

function nextLine(room: Room): string {
  const st = room.status!;
  const head = st.headCount ?? 0;
  if (st.stage === 'published') return 'The final split is out.';
  if (st.stage === 'ready') return 'Everyone has checked their share. Ready to publish.';
  if (st.stage === 'checking') return st.notChecked.length === 1 ? `Waiting for ${st.notChecked[0]} to check their share.` : `Everything's claimed. ${st.notChecked.length} people still to check their share.`;
  if (st.joined < head) return `${head - st.joined} of ${head} still to join.`;
  if (st.waitingFor.length) return st.waitingFor.length <= 2 ? `Waiting for ${st.waitingFor.join(' and ')} to submit.` : `${st.waitingFor.length} people still ticking.`;
  if (!st.itemsOk) return `${st.unclaimed.length} item${st.unclaimed.length === 1 ? '' : 's'} nobody has ticked yet.`;
  return 'Almost there.';
}

export function TableStrip({ bill, onEditCount }: { bill: BillView; onEditCount?: () => void }) {
  const room = bill.room!;
  const st = room.status!;
  const head = st.headCount ?? room.people.length;
  const empty = Math.max(0, head - room.people.length);
  const [copied, setCopied] = useState(false);
  const url = `${location.origin}/b/${bill.id}`;
  const text = `${bill.restaurant ? `${bill.restaurant}: ` : ''}join the table, tick what you had and see your share. ${url}`;
  async function copy() {
    try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 2500); } catch { /* address bar works */ }
  }
  const published = st.stage === 'published';
  return (
    <section className={`strip ${st.stage}`} aria-label="Who's at the table" aria-live="polite">
      <div className="seats">
        {room.people.map((p) => {
          const checked = !st.notChecked.includes(p.name);
          const state = checked ? 'checked' : p.submittedAt ? 'in' : 'waiting';
          return (
            <span className="seat" key={p.id}>
              <Avatar room={room} person={p} size={44} state={state} />
              <span className="seat-name">{p.id === room.me ? 'You' : p.name}</span>
            </span>
          );
        })}
        {Array.from({ length: Math.min(empty, 8) }, (_, k) => (
          <span className="seat" key={`e${k}`}><span className="avatar empty" style={{ width: 44, height: 44 }} aria-hidden="true" /><span className="seat-name muted">…</span></span>
        ))}
      </div>
      <div className="meter-row">
        <div className="meter" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={st.claimedPct} aria-label="Share of the bill claimed">
          <span style={{ width: `${st.claimedPct}%` }} />
        </div>
        <strong className="pct">{st.claimedPct}%</strong>
      </div>
      <dl className="strip-stats">
        <div><dt>items claimed</dt><dd>{Object.keys(st.items).length - st.unclaimed.length}/{Object.keys(st.items).length}</dd></div>
        <div><dt>people submitted</dt><dd>{st.submitted}/{st.headCount ?? '?'}</dd></div>
        <div><dt>people checked</dt><dd>{st.checked}/{st.joined}</dd></div>
      </dl>
      <p className="strip-next">{nextLine(room)}</p>
      {st.extraPeople > 0 && <p className="small warn-text">{st.joined} people joined, but the bill is for {st.headCount}. Make sure everyone listed was at the table.</p>}
      {bill.isCreator && !published && (() => {
        const actions = (
          <div className="invite">
            <a className="btn primary small" href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer">Invite on WhatsApp</a>
            <button className="btn small" onClick={copy}>{copied ? 'Link copied' : 'Copy link'}</button>
            {onEditCount && <button className="linkbtn small" onClick={onEditCount}>{st.headCount} paying · change</button>}
          </div>
        );
        // Once everyone is in, the invite tools fold away.
        return st.joined < (st.headCount ?? 0) ? actions : (
          <details className="invite-more"><summary className="small">Invite someone or change the head count</summary>{actions}</details>
        );
      })()}
    </section>
  );
}

/* ---------- My ticks: shared between the Tick items tab and the action bar ---------- */

export function useMyTicks(bill: BillView, onChange: Change) {
  const room = bill.room;
  const me = room?.me ?? null;
  const serverMine = useMemo(() => (room && me ? room.claims.filter((c) => c.participantId === me).map((c) => c.itemId) : []), [room, me]);
  const [mine, setMine] = useState<string[]>(serverMine);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const dirty = useRef(false);
  const timer = useRef<number | undefined>(undefined);

  // Take the server's copy of my ticks unless I have unsaved taps.
  useEffect(() => { if (!dirty.current) setMine(serverMine); }, [serverMine]);

  const save = useCallback(async (next: string[], submit = false) => {
    setSaving(true); setErr(null);
    try { const b = await api.saveClaims(bill.id, next, submit); dirty.current = false; onChange(b); }
    catch (e) { dirty.current = false; setErr(errText(e)); try { onChange(await api.getBill(bill.id)); } catch { /* keep */ } }
    setSaving(false);
  }, [bill.id, onChange]);

  const toggle = (itemId: string) => {
    const next = mine.includes(itemId) ? mine.filter((x) => x !== itemId) : [...mine, itemId];
    dirty.current = true;
    setMine(next);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => save(next), 600);
  };
  const submit = () => { window.clearTimeout(timer.current); save(mine, true); };
  return { mine, toggle, submit, saving, err, pending: dirty.current };
}
export type Ticks = ReturnType<typeof useMyTicks>;

/** Everyone's ticks, with mine as tapped on this phone (so totals update before the save finishes). */
export function liveClaims(room: Room, ticks: Ticks | null) {
  if (!ticks || !room.me) return room.claims;
  return [...room.claims.filter((c) => c.participantId !== room.me), ...ticks.mine.map((itemId) => ({ participantId: room.me!, itemId }))];
}

/* ---------- Tab: Tick items ---------- */

export function ItemsTab({ bill, ticks }: { bill: BillView; ticks: Ticks }) {
  const room = bill.room!;
  const draft = bill.draft!;
  const me = room.me!;
  const order = room.people.map((p) => p.id);
  const others = room.claims.filter((c) => c.participantId !== me);
  const active = draft.items.filter((i) => !i.isVoid && (i.amount ?? 0) !== 0);
  const claimedBy = (itemId: string) => {
    const ids = [...new Set([...others.filter((c) => c.itemId === itemId).map((c) => c.participantId), ...(ticks.mine.includes(itemId) ? [me] : [])])];
    return ids.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  };
  const nameOf = (id: string) => (id === me ? 'you' : room.people.find((p) => p.id === id)?.name ?? 'someone');
  const nobody = active.filter((i) => !claimedBy(i.id).length).length;

  return (
    <section aria-labelledby="items-h">
      <h2 id="items-h" className="tab-h">Tick everything you had</h2>
      <p className="muted small tab-sub">Shared something? Tick it too. Each item is split equally between everyone who ticks it.</p>
      <ul className="ticks">
        {active.map((it) => {
          const ids = claimedBy(it.id);
          const on = ticks.mine.includes(it.id);
          const each = ids.length ? Math.round((it.amount ?? 0) / ids.length) : 0;
          return (
            <li key={it.id}>
              <button className={`tick-row ${on ? 'on' : ''} ${ids.length ? '' : 'free'}`} aria-pressed={on} onClick={() => ticks.toggle(it.id)}
                aria-label={`${it.readableName || it.printedName}, ${formatINR(it.amount)}. ${ids.length ? `Ticked by ${ids.map(nameOf).join(', ')}` : 'Nobody has ticked this yet'}.`}>
                <span className="check" aria-hidden="true">{on ? '✓' : ''}</span>
                <span className="tick-main">
                  <span className="tick-name">{it.readableName || it.printedName || 'Item'}</span>
                  <span className="tick-meta">
                    {it.qty !== 1 && <span>{it.qty} × {formatINR(it.unitPrice)}</span>}
                    {ids.length ? <span className="who-ticked"><AvatarStack room={room} ids={ids} /><span>{ids.length} ticked</span></span> : <span className="nobody">Nobody yet</span>}
                  </span>
                </span>
                <span className="tick-amt">
                  <strong>{formatINR(it.amount)}</strong>
                  {ids.length > 1 && <span className="small muted">÷ {ids.length} = {formatINR(each)}</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {nobody > 0 && <p className="small muted center">{nobody} item{nobody === 1 ? '' : 's'} nobody has ticked yet. If you had {nobody === 1 ? 'it' : 'one'}, tick it.</p>}
      {ticks.err && <p className="error-box small" role="alert">{ticks.err}</p>}
    </section>
  );
}

/* ---------- Tab: Shares (and the final split once published) ---------- */

function Breakdown({ share, draft, inclusive }: { share: RoomShare; draft: BillDraft; inclusive: boolean }) {
  const charges = draft.charges.filter((c) => (share.charges[c.id] ?? 0) !== 0);
  return (
    <div className="breakdown">
      <ul>
        {share.lines.map((l) => (
          <li key={l.itemId}>
            <span>{l.name}</span>
            <span className="muted">{l.sharedBy > 1 ? `${formatINR(l.amount)} ÷ ${l.sharedBy}` : 'just you'}</span>
            <span>{formatINR(l.mine)}</span>
          </li>
        ))}
        {share.lines.length === 0 && <li><span className="muted">Nothing ticked yet</span><span /><span>{formatINR(0)}</span></li>}
        {(charges.length > 0 || share.rounding !== 0 || inclusive) && <li className="sep" aria-hidden="true" />}
        {charges.map((c) => (
          <li key={c.id} className="charge"><span>{c.label || 'Charge'}</span><span /><span>{formatINR(share.charges[c.id])}</span></li>
        ))}
        {share.rounding !== 0 && <li className="charge"><span>Rounding</span><span /><span>{formatINR(share.rounding)}</span></li>}
        {inclusive && <li className="charge"><span>Taxes are included in the prices</span><span /><span /></li>}
      </ul>
    </div>
  );
}

export function SharesTab({ bill }: { bill: BillView }) {
  const room = bill.room!;
  const draft = bill.draft!;
  const st = room.status!;
  const shares = useMemo(() => roomShares(draft, room.people, room.claims), [draft, room.people, room.claims]);
  const inclusive = bill.reconciliation?.mode === 'inclusive';
  const published = st.stage === 'published';
  // You first, then everyone else in join order.
  const people = [...room.people].sort((a, b) => (a.id === room.me ? -1 : b.id === room.me ? 1 : 0));

  return (
    <section aria-labelledby="shares-h">
      <h2 id="shares-h" className="tab-h">{published ? 'Final split' : 'Everyone\'s share so far'}</h2>
      <p className="muted small tab-sub">
        {published ? 'Tap a name to see the items and taxes behind it.' : st.itemsOk ? 'Everything is claimed. Tap a name to see what it\'s made of.' : 'These change as people tick. Tap a name to see what it\'s made of.'}
      </p>
      <ul className="shares">
        {people.map((p) => {
          const s = shares.people[p.id];
          const checked = !st.notChecked.includes(p.name);
          const state = checked ? 'checked' : p.submittedAt ? 'in' : 'waiting';
          return (
            <li key={p.id}>
              <details className={`share ${p.id === room.me ? 'me' : ''}`} open={p.id === room.me}>
                <summary>
                  <Avatar room={room} person={p} size={38} state={state} />
                  <span className="who">
                    <strong>{p.id === room.me ? `${p.name} (you)` : p.name}</strong>
                    <span className="small muted">{checked ? 'Checked their share' : p.submittedAt ? 'Submitted' : 'Still ticking'}{p.isOwner ? ' · paid the bill' : ''}</span>
                  </span>
                  <strong className="amt">{formatINR(s.total)}</strong>
                  <span className="chev" aria-hidden="true" />
                </summary>
                <Breakdown share={s} draft={draft} inclusive={inclusive} />
              </details>
            </li>
          );
        })}
        {shares.unclaimed && shares.unclaimed.total !== 0 && (
          <li>
            <details className="share unclaimed">
              <summary>
                <span className="avatar empty" style={{ width: 38, height: 38 }} aria-hidden="true" />
                <span className="who"><strong>Not claimed yet</strong><span className="small muted">Someone at the table had these</span></span>
                <strong className="amt">{formatINR(shares.unclaimed.total)}</strong>
                <span className="chev" aria-hidden="true" />
              </summary>
              <Breakdown share={shares.unclaimed} draft={draft} inclusive={inclusive} />
            </details>
          </li>
        )}
      </ul>
      <div className="shares-total"><span>Total</span><strong>{formatINR(shares.total)}</strong></div>
    </section>
  );
}

/* ---------- The sticky action bar: your share and your one next step ---------- */

export function ActionBar({ bill, ticks, onChange, onShowShares }: { bill: BillView; ticks: Ticks | null; onChange: Change; onShowShares: () => void }) {
  const room = bill.room!;
  const st = room.status!;
  const draft = bill.draft!;
  const claims = liveClaims(room, ticks);
  const shares = useMemo(() => roomShares(draft, room.people, claims), [draft, room.people, claims]);
  const me = room.people.find((p) => p.id === room.me) ?? null;
  const myShare = me ? shares.people[me.id] : null;
  const [busy, setBusy] = useState(false);
  const [arm, setArm] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const owner = bill.isCreator;
  const published = st.stage === 'published';
  const myChecked = !!me && me.approvedTotal === myShare?.total;
  const myStale = !!me && me.approvedTotal != null && !myChecked;

  const run = async (f: () => Promise<BillView>) => {
    setBusy(true); setErr(null);
    try { onChange(await f()); setArm(false); } catch (e) { setErr(errText(e)); try { onChange(await api.getBill(bill.id)); } catch { /* keep */ } }
    setBusy(false);
  };
  async function copySummary() {
    const lines = room.people.map((p) => `${p.name}: ${formatINR(shares.people[p.id].total)}`);
    const text = `${draft.restaurant || 'Our bill'}, final split\n${lines.join('\n')}\nTotal ${formatINR(shares.total)}\nItem by item: ${location.origin}/b/${bill.id}`;
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2500); } catch { /* ignore */ }
  }

  const missing = !st.peopleOk || st.checked < st.joined;
  let label = '';
  let action: React.ReactNode = null;
  let note: React.ReactNode = null;

  if (published) {
    label = me ? 'Your final share' : 'Final split';
    action = owner ? <button className="btn primary" onClick={copySummary}>{copied ? 'Copied' : 'Copy for WhatsApp'}</button> : <span className="done-chip">✓ Final</span>;
    if (owner) note = <button className="linkbtn small" disabled={busy} onClick={() => run(() => api.unpublish(bill.id))}>Reopen claims to fix something</button>;
  } else if (me && ticks && !me.submittedAt) {
    label = 'Your share so far';
    action = <button className="btn primary" disabled={ticks.saving && !ticks.pending} onClick={ticks.submit}>{ticks.saving ? 'Saving…' : 'Submit my items'}</button>;
    note = <span className="small muted">Ticks save as you tap. Submit when you're done.</span>;
  } else if (me && !st.itemsOk) {
    label = 'Your share so far';
    action = <span className="done-chip">✓ Submitted</span>;
    note = <span className="small muted">You can still change your ticks until the split is published.</span>;
  } else if (me && !myChecked) {
    label = 'Your share';
    action = <button className="btn go" disabled={busy || !myShare} onClick={() => myShare && run(() => api.approve(bill.id, myShare.total))}>Looks right</button>;
    note = <span className="small">{myStale && <span className="warn-text">Your share changed since you checked it. </span>}<button className="linkbtn small" onClick={onShowShares}>See what it's made of</button></span>;
  } else if (owner && st.itemsOk) {
    label = me ? 'Your share' : 'Everything is claimed';
    action = !missing
      ? <button className="btn go" disabled={busy} onClick={() => run(() => api.publish(bill.id, false))}>Publish the split</button>
      : arm
        ? <button className="btn danger armed" disabled={busy} onClick={() => run(() => api.publish(bill.id, true))}>Tap again to publish</button>
        : <button className="btn" disabled={busy} onClick={() => setArm(true)}>Publish anyway</button>;
    note = missing
      ? <span className="small warn-text">{!st.peopleOk ? `${st.submitted}/${st.headCount} people submitted. ` : ''}{st.checked < st.joined ? `Not checked yet: ${st.notChecked.join(', ')}.` : ''}</span>
      : <span className="small muted">Everyone has checked. Publishing locks the ticks.</span>;
  } else if (me) {
    label = 'Your share';
    action = (
      <span className="status-pill" role="group" aria-label="Your check">
        <span className="sp-state">✓ Checked</span>
        <button className="sp-undo" disabled={busy} onClick={() => run(() => api.unapprove(bill.id))} aria-label="Undo your check">Undo</button>
      </span>
    );
    note = <span className="small muted">Waiting for the payer to publish. Wrong share? Tap Undo.</span>;
  } else if (owner) {
    label = 'Waiting for the table';
    note = <span className="small muted">Every item must be claimed before you can publish.</span>;
  } else {
    return null;
  }

  return (
    <div className="action-bar" role="region" aria-label="Your share and next step">
      <div className="ab-inner">
        <div className="ab-share">
          <span className="small muted">{label}</span>
          <strong>{formatINR(myShare ? myShare.total : shares.total)}</strong>
        </div>
        <div className="ab-act">{action}</div>
      </div>
      {(note || err) && <div className="ab-note">{err ? <span className="small warn-text" role="alert">{err}</span> : note}</div>}
    </div>
  );
}
