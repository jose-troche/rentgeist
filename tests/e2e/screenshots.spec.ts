import { test, expect } from '@playwright/test';
import { gotoReady } from './helpers';

// Full-page captures for visual review (CI pushes them to the ci-artifacts branch). Chromium only.
const PAGES: Array<[string, string, string]> = [
  ['pulse', '/', 'chart-movers'], ['map', '/map', 'chart-map'], ['place', '/place/24031', 'chart-zips'],
  ['compare', '/compare', 'chart-slope'], ['lab', '/lab?q=' + encodeURIComponent("SELECT month, zori FROM rent_county_monthly WHERE county_fips = '24031' ORDER BY month"), 'lab-chart'],
  ['about', '/about', 'sources'],
];

for (const theme of ['light', 'dark']) {
  for (const [name, path, ready] of PAGES) {
    test(`@shots ${name} (${theme})`, async ({ page }, info) => {
      test.skip(info.project.name !== 'chromium');
      await page.setViewportSize({ width: 1360, height: 900 });
      await gotoReady(page, `${path}${path.includes('?') ? '&' : '?'}theme=${theme}`);
      await expect(page.getByTestId(ready)).toBeVisible();
      await page.waitForTimeout(1200);
      await page.screenshot({ path: `test-results/shots/${name}-${theme}.png`, fullPage: true });
    });
  }
}

test('@shots ask answer (light)', async ({ page }, info) => {
  test.skip(info.project.name !== 'chromium');
  await page.setViewportSize({ width: 1360, height: 900 });
  await gotoReady(page, '/ask');
  await page.getByTestId('ask-input').fill('Where are rents rising fastest?');
  await page.getByTestId('ask-submit').click();
  await expect(page.getByTestId('turn').last()).toHaveAttribute('data-status', 'done');
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'test-results/shots/ask-light.png', fullPage: true });
});
