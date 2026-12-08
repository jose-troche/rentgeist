import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useApp } from '../state/app';
import { useSql } from '../db/useSql';
import { ChartCard } from '../components/ChartCard';
import { loadCountyMap } from '../charts/echarts';
import { choroplethOption, divergingVisualMap, sequentialVisualMap } from '../charts/options';
import { fmt, fmtMonth } from '../charts/format';
import type { Format } from '../../../shared/chart-spec';
import { MAP } from '../sql/queries';

type Metric = 'yoy' | 'fmr_gap' | 'cagr3' | 'rent_to_income';
const METRICS: Record<Metric, { label: string; f: Format; diverging: boolean; timeline: boolean; subtitle: string; sql: string }> = {
  yoy: {
    label: 'Year-over-year change', f: 'pct', diverging: true, timeline: true, subtitle: 'Red = rents rising, blue = falling',
    sql: MAP.yoy,
  },
  fmr_gap: {
    label: 'Gap to HUD Fair Market Rent', f: 'pct', diverging: true, timeline: true, subtitle: 'Market rent vs the 2-bedroom FMR in effect that month (ASOF join)',
    sql: MAP.fmr_gap,
  },
  cagr3: {
    label: '3-year annual growth', f: 'pct', diverging: true, timeline: false, subtitle: 'Compound annual rent growth over three years',
    sql: MAP.cagr3,
  },
  rent_to_income: {
    label: 'Rent-to-income', f: 'pct', diverging: false, timeline: false, subtitle: 'Annual rent as a share of median household income',
    sql: MAP.rent_to_income,
  },
};
const NAMES_SQL = MAP.names;

export function MapPage() {
  const { mode, testMode } = useApp();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const metric = (params.get('metric') as Metric) in METRICS ? (params.get('metric') as Metric) : 'yoy';
  const m = METRICS[metric];
  const q = useSql(m.sql);
  const names = useSql(NAMES_SQL);
  const [mapReady, setMapReady] = useState(false);
  const [narrow, setNarrow] = useState(() => window.innerWidth < 640);
  const [showMap, setShowMap] = useState(false);
  useEffect(() => {
    void loadCountyMap().then(() => setMapReady(true));
    const on = () => setNarrow(window.innerWidth < 640);
    addEventListener('resize', on);
    return () => removeEventListener('resize', on);
  }, []);

  const months = useMemo(() => [...new Set((q.result?.rows ?? []).map(r => String(r.month)))].sort(), [q.result]);
  const monthParam = params.get('month');
  const month = monthParam && months.includes(monthParam) ? monthParam : months.at(-1) ?? '';
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => {
      const i = months.indexOf(month);
      if (i + 1 >= months.length) setPlaying(false);
      else setParams(p => { p.set('month', months[i + 1]); return p; }, { replace: true });
    }, 600);
    return () => clearInterval(t);
  }, [playing, month, months, setParams]);

  const labels = useMemo(() => new Map((names.result?.rows ?? []).map(r => [String(r.county_fips), String(r.name)])), [names.result]);
  const frame = useMemo(() => (q.result?.rows ?? []).filter(r => !m.timeline || String(r.month) === month), [q.result, month, m.timeline]);
  const option = useMemo(() => {
    if (!mapReady || !q.result) return null;
    const allVals = (q.result.rows ?? []).map(r => Number(r.value));
    const vm = m.diverging ? divergingVisualMap(mode, allVals, m.f) : sequentialVisualMap(mode, allVals, m.f);
    return choroplethOption(mode, frame.map(r => ({ name: String(r.county_fips), value: Number(r.value) })), m.f, vm, labels);
  }, [mapReady, q.result, frame, mode, labels, m]);

  const ranked = useMemo(() => [...frame].sort((a, b) => Number(b.value) - Number(a.value)), [frame]);
  const sqlShown = m.timeline ? `${m.sql}\n-- frame: month = '${month}'` : m.sql;

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold m-0">County map</h1>
          <p className="ink-2 m-0 mt-1">Click a county for its full story. Scroll to zoom, drag to pan.</p>
        </div>
        <div className="flex items-center gap-2">
          <label className="text-sm ink-2" htmlFor="metric">Metric</label>
          <select id="metric" className="input" value={metric} data-testid="map-metric"
            onChange={e => setParams(p => { p.set('metric', e.target.value); p.delete('month'); return p; })}>
            {Object.entries(METRICS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
        </div>
      </header>

      {m.timeline && months.length > 1 && (
        <div className="card p-3 flex items-center gap-3" data-testid="map-timeline">
          <button className="btn" onClick={() => { if (month === months.at(-1)) setParams(p => { p.set('month', months[0]); return p; }); setPlaying(v => !v); }} aria-label={playing ? 'Pause' : 'Play'} data-testid="map-play">
            {playing ? '❚❚' : '▶'}
          </button>
          <input type="range" className="flex-1" min={0} max={months.length - 1} value={Math.max(0, months.indexOf(month))} aria-label="Month" data-testid="map-scrubber"
            onChange={e => { setPlaying(false); setParams(p => { p.set('month', months[Number(e.target.value)]); return p; }, { replace: true }); }} />
          <span className="tabular text-sm w-20 text-right" data-testid="map-month">{fmtMonth(month)}</span>
        </div>
      )}

      <ChartCard
        testId="chart-map" title={m.label} subtitle={`${m.subtitle}${m.timeline ? ` · ${fmtMonth(month)}` : ''}`}
        sql={sqlShown} result={q.result} loading={q.loading || !mapReady} error={q.error} option={narrow && !showMap ? null : option} height={narrow ? 320 : 560}
        onChartClick={p => p.name && navigate(`/place/${p.name}`)}
        controls={narrow && <button className="btn" onClick={() => setShowMap(s => !s)}>{showMap ? 'List' : 'Map'}</button>}
      >
        {narrow && !showMap ? (
          <ol className="m-0 pl-5 text-sm max-h-80 overflow-auto" data-testid="map-list">
            {ranked.slice(0, 100).map(r => (
              <li key={String(r.county_fips)}>
                <a href={`/place/${r.county_fips}`} onClick={e => { e.preventDefault(); navigate(`/place/${r.county_fips}`); }}>{labels.get(String(r.county_fips)) ?? String(r.county_fips)}</a>
                <span className="ink-2 tabular"> {fmt(r.value, m.f, m.diverging)}</span>
              </li>
            ))}
          </ol>
        ) : undefined}
      </ChartCard>
      {testMode && <span hidden data-testid="map-frame-count">{frame.length}</span>}
    </div>
  );
}
