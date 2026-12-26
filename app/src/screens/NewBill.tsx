// Upload + Reading (frontend doc: Block 1 screens 1 and 2).
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Brand from '../components/Brand';
import CameraCapture, { cameraSupported } from '../components/CameraCapture';
import { api, ApiErr, localPhotos, saveToken } from '../api';
import { processPhoto, type ProcessedPhoto } from '../image';
import './newbill.css';

type Phase =
  | { kind: 'pick' }
  | { kind: 'uploading'; index: number; total: number; pct: number }
  | { kind: 'reading'; since: number }
  | { kind: 'error'; code: string; message: string; billId: string | null };

const MAX_PHOTOS = 3;

/** Built-in browsers inside other apps often can't use the camera. */
function inAppBrowser(): string | null {
  const ua = navigator.userAgent;
  if (/Instagram/i.test(ua)) return 'Instagram';
  if (/FBAN|FBAV|FB_IAB/i.test(ua)) return 'Facebook';
  if (/WhatsApp/i.test(ua)) return 'WhatsApp';
  if (/LinkedInApp/i.test(ua)) return 'LinkedIn';
  if (/Line\//i.test(ua)) return 'LINE';
  if (/; wv\)/.test(ua)) return 'another app';
  if (/iPhone|iPad/.test(ua) && !/Safari\//.test(ua)) return 'another app';
  return null;
}
const CLIENT_TIMEOUT = 40_000;

export default function NewBill() {
  const nav = useNavigate();
  const [photos, setPhotos] = useState<ProcessedPhoto[]>([]);
  const [phase, setPhase] = useState<Phase>({ kind: 'pick' });
  const [processing, setProcessing] = useState(false);
  const [pickError, setPickError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const fileRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const billRef = useRef<string | null>(null);
  const cancelledRef = useRef(false);
  const galleryRef = useRef<HTMLInputElement>(null);
  const [camera, setCamera] = useState(false);
  const [inApp] = useState(inAppBrowser);
  const [linkCopied, setLinkCopied] = useState(false);

  useEffect(() => {
    if (phase.kind !== 'reading') return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [phase.kind]);

  async function onFiles(files: FileList | File[] | null) {
    if (!files?.length) return;
    setPickError(null);
    setProcessing(true);
    const room = MAX_PHOTOS - photos.length;
    const list = Array.from(files).slice(0, room);
    if (files.length > room) setPickError(`Up to ${MAX_PHOTOS} photos per bill.`);
    const out: ProcessedPhoto[] = [];
    for (const f of list) {
      const looksLikeImage = f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif|gif|bmp)$/i.test(f.name);
      if (!looksLikeImage) { setPickError(`"${f.name}" isn't a photo. Choose a picture of the bill.`); continue; }
      try { out.push(await processPhoto(f)); } catch (e) { setPickError((e as Error).message); }
    }
    setPhotos((p) => [...p, ...out]);
    setProcessing(false);
    if (fileRef.current) fileRef.current.value = '';
    if (galleryRef.current) galleryRef.current.value = '';
  }

  function remove(id: string) {
    setPhotos((p) => p.filter((x) => x.id !== id));
  }
  function move(i: number, dir: -1 | 1) {
    setPhotos((p) => {
      const n = [...p];
      const j = i + dir;
      if (j < 0 || j >= n.length) return p;
      [n[i], n[j]] = [n[j], n[i]];
      return n;
    });
  }

  async function ensureBill(): Promise<string> {
    if (billRef.current) return billRef.current;
    const { id, creatorToken } = await api.createBill(false);
    saveToken(id, creatorToken);
    billRef.current = id;
    return id;
  }

  async function read() {
    if (phase.kind === 'error' && phase.code === 'timeout' && phase.billId) {
      // The server may still finish reading; the bill page waits for it.
      nav(`/b/${phase.billId}`);
      return;
    }
    cancelledRef.current = false;
    let id: string | null = billRef.current;
    try {
      id = await ensureBill();
      const total = photos.reduce((s, p) => s + p.blob.size, 0);
      let sentBefore = 0;
      for (let i = 0; i < photos.length; i++) {
        setPhase({ kind: 'uploading', index: i + 1, total: photos.length, pct: Math.round((sentBefore / total) * 100) });
        await api.uploadPhoto(id, i + 1, photos[i].blob, (sent) =>
          setPhase({ kind: 'uploading', index: i + 1, total: photos.length, pct: Math.round(((sentBefore + sent) / total) * 100) }));
        sentBefore += photos[i].blob.size;
      }
      localPhotos.set(id, photos.map((p) => p.url));
      setPhase({ kind: 'reading', since: Date.now() });
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      const timer = setTimeout(() => ctrl.abort(), CLIENT_TIMEOUT);
      try {
        await api.extract(id, ctrl.signal);
      } finally {
        clearTimeout(timer);
      }
      nav(`/b/${id}`);
    } catch (e) {
      if ((e as Error).name === 'AbortError') {
        setPhase(cancelledRef.current
          ? { kind: 'pick' }
          : { kind: 'error', code: 'timeout', message: 'This is taking too long. It may still finish: tap Try again to check, or type the bill in.', billId: id });
        return;
      }
      const err = e instanceof ApiErr ? e : new ApiErr('internal', 'Something went wrong.', 500);
      setPhase({ kind: 'error', code: err.code, message: err.message, billId: id });
    }
  }

  function cancel() {
    cancelledRef.current = true;
    abortRef.current?.abort();
    billRef.current = null; // a fresh bill on the next try
    setPhase({ kind: 'pick' });
  }

  async function typeItIn(existing: string | null) {
    try {
      const id = existing ?? (await ensureBill());
      if (photos.length) localPhotos.set(id, photos.map((p) => p.url));
      nav(`/b/${id}?manual=1`);
    } catch (e) {
      setPhase({ kind: 'error', code: 'internal', message: e instanceof ApiErr ? e.message : 'Something went wrong.', billId: null });
    }
  }

  if (phase.kind === 'uploading' || phase.kind === 'reading') {
    const secs = phase.kind === 'reading' ? Math.max(0, Math.round((now - phase.since) / 1000)) : 0;
    return (
      <>
        <Brand />
        <main className="page narrow center reading" aria-live="polite">
          <div className="spinner" aria-hidden="true" />
          {phase.kind === 'uploading' ? (
            <>
              <h2>Uploading photo {phase.index} of {phase.total}</h2>
              <div className="progress"><span style={{ width: `${phase.pct}%` }} /></div>
            </>
          ) : (
            <>
              <h2>Reading the bill</h2>
              <p className="muted">Finding items, quantities, prices and taxes… {secs}s</p>
              <p className="small muted">Usually 5–15 seconds.</p>
            </>
          )}
          <button className="btn" onClick={cancel}>Cancel</button>
        </main>
      </>
    );
  }

  const err = phase.kind === 'error' ? phase : null;

  return (
    <>
      <Brand />
      <main className="page narrow upload">
        <h1>Add the bill</h1>
        <p className="muted">One photo is usually enough. For a long bill, add up to 3 photos, top to bottom.</p>

        {err && (
          <div className="error-box" role="alert">
            <strong>{err.code === 'not_a_bill' ? "This doesn't look like an itemised bill" : err.code === 'rate_limited' ? 'Daily scan limit reached' : "We couldn't read it"}</strong>
            {err.message}
            <div className="row" style={{ marginTop: 12 }}>
              {err.code !== 'rate_limited' && <button className="btn small primary" onClick={read}>Try again</button>}
              <button className="btn small" onClick={() => typeItIn(err.billId)}>Type it in</button>
              {err.code === 'not_a_bill' && <button className="btn small" onClick={() => { setPhotos([]); billRef.current = null; setPhase({ kind: 'pick' }); }}>Retake</button>}
            </div>
          </div>
        )}

        <ol className="thumbs" aria-label="Photos">
          {photos.map((p, i) => (
            <li key={p.id} className="thumb">
              <img src={p.url} alt={`Bill photo ${i + 1}`} />
              <div className="thumb-meta">
                <strong>Part {i + 1}</strong>
                {p.warning && <span className="warn">{p.warning}</span>}
                <div className="row">
                  {photos.length > 1 && <button className="iconbtn" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up">↑</button>}
                  {photos.length > 1 && <button className="iconbtn" onClick={() => move(i, 1)} disabled={i === photos.length - 1} aria-label="Move down">↓</button>}
                  <button className="iconbtn" onClick={() => remove(p.id)} aria-label={`Remove photo ${i + 1}`}>✕</button>
                </div>
              </div>
            </li>
          ))}
        </ol>

        {inApp && (
          <div className="inapp" role="note">
            <strong>Opened inside {inApp}?</strong> Its built-in browser may not allow the camera. For the best experience, open this page in Chrome or Safari.
            <button className="btn small" onClick={async () => {
              try { await navigator.clipboard.writeText(location.href); setLinkCopied(true); } catch { /* ignore */ }
            }}>{linkCopied ? 'Link copied' : 'Copy link'}</button>
          </div>
        )}

        {photos.length < MAX_PHOTOS && (
          <div className={`pickers ${photos.length ? 'compact' : ''}`}>
            {cameraSupported() ? (
              <button className="dropzone" onClick={() => setCamera(true)} disabled={processing}>
                <span className="dz-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></svg>
                </span>
                <span className="dz-text">{processing ? 'Preparing photo…' : photos.length ? 'Take another part' : 'Take a photo'}</span>
              </button>
            ) : (
              <label className="dropzone">
                <input ref={fileRef} type="file" accept="image/*" capture="environment" onChange={(e) => onFiles(e.target.files)} disabled={processing} />
                <span className="dz-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></svg>
                </span>
                <span className="dz-text">{processing ? 'Preparing photo…' : photos.length ? 'Take another part' : 'Take a photo'}</span>
              </label>
            )}
            <label className="btn block gallery-btn">
              {/* No accept filter on purpose: on Android, an image filter opens Chrome's own photo picker, which needs
                  Chrome to hold the phone's photo permission and fails with "denied permission" when it doesn't.
                  Without the filter, the phone's standard file picker opens; it needs no permission. Files are checked below. */}
              <input ref={galleryRef} type="file" multiple onChange={(e) => onFiles(e.target.files)} disabled={processing} />
              Choose from gallery or files
            </label>
            <p className="small muted picker-help">
              Seeing a permission error on Android? Open your phone's <b>Settings → Apps → Chrome → Permissions → Photos and videos</b> and choose Allow.
            </p>
          </div>
        )}
        {pickError && <p className="error-box" role="alert">{pickError}</p>}

        <button className="btn primary block read-btn" disabled={!photos.length || processing} onClick={read}>
          Read bill
        </button>
        <div className="row alt">
          <button className="linkbtn" onClick={() => typeItIn(null)}>Type it in instead</button>
        </div>
        {camera && (
          <CameraCapture
            onCapture={(f) => { onFiles([f]); if (photos.length + 1 >= MAX_PHOTOS) setCamera(false); }}
            onClose={() => setCamera(false)}
            onUseGallery={() => { setCamera(false); setTimeout(() => galleryRef.current?.click(), 50); }}
          />
        )}
        <p className="notice">Photos are read by Google's AI, which may use them to improve its products, and are deleted from our side after 30 days.</p>
      </main>
    </>
  );
}
