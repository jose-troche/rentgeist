import type { ChartSpec, Format } from '../../../shared/chart-spec';
import { CATEGORICAL, CHROME, DIVERGING, SEQUENTIAL, type Mode } from './theme';
import { fmt, fmtMonth } from './format';

type Row = Record<string, unknown>;
const isDate = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v);
const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));

export function axisFormatter(f: Format) {
  return (v: number | string) => (f === 'pct' ? fmt(v, 'pct') : f === 'usd' ? fmt(v, 'usd') : f === 'date' ? fmtMonth(String(v)) : fmt(v, 'num'));
}

export function divergingVisualMap(mode: Mode, values: number[], f: Format, opts: Record<string, unknown> = {}) {
  // Scale to the 95th percentile of |value| so one outlier doesn't wash out every other cell; outliers saturate.
  const abs = values.map(v => Math.abs(v)).filter(Number.isFinite).sort((a, b) => a - b);
  const p95 = abs.length ? abs[Math.min(abs.length - 1, Math.floor(abs.length * 0.95))] : 0.0001;
  const lim = niceLimit(Math.max(0.0001, p95));
  return {
    type: 'continuous', min: -lim, max: lim, calculable: true, orient: 'horizontal', left: 'center', bottom: 0, itemWidth: 12, itemHeight: 200,
    inRange: { color: DIVERGING[mode] }, textStyle: { color: CHROME[mode].ink2, fontSize: 11 },
    formatter: (v: number) => fmt(v, f, true), ...opts,
  };
}
export function sequentialVisualMap(mode: Mode, values: number[], f: Format, opts: Record<string, unknown> = {}) {
  const finite = values.filter(Number.isFinite);
  return {
    type: 'continuous', min: Math.min(...finite), max: Math.max(...finite), calculable: true, orient: 'horizontal', left: 'center', bottom: 0,
    itemWidth: 12, itemHeight: 200, inRange: { color: SEQUENTIAL[mode] }, textStyle: { color: CHROME[mode].ink2, fontSize: 11 },
    formatter: (v: number) => fmt(v, f), ...opts,
  };
}
function niceLimit(x: number): number {
  const steps = [0.01, 0.02, 0.03, 0.05, 0.08, 0.1, 0.15, 0.2, 0.3, 0.5, 1, 2, 5, 10, 100, 1000, 10000];
  return steps.find(s => s >= x) ?? x;
}

/** Builds an ECharts option for an agent/Lab ChartSpec (FR-Q4). Unknown columns degrade to an empty chart. */
export function specOption(spec: ChartSpec, rows: Row[], mode: Mode): Record<string, unknown> {
  const c = CHROME[mode];
  const pal = CATEGORICAL[mode];
  const grid = { left: 8, right: 24, top: 36, bottom: 8, containLabel: true };
  switch (spec.type) {
    case 'line': {
      const xs = [...new Set(rows.map(r => String(r[spec.x])))].sort();
      let series: Array<{ name: string; data: Array<[string, number | null]> }>;
      if (spec.series) {
        const groups = new Map<string, Row[]>();
        for (const r of rows) {
          const k = String(r[spec.series]);
          if (!groups.has(k)) groups.set(k, []);
          groups.get(k)!.push(r);
        }
        series = [...groups].slice(0, 8).map(([name, rs]) => ({ name, data: rs.map(r => [String(r[spec.x]), n(r[spec.y[0]])]) }));
      } else {
        series = spec.y.slice(0, 8).map(y => ({ name: y, data: rows.map(r => [String(r[spec.x]), n(r[y])]) }));
      }
      const time = xs.every(isDate);
      return {
        grid: { ...grid, top: series.length > 1 ? 36 : 16 },
        legend: series.length > 1 ? { top: 0, left: 0 } : { show: false },
        tooltip: { trigger: 'axis', valueFormatter: (v: number) => fmt(v, spec.yFormat) },
        xAxis: time ? { type: 'time' } : { type: 'category', data: xs },
        yAxis: { type: 'value', scale: true, axisLabel: { formatter: axisFormatter(spec.yFormat) } },
        series: series.map((s, i) => ({
          type: 'line', name: s.name, data: s.data, showSymbol: false, lineStyle: { width: 2, color: pal[i] }, itemStyle: { color: pal[i] },
          endLabel: series.length > 1 && series.length <= 4 ? { show: true, formatter: '{a}', color: c.ink2, fontSize: 11 } : undefined,
        })),
      };
    }
    case 'bar': {
      const vals = rows.map(r => n(r[spec.y]) ?? 0);
      const polar = vals.some(v => v < 0) || spec.yFormat === 'pct';
      const cats = rows.map(r => String(r[spec.x]));
      const data = vals.map(v => ({ value: v, itemStyle: { color: polar ? (v >= 0 ? c.up : c.down) : pal[0], borderRadius: spec.horizontal ? (v >= 0 ? [0, 4, 4, 0] : [4, 0, 0, 4]) : v >= 0 ? [4, 4, 0, 0] : [0, 0, 4, 4] } }));
      const valueAxis = { type: 'value', axisLabel: { formatter: axisFormatter(spec.yFormat) } };
      const catAxis = { type: 'category', data: spec.horizontal ? [...cats].reverse() : cats, axisLabel: { width: 140, overflow: 'truncate' } };
      return {
        grid,
        tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: (v: number) => fmt(v, spec.yFormat, polar) },
        xAxis: spec.horizontal ? valueAxis : catAxis,
        yAxis: spec.horizontal ? catAxis : valueAxis,
        series: [{
          type: 'bar', data: spec.horizontal ? [...data].reverse() : data, barMaxWidth: 22,
          label: { show: rows.length <= 12, position: spec.horizontal ? 'right' : 'top', color: c.ink2, fontSize: 11, formatter: (p: { value: number }) => fmt(p.value, spec.yFormat, polar) },
        }],
      };
    }
    case 'scatter': {
      const sizes = spec.size ? rows.map(r => n(r[spec.size!]) ?? 0) : [];
      const maxS = Math.max(1, ...sizes);
      return {
        grid,
        tooltip: {
          trigger: 'item',
          formatter: (p: { data: [number, number, number, string] }) =>
            `${p.data[3] ? `<b>${p.data[3]}</b><br/>` : ''}${spec.x}: ${fmt(p.data[0], spec.xFormat)}<br/>${spec.y}: ${fmt(p.data[1], spec.yFormat)}`,
        },
        xAxis: { type: 'value', scale: true, axisLabel: { formatter: axisFormatter(spec.xFormat) }, splitLine: { show: true, lineStyle: { color: c.grid } } },
        yAxis: { type: 'value', scale: true, axisLabel: { formatter: axisFormatter(spec.yFormat) } },
        series: [{
          type: 'scatter',
          data: rows.map((r, i) => [n(r[spec.x]), n(r[spec.y]), spec.size ? sizes[i] : 1, spec.label ? String(r[spec.label]) : '']),
          symbolSize: (d: number[]) => (spec.size ? 8 + 22 * Math.sqrt(d[2] / maxS) : 9),
          itemStyle: { color: pal[0], opacity: 0.8, borderColor: c.surface, borderWidth: 1 },
        }],
      };
    }
    case 'heatmap': {
      const xs = [...new Set(rows.map(r => String(r[spec.x])))].sort();
      const ys = [...new Set(rows.map(r => String(r[spec.y])))];
      const vals = rows.map(r => n(r[spec.value]) ?? NaN);
      const diverging = vals.some(v => v < 0);
      return {
        grid: { ...grid, bottom: 48 },
        tooltip: { formatter: (p: { data: [number, number, number] }) => `${ys[p.data[1]]}<br/>${xs[p.data[0]]}: <b>${fmt(p.data[2], spec.valueFormat, diverging)}</b>` },
        xAxis: { type: 'category', data: xs, axisLabel: { formatter: (v: string) => (isDate(v) ? fmtMonth(v) : v) } },
        yAxis: { type: 'category', data: ys },
        visualMap: diverging ? divergingVisualMap(mode, vals, spec.valueFormat) : sequentialVisualMap(mode, vals, spec.valueFormat),
        series: [{ type: 'heatmap', data: rows.map(r => [xs.indexOf(String(r[spec.x])), ys.indexOf(String(r[spec.y])), n(r[spec.value])]), itemStyle: { borderColor: c.surface, borderWidth: 1 } }],
      };
    }
    case 'choropleth': {
      const vals = rows.map(r => n(r[spec.value]) ?? NaN);
      return choroplethOption(mode, rows.map(r => ({ name: String(r[spec.fips]).padStart(5, '0'), value: n(r[spec.value]) })), spec.valueFormat, spec.diverging ? divergingVisualMap(mode, vals, spec.valueFormat) : sequentialVisualMap(mode, vals, spec.valueFormat));
    }
    default:
      return {};
  }
}

export function choroplethOption(mode: Mode, data: Array<{ name: string; value: number | null }>, f: Format, visualMap: Record<string, unknown>, labels?: Map<string, string>) {
  const c = CHROME[mode];
  return {
    tooltip: {
      trigger: 'item',
      formatter: (p: { name: string; value: number }) =>
        `<b>${labels?.get(p.name) ?? p.name}</b><br/>${Number.isFinite(p.value) ? fmt(p.value, f, visualMap.min !== undefined && Number(visualMap.min) < 0) : 'No data'}`,
    },
    visualMap,
    series: [{
      type: 'map', map: 'us-counties', nameProperty: 'fips', roam: true, scaleLimit: { min: 1, max: 12 },
      projection: { project: (p: number[]) => p, unproject: (p: number[]) => p },
      layoutCenter: ['50%', '46%'], layoutSize: '95%', selectedMode: false,
      itemStyle: { areaColor: mode === 'dark' ? '#262626' : '#f2f2f2', borderColor: c.surface, borderWidth: 0.3 },
      emphasis: { label: { show: false }, itemStyle: { borderColor: c.ink, borderWidth: 1 } },
      data,
    }],
  };
}

/** Suggests a ChartSpec from column types (FR-S3). */
export function suggestSpec(sql: string, columns: Array<{ name: string; type: string }>, rows: Row[]): ChartSpec {
  const numeric = columns.filter(c => /Int|Float|Decimal|Double/i.test(c.type)).map(c => c.name);
  const dates = columns.filter(c => /Date|Timestamp/i.test(c.type) || (rows[0] && isDate(rows[0][c.name]))).map(c => c.name);
  const text = columns.filter(c => /Utf8|String/i.test(c.type) && !dates.includes(c.name)).map(c => c.name);
  const guessFormat = (col: string): Format => (/yoy|pct|share|gap|ratio|burden|cagr|change|growth|ann/i.test(col) ? 'pct' : /zori|rent|fmr|income|usd|price/i.test(col) ? 'usd' : 'num');
  const fips = columns.find(c => c.name === 'county_fips');
  const title = 'Query result';
  if (fips && numeric.length && !dates.length && rows.length > 20) return { type: 'choropleth', title, sql, fips: fips.name, value: numeric[0], valueFormat: guessFormat(numeric[0]), diverging: rows.some(r => Number(r[numeric[0]]) < 0) };
  if (dates.length && numeric.length) {
    const series = text.find(t => t !== 'county_fips');
    return { type: 'line', title, sql, x: dates[0], y: numeric.slice(0, series ? 1 : 4), series: series, yFormat: guessFormat(numeric[0]) };
  }
  if (text.length && numeric.length) return { type: 'bar', title, sql, x: text[0], y: numeric[0], horizontal: rows.length > 6, yFormat: guessFormat(numeric[0]) };
  if (numeric.length >= 2) return { type: 'scatter', title, sql, x: numeric[0], y: numeric[1], xFormat: guessFormat(numeric[0]), yFormat: guessFormat(numeric[1]), label: text[0] };
  return { type: 'table', title, sql };
}
