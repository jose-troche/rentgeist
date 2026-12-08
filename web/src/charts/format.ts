import type { Format } from '../../../shared/chart-spec';

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const num = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** FR-X3: $1,842 · +4.3% · −0.8 pp · Nov 2026 */
export function fmt(v: unknown, f: Format = 'num', signed = false): string {
  if (v === null || v === undefined || (typeof v === 'number' && Number.isNaN(v))) return '—';
  if (f === 'date') return fmtMonth(String(v));
  const n = Number(v);
  if (!Number.isFinite(n)) return String(v);
  const sign = (s: string) => (signed && n > 0 ? '+' : '') + s.replace('-', '−');
  switch (f) {
    case 'usd': return sign(usd.format(n));
    case 'pct': return sign(`${(n * 100).toFixed(Math.abs(n) < 0.1 ? 1 : 0)}%`);
    case 'pp': return sign(`${(n * 100).toFixed(1)} pp`);
    default: return sign(num.format(n));
  }
}

export function fmtMonth(iso: string): string {
  const m = /^(\d{4})-(\d{2})/.exec(iso);
  return m ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : iso;
}

export function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 ** 2).toFixed(2)} MB`;
}
