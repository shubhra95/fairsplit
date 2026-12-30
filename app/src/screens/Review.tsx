// Review screen (frontend doc: Block 1 screen 3 and "Review screen rules").
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  chargeTypeOf, formatINR, newId, reconcile,
  type BillDraft, type Charge, type ChargeType, type FlagReason, type Item,
} from '@core';
import ChargeNote from '../components/ChargeNote';
import FinalAmount from '../components/FinalAmount';
import Brand from '../components/Brand';
import Banner from '../components/Banner';
import NumField from '../components/NumField';
import PhotoViewer from '../components/PhotoViewer';
import { api, ApiErr, localPhotos, tokenFor, type BillView } from '../api';

const CHARGE_LABELS: Record<ChargeType, string> = {
  cgst: 'CGST', sgst: 'SGST', gst: 'GST', vat: 'VAT / liquor tax', service_charge: 'Service charge',
  packaging: 'Packaging', cover: 'Cover charge', discount: 'Discount', round_off: 'Round off', cess: 'Cess', other: 'Other',
};

function flagText(reason: FlagReason, item: Item): string {
  switch (reason) {
    case 'low_confidence': return 'Hard to read. Check it against the photo.';
    case 'missing_amount': return 'Amount missing.';
    case 'kind_unclear': return 'Food, or a drink with alcohol? The bill\'s taxes depend on it.';
    case 'tax_twice': return 'This price already includes its tax, but the bill adds the tax again. Check the bill.';
    case 'looks_like_tax': return 'This looks like a tax or charge, not a dish.';
    case 'math_mismatch': {
      const calc = Math.round(item.qty * (item.unitPrice ?? 0));
      return `${item.qty} × ${formatINR(item.unitPrice)} = ${formatINR(calc)}, not ${formatINR(item.amount)}.`;
    }
  }
}

const emptyDraft = (): BillDraft => ({ restaurant: null, billDate: null, items: [], charges: [], subtotalPrinted: null, totalPrinted: null });

function blankItem(): Item {
  return { id: newId('i'), printedName: '', readableName: null, qty: 1, unitPrice: null, amount: null, kind: 'food', confidence: 'high', isVoid: false, source: 'user', edited: true };
}
function blankCharge(): Charge {
  return { id: newId('c'), label: '', type: 'cgst', amount: null, confidence: 'high', source: 'user', edited: true };
}

type SaveState = 'saved' | 'saving' | 'pending' | 'offline' | 'error';

export default function Review({ bill, manual, onConfirmed }: { bill: BillView; manual: boolean; onConfirmed: (b: BillView) => void }) {
  const storeKey = `bill:${bill.id}:draft`;
  // Lines show as one compact row; tapping opens the edit boxes. Lines that need attention start open.
  const [openRows, setOpenRows] = useState<Set<string>>(new Set());
  const toggleRow = (id: string) => setOpenRows((o) => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const [draft, setDraft] = useState<BillDraft>(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(storeKey) ?? 'null');
      if (saved && saved.rev === bill.rev) return saved.draft as BillDraft;
    } catch { /* ignore */ }
    const d = bill.draft ?? emptyDraft();
    return manual && d.items.length === 0 ? { ...d, items: [blankItem()] } : d;
  });
  const [rev, setRev] = useState(bill.rev);
  const [save, setSave] = useState<SaveState>('saved');
  const [armed, setArmed] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; undo?: () => void } | null>(null);
  const [viewer, setViewer] = useState(false);
  const [copied, setCopied] = useState(false);
  const dirty = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const revRef = useRef(rev);
  const draftRef = useRef(draft);
  const totalRef = useRef<HTMLDivElement>(null);
  const focusId = useRef<string | null>(null);

  revRef.current = rev;
  draftRef.current = draft;
  const recon = useMemo(() => reconcile(draft), [draft]);
  // Drinks are only worth showing when the bill leaves a real doubt that changes who pays which tax: two lines the
  // taxes can't tell apart, or a line the AI couldn't place that the taxes couldn't settle either.
  const kindCheck = recon.showKind && (recon.analysis.doubtful.length > 0 || recon.analysis.unresolved.length > 0);

  const photoUrls = useMemo(() => {
    const local = localPhotos.get(bill.id);
    if (local?.length) return local;
    return bill.photos.filter((p) => !p.expired).map((p) => api.photoUrl(bill.id, p.position));
  }, [bill.id, bill.photos]);

  const flush = useCallback(async (): Promise<boolean> => {
    window.clearTimeout(timer.current);
    if (!dirty.current) return true;
    dirty.current = false;
    setSave('saving');
    try {
      const { rev: next } = await api.save(bill.id, draftRef.current, revRef.current);
      setRev(next);
      revRef.current = next;
      sessionStorage.removeItem(storeKey);
      setSave(dirty.current ? 'pending' : 'saved');
      return true;
    } catch (e) {
      dirty.current = true;
      if (e instanceof ApiErr && e.code === 'conflict') {
        const fresh = await api.getBill(bill.id);
        dirty.current = false;
        if (fresh.draft) setDraft(fresh.draft);
        setRev(fresh.rev);
        revRef.current = fresh.rev;
        setSave('saved');
        setToast({ text: 'Updated from another device.' });
        return false;
      }
      setSave(e instanceof ApiErr && e.code === 'offline' ? 'offline' : 'error');
      return false;
    }
  }, [bill.id, storeKey]);

  function update(next: BillDraft) {
    setDraft(next);
    setArmed(false);
    dirty.current = true;
    setSave('pending');
    try { sessionStorage.setItem(storeKey, JSON.stringify({ rev: revRef.current, draft: next })); } catch { /* ignore */ }
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, 800);
  }

  // Retry saving when the connection comes back; save before the tab is hidden.
  useEffect(() => {
    const online = () => { if (dirty.current) flush(); };
    const hide = () => { if (document.visibilityState === 'hidden' && dirty.current) flush(); };
    window.addEventListener('online', online);
    document.addEventListener('visibilitychange', hide);
    return () => { window.removeEventListener('online', online); document.removeEventListener('visibilitychange', hide); };
  }, [flush]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    if (focusId.current) {
      document.getElementById(`name-${focusId.current}`)?.focus();
      focusId.current = null;
    }
  });

  // A manual bill created with no lines gets one blank line saved straight away.
  useEffect(() => {
    if (manual && (bill.draft?.items.length ?? 0) === 0) { dirty.current = true; flush(); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /** A tax line read as a dish: move it to the taxes, same label and amount. */
  function moveToTaxes(it: Item) {
    const c: Charge = { id: newId('c'), label: it.printedName, type: chargeTypeOf(undefined, it.printedName), amount: it.amount, confidence: 'high', source: 'user', edited: true };
    update({ ...draft, items: draft.items.filter((x) => x.id !== it.id), charges: [...draft.charges, c] });
  }

  function setItem(id: string, patch: Partial<Item>, recalc = false) {
    update({
      ...draft,
      items: draft.items.map((it) => {
        if (it.id !== id) return it;
        const n = { ...it, ...patch, edited: true };
        if (recalc && n.unitPrice !== null) {
          const base = Math.round(n.qty * n.unitPrice);
          // A price that included its tax keeps including it at the same rate (PRD rule T20).
          const note = recon.lineNotes[it.id];
          const rate = note ? (note.rate ?? (note.base ? (note.tax * 100) / note.base : 0)) : 0;
          if (note && rate > 0) {
            const tax = Math.round((base * rate) / 100);
            n.lineTax = tax;
            n.amount = base + tax;
          } else {
            n.amount = base;
          }
        }
        return n;
      }),
    });
  }

  function addItem() {
    const it = blankItem();
    if (recon.showKind) it.kind = 'unclear';
    focusId.current = it.id;
    update({ ...draft, items: [...draft.items, it] });
  }

  function removeItem(id: string) {
    const index = draft.items.findIndex((i) => i.id === id);
    const removed = draft.items[index];
    const before = draft;
    update({ ...draft, items: draft.items.filter((i) => i.id !== id) });
    setToast({ text: `Removed ${removed.printedName || 'item'}.`, undo: () => update(before) });
  }

  function setCharge(id: string, patch: Partial<Charge>) {
    update({ ...draft, charges: draft.charges.map((c) => (c.id === id ? { ...c, ...patch, edited: true } : c)) });
  }
  function removeCharge(id: string) {
    const before = draft;
    const removed = draft.charges.find((c) => c.id === id);
    update({ ...draft, charges: draft.charges.filter((c) => c.id !== id) });
    setToast({ text: `Removed ${removed?.label || 'charge'}.`, undo: () => update(before) });
  }

  async function confirm() {
    if (recon.state === 'empty') return;
    if (recon.state !== 'ok' && !armed) { setArmed(true); return; }
    setConfirming(true);
    setConfirmError(null);
    try {
      const saved = await flush();
      if (!saved) { setConfirming(false); return; }
      const view = await api.confirm(bill.id);
      sessionStorage.removeItem(storeKey);
      onConfirmed(view);
    } catch (e) {
      setConfirmError(e instanceof ApiErr ? e.message : 'Something went wrong.');
      setConfirming(false);
    }
  }

  async function copyManage() {
    const token = tokenFor(bill.id);
    if (!token) return;
    try {
      await navigator.clipboard.writeText(`${location.origin}/b/${bill.id}#manage=${token}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setToast({ text: "Couldn't copy. Long-press the address bar instead." });
    }
  }

  const suggested = new Set(recon.suggested);
  const saveLabel = { saved: 'Saved', saving: 'Saving…', pending: 'Editing…', offline: 'Offline, will retry', error: "Couldn't save, retrying" }[save];

  return (
    <>
      <Brand right={<span className={`save-state ${save}`} aria-live="polite">{saveLabel}</span>} />
      <main className="page review">
        <div className="review-grid">
          {photoUrls.length > 0 && (
            <aside className="photo-col">
              <button className="photo-thumb" onClick={() => setViewer(true)} aria-label="View the bill photo">
                <img src={photoUrls[0]} alt="Bill photo" />
                <span>View photo{photoUrls.length > 1 ? `s (${photoUrls.length})` : ''}</span>
              </button>
            </aside>
          )}

          <div className="form-col">
            {bill.isSample && <p className="sample-tag">Sample bill, made up for trying the app.</p>}
            <div className="head-fields">
              <label className="field grow">
                <span>Restaurant</span>
                <input value={draft.restaurant ?? ''} maxLength={120} placeholder="Restaurant name"
                  onChange={(e) => update({ ...draft, restaurant: e.target.value || null })} />
              </label>
              <label className="field">
                <span>Date</span>
                <input type="date" value={draft.billDate ?? ''} onChange={(e) => update({ ...draft, billDate: e.target.value || null })} />
              </label>
            </div>

            <div className="sticky-banner">
              <Banner r={recon} total={draft.totalPrinted} onAddItem={addItem}
                onFocusTotal={() => { totalRef.current?.scrollIntoView({ block: 'center' }); totalRef.current?.querySelector('input')?.focus(); }} />
              {recon.taxNotes.length > 0 && (
                <p className="tax-note small" role="status">
                  {recon.taxNotes.map((cid) => draft.charges.find((c) => c.id === cid)?.label).filter(Boolean).join(', ')}
                  {recon.taxNotes.length > 1 ? " don't" : " doesn't"} match the {draft.charges.find((c) => c.id === recon.taxNotes[0])?.type === 'vat' ? 'drinks' : 'dishes'} {recon.taxNotes.length > 1 ? "they're" : "it's"} charged on. Check the amounts against the photo.
                </p>
              )}
              {suggested.size > 0 && (
                <p className="check-first small">
                  Check first:{' '}
                  {recon.suggested.map((sid, k) => {
                    const it = draft.items.find((i) => i.id === sid);
                    return it ? (
                      <button key={sid} className="linkbtn small" onClick={() => document.getElementById(`row-${sid}`)?.scrollIntoView({ block: 'center' })}>
                        {it.printedName || 'unnamed item'}{k < recon.suggested.length - 1 ? ',' : ''}
                      </button>
                    ) : null;
                  })}
                </p>
              )}
            </div>

            <section aria-labelledby="items-h">
              <div className="section-head">
                <h2 id="items-h">Items <span className="count">{draft.items.filter((i) => !i.isVoid).length}</span></h2>
                <span className="muted small">Sum {formatINR(recon.itemsSum)}</span>
              </div>
              {kindCheck && (
                <p className="kind-hint small muted">Lines marked “Alcoholic or non-alcoholic?” change who pays which tax; set them with Edit. <DrinkIcon /> marks the alcoholic ones.</p>
              )}
              <ul className="lines">
                {draft.items.map((it) => {
                  const reasons = recon.flags[it.id] ?? [];
                  const cls = ['line', reasons.some((r) => r !== 'kind_unclear') ? 'flagged' : '', suggested.has(it.id) ? 'suggested' : '', it.isVoid ? 'void' : ''].join(' ');
                  // "Food or alcohol?" alone doesn't open the line: it stays compact with a note, and the choice is in Edit.
                  const moneyFlags = reasons.filter((r) => r !== 'kind_unclear');
                  const needs = moneyFlags.length > 0 || suggested.has(it.id) || it.amount === null || (it.source === 'user' && !it.printedName);
                  if (!needs && !openRows.has(it.id)) {
                    const eff = recon.analysis.kinds[it.id] ?? 'food';
                    const drink = kindCheck && !it.isVoid && eff === 'alcohol';
                    const doubt = kindCheck && !it.isVoid && (recon.analysis.doubtful.includes(it.id) || recon.analysis.unresolved.includes(it.id));
                    const sub = [
                      it.qty !== 1 ? `${it.qty} × ${formatINR(it.unitPrice)}` : it.readableName ? it.printedName : '',
                      it.isVoid ? 'Void, not counted' : '',
                      recon.lineNotes[it.id] ? 'tax included ✓' : '',
                    ].filter(Boolean).join(' · ');
                    return (
                      <li key={it.id} id={`row-${it.id}`} className={`${cls} compact`}>
                        <button className="line-compact" onClick={() => toggleRow(it.id)}
                          aria-label={`Edit ${it.readableName || it.printedName || 'item'}${drink ? ', alcoholic' : ''}`}>
                          <span className="lc-name">
                            <strong>{drink && <DrinkIcon />}{it.readableName || it.printedName || 'Item'}</strong>
                            {sub && <span className="small muted">{sub}</span>}
                            {doubt && <span className="small lc-doubt">Alcoholic or non-alcoholic?</span>}
                          </span>
                          <span className="lc-amt">{formatINR(it.amount)}</span>
                          <span className="lc-edit" aria-hidden="true">Edit</span>
                        </button>
                      </li>
                    );
                  }
                  return (
                    <li key={it.id} id={`row-${it.id}`} className={cls}>
                      <div className="line-top">
                        <input id={`name-${it.id}`} className="name mono" value={it.printedName} maxLength={120}
                          aria-label="Item name" placeholder="Item name"
                          onChange={(e) => setItem(it.id, { printedName: e.target.value, readableName: null })} />
                        <button className="iconbtn" onClick={() => removeItem(it.id)} aria-label={`Remove ${it.printedName || 'item'}`}>✕</button>
                      </div>
                      {it.readableName && <div className="readable small muted">{it.readableName}</div>}
                      <div className="line-nums">
                        <label className="mini"><span>Qty</span>
                          <NumField kind="qty" label="Quantity" value={it.qty} onChange={(v) => v !== null && setItem(it.id, { qty: v }, true)} />
                        </label>
                        <span className="times" aria-hidden="true">×</span>
                        <label className="mini"><span>Rate ₹</span>
                          <NumField label="Unit price" value={it.unitPrice} placeholder="—" onChange={(v) => setItem(it.id, { unitPrice: v }, true)} />
                        </label>
                        <span className="times" aria-hidden="true">=</span>
                        <label className="mini amount"><span>Amount ₹</span>
                          <NumField label="Amount" value={it.amount} placeholder="0" onChange={(v) => setItem(it.id, { amount: v })} />
                        </label>
                      </div>
                      <div className="line-foot">
                        {recon.showKind && !it.isVoid && (() => {
                          const eff = recon.analysis.kinds[it.id] ?? 'food';
                          const how = recon.analysis.kindHow[it.id];
                          const open = recon.analysis.unresolved.includes(it.id);
                          if (open) {
                            return (
                              <span className="kind-ask" role="group" aria-label="Alcoholic or non-alcoholic?">
                                <button className="kind food" onClick={() => setItem(it.id, { kind: 'food', kindBy: 'user' })}>Non-alcoholic</button>
                                <button className="kind alcohol" onClick={() => setItem(it.id, { kind: 'alcohol', kindBy: 'user' })}>Alcoholic</button>
                              </span>
                            );
                          }
                          const moved = recon.analysis.moved.includes(it.id);
                          return (
                            <>
                              <button className={`kind ${eff}`} onClick={() => setItem(it.id, { kind: eff === 'alcohol' ? 'food' : 'alcohol', kindBy: 'user' })}
                                aria-label={`${eff === 'alcohol' ? 'Alcoholic' : 'Non-alcoholic'}. Tap to change.`}>
                                {eff === 'alcohol' ? 'Alcoholic' : 'Non-alcoholic'}
                              </button>
                              {how === 'math' && !moved && <span className="kind-note small" title="The bill's tax lines confirm this">✓ matches the taxes</span>}
                              {moved && <span className="kind-note moved small">Changed: the bill's taxes show this is {eff === 'alcohol' ? 'alcohol' : 'not alcohol'}</span>}
                            </>
                          );
                        })()}
                        {it.isVoid && (
                          <span className="small muted">Void on the bill, not counted. <button className="linkbtn small" onClick={() => setItem(it.id, { isVoid: false })}>Count it</button></span>
                        )}
                        {recon.lineNotes[it.id] && !reasons.length && (() => {
                          const ln = recon.lineNotes[it.id];
                          return (
                            <span className="line-note small" title="This line's price includes its tax, as printed on the bill">
                              {formatINR(ln.base)} + {formatINR(ln.tax)} tax{ln.rate ? ` (${ln.rate}%)` : ''} = {formatINR(it.amount)} ✓
                            </span>
                          );
                        })()}
                        {reasons.map((r) => <span key={r} className="flag">{flagText(r, it)}</span>)}
                        {reasons.includes('looks_like_tax') && (
                          <button className="btn small move-tax" onClick={() => moveToTaxes(it)}>Move to taxes</button>
                        )}
                        {!reasons.length && suggested.has(it.id) && <span className="flag soft">Check this line against the photo.</span>}
                        {openRows.has(it.id) && !needs && <button className="linkbtn small done-edit" onClick={() => toggleRow(it.id)}>Done</button>}
                      </div>
                    </li>
                  );
                })}
              </ul>
              <button className="btn block add" onClick={addItem}>+ Add item</button>
            </section>

            <details className="charges-section" open={draft.charges.length === 0 || draft.charges.some((c) => c.confidence === 'low' && !c.edited) || undefined}>
              <summary className="section-head">
                <h2 id="charges-h">Taxes and charges <span className="count">{draft.charges.length}</span></h2>
                <span className="muted small">Sum {formatINR(recon.chargesSum)}</span>
              </summary>
              {recon.mode === 'inclusive' && (
                <p className="small muted included-note">These are already included in the item prices, so they are not added again. Everyone just pays for what they had.</p>
              )}
              <ul className="lines">
                {draft.charges.map((c) => (
                  <li key={c.id} className={`line charge ${c.confidence === 'low' && !c.edited ? 'flagged' : ''}`}>
                    <div className="charge-row">
                      <input className="name" value={c.label} maxLength={120} aria-label="Charge label" placeholder="Label as printed"
                        onChange={(e) => setCharge(c.id, { label: e.target.value })} />
                      <select aria-label="Charge type" value={c.type} onChange={(e) => {
                        const type = e.target.value as ChargeType;
                        const amount = type === 'discount' && c.amount !== null ? -Math.abs(c.amount) : c.amount;
                        setCharge(c.id, { type, amount });
                      }}>
                        {Object.entries(CHARGE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                      </select>
                      <NumField className="charge-amt" label="Charge amount" allowNegative value={c.amount} placeholder="0"
                        onChange={(v) => setCharge(c.id, { amount: c.type === 'discount' && v !== null ? -Math.abs(v) : v })} />
                      <button className="iconbtn" onClick={() => removeCharge(c.id)} aria-label={`Remove ${c.label || 'charge'}`}>✕</button>
                    </div>
                    {c.confidence === 'low' && !c.edited && <span className="flag">Hard to read. Check it against the photo.</span>}
                    <ChargeNote a={recon.analysis.charges[c.id]} />
                  </li>
                ))}
              </ul>
              <button className="btn block add" onClick={() => update({ ...draft, charges: [...draft.charges, blankCharge()] })}>+ Add tax or charge</button>
            </details>

            <FinalAmount draft={draft} recon={recon} update={update} billRef={totalRef} />

            <div className="confirm-bar">
              {armed && recon.state !== 'ok' && (
                <p className="small arm-note" role="alert">
                  {recon.state === 'unverified'
                    ? 'There is no bill amount to check our calculation against.'
                    : `Our calculation is ${formatINR(Math.abs(recon.gap))} ${recon.state === 'missing' ? 'less than' : 'more than'} the bill amount. We'll split our calculation of ${formatINR(recon.computedTotal)}.`}{' '}
                  Tap again to confirm anyway.
                </p>
              )}
              {confirmError && <p className="error-box small" role="alert">{confirmError}</p>}
              <button className={`btn block ${recon.state === 'ok' || armed ? 'primary' : ''}`} disabled={recon.state === 'empty' || confirming} onClick={confirm}>
                {confirming ? 'Confirming…' : recon.state === 'ok' ? 'Confirm bill' : armed ? 'Yes, confirm anyway' : 'Confirm anyway'}
              </button>
            </div>

            {tokenFor(bill.id) && (
              <p className="manage small muted">
                Editing from another phone? <button className="linkbtn small" onClick={copyManage}>{copied ? 'Copied' : 'Copy your private manage link'}</button>
              </p>
            )}
          </div>
        </div>
      </main>
      {viewer && <PhotoViewer urls={photoUrls} onClose={() => setViewer(false)} />}
      {toast && (
        <div className="toast" role="status">
          <span>{toast.text}</span>
          {toast.undo && <button onClick={() => { toast.undo!(); setToast(null); }}>Undo</button>}
        </div>
      )}
    </>
  );
}

/** A small cocktail glass, marking alcohol on the review list. */
function DrinkIcon() {
  return (
    <svg className="drink-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
      <path d="M2.5 2.5h11L8 8.6zM8 8.6V13M5 13.5h6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
