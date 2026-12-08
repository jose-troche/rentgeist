import { expect, type Page } from '@playwright/test';

export async function gotoReady(page: Page, path: string): Promise<void> {
  const sep = path.includes('?') ? '&' : '?';
  await page.goto(`${path}${sep}test=1`);
  await expect(page.getByTestId('engine-status')).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
}

/** Collects console errors and page errors, ignoring known-benign noise. */
export function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', m => {
    if (m.type() === 'error' && !/favicon|ResizeObserver|Download the React DevTools/i.test(m.text())) errors.push(m.text());
  });
  page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
  return errors;
}

export async function openInspector(page: Page, cardTestId: string) {
  const card = page.getByTestId(cardTestId);
  await card.getByTestId('chart-menu').click();
  await page.getByRole('menuitem', { name: 'Show SQL' }).click();
  return card.getByTestId('inspector');
}
