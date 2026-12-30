// Shared types for the bill splitter. All money is in whole paise (integers).

export type ItemKind = 'food' | 'alcohol' | 'unclear';
export type Confidence = 'high' | 'low';
export type Source = 'ai' | 'user';

export type ChargeType =
  | 'cgst' | 'sgst' | 'gst' | 'vat' | 'service_charge' | 'packaging'
  | 'cover' | 'discount' | 'round_off' | 'cess' | 'other';

export const CHARGE_TYPES: ChargeType[] = [
  'cgst', 'sgst', 'gst', 'vat', 'service_charge', 'packaging',
  'cover', 'discount', 'round_off', 'cess', 'other',
];

export interface Item {
  id: string;
  printedName: string;
  readableName: string | null;
  qty: number;              // may be fractional (half portions)
  unitPrice: number | null; // paise
  amount: number | null;    // paise
  kind: ItemKind;
  confidence: Confidence;
  isVoid: boolean;
  source: Source;
  edited: boolean;
  /** Who set the food/alcohol tag. 'user' tags are never overridden by the arithmetic. */
  kindBy?: 'ai' | 'user';
  /** Tax printed against this line (paise), on bills whose line amounts include tax. */
  lineTax?: number | null;
  /** Tax rate printed against this line, in percent (e.g. 5 for "GST5 5"). */
  lineTaxRate?: number | null;
}

export interface Charge {
  id: string;
  label: string;
  type: ChargeType;
  amount: number | null;    // paise, signed (discounts negative)
  confidence: Confidence;
  source: Source;
  edited: boolean;
}

export interface BillDraft {
  restaurant: string | null;
  billDate: string | null;  // YYYY-MM-DD
  items: Item[];
  charges: Charge[];
  subtotalPrinted: number | null; // paise
  totalPrinted: number | null;    // paise
}

export type ReconState = 'ok' | 'missing' | 'extra' | 'unverified' | 'empty';

export type FlagReason = 'low_confidence' | 'math_mismatch' | 'missing_amount' | 'kind_unclear' | 'tax_twice' | 'looks_like_tax';

/** A line whose amount differs from qty × rate only by its own tax, as printed on the bill. */
export interface LineNote { base: number; tax: number; rate: number | null; how: 'printed' | 'pattern' }

export interface Reconciliation {
  state: ReconState;
  itemsSum: number;
  chargesSum: number;
  computedTotal: number;
  gap: number;                 // totalPrinted - computedTotal (0 when unverified)
  subtotalGap: number | null;  // subtotalPrinted - itemsSum, null if no printed subtotal or within tolerance
  flags: Record<string, FlagReason[]>; // item id -> reasons
  taxNotes: string[]; // tax lines with a printed rate that don't match the dishes they're charged on, on a bill that adds up
  suggested: string[];         // item ids to check first when there is a gap
  showKind: boolean;           // whether food/alcohol tags matter on this bill
  lineNotes: Record<string, LineNote>; // lines whose price includes their tax, checked against the bill
  mode: 'added' | 'inclusive'; // inclusive: prices already include the charges, which are a breakdown
  analysis: import('./analyze').Analysis;
}
