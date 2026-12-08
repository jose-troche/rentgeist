import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { useApp } from '../state/app';
import { useSql } from '../db/useSql';
import { ChartCard } from '../components/ChartCard';
import { Kpi } from '../components/Kpi';
import { EChart } from '../charts/EChart';
import { CATEGORICAL, CHROME } from '../charts/theme';
import { fmt, fmtMonth } from '../charts/format';
import { axisFormatter, divergingVisualMap } from '../charts/options';
import { PULSE } from '../sql/queries';

const KPI_SQL = PULSE.kpis;
const SPARK_SQL = PULSE.spark;
const realSql = PULSE.real;
const RACE_SQL = PULSE.race;
const HEAT_SQL = PULSE.heat;
const MOVERS_SQL = PULSE.movers;

export function Pulse() {
  const { pulse, mode, testMode, zillowOn } = useApp();
  const navigate = useNavigate();
  const c = CHROME[mode];
  const pal = CATEGORICAL[mode];
  const kpiQ = useSql(KPI_SQL);
  const sparkQ = useSql(SPARK_SQL);
  const [asKnown, setAsKnown] = useState(true);
  const real = useSql(realSql(asKnown));
  const race = useSql(RACE_SQL);
  const heat = useSql(HEAT_SQL);
  const movers = useSql(MOVERS_SQL);

  // KPIs render from pulse.json immediately (FR-A2), then from the engine.
  const k = kpiQ.result?.rows[0];
  const kp = {
    zori: (k?.zori as number) ?? pulse?.kpis.zori ?? null,
    yoy: (k?.yoy as number) ?? pulse?.kpis.yoy ?? null,
    realYoy: (k ? (k.real_yoy as number | null) : pulse?.kpis.realYoy) ?? null,
    shareFalling: (k?.share_falling as number) ?? pulse?.kpis.shareFalling ?? null,
    gap: (k ? (k.median_fmr_gap as number | null) : pulse?.kpis.medianFmrGap) ?? null,
    latest: (k?.latest_month as string) ?? pulse?.latestMonth ?? null,
  };
  const spark = sparkQ.result ? [...sparkQ.result.rows].reverse() : pulse?.national ?? [];
  const dir = (v: number | null) => (v === null ? 'flat' : v > 0 ? 'up' : v < 0 ? 'down' : 'flat') as 'up' | 'down' | 'flat';

  const realOption = useMemo(() => {
    const rows = real.result?.rows ?? [];
    return {
      grid: { left: 8, right: 70, top: 32, bottom: 8, containLabel: true },
      legend: { top: 0, left: 0 },
      tooltip: { trigger: 'axis', valueFormatter: (v: number) => fmt(v, 'usd') },
      xAxis: { type: 'time' },
      yAxis: { type: 'value', scale: true, axisLabel: { formatter: axisFormatter('usd') } },
      series: [
        { type: 'line', name: 'Nominal', data: rows.map(r => [r.month, r.nominal]), showSymbol: false, color: pal[0], endLabel: { show: true, formatter: 'Nominal', color: c.ink2 } },
        { type: 'line', name: 'Real (latest $)', data: rows.map(r => [r.month, r.real]), showSymbol: false, color: pal[1], endLabel: { show: true, formatter: 'Real', color: c.ink2 } },
      ],
    };
  }, [real.result, mode]);

  // Metro race frames (FR-P2)
  const frames = useMemo(() => {
    const byMonth = new Map<string, Array<{ name: string; yoy: number }>>();
    for (const r of race.result?.rows ?? []) {
      const m = String(r.month);
      if (!byMonth.has(m)) byMonth.set(m, []);
      byMonth.get(m)!.push({ name: String(r.metro_name), yoy: Number(r.yoy) });
    }
    return [...byMonth.entries()].map(([month, list]) => ({ month, list: list.slice(0, 15) }));
  }, [race.result]);
  const [frame, setFrame] = useState(-1);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    if (frames.length && frame < 0) setFrame(frames.length - 1);
  }, [frames, frame]);
  useEffect(() => {
    if (!playing || !frames.length) return;
    const t = setInterval(() => setFrame(f => (f + 1 >= frames.length ? (setPlaying(false), f) : f + 1)), 650);
    return () => clearInterval(t);
  }, [playing, frames.length]);
  const cur = frames[Math.max(0, Math.min(frame, frames.length - 1))];
  const raceOption = useMemo(() => {
    if (!cur) return null;
    const list = [...cur.list].sort((a, b) => a.yoy - b.yoy);
    return {
      grid: { left: 8, right: 56, top: 8, bottom: 8, containLabel: true },
      xAxis: { type: 'value', axisLabel: { formatter: axisFormatter('pct') } },
      yAxis: { type: 'category', data: list.map(d => d.name), animationDurationUpdate: 500, axisLabel: { width: 130, overflow: 'truncate' } },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: (v: number) => fmt(v, 'pct', true) },
      animationDurationUpdate: 500,
      series: [{
        type: 'bar', realtimeSort: true, barMaxWidth: 16,
        data: list.map(d => ({ value: d.yoy, itemStyle: { color: d.yoy >= 0 ? c.up : c.down, borderRadius: d.yoy >= 0 ? [0, 4, 4, 0] : [4, 0, 0, 4] } })),
        label: { show: true, position: 'right', color: c.ink2, fontSize: 11, formatter: (p: { value: number }) => fmt(p.value, 'pct', true), valueAnimation: !testMode },
      }],
      graphic: [{ type: 'text', right: 16, bottom: 16, style: { text: fmtMonth(cur.month), font: '600 22px system-ui', fill: c.axis } }],
    };
  }, [cur, mode, testMode]);

  // Heat grid (FR-P3)
  const [sortKey, setSortKey] = useState<'latest' | 'peak' | 'volatility'>('latest');
  const heatOption = useMemo(() => {
    const rows = heat.result?.rows ?? [];
    if (!rows.length) return null;
    const stats = new Map<string, number>();
    rows.forEach(r => stats.set(String(r.metro_name), Number(r[sortKey])));
    const metros = [...stats.keys()].sort((a, b) => stats.get(a)! - stats.get(b)!);
    const months = [...new Set(rows.map(r => String(r.month)))].sort();
    const vals = rows.map(r => Number(r.yoy));
    return {
      grid: { left: 8, right: 16, top: 8, bottom: 56, containLabel: true },
      tooltip: { formatter: (p: { data: [number, number, number] }) => `${metros[p.data[1]]}<br/>${fmtMonth(months[p.data[0]])}: <b>${fmt(p.data[2], 'pct', true)}</b>` },
      xAxis: { type: 'category', data: months, axisLabel: { formatter: (v: string) => fmtMonth(v) } },
      yAxis: { type: 'category', data: metros, axisLabel: { width: 130, overflow: 'truncate' } },
      visualMap: divergingVisualMap(mode, vals, 'pct'),
      series: [{ type: 'heatmap', data: rows.map(r => [months.indexOf(String(r.month)), metros.indexOf(String(r.metro_name)), Number(r.yoy)]), itemStyle: { borderColor: c.surface, borderWidth: 2, borderRadius: 3 } }],
    };
  }, [heat.result, sortKey, mode]);

  const moversOption = useMemo(() => {
    const rows = movers.result?.rows ?? [];
    const list = [...rows].reverse();
    return {
      grid: { left: 8, right: 64, top: 8, bottom: 8, containLabel: true },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: (v: number) => fmt(v, 'pct', true) },
      xAxis: { type: 'value', axisLabel: { formatter: axisFormatter('pct') } },
      yAxis: { type: 'category', data: list.map(r => String(r.county)), axisLabel: { width: 150, overflow: 'truncate' } },
      series: [{
        type: 'bar', barMaxWidth: 14,
        data: list.map(r => ({ value: Number(r.annualized_3m), fips: r.county_fips, itemStyle: { color: Number(r.annualized_3m) >= 0 ? c.up : c.down, borderRadius: Number(r.annualized_3m) >= 0 ? [0, 4, 4, 0] : [4, 0, 0, 4] } })),
        label: { show: true, position: 'right', color: c.ink2, fontSize: 11, formatter: (p: { value: number }) => fmt(p.value, 'pct', true) },
      }],
    };
  }, [movers.result, mode]);

  const metroMsg = zillowOn ? undefined : 'Metro views need the Zillow rent index, which is turned off. County and national views use Census ACS rents.';

  return (
    <div className="flex flex-col gap-5">
      <header>
        <h1 className="text-2xl font-semibold m-0">The rental market, right now</h1>
        <p className="ink-2 m-0 mt-1">
          {kp.latest ? `Latest month: ${fmtMonth(kp.latest)}.` : 'Loading the latest month…'} Every number on this page is computed by DuckDB in your browser.
        </p>
      </header>

      <section className="grid grid-cols-2 lg:grid-cols-5 gap-3" data-testid="kpis" data-source={kpiQ.result ? 'engine' : pulse ? 'pulse' : 'none'}>
        <Kpi testId="kpi-rent" label="Typical U.S. rent" value={fmt(kp.zori, 'usd')} spark={spark.map(s => Number(s.zori))} note={zillowOn ? 'Observed rent index' : 'ACS median gross rent'} />
        <Kpi testId="kpi-yoy" label="Year over year" value={fmt(kp.yoy, 'pct', true)} delta={{ text: kp.yoy !== null && kp.yoy < 0 ? 'falling' : 'rising', dir: dir(kp.yoy) }} spark={spark.map(s => Number(s.yoy))} />
        <Kpi testId="kpi-real" label="Real, inflation-adjusted" value={fmt(kp.realYoy, 'pct', true)} delta={{ text: 'vs CPI as known then', dir: dir(kp.realYoy) }} />
        <Kpi testId="kpi-falling" label="Counties with falling rent" value={fmt(kp.shareFalling, 'pct')} note="Share with negative YoY" />
        <Kpi testId="kpi-fmr" label="Median gap to HUD FMR" value={fmt(kp.gap, 'pct', true)} note="Market rent vs 2-bedroom FMR" />
      </section>

      <div className="grid lg:grid-cols-2 gap-4">
        <ChartCard
          testId="chart-race" title="Metro rent race" subtitle="Large metros (top 50 by size), ranked by year-over-year rent change"
          sql={RACE_SQL} result={race.result} loading={race.loading} error={race.error} option={raceOption} height={380} empty={metroMsg}
          controls={frames.length > 1 && (
            <div className="flex items-center gap-2">
              <button className="btn" onClick={() => { if (frame >= frames.length - 1) setFrame(0); setPlaying(p => !p); }} data-testid="race-play" aria-label={playing ? 'Pause' : 'Play'}>
                {playing ? '❚❚' : '▶'}
              </button>
              <input type="range" min={0} max={frames.length - 1} value={Math.max(0, frame)} onChange={e => { setPlaying(false); setFrame(Number(e.target.value)); }} aria-label="Month" data-testid="race-scrubber" className="w-28" />
              <span className="text-xs ink-2 tabular w-16" data-testid="race-month">{cur ? fmtMonth(cur.month) : ''}</span>
            </div>
          )}
        />
        <ChartCard
          testId="chart-real" title="Nominal vs real rent" subtitle="National rent index, and the same series deflated by CPI in today's dollars"
          sql={realSql(asKnown)} result={real.result} loading={real.loading} error={real.error} option={realOption} height={380}
          controls={
            <select className="input" value={asKnown ? 'known' : 'revised'} onChange={e => setAsKnown(e.target.value === 'known')} aria-label="CPI vintage" data-testid="cpi-mode">
              <option value="known">CPI as known then (ASOF)</option>
              <option value="revised">CPI for the same month</option>
            </select>
          }
        />
      </div>

      <ChartCard
        testId="chart-heat" title="Where rent growth is heating up" subtitle="Year-over-year change for the 25 largest metros, last 24 months"
        sql={HEAT_SQL} result={heat.result} loading={heat.loading} error={heat.error} option={heatOption} height={520} empty={metroMsg}
        controls={
          <select className="input" value={sortKey} onChange={e => setSortKey(e.target.value as typeof sortKey)} aria-label="Sort metros" data-testid="heat-sort">
            <option value="latest">Sort: latest</option>
            <option value="peak">Sort: peak</option>
            <option value="volatility">Sort: volatility</option>
          </select>
        }
      />

      <ChartCard
        testId="chart-movers" title="Biggest movers" subtitle="Counties with the largest 3-month change, annualized (top and bottom 10, via QUALIFY)"
        sql={MOVERS_SQL} result={movers.result} loading={movers.loading} error={movers.error} option={moversOption} height={560}
        onChartClick={p => { const f = (p.data as { fips?: string })?.fips; if (f) navigate(`/place/${f}`); }}
        empty={zillowOn ? undefined : 'Monthly changes need the Zillow rent index; ACS rents are annual.'}
      />
    </div>
  );
}
