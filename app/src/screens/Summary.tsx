// Confirmed summary (frontend doc: Block 1 screen 4). Everyone with the link sees this.
import { useMemo, useState } from 'react';
import { finalAmount, formatINR } from '@core';
import Brand from '../components/Brand';
import PhotoViewer from '../components/PhotoViewer';
import ChargeNote from '../components/ChargeNote';
import { api, ApiErr, localPhotos, type BillView } from '../api';

export default function Summary({ bill, onChange, onDeleted }: { bill: BillView; onChange: (b: BillView) => void; onDeleted: () => void }) {
  const [viewer, setViewer] = useState(false);
  const [armDelete, setArmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const d = bill.draft!;
  const r = bill.reconciliation!;
  const verified = r.state === 'ok';

  const photoUrls = useMemo(() => {
    const local = localPhotos.get(bill.id);
    if (local?.length) return local;
    return bill.photos.filter((p) => !p.expired).map((p) => api.photoUrl(bill.id, p.position));
  }, [bill.id, bill.photos]);
  const photoExpired = bill.photos.length > 0 && photoUrls.length === 0;

  async function reopen() {
    setBusy(true); setErr(null);
    try { onChange(await api.reopen(bill.id)); } catch (e) { setErr(e instanceof ApiErr ? e.message : 'Something went wrong.'); setBusy(false); }
  }
  async function remove() {
    if (!armDelete) { setArmDelete(true); return; }
    setBusy(true); setErr(null);
    try { await api.remove(bill.id); onDeleted(); } catch (e) { setErr(e instanceof ApiErr ? e.message : 'Something went wrong.'); setBusy(false); }
  }
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(`${location.origin}/b/${bill.id}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch { /* address bar still works */ }
  }

  const dateText = d.billDate
    ? new Date(`${d.billDate}T12:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
    : null;
  const active = d.items.filter((i) => !i.isVoid);

  return (
    <>
      <Brand right={<button className="btn small" onClick={copyLink}>{copied ? 'Link copied' : 'Copy link'}</button>} />
      <main className="page narrow summary">
        {bill.isSample && <p className="sample-tag">Sample bill, made up for trying the app.</p>}
        <header className="sum-head">
          <h1>{d.restaurant || 'Bill'}</h1>
          <p className="muted">{[dateText, `${active.length} item${active.length === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}</p>
          <span className={`chip ${verified ? 'ok' : 'warn'}`}>
            {verified ? '✓ Verified against the printed total' : r.state === 'unverified' ? 'Not verified: no printed total' : `Not verified: ${formatINR(Math.abs(r.gap))} ${r.state === 'missing' ? 'short of' : 'over'} the printed total`}
          </span>
        </header>

        <section className="receipt-card" aria-label="Bill">
          <ul className="sum-lines">
            {active.map((i) => (
              <li key={i.id}>
                <span className="sum-name">
                  <span className="mono">{i.printedName || 'Item'}</span>
                  {i.readableName && <span className="small muted">{i.readableName}</span>}
                  {r.showKind && r.analysis?.kinds[i.id] === 'alcohol' && <span className="small muted">Alcohol</span>}
                </span>
                <span className="sum-qty muted">{i.qty !== 1 ? `${i.qty} × ${formatINR(i.unitPrice)}` : ''}</span>
                <span className="sum-amt">{formatINR(i.amount)}</span>
              </li>
            ))}
          </ul>
          <div className="sum-sub"><span>Items</span><span>{formatINR(r.itemsSum)}</span></div>
          <ul className="sum-lines charges">
            {d.charges.map((c) => (
              <li key={c.id}>
                <span className="sum-name">{c.label}<ChargeNote a={r.analysis?.charges[c.id]} /></span>
                <span />
                <span className="sum-amt">{r.mode === 'inclusive' ? <s className="muted">{formatINR(c.amount)}</s> : formatINR(c.amount)}</span>
              </li>
            ))}
          </ul>
          {r.mode === 'inclusive' && <p className="small muted">The prices already include these charges, so they aren't added again.</p>}
          <div className="sum-total"><span>Final amount to split</span><span>{formatINR(finalAmount(r, d.totalPrinted).amount)}</span></div>
          {d.totalPrinted !== null && r.state !== 'ok' && (
            <p className="small warn-text">Our calculation is {formatINR(r.computedTotal)}; the bill asks for {formatINR(d.totalPrinted)}. The split uses our calculation.</p>
          )}
        </section>

        {photoUrls.length > 0 && <button className="btn block" onClick={() => setViewer(true)}>View bill photo{photoUrls.length > 1 ? 's' : ''}</button>}
        {photoExpired && <p className="small muted center">The bill photo was deleted after 30 days.</p>}

        <div className="next card">
          <strong>Splitting with friends is coming next.</strong>
          <p className="small muted">Soon, everyone at the table will open this link, tap what they had, and see their share.</p>
        </div>

        {bill.isCreator && (
          <div className="owner-actions">
            {err && <p className="error-box small" role="alert">{err}</p>}
            <div className="row">
              <button className="btn" onClick={reopen} disabled={busy}>Edit bill</button>
              <span className="spacer" />
              <button className={`btn danger ${armDelete ? 'armed' : ''}`} onClick={remove} disabled={busy}>
                {armDelete ? 'Tap again to delete for good' : 'Delete bill'}
              </button>
            </div>
          </div>
        )}
        <p className="center small" style={{ marginTop: 24 }}><a href="/new">Split another bill</a></p>
      </main>
      {viewer && <PhotoViewer urls={photoUrls} onClose={() => setViewer(false)} />}
    </>
  );
}
