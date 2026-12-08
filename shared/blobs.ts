/**
 * Chunked object layout for Workers KV (free plan, no R2). Each file is stored as:
 *   m:<key>        JSON metadata { size, chunks, type, etag }
 *   c:<key>:<i>    raw bytes of chunk i (CHUNK_SIZE bytes, last one shorter)
 * The Worker serves byte ranges by reading only the chunks a range touches.
 */
export const CHUNK_SIZE = 1024 * 1024;

export interface BlobMeta { size: number; chunks: number; type: string; etag: string }

export const metaKey = (key: string) => `m:${key}`;
export const chunkKey = (key: string, i: number) => `c:${key}:${i}`;

export const CONTENT_TYPES: Record<string, string> = {
  parquet: 'application/vnd.apache.parquet',
  json: 'application/json',
  topojson: 'application/json',
  wasm: 'application/wasm',
  js: 'text/javascript',
};
export const contentTypeFor = (key: string) => CONTENT_TYPES[key.slice(key.lastIndexOf('.') + 1)] ?? 'application/octet-stream';

/** FNV-1a over the bytes: a cheap, stable ETag. */
export function etagOf(bytes: Uint8Array): string {
  let h = 2166136261;
  for (let i = 0; i < bytes.length; i += Math.max(1, Math.floor(bytes.length / 65536))) h = Math.imul(h ^ bytes[i], 16777619);
  return `"${(h >>> 0).toString(16)}-${bytes.length.toString(16)}"`;
}

export function chunkObject(key: string, bytes: Uint8Array, chunkSize = CHUNK_SIZE): { meta: BlobMeta; chunks: Array<{ key: string; bytes: Uint8Array }> } {
  const n = Math.max(1, Math.ceil(bytes.length / chunkSize));
  const chunks = Array.from({ length: n }, (_, i) => ({ key: chunkKey(key, i), bytes: bytes.subarray(i * chunkSize, Math.min(bytes.length, (i + 1) * chunkSize)) }));
  return { meta: { size: bytes.length, chunks: n, type: contentTypeFor(key), etag: etagOf(bytes) }, chunks };
}
