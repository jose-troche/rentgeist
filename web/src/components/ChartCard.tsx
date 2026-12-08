import { useRef, useState, type ReactNode } from 'react';
import { EChart, type EChartHandle } from '../charts/EChart';
import { DataTable } from './DataTable';
import { useApp } from '../state/app';
import { sourceLine } from './citations';
import { chartPng, downloadBlob, toCsv } from './download';
import { CHROME } from '../charts/theme';
import { fmtBytes } from '../charts/format';
import type { QueryResult } from '../db/query';

interface Props {
  title: string;
  subtitle?: string;
  sql: string;
  result: QueryResult | null;
  loading?: boolean;
  error?: string | null;
  option?: Record<string, unknown> | null;
  height?: number;
  testId?: string;
  controls?: ReactNode;
  onChartClick?: (p: { name?: string; data?: unknown }) => void;
  children?: ReactNode;
  empty?: string;
}

/** FR-X5: title, insight subtitle, source line (citations derived from SQL), and Show SQL / PNG / CSV / table. */
export function ChartCard({ title, subtitle, sql, result, loading, error, option, height = 320, testId, controls, onChartClick, children, empty }: Props) {
  const { catalog, mode } = useApp();
  const [view, setView] = useState<'chart' | 'table'>('chart');
  const [showSql, setShowSql] = useState(false);
  const [menu, setMenu] = useState(false);
  const chart = useRef<EChartHandle>(null);
  const src = sourceLine(sql, catalog);
  const isEmpty = result && result.rows.length === 0;
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

  const png = async () => {
    const inst = chart.current?.instance();
    if (!inst) return;
    const c = CHROME[mode];
    const blob = await chartPng(inst.getDataURL({ pixelRatio: 2, backgroundColor: c.surface }), src.text, c.surface, c.ink2);
    downloadBlob(blob, `rentgeist-${slug}.png`);
  };
  const csv = () => {
    if (!result) return;
    const { csv } = toCsv(result.columns, result.rows, src.text, src.zillow);
    downloadBlob(new Blob([csv], { type: 'text/csv' }), `rentgeist-${slug}.csv`);
  };

  return (
    <figure className="card p-4 m-0 flex flex-col gap-2" data-testid={testId} aria-label={`${title}. ${subtitle ?? ''}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold m-0">{title}</h3>
          {subtitle && <p className="text-sm ink-2 m-0 mt-0.5">{subtitle}</p>}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {controls}
          <div className="relative">
            <button className="btn" aria-label={`More options for ${title}`} aria-expanded={menu} onClick={() => setMenu(m => !m)} data-testid="chart-menu">⋯</button>
            {menu && (
              <div className="card absolute right-0 mt-1 z-20 flex flex-col p-1 min-w-44 shadow-lg" role="menu" onClick={() => setMenu(false)}>
                <button className="nav-link text-left" role="menuitem" onClick={() => setShowSql(s => !s)}>{showSql ? 'Hide SQL' : 'Show SQL'}</button>
                <button className="nav-link text-left" role="menuitem" onClick={() => void png()} disabled={!option}>Download PNG</button>
                <button className="nav-link text-left" role="menuitem" onClick={csv} disabled={!result} data-testid="download-csv">Download CSV</button>
                <button className="nav-link text-left" role="menuitem" onClick={() => setView(v => (v === 'chart' ? 'table' : 'chart'))}>
                  {view === 'chart' ? 'View as table' : 'View as chart'}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {showSql && (
        <div className="text-xs rounded-lg p-3" style={{ background: 'color-mix(in srgb, var(--accent) 6%, var(--surface))' }} data-testid="inspector">
          <pre className="m-0 whitespace-pre-wrap" style={{ fontFamily: 'ui-monospace, monospace' }}>{sql.trim()}</pre>
          {result && (
            <p className="m-0 mt-2 ink-2 tabular" data-bytes-fetched={result.io.fetched} data-bytes-total={result.io.total}>
              {result.rows.length.toLocaleString()} rows · {result.elapsedMs.toFixed(0)} ms ·{' '}
              {result.io.fetched === 0
                ? `all reads served from DuckDB's cache (${fmtBytes(result.io.total)} of Parquet behind these tables)`
                : `fetched ${fmtBytes(result.io.fetched)} of ${fmtBytes(result.io.total)} (${result.io.total ? ((100 * result.io.fetched) / result.io.total).toFixed(1) : '0'}%) in ${result.io.requests} range requests`}
            </p>
          )}
        </div>
      )}

      <div style={{ minHeight: height }} className="relative">
        {error ? (
          <div className="ink-2 text-sm p-6" role="alert">Could not load this chart: {error}</div>
        ) : loading && !result ? (
          <div className="animate-pulse rounded-lg" style={{ height, background: 'color-mix(in srgb, var(--ink) 5%, transparent)' }} role="status" aria-label="Loading chart" />
        ) : isEmpty ? (
          <div className="ink-2 text-sm p-6">{empty ?? 'No data for this view.'}</div>
        ) : view === 'table' && result ? (
          <DataTable columns={result.columns} rows={result.rows} height={height} />
        ) : children ? (
          children
        ) : option ? (
          <EChart ref={chart} option={option} height={height} ariaLabel={`${title}. ${subtitle ?? ''}`} onClick={onChartClick} />
        ) : null}
      </div>
      <figcaption className="text-xs ink-2" data-testid="source-line">Source: {src.text}</figcaption>
    </figure>
  );
}
