import { useMemo, useRef, useState } from 'react';
import type { Column } from '../db/query';
import { fmt } from '../charts/format';

const ROW_H = 28;

function cell(v: unknown, col: string): string {
  if (v === null || v === undefined) return 'NULL';
  if (Array.isArray(v)) return `[${v.map(x => (typeof x === 'number' ? x.toFixed(3) : String(x))).join(', ')}]`;
  if (typeof v === 'number') {
    if (/yoy|pct|share|gap|cagr|ann3|burden/i.test(col) && Math.abs(v) < 5) return fmt(v, 'pct', /yoy|gap|cagr|ann3/i.test(col));
    return Number.isInteger(v) ? v.toLocaleString('en-US') : v.toLocaleString('en-US', { maximumFractionDigits: 4 });
  }
  return String(v);
}

/** Virtualized results grid (FR-S2): renders only visible rows, so 100k rows stay responsive. */
export function DataTable({ columns, rows, height = 360, testId }: { columns: Column[]; rows: Array<Record<string, unknown>>; height?: number; testId?: string }) {
  const [scroll, setScroll] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const first = Math.max(0, Math.floor(scroll / ROW_H) - 5);
  const count = Math.ceil(height / ROW_H) + 10;
  const visible = useMemo(() => rows.slice(first, first + count), [rows, first, count]);
  return (
    <div ref={ref} style={{ height, overflow: 'auto' }} onScroll={e => setScroll(e.currentTarget.scrollTop)} data-testid={testId} className="tabular">
      <table className="data" style={{ minWidth: '100%' }}>
        <thead>
          <tr>{columns.map(c => <th key={c.name} title={c.type}>{c.name}</th>)}</tr>
        </thead>
        <tbody>
          <tr style={{ height: first * ROW_H }} aria-hidden />
          {visible.map((r, i) => (
            <tr key={first + i} style={{ height: ROW_H }}>
              {columns.map(c => <td key={c.name}>{cell(r[c.name], c.name)}</td>)}
            </tr>
          ))}
          <tr style={{ height: Math.max(0, (rows.length - first - visible.length) * ROW_H) }} aria-hidden />
        </tbody>
      </table>
    </div>
  );
}
