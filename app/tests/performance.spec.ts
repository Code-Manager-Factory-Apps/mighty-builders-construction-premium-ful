import { expect, test } from '@playwright/test';
import {
  attachSessionMonitor,
  enterSite,
  gotoTitle,
  openMap,
  pressActionDown,
  releaseActionUp,
  setQuality,
} from './drivers';

test.describe('Performance on Low quality', () => {
  test('maintains average FPS >= 45 on Low quality during active 3D gameplay', async ({ page }) => {
    const monitor = attachSessionMonitor(page);

    await gotoTitle(page);
    await setQuality(page, 'low');
    await openMap(page);
    await enterSite(page, 'quarry');

    // Warm up WebGL shaders and initial scene upload.
    await page.waitForTimeout(500);

    // Hold forward while sampling requestAnimationFrame timestamps over ~3 seconds.
    await pressActionDown(page, 'keyboard', 'forward');
    const metrics = await page.evaluate(async () => {
      return await new Promise<{ frames: number; elapsedMs: number; avgFps: number }>((resolve) => {
        const timestamps: number[] = [];
        const start = performance.now();
        const durationMs = 3000;

        function tick(now: number): void {
          timestamps.push(now);
          if (now - start >= durationMs && timestamps.length > 10) {
            const elapsedMs = timestamps[timestamps.length - 1] - timestamps[0];
            const frames = timestamps.length - 1;
            const avgFps = (frames / elapsedMs) * 1000;
            resolve({ frames, elapsedMs, avgFps });
            return;
          }
          requestAnimationFrame(tick);
        }

        requestAnimationFrame(tick);
      });
    });
    await releaseActionUp(page, 'keyboard', 'forward');

    expect(metrics.frames).toBeGreaterThan(60);
    expect(
      metrics.avgFps,
      `Expected Low quality average FPS >= 45, got ${metrics.avgFps.toFixed(2)} (${metrics.frames} frames in ${metrics.elapsedMs.toFixed(0)}ms)`,
    ).toBeGreaterThanOrEqual(45);

    monitor.assertClean();
  });
});
