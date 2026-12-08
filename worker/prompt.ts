import type { Env } from './env';
import type { Catalog, Manifest } from '../shared/catalog';
import semantic from '../shared/semantic.md?raw';
import { readText } from './store';

let cached: { at: number; text: string } | null = null;

async function catalogText(env: Env): Promise<string> {
  if (cached && Date.now() - cached.at < 10 * 60_000) return cached.text;
  let text = '(catalog unavailable)';
  try {
    const m = await readText(env.DATA, 'manifest.json');
    if (m) {
      const manifest = JSON.parse(m) as Manifest;
      const c = await readText(env.DATA, manifest.files.catalog);
      if (c) {
        const catalog = JSON.parse(c) as Catalog;
        text = catalog.tables
          .map(t => `### ${t.name} (${t.rowCount.toLocaleString('en-US')} rows; source: ${t.source})\n${t.description}\n` +
            t.columns.map(col => `- ${col.name} ${col.type}: ${col.description}`).join('\n'))
          .join('\n\n');
      }
    }
  } catch {
    /* fall through */
  }
  cached = { at: Date.now(), text };
  return text;
}

export async function buildSystemPrompt(env: Env, context: Record<string, unknown> | undefined): Promise<string> {
  const ctx = context ? `\n\n## Current page context\n${JSON.stringify(context).slice(0, 1500)}` : '';
  return `You are Ask Rentgeist, an expert housing-market data analyst. You answer questions about the U.S. rental market by querying DuckDB tables that live in the user's browser.

## How to work
1. Plan briefly, then act: call the run_sql tool to run SQL. Never paste SQL into your reply for the user to run; the user cannot run it. Results are capped at 50 rows. If DuckDB returns an error, read it and fix your SQL.
2. Finish with exactly one render_chart call whose spec.sql produces the chart rows, unless a chart makes no sense.
3. Then answer in 2–4 sentences with the key numbers. Every number must come from a query result. Mention partial coverage when relevant.
4. When you use Zillow-derived tables (source: zillow), end with: "Data Provided by Zillow Group."
5. Only SELECT statements are allowed. Never claim the data shows something you did not query. Rentgeist is educational, not financial or real-estate advice.

## Tables
${await catalogText(env)}

${semantic}${ctx}`;
}
