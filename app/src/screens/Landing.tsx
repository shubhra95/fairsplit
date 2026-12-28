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

  const lines: [string, string, string[]][] = [
    ['Paneer tikka', '₹380', ['#c81d6b', '#0e9a72']],
    ['Kingfisher Ultra ×3', '₹960', ['#ff8a00', '#3d5afe']],
    ['Butter garlic naan ×4', '₹360', ['#c81d6b', '#ff8a00', '#0e9a72', '#3d5afe']],
    ['Long Island iced tea', '₹650', ['#3d5afe']],
  ];

  return (
    <>
      <Brand />
      <main className="page landing">
        <section className="hero">
          <div className="hero-copy">
            <h1>Everyone ticks what they had. The bill splits itself.</h1>
            <p className="lede">
              Snap the restaurant bill and share one link with the table. Each person ticks their items, sees their
              share build live, and pays exactly that, with GST, liquor VAT and service charge split fairly.
            </p>
            <div className="row">
              <button className="btn primary" onClick={() => nav('/new')}>Split a bill</button>
              <button className="btn" onClick={sample} disabled={busy}>{busy ? 'Opening…' : 'Try a sample bill'}</button>
            </div>
            {err && <p className="error-box" role="alert">{err}</p>}
            <p className="notice">No sign-up and no app to install. Works in any phone browser.</p>
          </div>
          <figure className="table-demo" aria-label="Example: four friends ticking items on a shared bill">
            <div className="td-seats" aria-hidden="true">
              {[['R', '#c81d6b'], ['A', '#ff8a00'], ['M', '#0e9a72'], ['K', '#3d5afe']].map(([n, c]) => (
                <span key={n} className="td-avatar" style={{ background: c }}>{n}</span>
              ))}
            </div>
            <div className="td-meter" aria-hidden="true"><span /></div>
            <ul>
              {lines.map(([name, amt, who]) => (
                <li key={name}>
                  <span className="td-name">{name}</span>
                  <span className="td-who" aria-hidden="true">{who.map((c) => <i key={c} style={{ background: c }} />)}</span>
                  <span className="td-amt">{amt}</span>
                </li>
              ))}
            </ul>
            <figcaption><strong>₹909.86</strong> is Riya's share, with taxes. <span className="muted">Sample bill</span></figcaption>
          </figure>
        </section>

        <section className="steps" aria-label="How it works">
          {[
            ['Snap the bill', 'AI reads every line, and we check it adds up to the printed total.'],
            ['Share one link', 'Send it to the table on WhatsApp. Everyone joins with their name.'],
            ['Tick and settle', 'Each person ticks what they had and checks their share. You publish the split.'],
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
