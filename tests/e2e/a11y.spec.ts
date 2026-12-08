import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { gotoReady } from './helpers';

for (const theme of ['light', 'dark']) {
  for (const path of ['/', '/map', '/place/24031', '/compare', '/lab', '/ask', '/about']) {
    test(`@NFR-8 no serious or critical axe violations on ${path} (${theme})`, async ({ page }) => {
      await gotoReady(page, `${path}${path.includes('?') ? '&' : '?'}theme=${theme}`);
      await page.waitForTimeout(500);
      const results = await new AxeBuilder({ page }).disableRules(['region']).analyze();
      const bad = results.violations.filter(v => v.impact === 'serious' || v.impact === 'critical');
      expect(bad.map(v => `${v.id}: ${v.nodes.slice(0, 3).map(n => n.target.join(' ')).join(' | ')}`)).toEqual([]);
    });
  }
}
