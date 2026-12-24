import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Brand from '../components/Brand';
import { api, ApiErr, saveToken } from '../api';
import './landing.css';

export default function Landing() {
  const nav = useNavigate();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function sample() {
    setBusy(true); setErr(null);
    try {
      const { id, creatorToken } = await api.createBill(true);
      saveToken(id, creatorToken);
      nav(`/b/${id}`);
    } catch (e) {
      setErr(e instanceof ApiErr ? e.message : 'Something went wrong.');
      setBusy(false);
    }
  }

  return (
    <>
      <Brand />
      <main className="page landing">
        <section className="hero">
          <div>
            <h1>Snap the bill. We read every line and check the total.</h1>
            <p className="lede">
              Take a photo of a restaurant bill. AI reads the items, quantities, prices, GST, VAT and service charge,
              then checks it all adds up to the printed total, so you don't have to.
            </p>
            <div className="row">
              <button className="btn primary" onClick={() => nav('/new')}>Split a bill</button>
              <button className="btn" onClick={sample} disabled={busy}>{busy ? 'Opening…' : 'Try a sample bill'}</button>
            </div>
            {err && <p className="error-box" role="alert">{err}</p>}
            <p className="notice">No sign-up. Works on any phone browser.</p>
          </div>
          <figure className="receipt" aria-label="Example of a checked bill">
            <div className="r-head mono">HOPPERS BREWHOUSE</div>
            {[
              ['PANEER TIKKA', '380'], ['VEG MNCH SP ×2', '360'], ['KF ULTRA 650 ×3', '960'], ['LIIT', '650'],
            ].map(([n, a]) => (
              <div className="r-line mono" key={n}><span>{n}</span><span>{a}</span></div>
            ))}
            <div className="r-line mono dim"><span>CGST + SGST</span><span>37</span></div>
            <div className="r-line mono dim"><span>VAT on liquor</span><span>161</span></div>
            <div className="r-total mono"><span>TOTAL</span><span>2,548</span></div>
            <div className="r-badge">✓ Adds up to the printed total</div>
            <figcaption className="small muted">Sample bill</figcaption>
          </figure>
        </section>

        <section className="steps">
          {[
            ['Snap', 'Take up to 3 photos of a long bill. They are shrunk on your phone before upload.'],
            ['Check', 'Every line is checked against the printed subtotal and total. Anything off is highlighted.'],
            ['Confirm', 'Fix a line in a tap, confirm, and the bill lives at its own link.'],
          ].map(([t, d], i) => (
            <div className="step" key={t}>
              <span className="num">{i + 1}</span>
              <h2>{t}</h2>
              <p className="muted">{d}</p>
            </div>
          ))}
        </section>
      </main>
    </>
  );
}
