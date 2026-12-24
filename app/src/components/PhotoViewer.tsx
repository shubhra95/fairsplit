import { useEffect, useState } from 'react';

export default function PhotoViewer({ urls, onClose }: { urls: string[]; onClose: () => void }) {
  const [i, setI] = useState(0);
  const [zoom, setZoom] = useState(false);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') setI((x) => Math.min(urls.length - 1, x + 1));
      if (e.key === 'ArrowLeft') setI((x) => Math.max(0, x - 1));
    };
    window.addEventListener('keydown', k);
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', k); document.body.style.overflow = ''; };
  }, [urls.length, onClose]);

  return (
    <div className="viewer" role="dialog" aria-modal="true" aria-label="Bill photo">
      <div className="viewer-bar">
        <span>Part {i + 1} of {urls.length}</span>
        <div className="row">
          {urls.length > 1 && <button className="btn small" onClick={() => setI((x) => Math.max(0, x - 1))} disabled={i === 0}>Previous</button>}
          {urls.length > 1 && <button className="btn small" onClick={() => setI((x) => Math.min(urls.length - 1, x + 1))} disabled={i === urls.length - 1}>Next</button>}
          <button className="btn small" onClick={() => setZoom((z) => !z)}>{zoom ? 'Fit' : 'Zoom'}</button>
          <button className="btn small primary" onClick={onClose} autoFocus>Close</button>
        </div>
      </div>
      <div className={`viewer-body ${zoom ? 'zoom' : ''}`}>
        <img src={urls[i]} alt={`Bill photo part ${i + 1}`} onClick={() => setZoom((z) => !z)} />
      </div>
    </div>
  );
}
