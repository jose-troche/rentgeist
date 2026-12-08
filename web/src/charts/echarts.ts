import * as echarts from 'echarts/core';
import { BarChart, HeatmapChart, LineChart, MapChart, RadarChart, ScatterChart } from 'echarts/charts';
import {
  AriaComponent, DataZoomComponent, GraphicComponent, GridComponent, LegendComponent, MarkLineComponent,
  MarkPointComponent, TooltipComponent, VisualMapComponent,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import { LabelLayout, UniversalTransition } from 'echarts/features';
import { echartsTheme } from './theme';

echarts.use([
  BarChart, HeatmapChart, LineChart, MapChart, RadarChart, ScatterChart,
  AriaComponent, DataZoomComponent, GraphicComponent, GridComponent, LegendComponent, MarkLineComponent, MarkPointComponent,
  TooltipComponent, VisualMapComponent, CanvasRenderer, LabelLayout, UniversalTransition,
]);
echarts.registerTheme('rg-light', echartsTheme('light'));
echarts.registerTheme('rg-dark', echartsTheme('dark'));

let mapPromise: Promise<void> | null = null;
/** Registers U.S. counties (us-atlas, pre-projected Albers USA) as map "us-counties", keyed by 5-char FIPS. */
export function loadCountyMap(): Promise<void> {
  if (!mapPromise) {
    mapPromise = (async () => {
      const [{ feature }, topo] = await Promise.all([
        import('topojson-client'),
        fetch('/geo/counties-albers-10m.json').then(r => r.json() as Promise<any>),
      ]);
      const fc = feature(topo, topo.objects.counties) as unknown as { features: Array<{ id: string; properties: Record<string, unknown> }> };
      for (const f of fc.features) f.properties = { ...f.properties, fips: String(f.id).padStart(5, '0') };
      echarts.registerMap('us-counties', fc as never);
    })();
  }
  return mapPromise;
}

export { echarts };
