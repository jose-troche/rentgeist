import { create } from 'zustand';
import { ChartSpec } from '../../../shared/chart-spec';
import { MAX_TOOL_STEPS, TOOL_ROW_LIMIT } from '../../../shared/tools';
import { getEngine } from '../db/engine';
import { guardSelect } from '../db/guard';
import { cleanError, runQuery, touchesZillow, type QueryResult } from '../db/query';
import { readMessageStream, type Block, type Msg } from './sse';

export interface Step { kind: 'sql' | 'describe' | 'chart'; label: string; sql?: string; ok: boolean; detail: string }
export interface Turn {
  question: string;
  steps: Step[];
  answer: string;
  chart: { spec: ChartSpec; result: QueryResult } | null;
  usedZillow: boolean;
  status: 'running' | 'done' | 'error' | 'quota' | 'limit';
  error?: string;
  /** What the agent is doing right now (shown as live progress). */
  phase?: { label: string; since: number };
}

export const MODEL_TIMEOUT_MS = 90_000;

interface ChatState {
  turns: Turn[];
  history: Msg[];
  busy: boolean;
  token: string | null;
  turnstileToken: string | null;
  setTurnstileToken: (t: string | null) => void;
  ask: (q: string, context?: Record<string, unknown>) => Promise<void>;
  reset: () => void;
}

class HttpError extends Error {
  constructor(public status: number, public body: Record<string, unknown>) { super(String(body.error ?? status)); }
}

/** Test hook: ?model=<workers-ai model> (kept for the tab) is passed to the Worker, which only honors an allowlist. */
function modelOverride(): Record<string, string> {
  try {
    const q = new URLSearchParams(location.search).get('model');
    if (q) sessionStorage.setItem('rg-model', q);
    const m = sessionStorage.getItem('rg-model');
    return m ? { 'x-rg-model': m } : {};
  } catch {
    return {};
  }
}

const truncate = (s: string, n = 6000) => (s.length > n ? `${s.slice(0, n)}… (truncated)` : s);

export const useChat = create<ChatState>((set, get) => ({
  turns: [],
  history: [],
  busy: false,
  token: null,
  turnstileToken: null,
  setTurnstileToken: t => set({ turnstileToken: t }),
  reset: () => set({ turns: [], history: [] }),

  ask: async (question, context) => {
    if (get().busy || !question.trim()) return;
    const turn: Turn = { question, steps: [], answer: '', chart: null, usedZillow: false, status: 'running' };
    const update = (patch: Partial<Turn>) => set(s => ({ turns: s.turns.map((t, i) => (i === s.turns.length - 1 ? { ...t, ...patch } : t)) }));
    const addStep = (st: Step) => set(s => ({ turns: s.turns.map((t, i) => (i === s.turns.length - 1 ? { ...t, steps: [...t.steps, st] } : t)) }));
    set(s => ({ turns: [...s.turns, turn], busy: true }));

    // Keep the request under the Worker's limits: drop old turns if the history grows long.
    let msgs: Msg[] = [...get().history.slice(-20), { role: 'user', content: question }];

    const session = async (force = false): Promise<string> => {
      if (get().token && !force) return get().token!;
      const r = await fetch('/api/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ turnstileToken: get().turnstileToken }) });
      if (!r.ok) throw new HttpError(r.status, (await r.json().catch(() => ({}))) as Record<string, unknown>);
      const { token } = (await r.json()) as { token: string };
      set({ token });
      return token;
    };

    const callModel = async (step: number, retry = true): Promise<{ content: Block[]; stop: string }> => {
      const token = await session();
      update({ phase: { label: step === 0 ? 'Waiting for the model' : `Waiting for the model (step ${step + 1})`, since: Date.now() } });
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), MODEL_TIMEOUT_MS);
      try {
        const r = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, ...modelOverride() },
          body: JSON.stringify({ messages: msgs, context }),
          signal: ctrl.signal,
        });
        if (r.status === 401 && retry) { clearTimeout(timer); await session(true); return callModel(step, false); }
        if (!r.ok || !r.body) throw new HttpError(r.status, (await r.json().catch(() => ({}))) as Record<string, unknown>);
        let streamed = '';
        return await readMessageStream(r.body, t => { streamed += t; update({ answer: streamed }); });
      } catch (e) {
        if (ctrl.signal.aborted) throw new Error(`The model did not answer within ${MODEL_TIMEOUT_MS / 1000} seconds. Please try again.`);
        throw e;
      } finally {
        clearTimeout(timer);
      }
    };

    try {
      const { conn } = await getEngine();
      let finished = false;
      for (let step = 0; step < MAX_TOOL_STEPS; step++) {
        const res = await callModel(step);
        msgs = [...msgs, { role: 'assistant', content: res.content }];
        const text = res.content.filter((b): b is Extract<Block, { type: 'text' }> => b.type === 'text').map(b => b.text).join('\n').trim();
        const calls = res.content.filter((b): b is Extract<Block, { type: 'tool_use' }> => b.type === 'tool_use');
        if (!calls.length) {
          update({ answer: text, status: 'done', phase: undefined });
          finished = true;
          break;
        }
        update({ answer: text });
        const results: Block[] = [];
        for (const call of calls) {
          const label = call.name === 'run_sql' ? `Running query: ${String(call.input.purpose ?? 'SQL')}` : call.name === 'render_chart' ? 'Rendering the chart' : `Describing ${String(call.input.name ?? 'table')}`;
          update({ phase: { label, since: Date.now() } });
          const out = await runTool(conn, call.name, call.input, addStep, chart => update({ chart }), z => z && update({ usedZillow: true }));
          results.push({ type: 'tool_result', tool_use_id: call.id, content: truncate(out.content), is_error: out.isError || undefined });
        }
        msgs = [...msgs, { role: 'user', content: results }];
      }
      if (!finished) update({ phase: undefined, status: 'limit', answer: get().turns.at(-1)?.answer || `Stopped after ${MAX_TOOL_STEPS} steps without a final answer.` });
      set({ history: msgs });
    } catch (e) {
      if (e instanceof HttpError && e.status === 429) {
        const reason = e.body.reason === 'session' ? 'You have reached the hourly question limit.' : 'Ask Rentgeist is resting until 00:00 UTC.';
        update({ phase: undefined, status: 'quota', error: `${reason} Everything else keeps working.` });
      } else if (e instanceof HttpError && e.status === 403) {
        update({ phase: undefined, status: 'error', error: 'Please complete the human check, then ask again.' });
      } else {
        update({ phase: undefined, status: 'error', error: e instanceof HttpError ? `The model is unavailable (${e.status}).` : cleanError(e) });
      }
    } finally {
      set({ busy: false });
    }
  },
}));

async function runTool(
  conn: Awaited<ReturnType<typeof getEngine>>['conn'],
  name: string,
  input: Record<string, unknown>,
  addStep: (s: Step) => void,
  setChart: (c: Turn['chart']) => void,
  noteZillow: (z: boolean) => void,
): Promise<{ content: string; isError: boolean }> {
  if (name === 'run_sql') {
    const sql = String(input.sql ?? '');
    const purpose = String(input.purpose ?? 'Query');
    const g = await guardSelect(conn, sql, 1001);
    if (!g.ok) {
      addStep({ kind: 'sql', label: purpose, sql, ok: false, detail: g.reason });
      return { content: JSON.stringify({ error: g.reason }), isError: true };
    }
    try {
      const r = await runQuery(g.sql, { cache: false });
      noteZillow(touchesZillow(sql));
      addStep({ kind: 'sql', label: purpose, sql, ok: true, detail: `${r.rows.length >= 1001 ? '1000+' : r.rows.length} rows` });
      return {
        content: JSON.stringify({ columns: r.columns.map(c => c.name), rows: r.rows.slice(0, TOOL_ROW_LIMIT), row_count: r.rows.length >= 1001 ? '1000+' : r.rows.length, truncated: r.rows.length > TOOL_ROW_LIMIT, elapsed_ms: Math.round(r.elapsedMs) }),
        isError: false,
      };
    } catch (e) {
      const msg = cleanError(e);
      addStep({ kind: 'sql', label: purpose, sql, ok: false, detail: msg });
      return { content: JSON.stringify({ error: msg }), isError: true };
    }
  }
  if (name === 'describe_table') {
    const t = String(input.name ?? '');
    if (!/^[a-z_]+$/.test(t)) return { content: JSON.stringify({ error: 'Unknown table' }), isError: true };
    try {
      const d = await runQuery(`DESCRIBE ${t}`, { cache: true });
      const s = await runQuery(`SUMMARIZE ${t}`, { cache: true });
      addStep({ kind: 'describe', label: `Describe ${t}`, ok: true, detail: `${d.rows.length} columns` });
      return { content: JSON.stringify({ columns: d.rows.map(r => ({ name: r.column_name, type: r.column_type })), summary: s.rows.map(r => ({ column: r.column_name, min: r.min, max: r.max, nulls: r.null_percentage, unique: r.approx_unique })) }), isError: false };
    } catch (e) {
      return { content: JSON.stringify({ error: cleanError(e) }), isError: true };
    }
  }
  if (name === 'render_chart') {
    const parsed = ChartSpec.safeParse(input.spec);
    if (!parsed.success) {
      const detail = parsed.error.issues.slice(0, 4).map(i => `${i.path.join('.')}: ${i.message}`).join('; ');
      addStep({ kind: 'chart', label: 'Chart spec', ok: false, detail });
      return { content: JSON.stringify({ validation_error: detail }), isError: true };
    }
    const spec = parsed.data;
    const g = await guardSelect(conn, spec.sql, 5000);
    if (!g.ok) {
      addStep({ kind: 'chart', label: spec.title, sql: spec.sql, ok: false, detail: g.reason });
      return { content: JSON.stringify({ validation_error: g.reason }), isError: true };
    }
    try {
      const r = await runQuery(g.sql, { cache: false });
      const cols = new Set(r.columns.map(c => c.name));
      const needed = [('x' in spec && spec.x), ...('y' in spec ? [spec.y].flat() : []), ('value' in spec && spec.value), ('fips' in spec && spec.fips)].filter(Boolean) as string[];
      const missing = needed.filter(c => !cols.has(c));
      if (missing.length) {
        addStep({ kind: 'chart', label: spec.title, sql: spec.sql, ok: false, detail: `Missing columns: ${missing.join(', ')}` });
        return { content: JSON.stringify({ validation_error: `The SQL does not return columns: ${missing.join(', ')}. It returns: ${[...cols].join(', ')}` }), isError: true };
      }
      noteZillow(touchesZillow(spec.sql));
      setChart({ spec: { ...spec, sql: spec.sql }, result: r });
      addStep({ kind: 'chart', label: spec.title, sql: spec.sql, ok: true, detail: `${spec.type} chart, ${r.rows.length} rows` });
      return { content: JSON.stringify({ ok: true, rows: r.rows.length }), isError: false };
    } catch (e) {
      const msg = cleanError(e);
      addStep({ kind: 'chart', label: spec.title, sql: spec.sql, ok: false, detail: msg });
      return { content: JSON.stringify({ validation_error: msg }), isError: true };
    }
  }
  return { content: JSON.stringify({ error: `Unknown tool ${name}` }), isError: true };
}
