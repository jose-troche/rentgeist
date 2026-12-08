/** Tool definitions sent to the LLM (Anthropic format). Tools execute in the browser (FR-Q2/Q3). */
export const TOOLS = [
  {
    name: 'run_sql',
    description:
      'Run one read-only DuckDB SELECT against the Rentgeist tables in the user\'s browser. Returns up to 50 rows, the total row count, and any DuckDB error verbatim so you can fix the query. Use DuckDB SQL (ASOF JOIN, QUALIFY, GROUP BY ALL, PIVOT, arg_max, etc.).',
    input_schema: {
      type: 'object',
      properties: {
        sql: { type: 'string', description: 'A single SELECT/WITH statement.' },
        purpose: { type: 'string', description: 'One short sentence: what this query checks.' },
      },
      required: ['sql', 'purpose'],
    },
  },
  {
    name: 'describe_table',
    description: 'Return the columns, types and a SUMMARIZE digest of one table.',
    input_schema: {
      type: 'object',
      properties: { name: { type: 'string' } },
      required: ['name'],
    },
  },
  {
    name: 'render_chart',
    description:
      'Render the final chart for the user. The spec includes the SQL that produces the chart rows; the browser runs it. Types: line {x, y[], series?, yFormat}, bar {x, y, horizontal?, yFormat}, scatter {x, y, size?, label?, xFormat, yFormat}, heatmap {x, y, value, valueFormat}, choropleth {fips, value, valueFormat, diverging} (county maps; fips = 5-char county_fips), table {}. Formats: usd, pct (fractions like 0.043 shown as 4.3%), pp, num, date.',
    input_schema: {
      type: 'object',
      properties: {
        spec: {
          type: 'object',
          description: 'ChartSpec: {type, title, subtitle?, sql, ...type-specific fields}',
        },
      },
      required: ['spec'],
    },
  },
] as const;

export const MAX_TOOL_STEPS = 8;
export const TOOL_ROW_LIMIT = 50;
