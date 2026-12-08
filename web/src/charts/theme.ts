/** Chart tokens (dataviz reference palette; validated light + dark steps). Color follows the entity, never its rank. */
export type Mode = 'light' | 'dark';

export const CATEGORICAL: Record<Mode, string[]> = {
  light: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'],
  dark: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'],
};
/** Sequential (magnitude): one hue, light -> dark. */
export const SEQUENTIAL: Record<Mode, string[]> = {
  light: ['#cce3fd', '#9dc8f7', '#6aabf1', '#338ced', '#2370cd', '#1757ac', '#0e3d7e'],
  dark: ['#0e3d7e', '#1757ac', '#2370cd', '#338ced', '#6aabf1', '#9dc8f7', '#cce3fd'],
};
/** Diverging (polarity): blue (falling) <-> gray midpoint <-> red (rising). Equal steps per arm. */
export const DIVERGING: Record<Mode, string[]> = {
  light: ['#1757ac', '#519ced', '#b6d5f8', '#efefef', '#f6b8b2', '#ec4647', '#a8201f'],
  dark: ['#84b9f3', '#338ced', '#1b4f8f', '#383838', '#8f2a2a', '#eb6263', '#f6b8b2'],
};
export const CHROME: Record<Mode, { surface: string; ink: string; ink2: string; grid: string; axis: string; up: string; down: string }> = {
  light: { surface: '#ffffff', ink: '#191919', ink2: '#666666', grid: '#e7e7e7', axis: '#c2c2c2', up: '#c4302f', down: '#1b64be' },
  dark: { surface: '#191919', ink: '#efefef', ink2: '#9c9c9c', grid: '#303030', axis: '#474747', up: '#eb6263', down: '#6aabf1' },
};

export function echartsTheme(mode: Mode) {
  const c = CHROME[mode];
  const axis = {
    axisLine: { lineStyle: { color: c.axis } },
    axisTick: { show: false },
    axisLabel: { color: c.ink2, fontSize: 11 },
    splitLine: { lineStyle: { color: c.grid, width: 1 } },
    nameTextStyle: { color: c.ink2 },
  };
  return {
    color: CATEGORICAL[mode],
    backgroundColor: 'transparent',
    textStyle: { fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif', color: c.ink },
    legend: { textStyle: { color: c.ink2 }, icon: 'roundRect', itemWidth: 12, itemHeight: 8 },
    tooltip: {
      backgroundColor: c.surface,
      borderColor: c.axis,
      textStyle: { color: c.ink, fontSize: 12 },
      extraCssText: 'box-shadow: 0 4px 16px rgba(0,0,0,.12); border-radius: 8px;',
    },
    categoryAxis: { ...axis, splitLine: { show: false } },
    valueAxis: { ...axis, axisLine: { show: false } },
    timeAxis: { ...axis, splitLine: { show: false } },
    line: { symbol: 'none', lineStyle: { width: 2 }, smooth: false },
    bar: { itemStyle: { borderRadius: [4, 4, 0, 0] } },
  };
}
