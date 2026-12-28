// A confirmed bill: the room everyone at the table shares (PRD R1–R12).
// Hero (restaurant, amount) → table strip (who's here, how much is claimed) → tabs → sticky action bar.
import { useEffect, useMemo, useState } from 'react';
import { finalAmount, formatINR } from '@core';
import Brand from '../components/Brand';
import PhotoViewer from '../components/PhotoViewer';
import ChargeNote from '../components/ChargeNote';
import { api, ApiErr, localPhotos, type BillView } from '../api';
import { ActionBar, ItemsTab, JoinCard, liveClaims, RoomSetup, SharesTab, TableStrip, useMyTicks } from '../room/Room';

type Tab = 'items' | 'shares' | 'bill';

export default function Summary({ bill, onChange, onDeleted }: { bill: BillView; onChange: (b: BillView) => void; onDeleted: () => void }) {
  const [viewer, setViewer] = useState(false);
  const [armDelete, setArmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [editCount, setEditCount] = useState(false);
  const room = bill.room;
  const member = !!room?.me;
  const ownerIn = !!room?.people.some((p) => p.isOwner);
  const published = !!room?.publishedAt;
  const needsSetup = !!(bill.isCreator && room && !published && (!ownerIn || room.headCount === null || editCount));
  const d = bill.draft!;
  const r = bill.reconciliation!;
  const verified = r.state === 'ok';
  const ticks = useMyTicks(bill, onChange);
  const roomOpen = !!room && !needsSetup && (room.headCount !== null || room.people.length > 0);

  // Default tab: your items while claiming; the split once it's published; otherwise the shares.
  const defaultTab: Tab = published ? 'shares' : member ? 'items' : roomOpen ? 'shares' : 'bill';
  const [tab, setTab] = useState<Tab>(defaultTab);
  const [touched, setTouched] = useState(false);
  useEffect(() => { if (!touched) setTab(defaultTab); }, [defaultTab, touched]);
  const pick = (t: Tab) => { setTouched(true); setTab(t); };

  const photoUrls = useMemo(() => {
    const local = localPhotos.get(bill.id);
    if (local?.length) return local;
    return bill.photos.filter((p) => !p.expired).map((p) => api.photoUrl(bill.id, p.position));
  }, [bill.id, bill.photos]);
  const photoExpired = bill.photos.length > 0 && photoUrls.length === 0;

  async function reopen() {
    if (published) { setErr('The final split is published. Reopen claims first, then edit the bill.'); return; }
    const joined = room?.people.length ?? 0;
    if (joined > 0 && !window.confirm(`${joined} ${joined === 1 ? 'person has' : 'people have'} joined this bill. While you edit, they can't change their ticks, and ticks on items you remove are dropped. Edit anyway?`)) return;
    setBusy(true); setErr(null);
    try { onChange(await api.reopen(bill.id)); } catch (e) { setErr(e instanceof ApiErr ? e.message : 'Something went wrong.'); setBusy(false); }
  }
  async function remove() {
    if (!armDelete) { setArmDelete(true); return; }
    setBusy(true); setErr(null);
    try { await api.remove(bill.id); onDeleted(); } catch (e) { setErr(e instanceof ApiErr ? e.message : 'Something went wrong.'); setBusy(false); }
  }

  const dateText = d.billDate
    ? new Date(`${d.billDate}T12:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
    : null;
  const active = d.items.filter((i) => !i.isVoid);
  const amount = finalAmount(r, d.totalPrinted).amount;
  const live = room ? liveClaims(room, member ? ticks : null) : [];
  const unclaimedCount = room ? active.filter((i) => (i.amount ?? 0) !== 0 && !live.some((c) => c.itemId === i.id && room.people.some((p) => p.id === c.participantId))).length : 0;

  const tabs: { id: Tab; label: React.ReactNode }[] = [
    ...(member && !published ? [{ id: 'items' as Tab, label: <>Tick items{unclaimedCount > 0 && <span className="dot" aria-label={`${unclaimedCount} unclaimed`}>{unclaimedCount}</span>}</> }] : []),
    ...(roomOpen && room!.people.length > 0 ? [{ id: 'shares' as Tab, label: published ? 'Final split' : 'Shares' }] : []),
    { id: 'bill', label: 'Bill' },
  ];
  const current = tabs.some((t) => t.id === tab) ? tab : tabs[0].id;

  return (
    <>
      <Brand />
      <main className="page narrow room-page">
        {bill.isSample && <p className="sample-tag">Sample bill, made up for trying the app.</p>}
        <header className="room-hero">
          <h1>{d.restaurant || 'Your bill'}</h1>
          <div className="meta">
            <span className="total"><strong>{formatINR(amount)}</strong>{dateText ? ` on ${dateText}` : ''}</span>
            <span className={`chip ${verified ? 'ok' : 'warn'}`}>{verified ? '✓ Matches the bill' : 'Check the total'}</span>
          </div>
        </header>

        {needsSetup && <RoomSetup bill={bill} onChange={(b) => { setEditCount(false); onChange(b); }} />}
        {room && !member && !bill.isCreator && !published && <JoinCard bill={bill} onChange={onChange} />}
        {roomOpen && <TableStrip bill={bill} onEditCount={bill.isCreator ? () => setEditCount(true) : undefined} />}

        {tabs.length > 1 && (
          <nav className="tabs" role="tablist" aria-label="Bill views">
            {tabs.map((t) => (
              <button key={t.id} role="tab" aria-selected={current === t.id} onClick={() => pick(t.id)}>{t.label}</button>
            ))}
          </nav>
        )}

        {current === 'items' && member && <ItemsTab bill={bill} ticks={ticks} />}
        {current === 'shares' && room && <SharesTab bill={bill} />}
        {current === 'bill' && (
          <section className="bill-tab" aria-label="The bill">
            <section className="receipt-card">
              <ul className="sum-lines">
                {active.map((i) => (
                  <li key={i.id}>
                    <span className="sum-name">
                      <span>{i.readableName || i.printedName || 'Item'}</span>
                      {i.readableName && <span className="small muted">{i.printedName}</span>}
                    </span>
                    <span className="sum-qty muted">{i.qty !== 1 ? `${i.qty} × ${formatINR(i.unitPrice)}` : ''}</span>
                    <span className="sum-amt">{formatINR(i.amount)}</span>
                  </li>
                ))}
              </ul>
              <div className="sum-sub"><span>Items</span><span>{formatINR(r.itemsSum)}</span></div>
              {d.charges.length > 0 && (
                <details className="charges-more">
                  <summary>
                    <span>{r.mode === 'inclusive' ? 'Taxes and charges, included in prices' : 'Taxes and charges'}</span>
                    <span>{formatINR(r.chargesSum)}</span>
                  </summary>
                  <ul className="sum-lines charges">
                    {d.charges.map((c) => (
                      <li key={c.id}>
                        <span className="sum-name">{c.label}<ChargeNote a={r.analysis?.charges[c.id]} /></span>
                        <span />
                        <span className="sum-amt">{r.mode === 'inclusive' ? <s className="muted">{formatINR(c.amount)}</s> : formatINR(c.amount)}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              <div className="sum-total"><span>Amount to split</span><span>{formatINR(amount)}</span></div>
              {d.totalPrinted !== null && r.state !== 'ok' && (
                <p className="small warn-text">Our calculation is {formatINR(r.computedTotal)}; the bill asks for {formatINR(d.totalPrinted)}. The split uses our calculation.</p>
              )}
            </section>
            {photoUrls.length > 0 && <button className="btn block" style={{ marginTop: 12 }} onClick={() => setViewer(true)}>See the bill photo{photoUrls.length > 1 ? 's' : ''}</button>}
            {photoExpired && <p className="small muted center">The bill photo was deleted after 30 days.</p>}
            {bill.isCreator && (
              <details className="manage-bill">
                <summary>Edit or delete this bill</summary>
                {err && <p className="error-box small" role="alert">{err}</p>}
                <div className="row">
                  <button className="btn" onClick={reopen} disabled={busy}>Edit bill</button>
                  <span className="spacer" />
                  <button className={`btn danger ${armDelete ? 'armed' : ''}`} onClick={remove} disabled={busy}>
                    {armDelete ? 'Tap again to delete for good' : 'Delete bill'}
                  </button>
                </div>
              </details>
            )}
            <p className="center small" style={{ marginTop: 24 }}><a href="/new">Split another bill</a></p>
          </section>
        )}
      </main>
      {roomOpen && room!.status && (member || bill.isCreator) && (
        <ActionBar bill={bill} ticks={member ? ticks : null} onChange={onChange} onShowShares={() => pick('shares')} />
      )}
      {viewer && <PhotoViewer urls={photoUrls} onClose={() => setViewer(false)} />}
    </>
  );
}
