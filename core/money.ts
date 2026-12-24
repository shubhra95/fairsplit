// Money helpers. Paise are integers; rupees only appear at the edges (AI output, display, inputs).

/** Parse a rupee value from the AI or a text field into paise. Returns null if not a number. */
export function toPaise(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  let n: number;
  if (typeof value === 'number') {
    n = value;
  } else if (typeof value === 'string') {
    const cleaned = value.replace(/[₹,\s]/g, '').replace(/^rs\.?/i, '');
    if (!/^-?\d*\.?\d+$/.test(cleaned)) return null;
    n = Number(cleaned);
  } else {
    return null;
  }
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100);
}

/** Parse a quantity. Defaults to 1 when missing. */
export function toQty(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(String(value ?? '').replace(/[^0-9.]/g, ''));
  if (!Number.isFinite(n) || n <= 0) return 1;
  return Math.round(n * 100) / 100;
}

const inr = new Intl.NumberFormat('en-IN', {
  style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2,
});
const inr2 = new Intl.NumberFormat('en-IN', {
  style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2,
});

/** Format paise as ₹1,23,456 or ₹1,23,456.50 (decimals only when needed). */
export function formatINR(paise: number | null | undefined): string {
  if (paise === null || paise === undefined) return '—';
  return paise % 100 === 0 ? inr.format(paise / 100) : inr2.format(paise / 100);
}

/** Paise to an editable rupee string ("480", "44.5"). */
export function paiseToInput(paise: number | null): string {
  if (paise === null) return '';
  const r = paise / 100;
  return Number.isInteger(r) ? String(r) : r.toFixed(2).replace(/0$/, '');
}
