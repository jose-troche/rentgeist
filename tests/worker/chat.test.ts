import { env as rawEnv, SELF, runInDurableObject } from 'cloudflare:test';
import type { Env } from '../../worker/env';
import { describe, it, expect } from 'vitest';
import { issueSession, verifySession } from '../../worker/session';
import { validateChatBody } from '../../worker/chat';
import type { QuotaCounter } from '../../worker/quota';

const env = rawEnv as unknown as Env;

async function token(): Promise<string> {
  const r = await SELF.fetch('https://x/api/session', { method: 'POST', body: '{}' });
  expect(r.status).toBe(200);
  return ((await r.json()) as { token: string }).token;
}

function chat(tok: string | null, body: unknown, headers: Record<string, string> = {}) {
  return SELF.fetch('https://x/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(tok ? { authorization: `Bearer ${tok}` } : {}), ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

describe('sessions @FR-Q7', () => {
  it('issues and verifies HMAC session tokens; rejects tampering and expiry', async () => {
    const s = await issueSession(env, 60);
    expect(await verifySession(env, s.token)).toEqual({ sid: s.sid });
    expect(await verifySession(env, s.token.slice(0, -2) + 'xx')).toBeNull();
    expect(await verifySession(env, s.token, Date.now() + 120_000)).toBeNull();
    expect(await verifySession(env, null)).toBeNull();
  });
  it('/api/config reports provider and zillow flag', async () => {
    const r = await SELF.fetch('https://x/api/config');
    expect(await r.json()).toEqual({ chatProvider: 'mock', turnstileSiteKey: null, zillowEnabled: true });
  });
});

describe('/api/chat @FR-Q2', () => {
  it('requires a session', async () => {
    expect((await chat(null, { messages: [{ role: 'user', content: 'hi' }] })).status).toBe(401);
  });
  it('validates body size and shape', async () => {
    expect(validateChatBody('x'.repeat(70_000))).toEqual({ error: 'too_large' });
    expect(validateChatBody('{"messages":[]}')).toEqual({ error: 'bad_messages' });
    expect(validateChatBody('{"messages":[{"role":"system","content":"x"}]}')).toEqual({ error: 'bad_messages' });
    const t = await token();
    expect((await chat(t, 'not json')).status).toBe(400);
  });
  it('streams scripted SSE from the mock provider', async () => {
    const t = await token();
    const r = await chat(t, { messages: [{ role: 'user', content: 'Where are rents rising?' }] });
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('text/event-stream');
    const text = await r.text();
    expect(text).toContain('event: message_start');
    expect(text).toContain('"name":"run_sql"');
    expect(text).toContain('"stop_reason":"tool_use"');
  });
  it('enforces the per-session hourly cap', async () => {
    const t = await token();
    const body = { messages: [{ role: 'user', content: 'q' }] };
    for (let i = 0; i < 3; i++) expect((await chat(t, body)).status).toBe(200);
    const r = await chat(t, body);
    expect(r.status).toBe(429);
    expect(await r.json()).toMatchObject({ error: 'quota', reason: 'session' });
  });
});

describe('QuotaCounter @FR-Q7', () => {
  it('enforces the global daily budget and resets at 00:00 UTC', async () => {
    const stub = env.QUOTA.get(env.QUOTA.idFromName('daily-test'));
    await runInDurableObject(stub, async (q: QuotaCounter) => {
      const day1 = Date.UTC(2026, 11, 7, 23, 0, 0);
      for (let i = 0; i < 5; i++) expect((await q.consume(`s${i}`, day1)).ok).toBe(true);
      const blocked = await q.consume('s9', day1);
      expect(blocked).toMatchObject({ ok: false, reason: 'daily', resetsAt: '2026-12-08T00:00:00.000Z' });
      const day2 = Date.UTC(2026, 11, 8, 0, 0, 1);
      expect((await q.consume('s9', day2)).ok).toBe(true);
    });
  });
});

describe('Workers AI output normalization', () => {
  it('reads OpenAI-style tool calls', async () => {
    const { toBlocks } = await import('../../worker/chat');
    const b = toBlocks({ choices: [{ message: { content: null, tool_calls: [{ id: 'c1', function: { name: 'run_sql', arguments: '{"sql":"SELECT 1","purpose":"p"}' } }] } }] });
    expect(b).toEqual([{ type: 'tool_use', id: 'c1', name: 'run_sql', input: { sql: 'SELECT 1', purpose: 'p' } }]);
  });
  it('reads legacy {response, tool_calls}', async () => {
    const { toBlocks } = await import('../../worker/chat');
    const b = toBlocks({ response: 'ok', tool_calls: [{ name: 'describe_table', arguments: { name: 'dim_county' } }] });
    expect(b[0]).toEqual({ type: 'text', text: 'ok' });
    expect(b[1]).toMatchObject({ type: 'tool_use', name: 'describe_table', input: { name: 'dim_county' } });
  });
  it('turns SQL written in a ```sql block into a run_sql call', async () => {
    const { toBlocks } = await import('../../worker/chat');
    const b = toBlocks({ response: 'First, the metros.\n\n```sql\nSELECT 1\n```\n\nThen:\n```sql\nSELECT 2 AS x\n```' });
    expect(b.at(-1)).toMatchObject({ type: 'tool_use', name: 'run_sql', input: { sql: 'SELECT 2 AS x' } });
  });
  it('plain text stays a final answer', async () => {
    const { toBlocks } = await import('../../worker/chat');
    expect(toBlocks({ response: 'Done.' })).toEqual([{ type: 'text', text: 'Done.' }]);
  });
});
