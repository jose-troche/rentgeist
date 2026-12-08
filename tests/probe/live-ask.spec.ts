/**
 * Diagnostic probe against the LIVE site (not part of CI): asks the same question with several Workers AI
 * models and writes one summary line per model to probe-report.txt.
 */
import { test } from '@playwright/test';
import { appendFileSync, writeFileSync } from 'node:fs';

const OUT = 'probe-report.txt';
const QUESTION = process.env.PROBE_QUESTION ?? 'Which of the 50 largest metros have negative real rent growth?';
const MODELS = (process.env.PROBE_MODELS ?? '@cf/zai-org/glm-4.7-flash,@cf/openai/gpt-oss-120b,@cf/zai-org/glm-5.2,@cf/moonshotai/kimi-k2.6').split(',');
const log = (s: string) => appendFileSync(OUT, s.replace(/\n/g, ' ⏎ ') + '\n');

test('probe live Ask across models', async ({ browser }) => {
  test.setTimeout(MODELS.length * 220_000 + 60_000);
  writeFileSync(OUT, '');
  for (const model of MODELS) {
    const page = await (await browser.newContext()).newPage();
    const t0 = Date.now();
    const errors: string[] = [];
    let calls = 0;
    page.on('response', async r => {
      if (!r.url().includes('/api/chat')) return;
      calls++;
      if (r.status() !== 200) errors.push(`${r.status()} ${(await r.text().catch(() => '')).slice(0, 300)}`);
    });
    page.on('pageerror', e => errors.push(`pageerror ${e.message.slice(0, 200)}`));
    await page.goto(`/ask?model=${encodeURIComponent(model)}`);
    await page.getByTestId('engine-status').getByText('ready').waitFor({ timeout: 90_000 });
    await page.getByTestId('ask-input').fill(QUESTION);
    await page.getByTestId('ask-submit').click();
    const turn = page.getByTestId('turn').last();
    let status = 'running';
    for (let i = 0; i < 40 && status === 'running'; i++) {
      await page.waitForTimeout(5000);
      status = (await turn.getAttribute('data-status')) ?? 'running';
    }
    const secs = Math.round((Date.now() - t0) / 1000);
    const chart = (await turn.getByTestId('answer-chart').count()) + (await turn.getByTestId('answer-table').count()) > 0;
    let steps = '';
    if (await turn.getByTestId('steps-toggle').count()) steps = await turn.getByTestId('steps-toggle').innerText();
    const answer = (await turn.getByTestId('answer-text').count()) ? await turn.getByTestId('answer-text').innerText() : '';
    const err = (await turn.getByTestId('answer-error').count()) ? await turn.getByTestId('answer-error').innerText() : '';
    log(`${model} | status=${status} | ${secs}s | model calls=${calls} | ${steps} | chart=${chart} | answer: ${answer.slice(0, 500)} ${err} ${errors.join(' ; ').slice(0, 600)}`);
    await page.context().close();
  }
});
