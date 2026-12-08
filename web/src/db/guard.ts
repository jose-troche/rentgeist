import type { AsyncDuckDBConnection } from '@duckdb/duckdb-wasm';

export type GuardResult = { ok: true; sql: string } | { ok: false; reason: string };

const strip = (sql: string) => sql.trim().replace(/;\s*$/, '').trim();
const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;

/**
 * FR-Q6: DuckDB's own parser is the allowlist. json_serialize_sql() only serializes SELECT statements,
 * so anything else (DROP, CREATE, ATTACH, COPY, SET, INSTALL, PRAGMA, ...) is rejected, as are multiple statements.
 */
export async function guardSelect(conn: AsyncDuckDBConnection, sql: string, limit = 1001): Promise<GuardResult> {
  const s = strip(sql);
  if (!s) return { ok: false, reason: 'Empty query' };
  let parsed: { error?: boolean; error_message?: string; statements?: unknown[] };
  try {
    const t = await conn.query(`SELECT json_serialize_sql(${lit(s)}) AS j`);
    parsed = JSON.parse(String(t.toArray()[0].j));
  } catch (e) {
    return { ok: false, reason: String(e) };
  }
  if (parsed.error) {
    const msg = parsed.error_message ?? '';
    return { ok: false, reason: /only SELECT/i.test(msg) || !msg ? 'Only read-only SELECT statements are allowed.' : msg };
  }
  if ((parsed.statements?.length ?? 0) !== 1) return { ok: false, reason: 'Exactly one statement is allowed.' };
  return { ok: true, sql: `SELECT * FROM (${s}) AS q LIMIT ${limit}` };
}

const BLOCKED = /^\s*(drop|create|alter|insert|update|delete|attach|detach|copy|install|load|set|reset|pragma|export|import|call|checkpoint|vacuum|use|begin|commit|rollback)\b/i;

/** SQL Lab guard: any read statement (SELECT, FROM, WITH, SUMMARIZE, DESCRIBE, PIVOT, ...) but nothing that changes the session. */
export function guardLab(sql: string): GuardResult {
  const s = strip(sql);
  if (!s) return { ok: false, reason: 'Empty query' };
  if (BLOCKED.test(s)) return { ok: false, reason: 'The Lab runs read-only statements. DDL, DML and session commands are disabled.' };
  if (/;\s*\S/.test(s.replace(/'[^']*'/g, ''))) return { ok: false, reason: 'Run one statement at a time.' };
  return { ok: true, sql: s };
}
