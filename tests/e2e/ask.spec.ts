import { test, expect } from '@playwright/test';
import { gotoReady } from './helpers';

async function ask(page: import('@playwright/test').Page, q: string) {
  await page.getByTestId('ask-input').fill(q);
  await page.getByTestId('ask-submit').click();
}

test('@core @FR-Q2 @FR-Q5 @ZC13 one-shot answer with chart, SQL and Zillow citation', async ({ page }) => {
  await gotoReady(page, '/ask');
  await ask(page, 'Where are rents rising fastest?');
  const turn = page.getByTestId('turn').last();
  await expect(turn).toHaveAttribute('data-status', 'done');
  await expect(turn.getByTestId('answer-chart').locator('canvas').first()).toBeVisible();
  await expect(turn.getByTestId('answer-text')).toContainText('10 counties');
  await expect(turn.getByTestId('answer-source')).toContainText('Data Provided by Zillow Group');
  await turn.getByTestId('steps-toggle').click();
  await expect(turn.getByTestId('steps')).toContainText('max(month)');
});

test('@FR-Q3 the agent self-corrects after a DuckDB binder error', async ({ page }) => {
  await gotoReady(page, '/ask');
  await ask(page, 'Please fix this rent query');
  const turn = page.getByTestId('turn').last();
  await expect(turn).toHaveAttribute('data-status', 'done');
  await expect(turn.getByTestId('steps-toggle')).toContainText('fixed 1 error');
  await turn.getByTestId('steps-toggle').click();
  await expect(turn.getByTestId('steps')).toContainText('rent');
  await expect(turn.getByTestId('answer-table')).toBeVisible();
});

test('@FR-Q6 the SQL guard rejects DROP', async ({ page }) => {
  await gotoReady(page, '/ask');
  await ask(page, 'drop the rent view');
  const turn = page.getByTestId('turn').last();
  await expect(turn).toHaveAttribute('data-status', 'done');
  await turn.getByTestId('steps-toggle').click();
  await expect(turn.getByTestId('steps')).toContainText('Only read-only SELECT');
  // The view still works afterwards.
  await page.goto('/lab?test=1&q=' + encodeURIComponent('SELECT count(*) AS n FROM rent_county_monthly'));
  await expect(page.getByTestId('lab-results')).toBeVisible();
});

test('@FR-Q7 quota exhaustion shows the resting state', async ({ page }) => {
  await page.route('**/api/chat', r => r.fulfill({ status: 429, contentType: 'application/json', body: JSON.stringify({ error: 'quota', reason: 'daily' }) }));
  await gotoReady(page, '/ask');
  await ask(page, 'anything');
  await expect(page.getByTestId('answer-error')).toContainText('resting until 00:00 UTC');
});

test('@FR-Q2 the agent stops at the step limit', async ({ page }) => {
  await page.setExtraHTTPHeaders({ 'x-mock-script': 'loop' });
  await gotoReady(page, '/ask');
  await ask(page, 'loop forever');
  await expect(page.getByTestId('step-limit')).toBeVisible({ timeout: 60_000 });
});

test('@FR-Q1 the drawer opens from any page', async ({ page }) => {
  await gotoReady(page, '/map');
  await page.getByTestId('ask-fab').click();
  await expect(page.getByRole('dialog', { name: 'Ask Rentgeist' }).getByTestId('ask-panel')).toBeVisible();
});
