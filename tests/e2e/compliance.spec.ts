import { test, expect } from '@playwright/test';
import { gotoReady } from './helpers';

const ATTR = 'Data Provided by Zillow Group';
const DISCLAIMER = 'not affiliated with, sponsored by or endorsed by Zillow Group';

test('@core @ZC1 @ZC3 attribution next to Zillow content and the disclaimer on every page', async ({ page }) => {
  test.setTimeout(300_000);
  for (const path of ['/', '/map', '/place/24031', '/compare', '/lab', '/ask', '/about']) {
    await gotoReady(page, path);
    await expect(page.getByTestId('independence'), path).toContainText(DISCLAIMER);
  }
  for (const [path, card] of [['/', 'chart-movers'], ['/map', 'chart-map'], ['/place/24031', 'chart-history'], ['/compare', 'chart-indexed']]) {
    await gotoReady(page, path);
    await expect(page.getByTestId(card).getByTestId('source-line'), path).toContainText(ATTR);
  }
});

test('@ZC2 no Zillow logos or images are shipped', async ({ page }) => {
  await gotoReady(page, '/');
  const srcs = await page.locator('img').evaluateAll(els => els.map(e => (e as HTMLImageElement).src));
  expect(srcs.filter(s => /zillow/i.test(s))).toEqual([]);
});

test('@ZC6 Zillow-derived files are refused to cross-site requests', async ({ request }) => {
  const manifest = await (await request.get('/data/manifest.json')).json();
  const key = manifest.tables.rent_county_monthly[0];
  const cross = await request.get(`/data/${key}`, { headers: { 'sec-fetch-site': 'cross-site' } });
  expect(cross.status()).toBe(403);
  const same = await request.get(`/data/${key}`, { headers: { 'sec-fetch-site': 'same-origin' } });
  expect(same.status()).toBe(200);
  const pub = await request.get(`/data/${manifest.tables.dim_county[0]}`, { headers: { 'sec-fetch-site': 'cross-site' } });
  expect(pub.status()).toBe(200);
});

test('@FR-X5 a downloaded PNG embeds the source line', async ({ page }) => {
  await gotoReady(page, '/');
  const card = page.getByTestId('chart-movers');
  await expect(card.locator('canvas').first()).toBeVisible();
  await card.getByTestId('chart-menu').click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: 'Download PNG' }).click()]);
  expect(download.suggestedFilename()).toMatch(/\.png$/);
  const last = await page.evaluate(() => (window as unknown as { __rgLastExport?: { source: string } }).__rgLastExport?.source);
  expect(last).toContain(ATTR);
});

test('@ZC11 with Zillow turned off every page still works on ACS data', async ({ page }) => {
  test.setTimeout(240_000);
  await gotoReady(page, '/?zillow=off');
  await expect(page.getByTestId('kpi-rent-value')).toHaveText(/\$\d/);
  await expect(page.getByText(ATTR)).toHaveCount(0);
  for (const [path, card] of [['/map', 'chart-map'], ['/place/24031', 'chart-history'], ['/compare', 'chart-indexed']]) {
    await gotoReady(page, path);
    await expect(page.getByTestId(card).locator('canvas').first(), path).toBeVisible();
    await expect(page.getByText(ATTR), path).toHaveCount(0);
  }
});
