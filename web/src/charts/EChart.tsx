import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { echarts } from './echarts';
import { useApp } from '../state/app';

export interface EChartHandle { instance: () => ReturnType<typeof echarts.init> | null }

interface Props {
  option: Record<string, unknown>;
  height?: number | string;
  ariaLabel: string;
  onClick?: (p: { name?: string; data?: unknown; seriesName?: string }) => void;
  testId?: string;
}

/** Thin ECharts wrapper: theme follows the app mode, resizes with its container, animation off in test mode. */
export const EChart = forwardRef<EChartHandle, Props>(function EChart({ option, height = 320, ariaLabel, onClick, testId }, ref) {
  const el = useRef<HTMLDivElement>(null);
  const chart = useRef<ReturnType<typeof echarts.init> | null>(null);
  const { mode, testMode } = useApp();
  const clickRef = useRef(onClick);
  clickRef.current = onClick;

  useImperativeHandle(ref, () => ({ instance: () => chart.current }));

  useEffect(() => {
    if (!el.current) return;
    const c = echarts.init(el.current, mode === 'dark' ? 'rg-dark' : 'rg-light', { renderer: 'canvas' });
    chart.current = c;
    c.on('click', p => clickRef.current?.(p as never));
    const ro = new ResizeObserver(() => c.resize());
    ro.observe(el.current);
    return () => {
      ro.disconnect();
      c.dispose();
      chart.current = null;
    };
  }, [mode]);

  useEffect(() => {
    const reduced = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    chart.current?.setOption(
      { animation: !(testMode || reduced), aria: { enabled: true, label: { description: ariaLabel } }, ...option },
      { notMerge: true },
    );
  }, [option, mode, testMode, ariaLabel]);

  return <div ref={el} style={{ width: '100%', height }} role="img" aria-label={ariaLabel} data-testid={testId} data-chart-ready="1" />;
});
