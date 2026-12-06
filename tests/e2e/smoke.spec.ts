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

type DrillDebug = { simDebug: { removedMm3: number; errors: { id: string }[] } };

test('fraisage : retire du volume et signale le fraisage sans irrigation', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'Le geste de fraisage est vérifié à la souris sur ordinateur.');
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  await page.waitForFunction(
    () => (window as unknown as { simDebug?: { ready: boolean } }).simDebug?.ready === true,
    null,
    { timeout: 60_000 },
  );
  await page.locator('[data-tool="ball-2.3"]').click();
  // Irrigation is off by default: the dry-drilling rule must fire.
  await expect(page.locator('#btn-irrigation')).toHaveAttribute('aria-pressed', 'false');
  const box = (await page.locator('#viewport').boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  // Keep drilling until the rule fires (simulated time may run slower than wall time on CI).
  for (let i = 0; i < 150; i++) {
    await page.mouse.move(cx + Math.sin(i / 3) * 12, cy + Math.cos(i / 3) * 8);
    await page.waitForTimeout(80);
    const fired = await page.evaluate(() =>
      (window as unknown as DrillDebug).simDebug.errors.some((e) => e.id === 'NO_IRRIGATION'),
    );
    if (fired && i >= 10) break;
  }
  await page.mouse.up();
  await page.waitForFunction(
    () => (window as unknown as DrillDebug).simDebug.removedMm3 > 0,
    null,
    { timeout: 10_000 },
  );
  const ids = await page.evaluate(() =>
    (window as unknown as DrillDebug).simDebug.errors.map((e) => e.id),
  );
  expect(ids).toContain('NO_IRRIGATION');
  await expect(page.locator('#error-list li').first()).toBeVisible();
  expect(errors).toEqual([]);
});

type M2Debug = {
  simDebug: {
    fragments: number;
    fractures: { status: string }[];
    tools: { tiltAngle: number; maxTilt: number };
  };
};

test('M2a : inclinaison limitée par l’instrument, élévateur tourné dans le champ', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'Le geste est vérifié à la souris sur ordinateur.');
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  await page.waitForFunction(
    () => (window as unknown as { simDebug?: { ready: boolean } }).simDebug?.ready === true,
    null,
    { timeout: 60_000 },
  );
  expect(await page.evaluate(() => (window as unknown as M2Debug).simDebug.fragments)).toBe(1);
  await page.locator('[data-tool="elevator-straight"]').click();
  await expect(page.locator('[data-tool="elevator-straight"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const box = (await page.locator('#viewport').boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  // Key A + drag: tilt, clamped to the elevator's limit.
  await page.mouse.move(cx, cy);
  await page.keyboard.down('a');
  await page.mouse.down();
  await page.mouse.move(cx + 300, cy, { steps: 10 });
  await page.mouse.up();
  await page.keyboard.up('a');
  const t = await page.evaluate(() => {
    const s = (window as unknown as M2Debug).simDebug.tools;
    return { a: s.tiltAngle, max: s.maxTilt };
  });
  expect(t.a).toBeGreaterThan(0);
  expect(t.a).toBeLessThanOrEqual(t.max + 1e-9);
  await expect(page.locator('#tilt-value')).not.toHaveText(/: 0°/);
  await page.locator('#btn-straighten').click();
  await expect(page.locator('#tilt-value')).toHaveText(/: 0°/);
  // Elevator turned on the intact crown: no fracture, a message tells why.
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 150, cy, { steps: 10 });
  await page.waitForFunction(
    () => (window as unknown as M2Debug).simDebug.fractures.length > 0,
    null,
    { timeout: 10_000 },
  );
  await page.mouse.up();
  const status = await page.evaluate(
    () => (window as unknown as M2Debug).simDebug.fractures[0]!.status,
  );
  expect(['too-thick', 'no-tooth']).toContain(status);
  expect(await page.evaluate(() => (window as unknown as M2Debug).simDebug.fragments)).toBe(1);
  expect(errors).toEqual([]);
});

type LuxDebug = {
  simDebug: { luxations: { fragments: number }[]; errors: unknown[]; reminders: { id: string }[] };
};

test('M2b : bouton « Luxer » avec le rappel des erreurs possibles, sans erreur', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  await page.waitForFunction(
    () => (window as unknown as { simDebug?: { ready: boolean } }).simDebug?.ready === true,
    null,
    { timeout: 60_000 },
  );
  const btn = page.locator('#btn-luxate');
  await expect(btn).toBeEnabled();
  await btn.click();
  await expect(page.locator('[data-reminder="LUXATION_RISKS"] li')).toHaveCount(4);
  await expect(btn).toBeDisabled();
  const d = await page.evaluate(() => {
    const s = (window as unknown as LuxDebug).simDebug;
    return { lux: s.luxations, errors: s.errors.length, rem: s.reminders.map((r) => r.id) };
  });
  expect(d.lux).toEqual([expect.objectContaining({ fragments: 1 })]);
  expect(d.errors).toBe(0);
  expect(d.rem).toContain('LUXATION_RISKS');
  expect(errors).toEqual([]);
});
