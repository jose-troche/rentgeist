import { useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { useApp } from '../state/app';
import { useSql } from '../db/useSql';
import { ChartCard } from '../components/ChartCard';
import { CATEGORICAL, CHROME } from '../charts/theme';
import { fmt } from '../charts/format';
import { COMPARE } from '../sql/queries';

const FEATURES = ['Rent level', 'YoY growth', '3-yr growth', 'Rent-to-income', 'Renter share', 'Rent burden'];
const fipsList = (s: string | null) => (s ?? '').split(',').filter(x => /^\d{5}$/.test(x));

export function Compare() {
  const { mode } = useApp();
  const c = CHROME[mode];
  const pal = CATEGORICAL[mode];
  const [params, setParams] = useSearchParams();
  const anchor = /^\d{5}$/.test(params.get('anchor') ?? '') ? params.get('anchor')! : '24031';
  const counties = useSql(COMPARE.counties);
  const compsQ = useSql(COMPARE.comps(anchor));
  const compRows = compsQ.result?.rows ?? [];
  const chosen = params.has('comps') ? fipsList(params.get('comps')) : compRows.slice(0, 5).map(r => String(r.county_fips));
  const shown = [anchor, ...chosen.filter(f => f !== anchor)].slice(0, 6); // 6-series cap, fixed slot order
  const names = useMemo(() => new Map((counties.result?.rows ?? []).map(r => [String(r.county_fips), String(r.name)])), [counties.result]);
  const radarQ = useSql(compRows.length ? COMPARE.radar(anchor, compRows.map(r => String(r.county_fips))) : null);
  const indexedQ = useSql(COMPARE.indexed(shown));
  const slopeQ = useSql(COMPARE.slope(shown));

  const setComps = (ids: string[]) => setParams(p => { p.set('comps', ids.join(',')); return p; });
  const toggle = (id: string) => setComps(chosen.includes(id) ? chosen.filter(x => x !== id) : [...chosen, id].slice(0, 5));

  const radarOption = useMemo(() => {
    const rows = radarQ.result?.rows ?? [];
    const get = (w: string) => (rows.find(r => r.who === w)?.features as number[] | undefined) ?? [];
    return {
      legend: { top: 0, left: 0 },
      tooltip: { trigger: 'item' },
      radar: { indicator: FEATURES.map(name => ({ name, min: -3, max: 3 })), radius: '62%', center: ['50%', '56%'], axisName: { color: c.ink2, fontSize: 11 }, splitLine: { lineStyle: { color: c.grid } }, splitArea: { show: false }, axisLine: { lineStyle: { color: c.grid } } },
      series: [{
        type: 'radar',
        data: [
          { name: names.get(anchor) ?? anchor, value: get('anchor').map(v => Math.max(-3, Math.min(3, v))), lineStyle: { color: pal[0], width: 2 }, itemStyle: { color: pal[0] }, areaStyle: { color: pal[0], opacity: 0.12 } },
          { name: 'Average of 8 comps', value: get('comps').map(v => Math.max(-3, Math.min(3, v))), lineStyle: { color: pal[1], width: 2 }, itemStyle: { color: pal[1] } },
        ],
      }],
    };
  }, [radarQ.result, names, anchor, mode]);

  const indexedOption = useMemo(() => {
    const rows = indexedQ.result?.rows ?? [];
    return {
      grid: { left: 8, right: 130, top: 16, bottom: 8, containLabel: true },
      tooltip: { trigger: 'axis', valueFormatter: (v: number) => v?.toFixed(1) },
      legend: { show: false },
      xAxis: { type: 'time' },
      yAxis: { type: 'value', scale: true, name: 'Index (start = 100)', nameTextStyle: { align: 'left' } },
      series: shown.map((f, i) => ({
        type: 'line', name: names.get(f) ?? f, showSymbol: false, color: pal[i], lineStyle: { width: i === 0 ? 3 : 2 },
        data: rows.filter(r => r.county_fips === f).map(r => [r.month, r.indexed]),
        endLabel: { show: true, formatter: '{a}', color: c.ink2, fontSize: 11, width: 120, overflow: 'truncate' },
      })),
    };
  }, [indexedQ.result, shown.join(), names, mode]);

  const slopeOption = useMemo(() => {
    const rows = slopeQ.result?.rows ?? [];
    return {
      grid: { left: 70, right: 160, top: 24, bottom: 16 },
      tooltip: { trigger: 'item', valueFormatter: (v: number) => fmt(v, 'usd') },
      xAxis: { type: 'category', data: ['3 years ago', 'Latest'], boundaryGap: false, axisLine: { show: false }, axisLabel: { color: c.ink2 } },
      yAxis: { type: 'value', scale: true, axisLabel: { formatter: (v: number) => fmt(v, 'usd') } },
      series: shown.map((f, i) => {
        const r = rows.find(x => x.county_fips === f);
        return {
          type: 'line', name: names.get(f) ?? f, color: pal[i], symbolSize: 8, lineStyle: { width: i === 0 ? 3 : 2 },
          data: r ? [r.start_rent, r.end_rent] : [],
          label: { show: true, position: 'right', color: c.ink2, fontSize: 11, formatter: (p: { dataIndex: number; value: number }) => (p.dataIndex === 1 ? `${fmt(p.value, 'usd')} ${names.get(f) ?? ''}` : '') },
        };
      }),
    };
  }, [slopeQ.result, shown.join(), names, mode]);

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold m-0">Comp sets</h1>
          <p className="ink-2 m-0 mt-1">The 8 counties most similar to your anchor, by distance between 6-dimensional feature vectors.</p>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <span className="ink-2">Anchor county</span>
          <select className="input max-w-72" value={anchor} data-testid="anchor-select"
            onChange={e => setParams(p => { p.set('anchor', e.target.value); p.delete('comps'); return p; })}>
            {(counties.result?.rows ?? [{ county_fips: anchor, name: anchor }]).map(r => (
              <option key={String(r.county_fips)} value={String(r.county_fips)}>{String(r.name)}</option>
            ))}
          </select>
        </label>
      </header>

      <div className="grid lg:grid-cols-5 gap-4">
        <section className="card p-4 lg:col-span-2" data-testid="comps">
          <h3 className="text-base font-semibold m-0">Most similar counties</h3>
          <p className="text-sm ink-2 m-0 mt-0.5 mb-2">array_distance on county_features, ranked with QUALIFY. Check up to 5 to compare.</p>
          {compsQ.error && <p role="alert" className="text-sm">{compsQ.error}</p>}
          <ul className="list-none m-0 p-0 flex flex-col gap-1 text-sm">
            {compRows.map(r => {
              const id = String(r.county_fips);
              const on = chosen.includes(id);
              const slot = shown.indexOf(id);
              return (
                <li key={id} className="flex items-center gap-2" data-testid="comp-row">
                  <input type="checkbox" checked={on} onChange={() => toggle(id)} aria-label={`Compare ${r.name}`} />
                  <span className="inline-block w-2.5 h-2.5 rounded-full" style={{ background: slot >= 0 ? pal[slot] : 'transparent', border: `1px solid ${c.axis}` }} aria-hidden />
                  <span className="flex-1 truncate">{String(r.name)}</span>
                  <span className="ink-2 tabular">{fmt(r.zori, 'usd')}</span>
                  <span className="ink-2 tabular w-14 text-right" title="Distance">{Number(r.distance).toFixed(2)}</span>
                </li>
              );
            })}
          </ul>
        </section>
        <div className="lg:col-span-3">
          <ChartCard testId="chart-radar" title="Profile vs comps" subtitle="z-scores: 0 = national average" sql={COMPARE.radar(anchor, compRows.map(r => String(r.county_fips)))}
            result={radarQ.result} loading={radarQ.loading || compsQ.loading} error={radarQ.error} option={radarOption} height={340} />
        </div>
      </div>

      <div className="grid lg:grid-cols-2 gap-4">
        <ChartCard testId="chart-indexed" title="Rent growth, indexed" subtitle="Each place = 100 three years ago" sql={COMPARE.indexed(shown)}
          result={indexedQ.result} loading={indexedQ.loading} error={indexedQ.error} option={indexedOption} />
        <ChartCard testId="chart-slope" title="Then vs now" subtitle="Typical rent three years ago and in the latest month" sql={COMPARE.slope(shown)}
          result={slopeQ.result} loading={slopeQ.loading} error={slopeQ.error} option={slopeOption} />
      </div>
    </div>
  );
}
