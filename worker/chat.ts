import type { Env } from './env';
import { chatProvider, json } from './util';
import { issueSession, verifySession, verifyTurnstile } from './session';
import { buildSystemPrompt } from './prompt';
import { mockReply, toSSE } from './mock';
import { TOOLS } from '../shared/tools';

const MAX_BODY = 64_000;
const MAX_MESSAGES = 40;

type Block =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; tool_use_id: string; content: string; is_error?: boolean };
type Msg = { role: 'user' | 'assistant'; content: string | Block[] };
interface ChatRequest { messages: Msg[]; context?: Record<string, unknown> }

export async function handleSession(req: Request, env: Env): Promise<Response> {
  let body: { turnstileToken?: string } = {};
  try {
    body = await req.json();
  } catch {
    /* empty body allowed */
  }
  const human = await verifyTurnstile(env, body.turnstileToken, req.headers.get('cf-connecting-ip'));
  if (!human) return json({ error: 'turnstile' }, 403);
  const s = await issueSession(env);
  return json({ token: s.token, expiresAt: s.exp });
}

export function validateChatBody(text: string): ChatRequest | { error: string } {
  if (text.length > MAX_BODY) return { error: 'too_large' };
  let data: ChatRequest;
  try {
    data = JSON.parse(text);
  } catch {
    return { error: 'bad_json' };
  }
  if (!Array.isArray(data.messages) || data.messages.length === 0 || data.messages.length > MAX_MESSAGES) return { error: 'bad_messages' };
  for (const m of data.messages) {
    if ((m.role !== 'user' && m.role !== 'assistant') || (typeof m.content !== 'string' && !Array.isArray(m.content))) {
      return { error: 'bad_messages' };
    }
  }
  return data;
}

export async function handleChat(req: Request, env: Env): Promise<Response> {
  const auth = req.headers.get('authorization');
  const session = await verifySession(env, auth?.startsWith('Bearer ') ? auth.slice(7) : null);
  if (!session) return json({ error: 'session' }, 401);

  const text = await req.text();
  const parsed = validateChatBody(text);
  if ('error' in parsed) return json(parsed, parsed.error === 'too_large' ? 413 : 400);

  const quota = env.QUOTA.get(env.QUOTA.idFromName('global'));
  const verdict = await quota.consume(session.sid);
  if (!verdict.ok) return json({ error: 'quota', reason: verdict.reason, resetsAt: verdict.resetsAt }, 429);

  const provider = chatProvider(env);
  if (provider === 'mock') return mockReply(parsed.messages, req.headers.get('x-mock-script'));

  const system = await buildSystemPrompt(env, parsed.context);
  if (provider === 'workers-ai') {
    // Test hook: choose among an allowlist of Workers AI models per request (used by the live probe).
    const requested = req.headers.get('x-rg-model');
    const model = requested && WORKERS_AI_ALLOWLIST.includes(requested) ? requested : env.WORKERS_AI_MODEL;
    return workersAi(env, system, parsed.messages, model);
  }

  const upstream = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': env.ANTHROPIC_API_KEY ?? '',
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model: env.CHAT_MODEL,
      max_tokens: 2048,
      stream: true,
      system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
      tools: TOOLS,
      messages: parsed.messages,
    }),
  });
  if (!upstream.ok) {
    return json({ error: 'upstream', status: upstream.status, detail: (await upstream.text()).slice(0, 500) }, 502);
  }
  // Piped, never parsed: keeps Worker CPU well under the free plan's 10 ms (NFR-5).
  return new Response(upstream.body, {
    headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' },
  });
}

/** Workers AI fallback (free tier). Translates Anthropic-shaped history to OpenAI-style messages and back to SSE. */
export const WORKERS_AI_ALLOWLIST = [
  '@cf/zai-org/glm-4.7-flash',
  '@cf/openai/gpt-oss-120b',
  '@cf/zai-org/glm-5.2',
  '@cf/moonshotai/kimi-k2.6',
  '@cf/nvidia/nemotron-3-120b-a12b',
];

async function workersAi(env: Env, system: string, messages: Msg[], model: string): Promise<Response> {
  const oa: Array<Record<string, unknown>> = [{ role: 'system', content: system }];
  for (const m of messages) {
    if (typeof m.content === 'string') {
      oa.push({ role: m.role, content: m.content });
      continue;
    }
    const texts = m.content.filter((b): b is Extract<Block, { type: 'text' }> => b.type === 'text').map(b => b.text).join('\n');
    const calls = m.content.filter((b): b is Extract<Block, { type: 'tool_use' }> => b.type === 'tool_use');
    const results = m.content.filter((b): b is Extract<Block, { type: 'tool_result' }> => b.type === 'tool_result');
    if (m.role === 'assistant') {
      oa.push({
        role: 'assistant',
        content: texts,
        ...(calls.length ? { tool_calls: calls.map(c => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.input) } })) } : {}),
      });
    } else {
      for (const r of results) oa.push({ role: 'tool', tool_call_id: r.tool_use_id, content: r.content });
      if (texts) oa.push({ role: 'user', content: texts });
    }
  }
  const tools = TOOLS.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input_schema } }));
  try {
    const out = (await env.AI.run(model as Parameters<Ai['run']>[0], { messages: oa, tools, max_tokens: 8192 } as never)) as WorkersAiOutput;
    const blocks = toBlocks(out);
    // Diagnostics as an SSE comment (ignored by clients) when the output could not be understood.
    const unparsed = blocks.length === 1 && blocks[0].type === 'text' && blocks[0].text === NO_ANSWER;
    const debug = unparsed ? `: raw ${JSON.stringify(out).slice(0, 1500).replace(/\n/g, ' ')}\n\n` : '';
    return new Response(debug + toSSE(blocks), { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' } });
  } catch (e) {
    return json({ error: 'upstream', detail: String(e).slice(0, 300) }, 502);
  }
}

type RawCall = { id?: string; name?: string; arguments?: unknown; function?: { name: string; arguments: unknown } };
interface WorkersAiOutput {
  response?: unknown;
  tool_calls?: RawCall[];
  choices?: Array<{ message?: { content?: string | null; tool_calls?: RawCall[] } }>;
}

/**
 * Normalizes both Workers AI output shapes (legacy {response, tool_calls} and OpenAI-style {choices}) into
 * Anthropic-style blocks. Safety net for weaker models: SQL written in a ```sql block instead of a tool call
 * is turned into a run_sql call, so the agent loop keeps going.
 */
export function toBlocks(out: WorkersAiOutput): Parameters<typeof toSSE>[0] {
  const msg = out.choices?.[0]?.message;
  const text = typeof msg?.content === 'string' ? msg.content : typeof out.response === 'string' ? out.response : '';
  const calls = msg?.tool_calls ?? out.tool_calls ?? [];
  const blocks: Parameters<typeof toSSE>[0] = [];
  calls.forEach((c, i) => {
    const name = c.function?.name ?? c.name ?? '';
    const rawArgs = c.function?.arguments ?? c.arguments ?? {};
    const input = typeof rawArgs === 'string' ? safeJson(rawArgs) : rawArgs;
    blocks.push({ type: 'tool_use', id: c.id || `call_${Date.now()}_${i}`, name, input });
  });
  if (!blocks.length) {
    const sqls = [...text.matchAll(/```sql\s*([\s\S]*?)```/gi)].map(m => m[1].trim()).filter(Boolean);
    if (sqls.length) {
      const intro = text.slice(0, text.search(/```sql/i)).trim().split('\n').slice(0, 3).join(' ').slice(0, 300);
      if (intro) blocks.push({ type: 'text', text: intro });
      blocks.push({ type: 'tool_use', id: `call_sql_${Date.now()}`, name: 'run_sql', input: { sql: sqls[sqls.length - 1], purpose: 'Query written by the model' } });
      return blocks;
    }
  }
  if (text) blocks.unshift({ type: 'text', text });
  if (!blocks.length) blocks.push({ type: 'text', text: NO_ANSWER });
  return blocks;
}

const NO_ANSWER = 'Sorry, I could not produce an answer.';

function safeJson(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return {};
  }
}
