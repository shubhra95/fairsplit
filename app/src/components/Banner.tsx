// Reconciliation banner (frontend doc: "Review screen rules").
import { formatINR, type Reconciliation } from '@core';

export default function Banner({ r, total, onAddItem, onFocusTotal }: {
  r: Reconciliation;
  total: number | null;
  onAddItem?: () => void;
  onFocusTotal?: () => void;
}) {
  let tone: 'ok' | 'bad' | 'neutral' = 'neutral';
  let title = '';
  let body: React.ReactNode = null;

  switch (r.state) {
    case 'ok':
      tone = 'ok';
      title = 'Adds up';
      body = r.mode === 'inclusive'
        ? <>The items alone match the bill amount of {formatINR(total)}: the prices already include the taxes and charges.</>
        : <>Matches the bill amount of {formatINR(total)}.</>;
      break;
    case 'missing':
      tone = 'bad';
      title = `${formatINR(r.gap)} missing`;
      body = <>The bill asks for {formatINR(r.gap)} more than these lines add up to. Check the highlighted lines, or add one you can see on the bill.</>;
      break;
    case 'extra':
      tone = 'bad';
      title = `${formatINR(-r.gap)} extra`;
      body = <>These lines add up to {formatINR(-r.gap)} more than the bill asks for. A line may be misread, or not on the bill.</>;
      break;
    case 'unverified':
      title = "Couldn't verify";
      body = <>We couldn't find the amount the bill asks you to pay. Type it in the summary at the bottom to check our calculation.</>;
      break;
    case 'empty':
      title = 'No items yet';
      body = <>Add the items from the bill to get started.</>;
      break;
  }

  return (
    <div className={`banner ${tone}`} role="status" aria-live="polite">
      <div className="banner-icon" aria-hidden="true">{tone === 'ok' ? '✓' : tone === 'bad' ? '!' : '?'}</div>
      <div className="banner-text">
        <strong>{title}</strong>
        <span>{body}</span>
        {Object.keys(r.lineNotes).length > 0 && (
          <span className="banner-sub">
            {Object.keys(r.lineNotes).length} line{Object.keys(r.lineNotes).length > 1 ? 's include their' : ' includes its'} tax in the price, checked against the bill.
          </span>
        )}
        {r.analysis.kindVerified && (
          <span className="banner-sub">Food and drink tags checked against the tax lines.{r.analysis.moved.length ? ` ${r.analysis.moved.length} tag${r.analysis.moved.length > 1 ? 's' : ''} corrected.` : ''}</span>
        )}
        {r.subtotalGap !== null && r.state !== 'ok' && (
          <span className="banner-sub">
            Items add up to {formatINR(r.itemsSum)}; the bill's subtotal is {formatINR(r.itemsSum + r.subtotalGap)}. The difference is in the items list.
          </span>
        )}
      </div>
      {r.state === 'missing' && onAddItem && <button className="btn small" onClick={onAddItem}>Add item</button>}
      {r.state === 'unverified' && onFocusTotal && <button className="btn small" onClick={onFocusTotal}>Enter bill amount</button>}
    </div>
  );
}
