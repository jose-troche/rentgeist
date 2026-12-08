import { getEngine } from './db/engine';
const el = document.getElementById('root')!;
el.textContent = 'booting';
getEngine().then(async e => {
  const out: string[] = ['READY ' + e.version];
  for (const q of [
    "COPY (SELECT 1 AS a) TO 'x.parquet' (FORMAT parquet)",
    "SELECT * FROM 'x.parquet'",
    "SELECT json_serialize_sql('SELECT 1') AS j",
    "SELECT extension_name, loaded, installed FROM duckdb_extensions() WHERE loaded OR installed",
  ]) {
    try { const r = await e.conn.query(q); out.push('OK ' + q.slice(0, 30) + ' ' + JSON.stringify(r.toArray().map(x => x.toJSON()))); }
    catch (err) { out.push('FAIL ' + q.slice(0, 30) + ' ' + String(err).slice(0, 200)); }
  }
  el.textContent = out.join('\n');
}).catch(err => { el.textContent = 'ERR ' + err; });
