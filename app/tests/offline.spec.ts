import { expect, test } from '@playwright/test';
import {
  ALL_SITES,
  attachSessionMonitor,
  backToMap,
  enterSite,
  gotoTitle,
  holdAction,
  openMap,
} from './drivers';

test.describe('Offline execution and zero external network requests', () => {
  test('makes zero external network requests across all routes and assets', async ({ page }) => {
    const monitor = attachSessionMonitor(page);
    const externalUrls: string[] = [];

    await page.route('**/*', async (route) => {
      const url = route.request().url();
      if (url.startsWith('data:') || url.startsWith('blob:')) {
        await route.continue();
        return;
      }
      const parsed = new URL(url);
      if (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') {
        externalUrls.push(url);
        await route.abort('blockedbyclient');
        return;
      }
      await route.continue();
    });

    await gotoTitle(page);
    await openMap(page);

    for (const siteId of ALL_SITES) {
      await enterSite(page, siteId);
      await holdAction(page, 'keyboard', 'forward', 250);
      await backToMap(page);
    }

    expect(externalUrls, `Blocked external requests: ${externalUrls.join(', ')}`).toEqual([]);
    monitor.assertClean();
  });

  test('continues operating when browser context goes offline after local bundle load', async ({ context, page }) => {
    const monitor = attachSessionMonitor(page);

    await gotoTitle(page);
    await openMap(page);

    await context.setOffline(true);
    await enterSite(page, 'road');
    await holdAction(page, 'keyboard', 'forward', 500);
    await backToMap(page);
    await context.setOffline(false);

    monitor.assertClean();
  });
});
