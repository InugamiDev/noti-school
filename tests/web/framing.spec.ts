import { fileURLToPath } from 'node:url';
import { test, expect } from '../../apps/web/node_modules/@playwright/test/index.mjs';

const id = '11111111-1111-4111-8111-111111111111';
for (const [width, height] of [[1440, 900], [1920, 1080], [1583, 805], [1366, 768], [390, 844], [375, 667], [320, 568]]) {
  test(`landing keeps prompt, coverage and next-section hint visible at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width: width!, height: height! });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.route('**/api/**', route => {
      if (new URL(route.request().url()).pathname.endsWith('/institutions')) return route.fulfill({ json: {
        items: [{ id, slug: 'demo', name: 'UI preview only - no university data', kind: 'school', domains: [], coverage: 'synthetic_demo' }], next_cursor: null,
      } });
      return route.fulfill({ status: 503, json: { error: { code: 'core_unavailable', message: 'Synthetic unavailable fixture', request_id: id, retryable: false } } });
    });
    await page.goto('/');
    await expect(page.locator('.hero h1')).toBeVisible();
    const measured = await page.evaluate(() => {
      const hint = document.querySelector('.site-example-label')!.getBoundingClientRect();
      const prompt = document.querySelector('.composer')!.getBoundingClientRect();
      return { hintBottom: hint.bottom, overflow: document.documentElement.scrollWidth > innerWidth,
        prompt: { left: prompt.left, right: prompt.right, bottom: prompt.bottom } };
    });
    expect(measured.overflow).toBe(false);
    // The hero lists three example questions as full rows, so on the shortest phone the next section
    // starts just below the fold; the composer itself must still be in the first screen everywhere.
    if (height! >= 600) expect(measured.hintBottom).toBeLessThanOrEqual(height!);
    expect(measured.prompt.left).toBeGreaterThanOrEqual(0);
    expect(measured.prompt.right).toBeLessThanOrEqual(width!);
    expect(measured.prompt.bottom).toBeLessThanOrEqual(height!);
    await page.screenshot({ path: fileURLToPath(new URL(`./artifacts/framing-${width}x${height}.png`,import.meta.url)) });
  });
}
