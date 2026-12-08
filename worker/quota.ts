import { DurableObject } from 'cloudflare:workers';
import type { Env } from './env';

export interface QuotaVerdict { ok: boolean; reason?: 'daily' | 'session'; resetsAt?: string; remainingToday?: number }

/** Global + per-session LLM call budget (FR-Q7). One instance ("global"); SQLite-backed (free plan). */
export class QuotaCounter extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec(
      `CREATE TABLE IF NOT EXISTS calls (day TEXT NOT NULL, session TEXT NOT NULL, hour TEXT NOT NULL, n INTEGER NOT NULL,
        PRIMARY KEY (day, session, hour))`,
    );
  }

  async consume(session: string, now = Date.now()): Promise<QuotaVerdict> {
    const iso = new Date(now).toISOString();
    const day = iso.slice(0, 10);
    const hour = iso.slice(0, 13);
    const sql = this.ctx.storage.sql;
    sql.exec(`DELETE FROM calls WHERE day < ?`, day);
    const total = Number(sql.exec(`SELECT coalesce(sum(n), 0) AS t FROM calls WHERE day = ?`, day).one().t);
    const mine = Number(
      sql.exec(`SELECT coalesce(sum(n), 0) AS t FROM calls WHERE session = ? AND hour = ?`, session, hour).one().t,
    );
    const daily = Number(this.env.DAILY_LLM_CALL_BUDGET || 300);
    const perHour = Number(this.env.SESSION_CALLS_PER_HOUR || 30);
    const tomorrow = new Date(Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10) + 1)).toISOString();
    if (total >= daily) return { ok: false, reason: 'daily', resetsAt: tomorrow, remainingToday: 0 };
    if (mine >= perHour) return { ok: false, reason: 'session', resetsAt: `${hour}:59:59Z`, remainingToday: daily - total };
    sql.exec(
      `INSERT INTO calls (day, session, hour, n) VALUES (?, ?, ?, 1)
       ON CONFLICT (day, session, hour) DO UPDATE SET n = n + 1`,
      day, session, hour,
    );
    return { ok: true, remainingToday: daily - total - 1 };
  }
}
