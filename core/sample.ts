// A sample bill reading, used by "Try a sample bill" and by the mock AI provider.
// Fictional restaurant. It reconciles exactly: 3,370 + 168.50 − 337 + 44 + 44 + 161 − 0.50 = 3,450.
import type { RawExtraction } from './normalize';

export const SAMPLE_READING: RawExtraction = {
  is_bill: true,
  reason: null,
  restaurant: 'Hoppers Brewhouse (sample)',
  bill_date: '2026-12-21',
  items: [
    { printed_name: 'PANEER TIKKA', readable_name: 'Paneer tikka', qty: 1, unit_price: 380, amount: 380, kind: 'food', confidence: 'high', is_void: false },
    { printed_name: 'CHKN 65', readable_name: 'Chicken 65', qty: 1, unit_price: 420, amount: 420, kind: 'food', confidence: 'high', is_void: false },
    { printed_name: 'VEG MNCH SP', readable_name: 'Veg manchow soup', qty: 2, unit_price: 180, amount: 360, kind: 'food', confidence: 'high', is_void: false },
    { printed_name: 'BTR GRLC NAAN', readable_name: 'Butter garlic naan', qty: 4, unit_price: 90, amount: 360, kind: 'food', confidence: 'low', is_void: false },
    { printed_name: 'FRESH LIME SODA', readable_name: null, qty: 2, unit_price: 120, amount: 240, kind: 'food', confidence: 'high', is_void: false },
    { printed_name: 'KF ULTRA 650', readable_name: 'Kingfisher Ultra 650 ml', qty: 3, unit_price: 320, amount: 960, kind: 'alcohol', confidence: 'high', is_void: false },
    { printed_name: 'LIIT', readable_name: 'Long Island iced tea', qty: 1, unit_price: 650, amount: 650, kind: 'alcohol', confidence: 'high', is_void: false },
  ],
  charges: [
    { label: 'Service Charge 5%', type: 'service_charge', amount: 168.5, confidence: 'high' },
    { label: 'Discount (Dineout 10%)', type: 'discount', amount: -337, confidence: 'high' },
    { label: 'CGST 2.5% (food)', type: 'cgst', amount: 44, confidence: 'high' },
    { label: 'SGST 2.5% (food)', type: 'sgst', amount: 44, confidence: 'high' },
    { label: 'VAT on liquor', type: 'vat', amount: 161, confidence: 'high' },
    { label: 'Round Off', type: 'round_off', amount: -0.5, confidence: 'high' },
  ],
  subtotal: 3370,
  total: 3450,
};
