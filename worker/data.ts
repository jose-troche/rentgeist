import type { Env } from './env';
import { getMeta, rangeStream } from './store';
import type { BlobMeta } from '../shared/blobs';

const KEY_RE = /^[\w\-./=]+\.(parquet|json|topojson|wasm|js)$/;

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

  const cache = key.endsWith('manifest.json') ? 'public, max-age=60' : 'public, max-age=31536000, immutable';
  const meta = await getMeta(env.DATA, key);
  if (!meta) return new Response(req.method === 'HEAD' ? null : 'Not found', { status: 404 });

  if (req.method === 'HEAD') return new Response(null, { headers: headersFor(meta, cache, meta.size) });

  const range = parseRange(req.headers.get('range'));
  if (range === 'invalid') return new Response('Invalid range', { status: 416 });

  if (range) {
    let start: number;
    let len: number;
    if ('suffix' in range) {
      start = Math.max(0, meta.size - range.suffix);
      len = meta.size - start;
    } else {
      if (range.offset >= meta.size) {
        return new Response('Range not satisfiable', { status: 416, headers: { 'content-range': `bytes */${meta.size}` } });
      }
      start = range.offset;
      len = Math.min(range.length ?? meta.size - start, meta.size - start);
    }
    const h = headersFor(meta, cache, len);
    h.set('content-range', `bytes ${start}-${start + len - 1}/${meta.size}`);
    return new Response(rangeStream(env.DATA, key, meta, start, start + len - 1), { status: 206, headers: h });
  }
  return new Response(rangeStream(env.DATA, key, meta, 0, meta.size - 1), { headers: headersFor(meta, cache, meta.size) });
}

function headersFor(meta: BlobMeta, cache: string, length: number): Headers {
  return new Headers({
    'content-type': meta.type,
    etag: meta.etag,
    'accept-ranges': 'bytes',
    'cache-control': cache,
    'content-length': String(length),
    'x-robots-tag': 'noindex',
  });
}
