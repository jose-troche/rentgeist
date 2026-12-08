/**
 * Bytes-read meter (FR-A6). The DuckDB worker is wrapped in a tiny prelude that reports every HTTP read
 * (XHR or fetch) on a BroadcastChannel, so the UI can show "fetched X of Y" per query.
 */
export interface IoEvent { url: string; method: string; bytes: number; status: number }

export const IO_CHANNEL = 'rentgeist-io';
export const ioLog: IoEvent[] = [];
const listeners = new Set<() => void>();

if (typeof BroadcastChannel !== 'undefined') {
  const bc = new BroadcastChannel(IO_CHANNEL);
  bc.onmessage = e => {
    ioLog.push(e.data as IoEvent);
    if (ioLog.length > 20000) ioLog.splice(0, 10000);
    listeners.forEach(l => l());
  };
}

export function onIo(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function workerPrelude(workerUrl: string): string {
  return `
const __bc = new BroadcastChannel(${JSON.stringify(IO_CHANNEL)});
const __report = (url, method, bytes, status) => { try { __bc.postMessage({ url: String(url), method: String(method), bytes: bytes || 0, status: status || 0 }); } catch (e) {} };
const __X = self.XMLHttpRequest;
if (__X) {
  self.XMLHttpRequest = class extends __X {
    open(m, u, a) { this.__u = u; this.__m = m; this.__a = a !== false; return super.open.apply(this, arguments); }
    send(b) {
      const done = () => {
        let n = 0;
        try { const r = this.response; n = r ? (typeof r === 'string' ? r.length : (r.byteLength || 0)) : 0; } catch (e) {}
        __report(this.__u, this.__m, n, this.status);
      };
      if (this.__a) { this.addEventListener('loadend', done); return super.send(b); }
      try { return super.send(b); } finally { done(); }
    }
  };
}
const __f = self.fetch;
if (__f) {
  self.fetch = async function (input, init) {
    const r = await __f.apply(this, arguments);
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    __report(url, (init && init.method) || 'GET', Number(r.headers.get('content-length')) || 0, r.status);
    return r;
  };
}
importScripts(${JSON.stringify(workerUrl)});
`;
}
