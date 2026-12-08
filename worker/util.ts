import type { Env } from './env';

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}

export function chatProvider(env: Env): 'anthropic' | 'workers-ai' | 'mock' {
  const p = env.CHAT_PROVIDER;
  if (p === 'anthropic' || p === 'workers-ai' || p === 'mock') return p;
  return env.ANTHROPIC_API_KEY ? 'anthropic' : 'workers-ai';
}
