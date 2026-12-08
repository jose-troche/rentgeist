import type { Env } from './env';

const KEY_RE = /^[\w\-./=]+\.(parquet|json|topojson|wasm|js)$/;
const CONTENT_TYPES: Record<string, string> = {
  parquet: 'application/vnd.apache.parquet',
  json: 'application/json',
  topojson: 'application/json',
  wasm: 'application/wasm',
  js: 'text/javascript',
};

export type ParsedRange = { offset: number; length?: number } | { suffix: number };

/** Parses a single-range `Range: bytes=...` header. Returns null for absent, 'invalid' for unsupported/malformed. */
export function parseRange(header: string | null): ParsedRange | null | 'invalid' {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return 'invalid';
  const [, a, b] = m;
  if (a === '' && b === '') return 'invalid';
  if (a === '') return Number(b) > 0 ? { suffix: Number(b) } : 'invalid';
  const start = Number(a);
  if (b === '') return { offset: start };
  const end = Number(b);
  if (end < start) return 'invalid';
  return { offset: start, length: end - start + 1 };
}

/** Error-free, side-effect-free guard decisions for Zillow-derived objects (REQUIREMENTS §3.4, ZC6/ZC11). */
export function zillowGuard(key: string, req: Request, env: Pick<Env, 'ZILLOW_ENABLED'>): Response | null {
  if (!key.includes('/zillow/')) return null;
  if (env.ZILLOW_ENABLED !== 'true') return new Response('Gone: Zillow data is disabled.', { status: 410 });
  if (req.headers.get('sec-fetch-site') !== 'same-origin') {
    return new Response(
      'Zillow-derived data is only served to the Rentgeist app. For the source data, see Zillow Research (zillow.com/research/data).',
      { status: 403 },
    );
  }
  return null;
}

export async function serveObject(req: Request, env: Env, key: string): Promise<Response> {
  if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });
  if (!KEY_RE.test(key) || key.includes('..') || key.startsWith('/')) return new Response('Bad key', { status: 400 });
  const guard = zillowGuard(key, req, env);
  if (guard) return guard;

  const ext = key.slice(key.lastIndexOf('.') + 1);
  const cache = key.endsWith('manifest.json') ? 'public, max-age=60' : 'public, max-age=31536000, immutable';

  if (req.method === 'HEAD') {
    const head = await env.DATA.head(key);
    if (!head) return new Response(null, { status: 404 });
    return new Response(null, { headers: headersFor(head, ext, cache, head.size) });
  }

  const range = parseRange(req.headers.get('range'));
  if (range === 'invalid') return new Response('Invalid range', { status: 416 });

  let obj: R2ObjectBody | null;
  try {
    obj = await env.DATA.get(key, range ? { range } : undefined);
  } catch {
    // R2 throws for unsatisfiable ranges (e.g. offset past the end).
    const head = await env.DATA.head(key);
    if (!head) return new Response('Not found', { status: 404 });
    return new Response('Range not satisfiable', { status: 416, headers: { 'content-range': `bytes */${head.size}` } });
  }
  if (!obj) return new Response('Not found', { status: 404 });

  if (range) {
    let start: number;
    let len: number;
    if ('suffix' in range) {
      start = Math.max(0, obj.size - range.suffix);
      len = obj.size - start;
    } else {
      if (range.offset >= obj.size) {
        return new Response('Range not satisfiable', { status: 416, headers: { 'content-range': `bytes */${obj.size}` } });
      }
      start = range.offset;
      len = Math.min(range.length ?? obj.size - start, obj.size - start);
    }
    const h = headersFor(obj, ext, cache, len);
    h.set('content-range', `bytes ${start}-${start + len - 1}/${obj.size}`);
    return new Response(obj.body, { status: 206, headers: h });
  }
  return new Response(obj.body, { headers: headersFor(obj, ext, cache, obj.size) });
}

function headersFor(o: R2Object, ext: string, cache: string, length: number): Headers {
  const h = new Headers();
  o.writeHttpMetadata(h);
  if (!h.get('content-type')) h.set('content-type', CONTENT_TYPES[ext] ?? 'application/octet-stream');
  h.set('etag', o.httpEtag);
  h.set('accept-ranges', 'bytes');
  h.set('cache-control', cache);
  h.set('content-length', String(length));
  h.set('x-robots-tag', 'noindex');
  return h;
}
