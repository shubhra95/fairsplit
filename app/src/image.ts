// Browser image pipeline (frontend doc: "Image pipeline in the browser").
export interface ProcessedPhoto {
  id: string;
  blob: Blob;
  url: string;
  width: number;
  height: number;
  warning: string | null;
}

const MAX_EDGE = 1800;
const MAX_BYTES = 1.5 * 1024 * 1024;
const TARGET_BYTES = 600 * 1024;

async function decode(file: File): Promise<ImageBitmap | HTMLImageElement> {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions);
  } catch {
    // Older browsers: <img> also applies EXIF rotation in modern engines.
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

function toBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('encode failed'))), 'image/jpeg', quality));
}

/** Mean brightness (0–255) on a small copy. */
function brightness(src: CanvasImageSource, w: number, h: number): number {
  const c = document.createElement('canvas');
  c.width = 64; c.height = Math.max(1, Math.round((64 * h) / w));
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(src, 0, 0, c.width, c.height);
  const d = g.getImageData(0, 0, c.width, c.height).data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  return sum / (d.length / 4);
}

export async function processPhoto(file: File): Promise<ProcessedPhoto> {
  let src: ImageBitmap | HTMLImageElement;
  try {
    src = await decode(file);
  } catch {
    throw new Error("This photo format isn't supported. Try another photo or a screenshot of it.");
  }
  const w0 = 'naturalWidth' in src ? src.naturalWidth : src.width;
  const h0 = 'naturalHeight' in src ? src.naturalHeight : src.height;
  const scale = Math.min(1, MAX_EDGE / Math.max(w0, h0));
  const w = Math.round(w0 * scale), h = Math.round(h0 * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, w, h);
  g.drawImage(src, 0, 0, w, h);

  // Aim for ~500 KB: legible text, and 1 GB of free storage holds ~2,000 photos.
  let blob = await toBlob(canvas, 0.8);
  for (const q of [0.7, 0.6, 0.5]) {
    if (blob.size <= TARGET_BYTES) break;
    blob = await toBlob(canvas, q);
  }
  if (blob.size > MAX_BYTES) throw new Error('This photo is too large even after shrinking. Try a closer crop.');

  let warning: string | null = null;
  if (Math.max(w0, h0) < 800) warning = 'This photo is small, so the text may be hard to read. Move closer if you can.';
  else if (brightness(canvas, w, h) < 70) warning = 'This photo is quite dark. Try the flash or more light.';
  if ('close' in src) src.close();

  return { id: Math.random().toString(36).slice(2), blob, url: URL.createObjectURL(blob), width: w, height: h, warning };
}
