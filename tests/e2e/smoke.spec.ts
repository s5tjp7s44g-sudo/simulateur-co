import { expect, test } from '@playwright/test';

test('la page charge le cas et affiche la scène sans erreur', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/');
  await expect(page.locator('h1')).toContainText('38');
  await page.waitForFunction(
    () => (window as unknown as { simDebug?: { ready: boolean } }).simDebug?.ready === true,
    null,
    { timeout: 60_000 },
  );
  const dbg = await page.evaluate(
    () => (window as unknown as { simDebug: { meshes: number; triangles: number } }).simDebug,
  );
  expect(dbg.meshes).toBeGreaterThan(50);
  expect(dbg.triangles).toBeGreaterThan(10_000);
  await expect(page.locator('#viewport')).toBeVisible();
  expect(errors).toEqual([]);
});

test('la caméra reste dans le cône d’accès après navigation', async ({ page, isMobile }) => {
  await page.goto('/');
  await page.waitForFunction(
    () => (window as unknown as { simDebug?: { ready: boolean } }).simDebug?.ready === true,
  );
  if (!isMobile) {
    const box = (await page.locator('#viewport').boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(box.x + box.width / 2 + 900, box.y + box.height / 2 + 600, { steps: 20 });
    await page.mouse.up({ button: 'right' });
    await page.mouse.wheel(0, 3000);
  }
  const ok = await page.evaluate(() => {
    const cam = (
      window as unknown as {
        simDebug: {
          camera: {
            dir: number[];
            limits: { accessAxis: number[]; accessConeRad: number };
            distance: number;
          };
        };
      }
    ).simDebug.camera;
    const a = cam.limits.accessAxis;
    const d = cam.dir;
    const ang = Math.acos(a[0]! * d[0]! + a[1]! * d[1]! + a[2]! * d[2]!);
    return ang <= cam.limits.accessConeRad + 1e-6;
  });
  expect(ok).toBe(true);
});
