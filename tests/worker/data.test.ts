import { env as rawEnv, SELF } from 'cloudflare:test';
import type { Env } from '../../worker/env';
import { describe, it, expect, beforeAll } from 'vitest';
import { parseRange } from '../../worker/data';

const env = rawEnv as unknown as Env;

const BODY = new Uint8Array(1000).map((_, i) => i % 256);

beforeAll(async () => {
  await env.DATA.put('snapshots/t/dim_county.parquet', BODY);
  await env.DATA.put('snapshots/t/zillow/rent_county_monthly.parquet', BODY);
  await env.DATA.put('manifest.json', JSON.stringify({ snapshot: 't' }));
  await env.DATA.put('engine/1.0/duckdb-eh.wasm', BODY);
});

describe('parseRange', () => {
  it('parses closed, open and suffix ranges', () => {
    expect(parseRange(null)).toBeNull();
    expect(parseRange('bytes=0-9')).toEqual({ offset: 0, length: 10 });
    expect(parseRange('bytes=990-')).toEqual({ offset: 990 });
    expect(parseRange('bytes=-8')).toEqual({ suffix: 8 });
    expect(parseRange('bytes=9-1')).toBe('invalid');
    expect(parseRange('bytes=0-1,5-6')).toBe('invalid');
    expect(parseRange('items=0-1')).toBe('invalid');
  });
});

describe('/data/* range proxy @FR-A3', () => {
  it('HEAD returns size without body', async () => {
    const r = await SELF.fetch('https://x/data/snapshots/t/dim_county.parquet', { method: 'HEAD' });
    expect(r.status).toBe(200);
    expect(r.headers.get('content-length')).toBe('1000');
    expect(r.headers.get('accept-ranges')).toBe('bytes');
  });
  it('GET returns full object with immutable caching', async () => {
    const r = await SELF.fetch('https://x/data/snapshots/t/dim_county.parquet');
    expect(r.status).toBe(200);
    expect((await r.arrayBuffer()).byteLength).toBe(1000);
    expect(r.headers.get('cache-control')).toContain('immutable');
    expect(r.headers.get('x-robots-tag')).toBe('noindex');
  });
  it('serves 206 partial content for byte ranges', async () => {
    const r = await SELF.fetch('https://x/data/snapshots/t/dim_county.parquet', { headers: { range: 'bytes=10-19' } });
    expect(r.status).toBe(206);
    expect(r.headers.get('content-range')).toBe('bytes 10-19/1000');
    const b = new Uint8Array(await r.arrayBuffer());
    expect([...b]).toEqual([...BODY.slice(10, 20)]);
  });
  it('serves suffix ranges (Parquet footer reads)', async () => {
    const r = await SELF.fetch('https://x/data/snapshots/t/dim_county.parquet', { headers: { range: 'bytes=-8' } });
    expect(r.status).toBe(206);
    expect(r.headers.get('content-range')).toBe('bytes 992-999/1000');
    expect((await r.arrayBuffer()).byteLength).toBe(8);
  });
  it('clamps open ranges and rejects unsatisfiable ones', async () => {
    const r = await SELF.fetch('https://x/data/snapshots/t/dim_county.parquet', { headers: { range: 'bytes=995-2000' } });
    expect(r.status).toBe(206);
    expect(r.headers.get('content-range')).toBe('bytes 995-999/1000');
    await r.arrayBuffer();
    const bad = await SELF.fetch('https://x/data/snapshots/t/dim_county.parquet', { headers: { range: 'bytes=5000-' } });
    expect(bad.status).toBe(416);
  });
  it('manifest has short cache', async () => {
    const r = await SELF.fetch('https://x/data/manifest.json');
    expect(r.headers.get('cache-control')).toBe('public, max-age=60');
    await r.text();
  });
  it('404s missing objects and rejects traversal / bad keys', async () => {
    expect((await SELF.fetch('https://x/data/snapshots/t/missing.parquet')).status).toBe(404);
    expect((await SELF.fetch('https://x/data/../secret.parquet')).status).not.toBe(200);
    expect((await SELF.fetch('https://x/data/snapshots/t/evil.exe')).status).toBe(400);
    const post = await SELF.fetch('https://x/data/snapshots/t/dim_county.parquet', { method: 'POST', body: 'x' });
    expect(post.status).toBe(405);
  });
  it('serves engine files with wasm content type', async () => {
    const r = await SELF.fetch('https://x/engine/1.0/duckdb-eh.wasm');
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('application/wasm');
    await r.arrayBuffer();
  });
});

describe('Zillow guard @ZC6 @ZC11', () => {
  const url = 'https://x/data/snapshots/t/zillow/rent_county_monthly.parquet';
  it('serves Zillow-derived files to same-origin requests', async () => {
    const r = await SELF.fetch(url, { headers: { 'sec-fetch-site': 'same-origin', range: 'bytes=0-3' } });
    expect(r.status).toBe(206);
    await r.arrayBuffer();
  });
  it('refuses cross-site and header-less requests', async () => {
    const cross = await SELF.fetch(url, { headers: { 'sec-fetch-site': 'cross-site' } });
    expect(cross.status).toBe(403);
    expect(await cross.text()).toContain('Zillow Research');
    expect((await SELF.fetch(url)).status).toBe(403);
  });
  it('public-domain files are not restricted', async () => {
    const r = await SELF.fetch('https://x/data/snapshots/t/dim_county.parquet', { headers: { 'sec-fetch-site': 'cross-site' } });
    expect(r.status).toBe(200);
    await r.arrayBuffer();
  });
});

describe('Zillow kill switch @ZC11', () => {
  it('returns 410 for Zillow-derived objects when disabled', async () => {
    const { serveObject } = await import('../../worker/data');
    const r = await serveObject(
      new Request('https://x/data/snapshots/t/zillow/rent_county_monthly.parquet', { headers: { 'sec-fetch-site': 'same-origin' } }),
      { ...env, ZILLOW_ENABLED: 'false' },
      'snapshots/t/zillow/rent_county_monthly.parquet',
    );
    expect(r.status).toBe(410);
  });
});
