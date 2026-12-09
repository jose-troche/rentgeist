/** Captures images and facts from the LIVE site for docs/linkedin (manual workflow). */
import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';

test('capture heatmap and facts', async ({ page, request }) => {
  test.setTimeout(240_000);
  mkdirSync('capture', { recursive: true });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/?theme=light&test=1');
  await expect(page.getByTestId('engine-status')).toHaveAttribute('data-state', 'ready', { timeout: 90_000 });
  const heat = page.getByTestId('chart-heat');
  await expect(heat.locator('canvas').first()).toBeVisible();
  await page.waitForTimeout(2500);
  await heat.screenshot({ path: 'capture/rent-heatmap.png' });
  await page.getByTestId('kpis').screenshot({ path: 'capture/kpis.png' });
  const manifest = await (await request.get('/data/manifest.json')).json();
  const catalog = await (await request.get(`/data/${manifest.files.catalog}`)).json();
  const facts = {
    snapshot: manifest.snapshot,
    createdAt: manifest.createdAt,
    engine: manifest.engine,
    totalBytes: Object.values(manifest.sizes as Record<string, number>).reduce((a, b) => a + b, 0),
    files: Object.keys(manifest.sizes).length,
    tables: catalog.tables.map((t: { name: string; rowCount: number; source: string }) => ({ name: t.name, rows: t.rowCount, source: t.source })),
    kpiText: await page.getByTestId('kpis').innerText(),
    header: await page.locator('main header').first().innerText(),
    heatSubtitle: await heat.locator('p').first().innerText(),
  };
  writeFileSync('capture/facts.json', JSON.stringify(facts, null, 1));
});
