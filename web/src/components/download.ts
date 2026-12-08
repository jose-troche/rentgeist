import type { Column } from '../db/query';

export function downloadBlob(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 1000);
}

export const ZILLOW_EXPORT_ROW_CAP = 1000;

/** ZC5: Zillow-derived exports are capped and always carry the citation as a header comment. */
export function toCsv(columns: Column[], rows: Array<Record<string, unknown>>, source: string, zillow: boolean): { csv: string; truncated: boolean } {
  const capped = zillow ? rows.slice(0, ZILLOW_EXPORT_ROW_CAP) : rows;
  const esc = (v: unknown) => {
    if (v === null || v === undefined) return '';
    const s = Array.isArray(v) ? JSON.stringify(v) : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [`# Source: ${source}`, '# Exported from Rentgeist (non-commercial, educational).', columns.map(c => esc(c.name)).join(',')];
  for (const r of capped) lines.push(columns.map(c => esc(r[c.name])).join(','));
  return { csv: lines.join('\n') + '\n', truncated: capped.length < rows.length };
}

/** Renders the chart canvas plus a source line into one PNG (FR-X5). */
export async function chartPng(dataUrl: string, source: string, surface: string, ink: string): Promise<Blob> {
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  const pad = 36;
  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height + pad * 2;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = surface;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0);
  ctx.fillStyle = ink;
  ctx.font = `${22}px system-ui, sans-serif`;
  ctx.fillText(`Source: ${source}`, 16, img.height + pad, canvas.width - 32);
  (window as unknown as { __rgLastExport?: unknown }).__rgLastExport = { source, at: Date.now() };
  return await new Promise(res => canvas.toBlob(b => res(b!), 'image/png'));
}
