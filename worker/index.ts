import type { Env } from './env';
import { serveObject } from './data';
import { handleChat, handleSession } from './chat';
import { chatProvider, json } from './util';
export { QuotaCounter } from './quota';


export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;
    if (path.startsWith('/data/')) return serveObject(req, env, decodeURIComponent(path.slice('/data/'.length)));
    if (path.startsWith('/engine/')) return serveObject(req, env, 'engine/' + decodeURIComponent(path.slice('/engine/'.length)));
    if (path === '/api/health') return json({ ok: true });
    if (path === '/api/config') {
      return json({
        chatProvider: chatProvider(env),
        turnstileSiteKey: env.TURNSTILE_SECRET ? env.TURNSTILE_SITE_KEY || null : null,
        zillowEnabled: env.ZILLOW_ENABLED === 'true',
      });
    }
    if (path === '/api/session' && req.method === 'POST') return handleSession(req, env);
    if (path === '/api/chat' && req.method === 'POST') return handleChat(req, env);
    if (path.startsWith('/api/')) return json({ error: 'not_found' }, 404);
    return env.ASSETS ? env.ASSETS.fetch(req) : new Response('Not found', { status: 404 });
  },
} satisfies ExportedHandler<Env>;

