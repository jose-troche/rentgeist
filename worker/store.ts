import { CHUNK_SIZE, chunkKey, chunkObject, metaKey, type BlobMeta } from '../shared/blobs';

const isMutable = (key: string) => key === 'manifest.json';
const metaCache = new Map<string, { meta: BlobMeta | null; at: number }>();

/** Object metadata (size, chunk count). Immutable snapshot objects are cached for the isolate's lifetime. */
export async function getMeta(kv: KVNamespace, key: string): Promise<BlobMeta | null> {
  const hit = metaCache.get(key);
  if (hit && (!isMutable(key) || Date.now() - hit.at < 30_000) && hit.meta) return hit.meta;
  const opts: KVNamespaceGetOptions<'json'> = { type: 'json', cacheTtl: isMutable(key) ? 60 : 86_400 };
  const meta = await kv.get<BlobMeta>(metaKey(key), opts);
  metaCache.set(key, { meta, at: Date.now() });
  return meta;
}

/**
 * Streams bytes [start, end] (inclusive) by reading only the chunks that overlap the range.
 * Chunks are enqueued as views, never concatenated, so CPU stays near zero even for the 36 MB engine.
 */
export function rangeStream(kv: KVNamespace, key: string, meta: BlobMeta, start: number, end: number): ReadableStream<Uint8Array> {
  let i = Math.floor(start / CHUNK_SIZE);
  const last = Math.floor(end / CHUNK_SIZE);
  const ttl = isMutable(key) ? 60 : 86_400;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (i > last || i >= meta.chunks) {
        controller.close();
        return;
      }
      const buf = await kv.get(chunkKey(key, i), { type: 'arrayBuffer', cacheTtl: ttl });
      if (!buf) {
        controller.error(new Error(`missing chunk ${i} of ${key}`));
        return;
      }
      const base = i * CHUNK_SIZE;
      const from = Math.max(0, start - base);
      const to = Math.min(buf.byteLength, end - base + 1);
      controller.enqueue(new Uint8Array(buf, from, to - from));
      i++;
    },
  });
}

export async function readText(kv: KVNamespace, key: string): Promise<string | null> {
  const meta = await getMeta(kv, key);
  if (!meta) return null;
  return new Response(rangeStream(kv, key, meta, 0, meta.size - 1)).text();
}

/** Writes an object in the chunked layout (tests and small server-side writes). */
export async function putObject(kv: KVNamespace, key: string, data: Uint8Array | string, chunkSize = CHUNK_SIZE): Promise<void> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  const { meta, chunks } = chunkObject(key, bytes, chunkSize);
  for (const c of chunks) await kv.put(c.key, c.bytes);
  await kv.put(metaKey(key), JSON.stringify(meta));
  metaCache.delete(key);
}
