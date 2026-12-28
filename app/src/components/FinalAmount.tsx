// The final summary above "Confirm bill": the amount that will be split, how we got to it, and
// whether it matches what the bill asks to be paid. Every amount here can be edited.
import { CHARGES_ADJ, finalAmount, formatINR, isChargesAdj, isItemsAdj, ITEMS_ADJ, withChargesTotal, withItemsTotal, type BillDraft, type Reconciliation } from '@core';
import NumField from './NumField';

interface Props {
  draft: BillDraft;
  recon: Reconciliation;
  update: (d: BillDraft) => void;
  billRef: React.Ref<HTMLDivElement>;
}

export default function FinalAmount({ draft, recon, update, billRef }: Props) {
  const inclusive = recon.mode === 'inclusive';
  // Taxes get their own row only when the bill adds them on top of the item prices.
  const separateTaxes = !inclusive && draft.charges.some((c) => (c.amount ?? 0) !== 0);
  const A = recon.itemsSum;
  const B = recon.chargesSum;
  const C = recon.computedTotal;
  const D = draft.totalPrinted;
  const fin = finalAmount(recon, D);
  const diff = D === null ? 0 : D - C;
  const itemsAdj = draft.items.find(isItemsAdj);
  const chargesAdj = draft.charges.find(isChargesAdj);

  let status: JSX.Element;
  if (recon.state === 'empty') {
    status = <p className="fa-status muted small">Add the items first.</p>;
  } else if (D === null) {
    status = <p className="fa-status warn small" role="status">Type the amount the bill asks you to pay, so we can check our calculation against it.</p>;
  } else if (recon.state === 'ok') {
    status = (
      <p className="fa-status ok small" role="status">
        ✓ Our calculation matches the bill.{fin.rounding !== 0 && ` The ${formatINR(Math.abs(fin.rounding))} difference is rounding, shared by everyone.`}
      </p>
    );
  } else {
    status = (
      <p className="fa-status bad small" role="alert">
        Our calculation comes to <strong>{formatINR(C)}</strong>, but the bill asks you to pay <strong>{formatINR(D)}</strong>:
        {' '}{formatINR(Math.abs(diff))} {diff > 0 ? 'more than our calculation' : 'less than our calculation'}. Check the items and charges above, or correct the amounts here.
      </p>
    );
  }

  return (
    <section className={`final-amount card ${recon.state === 'missing' || recon.state === 'extra' ? 'mismatch' : ''}`} aria-labelledby="fa-h">
      <div className="fa-head">
        <h2 id="fa-h">Final amount to split</h2>
        <div className="fa-big">{formatINR(fin.amount)}</div>
        <p className="small muted">{fin.basis === 'bill' ? 'The amount the bill asks you to pay.' : D === null ? 'From our calculation below.' : 'From our calculation below, which does not match the bill yet.'}</p>
      </div>

      <h3 className="fa-sub">Our calculation</h3>
      <div className="fa-rows">
        {separateTaxes ? (
          <>
            <label className="fa-row">
              <span className="fa-label"><span className="fa-key">A</span> Items</span>
              <NumField label="Items total" value={A} allowNegative onChange={(v) => v !== null && update(withItemsTotal(draft, v))} />
            </label>
            <label className="fa-row">
              <span className="fa-label"><span className="fa-key">B</span> Taxes &amp; charges</span>
              <NumField label="Taxes and charges total" value={B} allowNegative onChange={(v) => v !== null && update(withChargesTotal(draft, v))} />
            </label>
            <label className="fa-row strong">
              <span className="fa-label"><span className="fa-key">C</span> Our total <span className="muted small">A + B</span></span>
              <NumField label="Our total" value={C} allowNegative onChange={(v) => v !== null && update(withChargesTotal(draft, v - A))} />
            </label>
          </>
        ) : (
          <label className="fa-row strong">
            <span className="fa-label">Items total, taxes included</span>
            <NumField label="Items total, taxes included" value={C} allowNegative onChange={(v) => v !== null && update(withItemsTotal(draft, v))} />
          </label>
        )}
        <div className="fa-row bill" ref={billRef}>
          <label className="fa-label" htmlFor="fa-bill">The bill asks you to pay</label>
          <NumField label="Amount the bill asks you to pay" value={D} placeholder="from the bill" onChange={(v) => update({ ...draft, totalPrinted: v })} />
        </div>
      </div>

      {(itemsAdj || chargesAdj) && (
        <p className="small muted fa-adj">
          {itemsAdj && <>Added “{ITEMS_ADJ}” of {formatINR(itemsAdj.amount)} to the items. </>}
          {chargesAdj && <>Added “{CHARGES_ADJ}” of {formatINR(chargesAdj.amount)}, shared by everyone by their share of the bill. </>}
          You can change or remove it in the lists above.
        </p>
      )}
      {status}
    </section>
  );
}
