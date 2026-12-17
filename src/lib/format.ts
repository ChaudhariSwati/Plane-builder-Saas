export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

export const round2 = (n: number) => Math.round(n * 100) / 100;

export const money = (n: number) =>
  round2(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const inr = (n: number) => '₹' + money(n);

export const num = (v: unknown): number => {
  const n = parseFloat(String(v ?? '').replace(/[₹,\s]/g, ''));
  return Number.isFinite(n) ? n : 0;
};

/** Normalises a catalogue number: upper case, no spaces, no trailing * # ^ marks. */
export const catKey = (s: unknown) =>
  String(s ?? '').toUpperCase().replace(/\s+/g, '').replace(/[*#^~]+$/, '');

/** Today's local date as YYYY-MM-DD. */
export const todayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** YYYY-MM-DD + N calendar days -> YYYY-MM-DD */
export const addDaysISO = (iso: string, days: number): string => {
  const parts = iso.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return iso;
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + days));
  return d.toISOString().slice(0, 10);
};

/** YYYY-MM-DD -> DD-MM-YYYY */
export const showDate = (iso: string) => {
  const [y, m, d] = iso.split('-');
  return d && m && y ? `${d}-${m}-${y}` : iso;
};

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve',
  'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const two = (x: number) => (x < 20 ? ONES[x] : TENS[Math.floor(x / 10)] + (x % 10 ? ' ' + ONES[x % 10] : ''));
const three = (x: number) =>
  (x >= 100 ? ONES[Math.floor(x / 100)] + ' Hundred' + (x % 100 ? ' ' : '') : '') + (x % 100 ? two(x % 100) : '');

function intWords(n: number): string {
  if (n === 0) return 'Zero';
  const parts: string[] = [];
  const crore = Math.floor(n / 1e7);
  n %= 1e7;
  const lakh = Math.floor(n / 1e5);
  n %= 1e5;
  const thousand = Math.floor(n / 1e3);
  n %= 1e3;
  if (crore) parts.push(intWords(crore) + ' Crore');
  if (lakh) parts.push(two(lakh) + ' Lakh');
  if (thousand) parts.push(two(thousand) + ' Thousand');
  if (n) parts.push(three(n));
  return parts.join(' ');
}

/** 16391.97 -> "Rupees Sixteen Thousand Three Hundred Ninety One and Ninety Seven Paise Only" */
export function amountInWords(amount: number): string {
  const r = round2(amount);
  const rupees = Math.floor(r);
  const paise = Math.round((r - rupees) * 100);
  return `Rupees ${intWords(rupees)}${paise ? ' and ' + two(paise) + ' Paise' : ''} Only`;
}
