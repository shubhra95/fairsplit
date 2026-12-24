// A rupee or quantity input that keeps the typed text (so "12." isn't wiped) and reports parsed values.
import { useEffect, useRef, useState } from 'react';
import { paiseToInput, toPaise } from '@core';

interface Props {
  value: number | null;            // paise, or a plain number when kind = 'qty'
  onChange: (v: number | null) => void;
  kind?: 'money' | 'qty';
  label: string;
  className?: string;
  allowNegative?: boolean;
  placeholder?: string;
}

function toText(v: number | null, kind: 'money' | 'qty'): string {
  if (v === null) return '';
  return kind === 'money' ? paiseToInput(v) : String(v);
}

export default function NumField({ value, onChange, kind = 'money', label, className, allowNegative, placeholder }: Props) {
  const [text, setText] = useState(toText(value, kind));
  const focused = useRef(false);

  useEffect(() => {
    if (!focused.current) setText(toText(value, kind));
  }, [value, kind]);

  function handle(t: string) {
    const pattern = allowNegative ? /^-?\d*\.?\d{0,2}$/ : /^\d*\.?\d{0,2}$/;
    if (t !== '' && !pattern.test(t)) return;
    setText(t);
    if (t === '' || t === '-' || t === '.') return onChange(kind === 'qty' ? null : null);
    if (kind === 'qty') {
      const n = Number(t);
      if (Number.isFinite(n) && n > 0) onChange(Math.round(n * 100) / 100);
    } else {
      const p = toPaise(t.endsWith('.') ? t.slice(0, -1) : t);
      if (p !== null) onChange(p);
    }
  }

  return (
    <input
      className={`num ${className ?? ''}`}
      inputMode="decimal"
      aria-label={label}
      placeholder={placeholder}
      value={text}
      onFocus={() => { focused.current = true; }}
      onBlur={() => { focused.current = false; setText(toText(value, kind)); }}
      onChange={(e) => handle(e.target.value)}
    />
  );
}
