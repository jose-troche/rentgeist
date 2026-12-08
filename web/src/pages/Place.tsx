import { useMemo } from 'react';
import { Link, useParams } from 'react-router';
import { useApp } from '../state/app';
import { useSql } from '../db/useSql';
import { ChartCard } from '../components/ChartCard';
import { CATEGORICAL, CHROME } from '../charts/theme';
import { fmt, fmtMonth } from '../charts/format';
import { axisFormatter } from '../charts/options';
import { PLACE } from '../sql/queries';

const safeFips = (s: string | undefined) => (s && /^\d{5}$/.test(s) ? s : '24031');

export function Place() {
  const fips = safeFips(useParams().fips);
  const { mode, zillowOn } = useApp();
  const c = CHROME[mode];
  const pal = CATEGORICAL[mode];

  const headerSql = PLACE.header(fips);
  const historySql = PLACE.history(fips);
  const peaksSql = PLACE.peaks(fips);
  const fmrSql = PLACE.fmr(fips);
  const affordSql = PLACE.afford(fips);

  const head = useSql(headerSql);
  const hist = useSql(historySql);
  const peaks = useSql(peaksSql);
  const fmr = useSql(fmrSql);
  const afford = useSql(affordSql);
  const h = head.result?.rows[0];
  const state = h?.state_abbr ? String(h.state_abbr) : null;
  const zipSql = state ? PLACE.zips(fips, state) : null;
  const zips = useSql(zipSql);
  const p = peaks.result?.rows[0];

  const histOption = useMemo(() => {
    const rows = hist.result?.rows ?? [];
    return {
      grid: { left: 8, right: 24, top: 32, bottom: 8, containLabel: true },
      legend: { top: 0, left: 0 },
      tooltip: { trigger: 'axis', valueFormatter: (v: number) => fmt(v, 'usd') },
      xAxis: { type: 'time' },
      yAxis: { type: 'value', scale: true, axisLabel: { formatter: axisFormatter('usd') } },
      series: [
        {
          type: 'line', name: 'Rent', data: rows.map(r => [r.month, r.zori]), showSymbol: false, color: pal[0],
          markPoint: p ? {
            symbol: 'circle', symbolSize: 9, label: { show: true, position: 'top', color: c.ink2, fontSize: 11, formatter: (d: { name: string }) => d.name },
            data: [
              { name: `Peak ${fmt(p.peak, 'usd')}`, coord: [p.peak_month, p.peak], itemStyle: { color: c.up, borderColor: c.surface, borderWidth: 2 } },
              { name: `Low ${fmt(p.trough, 'usd')}`, coord: [p.trough_month, p.trough], label: { position: 'bottom' }, itemStyle: { color: c.down, borderColor: c.surface, borderWidth: 2 } },
            ],
          } : undefined,
        },
        { type: 'line', name: '3-month average', data: rows.map(r => [r.month, r.rolling_3m]), showSymbol: false, color: pal[1], lineStyle: { width: 2, type: 'dashed' } },
      ],
    };
  }, [hist.result, p, mode]);

  const fmrOption = useMemo(() => {
    const rows = fmr.result?.rows ?? [];
    const years = rows.map(r => `FY${r.fiscal_year}`);
    return {
      grid: { left: 8, right: 24, top: 32, bottom: 8, containLabel: true },
      legend: { top: 0, left: 0, data: ['Market rent', 'HUD FMR (2BR)'] },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: (v: number) => fmt(v, 'usd') },
      xAxis: { type: 'category', data: years },
      yAxis: { type: 'value', scale: true, axisLabel: { formatter: axisFormatter('usd') } },
      series: [
        { type: 'bar', stack: 'gap', data: rows.map(r => Math.min(Number(r.fmr_2br), Number(r.market_rent))), itemStyle: { color: 'transparent' }, tooltip: { show: false }, silent: true, barWidth: 3 },
        { type: 'bar', stack: 'gap', data: rows.map(r => Math.abs(Number(r.fmr_2br) - Number(r.market_rent))), itemStyle: { color: c.axis, borderRadius: 2 }, tooltip: { show: false }, silent: true, barWidth: 3 },
        { type: 'scatter', name: 'Market rent', data: rows.map(r => r.market_rent), symbolSize: 12, itemStyle: { color: pal[0], borderColor: c.surface, borderWidth: 2 } },
        { type: 'scatter', name: 'HUD FMR (2BR)', data: rows.map(r => r.fmr_2br), symbolSize: 12, itemStyle: { color: pal[1], borderColor: c.surface, borderWidth: 2 } },
      ],
    };
  }, [fmr.result, mode]);

  const affordOption = useMemo(() => {
    const rows = afford.result?.rows ?? [];
    return {
      grid: { left: 8, right: 24, top: 16, bottom: 8, containLabel: true },
      tooltip: { trigger: 'axis', valueFormatter: (v: number) => fmt(v, 'pct') },
      xAxis: { type: 'time' },
      yAxis: { type: 'value', scale: true, axisLabel: { formatter: axisFormatter('pct') } },
      series: [{
        type: 'line', name: 'Rent-to-income', data: rows.map(r => [r.month, r.rent_to_income]), showSymbol: false, color: pal[0],
        markLine: { silent: true, symbol: 'none', label: { formatter: '30% burden line', color: c.ink2 }, lineStyle: { color: c.axis, type: 'dashed' }, data: [{ yAxis: 0.3 }] },
      }],
    };
  }, [afford.result, mode]);

  const zipOption = useMemo(() => {
    const rows = [...(zips.result?.rows ?? [])].reverse();
    return {
      grid: { left: 8, right: 64, top: 8, bottom: 8, containLabel: true },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: (v: number) => fmt(v, 'usd') },
      xAxis: { type: 'value', axisLabel: { formatter: axisFormatter('usd') } },
      yAxis: { type: 'category', data: rows.map(r => String(r.zip)) },
      series: [{ type: 'bar', data: rows.map(r => r.zori), barMaxWidth: 16, itemStyle: { color: pal[0], borderRadius: [0, 4, 4, 0] }, label: { show: true, position: 'right', color: c.ink2, fontSize: 11, formatter: (q: { value: number }) => fmt(q.value, 'usd') } }],
    };
  }, [zips.result, mode]);

  return (
    <div className="flex flex-col gap-4">
      <nav className="text-sm crumbs" aria-label="Breadcrumb"><Link to="/map">← Map</Link></nav>
      <header className="card p-5 flex flex-wrap items-end justify-between gap-4" data-testid="place-header">
        <div>
          <h1 className="text-2xl font-semibold m-0">{h ? `${h.county_name}, ${h.state_abbr}` : fips}</h1>
          <p className="ink-2 m-0 mt-1">{h?.metro_name ? `${h.metro_name} metro · ` : ''}County FIPS {fips}</p>
        </div>
        {h?.zori != null && (
          <div className="text-right">
            <div className="text-3xl font-semibold tabular">{fmt(h.zori, 'usd')}</div>
            <div className={`text-sm ${Number(h.yoy) >= 0 ? 'up' : 'down'}`}>
              {Number(h.yoy) >= 0 ? '▲' : '▼'} {fmt(h.yoy, 'pct', true)} year over year · {fmtMonth(String(h.month))}
            </div>
          </div>
        )}
      </header>

      <div className="grid lg:grid-cols-2 gap-4">
        <ChartCard testId="chart-history" title="Rent history" subtitle={p ? `Peak ${fmt(p.peak, 'usd')} in ${fmtMonth(String(p.peak_month))}; low ${fmt(p.trough, 'usd')} in ${fmtMonth(String(p.trough_month))} (arg_max / arg_min)` : 'Typical rent, with a 3-month rolling average'}
          sql={historySql} result={hist.result} loading={hist.loading} error={hist.error} option={histOption} />
        <ChartCard testId="chart-fmr" title="Market rent vs HUD Fair Market Rent" subtitle="Average market rent during each fiscal year vs the 2-bedroom FMR in effect (ASOF join)"
          sql={fmrSql} result={fmr.result} loading={fmr.loading} error={fmr.error} option={fmrOption} empty="No HUD Fair Market Rents published for this county yet." />
        <ChartCard testId="chart-afford" title="Affordability" subtitle="Annual rent as a share of median household income, using the ACS vintage known at the time (ASOF join)"
          sql={affordSql} result={afford.result} loading={afford.loading} error={afford.error} option={affordOption} />
        <ChartCard testId="chart-zips" title="ZIP codes in this county" subtitle={`Latest rent by ZIP. Only the ${state ?? ''} partition is read (hive partition pruning)`}
          sql={zipSql ?? ''} result={zips.result} loading={zips.loading || !zipSql} error={zips.error} option={zipOption}
          empty={zillowOn ? 'No ZIP-level rents for this county.' : 'ZIP-level rents need the Zillow rent index, which is turned off.'} />
      </div>
    </div>
  );
}
