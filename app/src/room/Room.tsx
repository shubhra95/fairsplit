// The bill room (PRD R1–R12): the payer sets the head count and shares the link; friends join with their
// real name, tick what they had and submit. Everyone sees the live status and everyone's share; each person
// checks their own share; the payer publishes the final split.
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  formatINR, MAX_NAME, MAX_PEOPLE, roomShares, UNCLAIMED,
  type BillDraft, type RoomShare, type RoomStatus,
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

/* ---------- Live status: the ticker everyone sees ---------- */

export function LiveStatus({ room }: { room: Room }) {
  const st: RoomStatus | null = room.status;
  if (!st) return null;
  const head = st.headCount;
  const title = st.stage === 'published' ? '✓ Final split published'
    : st.stage === 'ready' ? '✓ Everyone has checked their share'
    : st.stage === 'checking' ? 'Everything is claimed. Check your share.'
    : 'Collecting everyone\'s items';
  return (
    <section className={`card live ${st.stage}`} aria-labelledby="live-h" aria-live="polite">
      <h2 id="live-h">{title}</h2>
      <div className="meter" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={st.claimedPct} aria-label="Share of the bill claimed">
        <span style={{ width: `${st.claimedPct}%` }} />
      </div>
      <ul className="checks">
        <li className={st.itemsOk ? 'ok' : ''}>
          <span className="mark" aria-hidden="true">{st.itemsOk ? '✓' : '…'}</span>
          <span><strong>{st.claimedPct}%</strong> of the bill claimed
            {!st.itemsOk && <span className="muted"> · {st.unclaimed.length} item{st.unclaimed.length === 1 ? '' : 's'} not claimed yet</span>}
          </span>
        </li>
        <li className={st.peopleOk ? 'ok' : ''}>
          <span className="mark" aria-hidden="true">{st.peopleOk ? '✓' : '…'}</span>
          <span><strong>{st.submitted} of {head ?? '?'}</strong> people have submitted
            {head !== null && st.joined < head && <span className="muted"> · {head - st.joined} not joined yet</span>}
          </span>
        </li>
        {st.itemsOk && st.peopleOk && (
          <li className={st.checked >= st.joined ? 'ok' : ''}>
            <span className="mark" aria-hidden="true">{st.checked >= st.joined ? '✓' : '…'}</span>
            <span><strong>{st.checked} of {st.joined}</strong> have checked their share</span>
          </li>
        )}
      </ul>
      {room.people.length > 0 && (
        <ul className="people">
          {room.people.map((p) => {
            const checked = !st.notChecked.includes(p.name);
            return (
              <li key={p.id} className={checked ? 'checked' : p.submittedAt ? 'in' : ''}>
                {checked ? '✓✓ ' : p.submittedAt ? '✓ ' : ''}{p.name}{p.isOwner ? ' (paid)' : ''}{p.id === room.me ? ' · you' : ''}
              </li>
            );
          })}
        </ul>
      )}
      <p className="small muted legend">✓ submitted · ✓✓ checked their share</p>
      {st.extraPeople > 0 && <p className="small warn-text">{st.joined} people joined, but the bill is for {head}. Check that everyone in the list was at the table.</p>}
      {st.peopleOk && !st.itemsOk && <p className="small muted">Everyone expected has submitted, but some items aren't claimed. Someone may have missed an item, or someone hasn't joined.</p>}
    </section>
  );
}

/* ---------- Tick what you had ---------- */

export function ClaimList({ bill, onChange }: { bill: BillView; onChange: (b: BillView) => void }) {
  const room = bill.room!;
  const me = room.me!;
  const draft = bill.draft!;
  const serverMine = useMemo(() => room.claims.filter((c) => c.participantId === me).map((c) => c.itemId), [room.claims, me]);
  const [mine, setMine] = useState<string[]>(serverMine);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const dirty = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const meP = room.people.find((p) => p.id === me);
  const submitted = !!meP?.submittedAt;

  // Take the server's copy of my ticks unless I have unsaved taps.
  useEffect(() => { if (!dirty.current) setMine(serverMine); }, [serverMine]);

  const order = room.people.map((p) => p.id);
  const nameOf = (id: string) => (id === me ? 'You' : room.people.find((p) => p.id === id)?.name ?? 'Someone');
  const others = room.claims.filter((c) => c.participantId !== me);
  const active = draft.items.filter((i) => !i.isVoid && (i.amount ?? 0) !== 0);
  const claimedBy = (itemId: string) => {
    const ids = [...new Set([...others.filter((c) => c.itemId === itemId).map((c) => c.participantId), ...(mine.includes(itemId) ? [me] : [])])];
    return ids.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  };
  const myItems = active.reduce((s, i) => (mine.includes(i.id) ? s + Math.round((i.amount ?? 0) / claimedBy(i.id).length) : s), 0);

  async function save(next: string[], submit = false) {
    setSaving(true); setErr(null);
    try {
      const b = await api.saveClaims(bill.id, next, submit);
      dirty.current = false;
      onChange(b);
    } catch (e) {
      dirty.current = false;
      setErr(e instanceof ApiErr ? e.message : "Couldn't save. Check your connection and tap again.");
      try { onChange(await api.getBill(bill.id)); } catch { /* keep what we have */ }
    }
    setSaving(false);
  }
  function toggle(itemId: string) {
    const next = mine.includes(itemId) ? mine.filter((x) => x !== itemId) : [...mine, itemId];
    dirty.current = true;
    setMine(next);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => save(next), 600);
  }
  function submit() { window.clearTimeout(timer.current); save(mine, true); }

  return (
    <section className="claim-list" aria-labelledby="claim-h">
      <h2 id="claim-h">What did you have{meP ? `, ${meP.name}` : ''}?</h2>
      <p className="small muted">Tick everything you ate or drank, including things you shared. Each item's full amount is split equally between everyone who ticks it.</p>
      <ul className="claims">
        {active.map((it) => {
          const ids = claimedBy(it.id);
          const on = mine.includes(it.id);
          return (
            <li key={it.id} className={`claim ${on ? 'mine' : ''}`}>
              <button className="claim-row" aria-pressed={on} onClick={() => toggle(it.id)}>
                <span className={`box ${on ? 'on' : ''}`} aria-hidden="true">{on ? '✓' : ''}</span>
                <span className="claim-name">
                  <span className="mono">{it.printedName || 'Item'}</span>
                  {it.readableName && <span className="small muted">{it.readableName}</span>}
                  {it.qty !== 1 && <span className="small muted">{it.qty} × {formatINR(it.unitPrice)}</span>}
                </span>
                <span className="claim-amt">
                  <strong>{formatINR(it.amount)}</strong>
                  {ids.length > 1 && <span className="small muted">÷ {ids.length} = {formatINR(Math.round((it.amount ?? 0) / ids.length))}</span>}
                </span>
              </button>
              <div className="claim-who small">
                {ids.length ? (
                  <span><strong>Claimed by {ids.length}:</strong> <span className="muted">{ids.map(nameOf).join(', ')}</span></span>
                ) : <span className="pill warn">Nobody yet</span>}
              </div>
            </li>
          );
        })}
      </ul>
      <div className="claim-bar">
        <div className="claim-sum">
          <span className="small muted">Your items</span>
          <strong>{formatINR(myItems)}</strong>
          <span className="small muted">before taxes and charges</span>
        </div>
        <div className="claim-act">
          {err && <p className="error-box small" role="alert">{err}</p>}
          <button className={`btn block ${submitted ? '' : 'primary'}`} onClick={submit} disabled={saving && !dirty.current}>
            {saving ? 'Saving…' : submitted ? 'Submitted ✓ · save changes' : 'Submit my items'}
          </button>
          <span className="small muted save-state" aria-live="polite">
            {submitted ? 'You can change your ticks until the final split is published.' : mine.length ? 'Saved as you tap. Submit when you are done.' : ''}
          </span>
        </div>
      </div>
    </section>
  );
}

/* ---------- Everyone's share, live; check your own ---------- */

function ShareBreakdown({ share, draft, inclusive }: { share: RoomShare; draft: BillDraft; inclusive: boolean }) {
  const charges = draft.charges.filter((c) => (share.charges[c.id] ?? 0) !== 0);
  return (
    <div className="breakdown small">
      <ul>
        {share.lines.map((l) => (
          <li key={l.itemId}>
            <span>{l.name}</span>
            <span className="muted">{l.sharedBy > 1 ? `${formatINR(l.amount)} ÷ ${l.sharedBy}` : 'just you'}</span>
            <span>{formatINR(l.mine)}</span>
          </li>
        ))}
        {share.lines.length === 0 && <li><span className="muted">No items ticked</span><span /><span>{formatINR(0)}</span></li>}
        {charges.map((c, k) => (
          <li key={c.id} className={k === 0 ? 'sub' : ''}>
            <span>{c.label || 'Charge'}</span>
            <span className="muted">their share</span>
            <span>{formatINR(share.charges[c.id])}</span>
          </li>
        ))}
        {share.rounding !== 0 && (
          <li className={charges.length ? '' : 'sub'}><span>Rounding</span><span /><span>{formatINR(share.rounding)}</span></li>
        )}
        {inclusive && <li className="sub"><span className="muted">Taxes are included in the item prices</span><span /><span /></li>}
      </ul>
    </div>
  );
}

export function Shares({ bill, onChange }: { bill: BillView; onChange: (b: BillView) => void }) {
  const room = bill.room!;
  const draft = bill.draft!;
  const st = room.status!;
  const shares = useMemo(() => roomShares(draft, room.people, room.claims), [draft, room.people, room.claims]);
  const [open, setOpen] = useState<string | null>(room.me);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const me = room.people.find((p) => p.id === room.me);
  const myShare = me ? shares.people[me.id] : null;
  const published = st.stage === 'published';
  const myChecked = !!me && me.approvedTotal === myShare?.total;
  const myStale = !!me && me.approvedTotal !== null && me.approvedTotal !== undefined && !myChecked;

  async function approve() {
    if (!myShare) return;
    setBusy(true); setErr(null);
    try { onChange(await api.approve(bill.id, myShare.total)); }
    catch (e) { setErr(e instanceof ApiErr ? e.message : 'Something went wrong.'); try { onChange(await api.getBill(bill.id)); } catch { /* keep */ } }
    setBusy(false);
  }
  async function unapprove() {
    setBusy(true); setErr(null);
    try { onChange(await api.unapprove(bill.id)); } catch (e) { setErr(e instanceof ApiErr ? e.message : 'Something went wrong.'); }
    setBusy(false);
  }

  const rows = room.people.map((p) => ({ p, s: shares.people[p.id] }));
  return (
    <section className="card shares" aria-labelledby="shares-h">
      <h2 id="shares-h">{published ? 'Final split' : "Everyone's share so far"}</h2>
      {!published && !st.itemsOk && <p className="small muted">Shares change as people tick items. Items nobody has claimed are shown separately with their taxes.</p>}
      <ul className="share-rows">
        {rows.map(({ p, s }) => {
          const checked = !st.notChecked.includes(p.name);
          return (
            <li key={p.id} className={p.id === room.me ? 'me' : ''}>
              <button className="share-row" aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? null : p.id)}>
                <span className="who">{p.name}{p.id === room.me ? ' (you)' : ''}{p.isOwner ? ' · paid' : ''}</span>
                <span className="tag small">{checked ? '✓ checked' : p.submittedAt ? 'submitted' : 'ticking…'}</span>
                <strong>{formatINR(s.total)}</strong>
              </button>
              {open === p.id && <ShareBreakdown share={s} draft={draft} inclusive={bill.reconciliation?.mode === 'inclusive'} />}
            </li>
          );
        })}
        {shares.unclaimed && shares.unclaimed.total !== 0 && (
          <li className="unclaimed">
            <button className="share-row" aria-expanded={open === UNCLAIMED} onClick={() => setOpen(open === UNCLAIMED ? null : UNCLAIMED)}>
              <span className="who">Not claimed yet</span>
              <span className="tag small warn">needs someone</span>
              <strong>{formatINR(shares.unclaimed.total)}</strong>
            </button>
            {open === UNCLAIMED && <ShareBreakdown share={shares.unclaimed} draft={draft} inclusive={bill.reconciliation?.mode === 'inclusive'} />}
          </li>
        )}
      </ul>
      <div className="share-total"><span>Total</span><strong>{formatINR(shares.total)}</strong></div>

      {me && myShare && !published && (
        <div className={`my-check ${myChecked ? 'ok' : ''}`}>
          {!st.itemsOk ? (
            <p className="small muted">Once every item is claimed, check that your share is right.</p>
          ) : myChecked ? (
            <>
              <p><strong>✓ You checked your share: {formatINR(myShare.total)}.</strong></p>
              <p className="small muted">If anyone's ticks change your share, this check clears and you'll be asked again.</p>
              <button className="btn small" onClick={unapprove} disabled={busy}>Undo</button>
            </>
          ) : (
            <>
              {myStale && <p className="small warn-text">Your share changed since you checked it. Please check it again.</p>}
              <p className="small">Open your share above and check each item and how many people it's split between. If someone who ate an item hasn't ticked it, ask them to.</p>
              <button className="btn primary block" onClick={approve} disabled={busy}>My share of {formatINR(myShare.total)} looks right</button>
            </>
          )}
          {err && <p className="error-box small" role="alert">{err}</p>}
        </div>
      )}
    </section>
  );
}

/* ---------- The payer publishes the final split ---------- */

export function PublishPanel({ bill, onChange }: { bill: BillView; onChange: (b: BillView) => void }) {
  const room = bill.room!;
  const st = room.status!;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [arm, setArm] = useState(false);
  const draft = bill.draft!;
  const shares = useMemo(() => roomShares(draft, room.people, room.claims), [draft, room.people, room.claims]);

  const missing: string[] = [];
  if (!st.peopleOk) missing.push(`${st.submitted} of ${st.headCount ?? '?'} people have submitted`);
  if (st.checked < st.joined) missing.push(`not checked yet: ${st.notChecked.join(', ')}`);

  async function publish(force: boolean) {
    setBusy(true); setErr(null);
    try { onChange(await api.publish(bill.id, force)); setArm(false); }
    catch (e) { setErr(e instanceof ApiErr ? e.message : 'Something went wrong.'); }
    setBusy(false);
  }
  async function reopen() {
    setBusy(true); setErr(null);
    try { onChange(await api.unpublish(bill.id)); } catch (e) { setErr(e instanceof ApiErr ? e.message : 'Something went wrong.'); }
    setBusy(false);
  }
  const [copied, setCopied] = useState(false);
  async function copySummary() {
    const lines = room.people.map((p) => `${p.name}: ${formatINR(shares.people[p.id].total)}`);
    const text = `${draft.restaurant || 'Bill'}, final split\n${lines.join('\n')}\nTotal: ${formatINR(shares.total)}\nDetails: ${location.origin}/b/${bill.id}`;
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2500); } catch { /* ignore */ }
  }

  if (st.stage === 'published') {
    return (
      <section className="card publish done" aria-labelledby="pub-h">
        <h2 id="pub-h">Published</h2>
        <p className="small muted">Claims are locked. Everyone with the link sees the final split.</p>
        <div className="share-actions">
          <button className="btn primary" onClick={copySummary}>{copied ? 'Copied' : 'Copy summary for WhatsApp'}</button>
          <button className="btn" onClick={reopen} disabled={busy}>Reopen claims</button>
        </div>
        <p className="small muted">Reopen claims if someone spots a mistake. People can change their ticks, then you publish again.</p>
        {err && <p className="error-box small" role="alert">{err}</p>}
      </section>
    );
  }

  return (
    <section className="card publish" aria-labelledby="pub-h">
      <h2 id="pub-h">Publish the final split</h2>
      {!st.itemsOk ? (
        <p className="small muted">Every item must be claimed before you can publish. {st.unclaimed.length} still {st.unclaimed.length === 1 ? 'needs' : 'need'} someone: ask the group, or tick them yourself if you had them.</p>
      ) : missing.length === 0 ? (
        <p className="small">Everyone has submitted and checked their share.</p>
      ) : (
        <p className="small warn-text">Not everything is done: {missing.join('; ')}.</p>
      )}
      {st.itemsOk && (missing.length === 0 ? (
        <button className="btn primary block" onClick={() => publish(false)} disabled={busy}>Publish final split</button>
      ) : arm ? (
        <button className="btn danger armed block" onClick={() => publish(true)} disabled={busy}>Tap again to publish anyway</button>
      ) : (
        <button className="btn block" onClick={() => setArm(true)} disabled={busy}>Publish anyway</button>
      ))}
      {err && <p className="error-box small" role="alert">{err}</p>}
    </section>
  );
}
