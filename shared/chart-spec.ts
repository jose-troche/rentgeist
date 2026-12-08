import { z } from 'zod';

/** Value formats understood by every chart (FR-X3). */
export const Format = z.enum(['usd', 'pct', 'pp', 'num', 'date']);
export type Format = z.infer<typeof Format>;

const col = z.string().min(1).max(64);
const base = {
  title: z.string().min(1).max(120),
  subtitle: z.string().max(240).optional(),
  /** The SELECT that produces the chart's rows. Run in the browser through the SQL guard. */
  sql: z.string().min(1).max(4000),
};

export const ChartSpec = z.discriminatedUnion('type', [
  z.object({ type: z.literal('line'), ...base, x: col, y: z.array(col).min(1).max(6), series: col.optional(), yFormat: Format.default('num') }),
  z.object({ type: z.literal('bar'), ...base, x: col, y: col, horizontal: z.boolean().default(false), yFormat: Format.default('num') }),
  z.object({ type: z.literal('scatter'), ...base, x: col, y: col, size: col.optional(), label: col.optional(), xFormat: Format.default('num'), yFormat: Format.default('num') }),
  z.object({ type: z.literal('heatmap'), ...base, x: col, y: col, value: col, valueFormat: Format.default('pct') }),
  z.object({ type: z.literal('choropleth'), ...base, fips: col, value: col, valueFormat: Format.default('pct'), diverging: z.boolean().default(true) }),
  z.object({ type: z.literal('table'), ...base }),
]);
export type ChartSpec = z.infer<typeof ChartSpec>;
export type ChartType = ChartSpec['type'];
