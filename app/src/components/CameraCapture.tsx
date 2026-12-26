// In-page camera. Asking with getUserMedia makes the browser show its standard permission prompt
// ("Allow while visiting / Allow this time / Don't allow"), which a plain file input never does.
import { useEffect, useRef, useState } from 'react';

type State = 'asking' | 'live' | 'denied' | 'unavailable' | 'error';

export function cameraSupported(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && window.isSecureContext;
}

export default function CameraCapture({ onCapture, onClose, onUseGallery }: {
  onCapture: (file: File) => void;
  onClose: () => void;
  onUseGallery: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [state, setState] = useState<State>('asking');
  const [shots, setShots] = useState(0);
  const [flash, setFlash] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 2560 }, height: { ideal: 1920 } },
          audio: false,
        });
        if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return; }
        streamRef.current = stream;
        const v = videoRef.current;
        if (v) {
          v.srcObject = stream;
          await v.play().catch(() => undefined);
        }
        setState('live');
      } catch (e) {
        const name = (e as DOMException)?.name;
        setState(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied'
          : name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'NotReadableError' ? 'unavailable'
          : 'error');
      }
    })();
    document.body.style.overflow = 'hidden';
    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      document.body.style.overflow = '';
    };
  }, []);

  async function capture() {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return;
    const c = document.createElement('canvas');
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext('2d')!.drawImage(v, 0, 0);
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.92));
    if (!blob) return;
    setFlash(true);
    setTimeout(() => setFlash(false), 150);
    setShots((n) => n + 1);
    onCapture(new File([blob], `bill-${Date.now()}.jpg`, { type: 'image/jpeg' }));
  }

  return (
    <div className="camera" role="dialog" aria-modal="true" aria-label="Camera">
      <div className="camera-bar">
        <span>{state === 'live' ? (shots ? `${shots} taken. Add another part, or tap Done.` : 'Fit the whole bill in the frame') : 'Camera'}</span>
        <button className="btn small" onClick={onClose}>{shots ? 'Done' : 'Close'}</button>
      </div>

      <div className="camera-body">
        <video ref={videoRef} playsInline muted className={state === 'live' ? '' : 'hidden'} />
        {flash && <div className="camera-flash" />}

        {state === 'asking' && (
          <div className="camera-msg">
            <strong>Allow camera access</strong>
            <p>Your browser will ask for permission to use the camera. Choose <b>Allow</b> (or <b>Allow this time</b>).</p>
          </div>
        )}
        {state === 'denied' && (
          <div className="camera-msg">
            <strong>Camera access is blocked</strong>
            <p>To allow it, tap the icon to the left of the web address (a lock or sliders), open <b>Permissions</b> or <b>Site settings</b>, set <b>Camera</b> to <b>Allow</b>, then reload this page.</p>
            <p className="small">If this page is open inside another app (WhatsApp, Gmail, Instagram…), open it in Chrome or Safari instead.</p>
            <button className="btn primary" onClick={onUseGallery}>Choose from gallery instead</button>
          </div>
        )}
        {(state === 'unavailable' || state === 'error') && (
          <div className="camera-msg">
            <strong>{state === 'unavailable' ? 'No camera found' : "The camera couldn't start"}</strong>
            <p>Another app may be using it. You can take the photo with your camera app and choose it from your gallery.</p>
            <button className="btn primary" onClick={onUseGallery}>Choose from gallery instead</button>
          </div>
        )}
      </div>

      {state === 'live' && (
        <div className="camera-controls">
          <button className="shutter" onClick={capture} aria-label="Take photo"><span /></button>
        </div>
      )}
    </div>
  );
}
