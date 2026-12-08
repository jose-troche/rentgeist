import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useApp } from '../state/app';
import { SqlEditor } from '../lab/SqlEditor';
import { DataTable } from '../components/DataTable';
import { ChartCard } from '../components/ChartCard';
import { GALLERY } from '../sql/gallery';
import { guardLab } from '../db/guard';
import { cancelRunning, runQuery, touchesZillow, type QueryResult } from '../db/query';
import { getEngine } from '../db/engine';
import { sourceLine } from '../components/citations';
import { downloadBlob, toCsv, ZILLOW_EXPORT_ROW_CAP } from '../components/download';
import { specOption, suggestSpec } from '../charts/options';
import { loadCountyMap } from '../charts/echarts';
import { fmtBytes } from '../charts/format';
import type { ChartSpec } from '../../../shared/chart-spec';

export function Lab() {
  const { engine, catalog, mode } = useApp();
  const [params, setParams] = useSearchParams();
  const [sql, setSql] = useState(() => params.get('q') ?? GALLERY[0].sql);
  const [result, setResult] = useState<QueryResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [summary, setSummary] = useState<QueryResult | null>(null);
  const [spec, setSpec] = useState<ChartSpec | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const revealPending = useRef(false);
  const chartRef = useRef<HTMLDivElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);

  // After a gallery card runs, bring its chart (or table, or error) into view and move focus there.
  // On phones the gallery sits below the results, so without this nothing visible changes.
  useEffect(() => {
    if (!revealPending.current || running) return;
    const id = requestAnimationFrame(() => {
      const target = chartRef.current ?? resultsRef.current ?? errorRef.current;
      if (!target) return;
      revealPending.current = false;
      const r = target.getBoundingClientRect();
      const visible = r.top >= 64 && r.top < window.innerHeight * 0.6;
      if (!visible) {
        const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
        target.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
      }
      target.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(id);
  }, [result, spec, error, running, mapReady]);

  const run = async (text = sql) => {
    const g = guardLab(text);
    setSummary(null);
    if (!g.ok) { setError(g.reason); setResult(null); return; }
    setRunning(true);
    setError(null);
    try {
      const r = await runQuery(g.sql, { cache: false, timeoutMs: 15_000 });
      setResult(r);
      const s = suggestSpec(g.sql, r.columns, r.rows);
      if (s.type === 'choropleth') await loadCountyMap().then(() => setMapReady(true));
      setSpec(s);
      setParams(p => { p.set('q', text); return p; }, { replace: true });
    } catch (e) {
      setError(String((e as Error).message ?? e));
      setResult(null);
    } finally {
      setRunning(false);
    }
  };

  useEffect(() => {
    if (engine.state === 'ready' && params.get('q') && !result) void run(params.get('q')!);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine.state]);

  const summarize = async () => {
    if (!result) return;
    const g = guardLab(sql);
    if (!g.ok) return;
    try {
      setSummary(await runQuery(`SUMMARIZE (${g.sql})`, { cache: false }));
    } catch (e) {
      setError(String((e as Error).message ?? e));
    }
  };

  const src = sourceLine(sql, catalog);
  const zillow = touchesZillow(sql);
  const exportCsv = () => {
    if (!result) return;
    const { csv, truncated } = toCsv(result.columns, result.rows, src.text, zillow);
    downloadBlob(new Blob([csv], { type: 'text/csv' }), 'rentgeist-query.csv');
    if (truncated) setError(`Export limited to ${ZILLOW_EXPORT_ROW_CAP} rows for Zillow-derived data. For the full source data, see Zillow Research.`);
  };
  const exportParquet = async () => {
    const g = guardLab(sql);
    if (!g.ok) return;
    const { db, conn } = await getEngine();
    const body = zillow ? `SELECT * FROM (${g.sql}) LIMIT ${ZILLOW_EXPORT_ROW_CAP}` : g.sql;
    const meta = src.text.replace(/'/g, "''");
    await conn.query(`COPY (${body}) TO 'rentgeist-export.parquet' (FORMAT parquet, KV_METADATA {source: '${meta}'})`);
    const buf = await db.copyFileToBuffer('rentgeist-export.parquet');
    downloadBlob(new Blob([new Uint8Array(buf)], { type: 'application/vnd.apache.parquet' }), 'rentgeist-query.parquet');
  };

  const option = useMemo(() => (spec && result && spec.type !== 'table' && (spec.type !== 'choropleth' || mapReady) ? specOption(spec, result.rows, mode) : null), [spec, result, mode, mapReady]);

  return (
    <div className="grid lg:grid-cols-[1fr_320px] gap-4">
      <div className="flex flex-col gap-4 min-w-0">
        <header>
          <h1 className="text-2xl font-semibold m-0">SQL Lab</h1>
          <p className="ink-2 m-0 mt-1">Query every Rentgeist table with DuckDB, right in your browser. Press ⌘/Ctrl + Enter to run.</p>
        </header>
        <SqlEditor value={sql} onChange={setSql} onRun={() => void run()} />
        <div className="flex flex-wrap items-center gap-2">
          <button className="btn btn-primary" onClick={() => void run()} disabled={running || engine.state !== 'ready'} data-testid="run-sql">
            {running ? 'Running…' : 'Run'}
          </button>
          {running && <button className="btn" onClick={cancelRunning} data-testid="cancel-sql">Cancel</button>}
          <button className="btn" onClick={() => void summarize()} disabled={!result}>SUMMARIZE result</button>
          <button className="btn" onClick={exportCsv} disabled={!result} data-testid="export-csv">Export CSV</button>
          <button className="btn" onClick={() => void exportParquet()} disabled={!result}>Export Parquet</button>
          {result && (
            <span className="text-sm ink-2 tabular ml-auto" data-testid="lab-stats" data-bytes-fetched={result.io.fetched} data-bytes-total={result.io.total}>
              {result.rows.length.toLocaleString()} rows · {result.elapsedMs.toFixed(0)} ms ·{' '}
              {result.io.fetched === 0 ? `served from cache (of ${fmtBytes(result.io.total)})` : `fetched ${fmtBytes(result.io.fetched)} of ${fmtBytes(result.io.total)}`}
            </span>
          )}
        </div>
        {error && <div ref={errorRef} tabIndex={-1} className="card p-3 text-sm scroll-mt-20 outline-none" role="alert" data-testid="lab-error">{error}</div>}
        {result && (
          <div ref={resultsRef} tabIndex={-1} className="card p-2 scroll-mt-20 outline-none" data-testid="lab-results" aria-label="Query results">
            <DataTable columns={result.columns} rows={result.rows} height={Math.min(420, 40 + result.rows.length * 28)} />
            <p className="text-xs ink-2 m-0 px-2 pt-1" data-testid="source-line">Source: {src.text}</p>
          </div>
        )}
        {summary && (
          <div className="card p-2">
            <h3 className="text-sm font-semibold m-1">SUMMARIZE</h3>
            <DataTable columns={summary.columns} rows={summary.rows} height={Math.min(320, 40 + summary.rows.length * 28)} />
          </div>
        )}
        {result && spec && spec.type !== 'table' && (
          <div ref={chartRef} tabIndex={-1} className="scroll-mt-20 outline-none" aria-label="Suggested chart for the query">
          <ChartCard testId="lab-chart" title="Suggested chart" subtitle={`${spec.type} chart picked from the column types`} sql={sql} result={result} option={option}
            controls={
              <select className="input" value={spec.type} aria-label="Chart type" onChange={e => {
                const t = e.target.value as ChartSpec['type'];
                const s = suggestSpec(sql, result.columns, result.rows);
                setSpec(t === s.type ? s : { ...s, type: t } as ChartSpec);
                if (t === 'choropleth') void loadCountyMap().then(() => setMapReady(true));
              }}>
                {['line', 'bar', 'scatter', 'heatmap', 'choropleth'].map(t => <option key={t} value={t}>{t}</option>)}
              </select>
            } />
          </div>
        )}
      </div>

      <aside className="flex flex-col gap-2" data-testid="gallery">
        <h2 className="text-base font-semibold m-0">Showcase gallery</h2>
        <p className="text-sm ink-2 m-0">One DuckDB superpower per query.</p>
        {GALLERY.map(g => (
          <button key={g.id} className="card p-3 text-left cursor-pointer hover:shadow-md transition-shadow" data-testid={`gallery-${g.id}`}
            aria-pressed={activeId === g.id}
            style={activeId === g.id ? { borderColor: 'var(--accent)', boxShadow: '0 0 0 1px var(--accent)' } : undefined}
            onClick={() => { setActiveId(g.id); revealPending.current = true; setSql(g.sql); void run(g.sql); }}>
            <span className="flex items-center justify-between gap-2">
              <span className="text-xs uppercase tracking-wide" style={{ color: 'var(--accent)' }}>{g.feature}</span>
              {activeId === g.id && <span className="text-xs ink-2">{running ? 'Running…' : 'Shown above ↑'}</span>}
            </span>
            <span className="block font-medium text-sm mt-0.5">{g.title}</span>
            <span className="block text-xs ink-2 mt-1">{g.why}</span>
          </button>
        ))}
      </aside>
    </div>
  );
}
