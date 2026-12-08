import { EChart } from '../charts/EChart';
import { CHROME } from '../charts/theme';
import { useApp } from '../state/app';

interface Props { label: string; value: string; delta?: { text: string; dir: 'up' | 'down' | 'flat' }; note?: string; spark?: number[]; testId?: string }

/** Stat tile (hero number) with an optional sparkline. Direction is shown with an arrow + text, never color alone. */
export function Kpi({ label, value, delta, note, spark, testId }: Props) {
  const { mode } = useApp();
  const c = CHROME[mode];
  return (
    <div className="card p-4 flex flex-col gap-1 min-w-0" data-testid={testId}>
      <span className="text-xs uppercase tracking-wide ink-2">{label}</span>
      <span className="text-2xl font-semibold" data-testid={testId ? `${testId}-value` : undefined}>{value}</span>
      {delta && (
        <span className={`text-sm ${delta.dir === 'up' ? 'up' : delta.dir === 'down' ? 'down' : 'ink-2'}`}>
          {delta.dir === 'up' ? '▲' : delta.dir === 'down' ? '▼' : '■'} {delta.text}
        </span>
      )}
      {note && <span className="text-xs ink-2">{note}</span>}
      {spark && spark.length > 1 && (
        <EChart
          height={40}
          ariaLabel={`${label} trend`}
          option={{
            grid: { left: 0, right: 0, top: 4, bottom: 2 },
            xAxis: { type: 'category', show: false, data: spark.map((_, i) => i) },
            yAxis: { type: 'value', show: false, scale: true },
            tooltip: { show: false },
            series: [{ type: 'line', data: spark, showSymbol: false, lineStyle: { width: 2, color: c.ink2 }, areaStyle: { opacity: 0.06, color: c.ink2 } }],
          }}
        />
      )}
    </div>
  );
}
