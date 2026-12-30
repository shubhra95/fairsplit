// Names that look like a tax or charge line, not a dish.
/**
 * A line in the dishes list named like a tax or charge ("CGST 2.5%", "Service Charge 10%"). Words that are also
 * brand or menu names ("VAT 69" whisky, "SC" anything) only count with a % or @ beside them.
 */
const TAX_WORD = /^\s*(c\.?\s*gst|s\.?\s*gst|ut\s*gst|i\s*gst|gst|vat|service\s*(charge|chg|tax)|serv\.?\s*chg|serc|cess|surcharge|sc)\b/i;
const NEEDS_RATE = /^\s*(vat|cess|surcharge|sc)\b/i;
export function looksLikeTax(name: string): boolean {
  if (!TAX_WORD.test(name)) return false;
  return NEEDS_RATE.test(name) ? /%|@/.test(name) : true;
}
