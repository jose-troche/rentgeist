/**
 * Diagnostic probe against the LIVE site (not part of CI). Asks one question in /ask and records every
 * /api/chat exchange, the agent's steps and console errors to probe-report.txt.
 */
import { test } from '@playwright/test';
import { appendFileSync, writeFileSync } from 'node:fs';

const OUT = 'probe-report.txt';
const log = (s: string) => appendFileSync(OUT, s.replace(/\n/g, ' ⏎ ') + '\n');

test('probe live Ask', async ({ page }) => {
  test.setTimeout(330_000);
  writeFileSync(OUT, '');
  const t0 = Date.now();
  const at = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`;
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') log(`[${at()}] console.${m.type()}: ${m.text().slice(0, 400)}`); });
  page.on('pageerror', e => log(`[${at()}] pageerror: ${e.message.slice(0, 400)}`));
  page.on('request', r => { if (r.url().includes('/api/chat')) log(`[${at()}] -> /api/chat request body ${r.postData()?.length ?? 0} bytes: ${(r.postData() ?? '').slice(-700)}`); });
  page.on('response', async r => {
    if (!r.url().includes('/api/')) return;
    let body = '';
    try { body = (await r.text()).slice(0, 2500); } catch (e) { body = `(unreadable: ${e})`; }
    log(`[${at()}] <- ${r.url().split('/api/')[1]} ${r.status()}: ${body}`);
  });
  page.on('requestfailed', r => log(`[${at()}] FAILED ${r.url()} ${r.failure()?.errorText}`));

  await page.goto('/ask');
  await page.getByTestId('engine-status').getByText('ready').waitFor({ timeout: 90_000 });
  log(`[${at()}] engine ready`);
  await page.getByTestId('ask-input').fill('Which of the 50 largest metros have negative real rent growth?');
  await page.getByTestId('ask-submit').click();
  const turn = page.getByTestId('turn').last();
  for (let i = 0; i < 60; i++) {
    const status = await turn.getAttribute('data-status');
    if (status && status !== 'running') { log(`[${at()}] final status: ${status}`); break; }
    await page.waitForTimeout(5000);
  }
  const toggle = turn.getByTestId('steps-toggle');
  if (await toggle.count()) { await toggle.click(); log(`steps: ${(await turn.getByTestId('steps').innerText()).slice(0, 3000)}`); }
  log(`answer: ${(await turn.innerText()).slice(0, 2000)}`);
});
// re-run 2026-12-08T18:40:00Z
