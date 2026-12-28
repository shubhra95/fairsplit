// /b/:id — decides between Review (creator, not confirmed), Summary (confirmed) and holding states.
import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import Brand from '../components/Brand';
import { api, ApiErr, saveToken, type BillView } from '../api';
import Review from './Review';
import Summary from './Summary';
import './bill.css';

export default function BillPage() {
  const { id = '' } = useParams();
  const loc = useLocation();
  const nav = useNavigate();
  const [bill, setBill] = useState<BillView | null>(null);
  const [error, setError] = useState<ApiErr | null>(null);

  // A manage link carries the creator token in the fragment, which never reaches the server.
  useEffect(() => {
    const m = /#manage=([A-Za-z0-9_-]{20,100})/.exec(window.location.hash);
    if (m) {
      saveToken(id, m[1]);
      history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  }, [id]);

  const load = useCallback(async () => {
    try {
      setBill(await api.getBill(id));
      setError(null);
    } catch (e) {
      setError(e instanceof ApiErr ? e : new ApiErr('internal', 'Something went wrong.', 500));
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  // In the bill room, keep everyone's view fresh while the page is open and visible (PRD C13, R4).
  useEffect(() => {
    if (bill?.status !== 'confirmed') return;
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 4000);
    return () => clearInterval(t);
  }, [bill?.status, load]);

  // While the AI is still reading (e.g. after a slow request), check back every 2 seconds.
  useEffect(() => {
    if (bill?.status !== 'reading') return;
    const t = setInterval(load, 2000);
    return () => clearInterval(t);
  }, [bill?.status, load]);

  if (error) {
    return (
      <>
        <Brand />
        <main className="page narrow center" style={{ paddingTop: 60 }}>
          <h1>{error.code === 'not_found' ? 'Bill not found' : "Couldn't load this bill"}</h1>
          <p className="muted">{error.message}</p>
          <div className="row" style={{ justifyContent: 'center' }}>
            {error.code !== 'not_found' && <button className="btn" onClick={load}>Try again</button>}
            <Link className="btn primary" to="/new">Split a new bill</Link>
          </div>
        </main>
      </>
    );
  }

  if (!bill) {
    return (
      <>
        <Brand />
        <main className="page narrow center" style={{ paddingTop: 80 }}><div className="spinner" aria-label="Loading" /></main>
      </>
    );
  }

  if (bill.status === 'reading') {
    return (
      <>
        <Brand />
        <main className="page narrow center" style={{ paddingTop: 80 }} aria-live="polite">
          <div className="spinner" aria-hidden="true" />
          <h2>Still reading the bill…</h2>
          <p className="muted">This page updates by itself.</p>
        </main>
      </>
    );
  }

  if (bill.status === 'confirmed') {
    return <Summary bill={bill} onChange={setBill} onDeleted={() => nav('/')} />;
  }

  if (!bill.isCreator) {
    return (
      <>
        <Brand />
        <main className="page narrow center" style={{ paddingTop: 60 }}>
          <h1>This bill is still being checked</h1>
          <p className="muted">{bill.restaurant ? `${bill.restaurant}: ` : ''}the person who paid hasn't confirmed it yet. Check back in a few minutes.</p>
          <button className="btn" onClick={load}>Refresh</button>
        </main>
      </>
    );
  }

  return <Review bill={bill} manual={new URLSearchParams(loc.search).has('manual')} onConfirmed={setBill} />;
}
