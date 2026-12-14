import { expect, test } from '@playwright/test';

type SimPointer = {
  caseInfo: { landmarks: { axis38: { point: [number, number, number] } } };
  pointerForTip: (p: [number, number, number]) => [number, number];
};

/**
 * M3: the gingiva is in place and stops the bur and the elevators until the flap is raised.
 * The tests of the later steps raise it at once (reference incision, elevation, retractor).
 */
const liftFlap = (page: import('@playwright/test').Page) =>
  page.evaluate(() =>
    (window as unknown as { simDebug: { liftFlap: () => void } }).simDebug.liftFlap(),
  );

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

type BurPose = { tip: number[]; axis: number[] };
type BurDebug = {
  simDebug: { pose: BurPose | null; burOverlap: (p: BurPose) => number[] };
};

type DrillDebug = { simDebug: { removedMm3: number; errors: { id: string }[] } };

test('fraisage : retire du volume, sans commande ni erreur d’irrigation', async ({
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
  await liftFlap(page);
  await page.locator('[data-tool="ball-2.3"]').click();
  // No irrigation control any more: irrigation is always on (Binya, 8/12/2026).
  await expect(page.locator('#btn-irrigation')).toHaveCount(0);
  // The pointer holds the handle: aim the bur at the top of the crown of the 38.
  const [cx, cy] = await page.evaluate(() => {
    const d = (window as unknown as { simDebug: SimPointer }).simDebug;
    const c = d.caseInfo.landmarks.axis38.point;
    return d.pointerForTip([c[0] + 1.5, c[1] + 3, c[2]]);
  });
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  // Drill for a few seconds (past the 1 s start delay). The drawn bur never goes through
  // intact matter (it only crosses what it has drilled).
  let maxOverlap = 0;
  for (let i = 0; i < 50; i++) {
    await page.mouse.move(cx + Math.sin(i / 3) * 12, cy + Math.cos(i / 3) * 8);
    await page.waitForTimeout(80);
    maxOverlap = Math.max(
      maxOverlap,
      await page.evaluate(() => {
        const d = (window as unknown as BurDebug).simDebug;
        return d.pose ? (d.burOverlap(d.pose)[0] ?? 0) : 0;
      }),
    );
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
  expect(ids).not.toContain('NO_IRRIGATION');
  expect(maxOverlap).toBe(0);
  expect(errors).toEqual([]);
});

type DelayDebug = {
  simDebug: { removedMm3: number; simTime: number; burPressedAt: number | null };
};

test('fraisage : la fraise ne coupe qu’une seconde après la pose du contre-angle', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'Le geste de fraisage est vérifié à la souris sur ordinateur.');
  await page.goto('/');
  await page.waitForFunction(
    () => (window as unknown as { simDebug?: { ready: boolean } }).simDebug?.ready === true,
    null,
    { timeout: 60_000 },
  );
  await liftFlap(page);
  await page.locator('[data-tool="ball-2.3"]').click();
  const [cx, cy] = await page.evaluate(() => {
    const d = (window as unknown as { simDebug: SimPointer }).simDebug;
    const c = d.caseInfo.landmarks.axis38.point;
    return d.pointerForTip([c[0] + 1.5, c[1] + 3, c[2]]);
  });
  await page.mouse.move(cx, cy);
  await page.waitForTimeout(300);
  await page.mouse.down();
  await page.waitForFunction(
    () => (window as unknown as DelayDebug).simDebug.burPressedAt !== null,
  );
  // Simulated time never runs ahead of the clock: 0.5 s after the press, nothing is cut yet.
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => (window as unknown as DelayDebug).simDebug.removedMm3)).toBe(0);
  await page.waitForFunction(
    () => (window as unknown as DelayDebug).simDebug.removedMm3 > 0,
    null,
    {
      timeout: 15_000,
    },
  );
  const t = await page.evaluate(() => {
    const d = (window as unknown as DelayDebug).simDebug;
    return d.simTime - (d.burPressedAt ?? Infinity);
  });
  await page.mouse.up();
  expect(t).toBeGreaterThanOrEqual(1);
  expect(t).toBeLessThan(1.5);
});

test('le volet des instruments se masque et se réaffiche', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(
    () => (window as unknown as { simDebug?: { ready: boolean } }).simDebug?.ready === true,
    null,
    { timeout: 60_000 },
  );
  const tray = page.locator('nav.tray');
  const btn = page.locator('#btn-tray');
  await expect(tray).toBeVisible();
  await expect(btn).toHaveAttribute('aria-expanded', 'true');
  await btn.click();
  await expect(tray).toBeHidden();
  await expect(btn).toHaveAttribute('aria-expanded', 'false');
  await btn.click();
  await expect(tray).toBeVisible();
  // Keyboard shortcut M, and the instrument shortcuts still work with the tray hidden.
  await page.keyboard.press('m');
  await expect(tray).toBeHidden();
  await page.keyboard.press('2');
  expect(
    await page.evaluate(
      () =>
        (window as unknown as { simDebug: { tools: { toolId: string } } }).simDebug.tools.toolId,
    ),
  ).toBe('ball-2.3');
  await page.keyboard.press('M');
  await expect(tray).toBeVisible();
});

const ready = (page: import('@playwright/test').Page) =>
  page.waitForFunction(
    () => (window as unknown as { simDebug?: { ready: boolean } }).simDebug?.ready === true,
    null,
    { timeout: 60_000 },
  );
/** Touch on an element (pointer id, offset from its centre); returns the release. */
const touch = async (
  page: import('@playwright/test').Page,
  sel: string,
  id: number,
  dx = 0,
  dy = 0,
) => {
  const b = (await page.locator(sel).boundingBox())!;
  const at = { clientX: b.x + b.width / 2 + dx, clientY: b.y + b.height / 2 + dy };
  const init = { pointerId: id, pointerType: 'touch', isPrimary: id === 1, bubbles: true };
  await page.locator(sel).dispatchEvent('pointerdown', { ...init, ...at });
  return async () => page.locator(sel).dispatchEvent('pointerup', { ...init, ...at });
};
/**
 * « Fraiser » is a switch (Binya, 8/12/2026): one tap starts drilling, which goes on after the
 * finger is lifted. Returns the tap that stops it.
 */
const startDrill = async (page: import('@playwright/test').Page) => {
  const tap = async () => (await touch(page, '#joy-action', 1))();
  await tap();
  return tap;
};
/** One finger dragged on the field by (dx, dy) px, in `n` moves `ms` apart. */
const dragField = async (
  page: import('@playwright/test').Page,
  dx: number,
  dy: number,
  n = 10,
  ms = 30,
) => {
  const b = (await page.locator('canvas').first().boundingBox())!;
  const x0 = b.x + b.width * 0.3;
  const y0 = b.y + b.height * 0.3;
  const init = { pointerId: 21, pointerType: 'touch', isPrimary: false, bubbles: true };
  const c = page.locator('canvas').first();
  await c.dispatchEvent('pointerdown', { ...init, clientX: x0, clientY: y0 });
  for (let i = 1; i <= n; i++) {
    await page.waitForTimeout(ms);
    await c.dispatchEvent('pointermove', {
      ...init,
      clientX: x0 + (dx * i) / n,
      clientY: y0 + (dy * i) / n,
    });
  }
  await c.dispatchEvent('pointerup', { ...init, clientX: x0 + dx, clientY: y0 + dy });
};
type P = { tip: number[]; axis: number[] };
type JoyBurDebug = {
  simDebug: {
    pointer: { x: number; y: number; pressed: boolean };
    tools: { tilt: [number, number] };
    pose: P | null;
    burTarget: P | null;
    removedMm3: number;
    reminders: { id: string }[];
    project: (p: number[]) => number[];
  };
};
const burState = (page: import('@playwright/test').Page) =>
  page.evaluate(() => {
    const d = (window as unknown as JoyBurDebug).simDebug;
    return {
      x: d.pointer.x,
      y: d.pointer.y,
      tilt: [...d.tools.tilt],
      pose: d.pose,
      target: d.burTarget,
      removed: d.removedMm3,
      pressed: d.pointer.pressed,
    };
  });
/** Signed distance (mm) from `a` to `b` along the axis of `a` (positive: deeper). */
const deeper = (a: P, b: P) => b.tip.reduce((t, x, k) => t + (x - a.tip[k]!) * a.axis[k]!, 0);

test('joysticks tactiles : un doigt sur le champ déplace la fraise, angulation et fraisage', async ({
  page,
  isMobile,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  await ready(page);
  await liftFlap(page);
  const pad = page.locator('#joypad');
  // On by default on a touch screen; an option on a computer.
  if (!isMobile) await page.locator('#tg-joysticks').check();
  await expect(pad).toBeHidden(); // navigation: no instrument to steer
  await page.locator('[data-tool="ball-2.3"]').click();
  await expect(pad).toBeVisible();
  await expect(page.locator('#joy-action')).toHaveText('Fraiser');
  // No position stick and no depth slider any more (Binya, 8/12/2026).
  await expect(page.locator('#joy-move')).toHaveCount(0);
  await expect(page.locator('#joy-depth')).toHaveCount(0);
  if (isMobile) await expect(page.locator('nav.tray')).toBeHidden();
  await page.waitForFunction(() => (window as unknown as JoyBurDebug).simDebug.pose !== null);
  const a = await burState(page);
  // One finger dragged anywhere on the field moves the instrument the same way, without cutting.
  await dragField(page, 40, 0);
  const b = await burState(page);
  expect(b.x).toBeGreaterThan(a.x + 20);
  expect(Math.abs(b.y - a.y)).toBeLessThan(3);
  expect(b.pressed).toBe(false);
  expect(b.removed).toBe(0);
  const tip0 = await page.evaluate(() => {
    const d = (window as unknown as JoyBurDebug).simDebug;
    return d.project(d.pose!.tip);
  });
  const release = await touch(page, '#joy-aim', 11, 0, -60);
  await page.waitForTimeout(600);
  await release();
  const c = await burState(page);
  expect(c.tilt[1]!).toBeGreaterThan(b.tilt[1]! + 0.1);
  const tip1 = await page.evaluate(() => {
    const d = (window as unknown as JoyBurDebug).simDebug;
    return d.project(d.pose!.tip);
  });
  expect(Math.hypot(tip1[0]! - tip0[0]!, tip1[1]! - tip0[1]!)).toBeLessThan(6);
  await expect(page.locator('#joy-info')).toContainText('°');
  // One tap on « Fraiser »: the bur cuts after its start delay and goes on cutting with the
  // finger lifted; the pad says so while it cuts. A second tap stops it (Binya, 8/12/2026).
  const action = page.locator('#joy-action');
  await expect(page.locator('#joy-cutting')).toBeHidden();
  await expect(action).toHaveAttribute('aria-pressed', 'false');
  const stop = await startDrill(page);
  await expect(action).toHaveAttribute('aria-pressed', 'true');
  await expect(action).toHaveText('Arrêter');
  await expect(page.locator('#joy-cutting')).toBeVisible({ timeout: 5_000 });
  await expect(page.locator('#joy-cutting')).toHaveText('Fraisage');
  await page.waitForTimeout(500);
  await expect(page.locator('#joy-cutting')).toBeVisible();
  expect((await burState(page)).pressed).toBe(true);
  await stop();
  await expect(page.locator('#joy-cutting')).toBeHidden();
  await expect(action).toHaveAttribute('aria-pressed', 'false');
  await expect(action).toHaveText('Fraiser');
  expect((await burState(page)).pressed).toBe(false);
  expect((await burState(page)).removed).toBeGreaterThan(0);
  const ids = await page.evaluate(() =>
    (window as unknown as JoyBurDebug).simDebug.reminders.map((r) => r.id),
  );
  expect(ids).toContain('REST_POINT');
  expect(errors).toEqual([]);
});

test('joysticks : la fraise Zekrya s’enfonce seule et garde sa profondeur en se décalant', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, 'gestures measured on the phone, where Binya tests');
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  await ready(page);
  await liftFlap(page);
  await page.locator('[data-tool="fissure"]').click();
  await expect(page.locator('[data-tool="fissure"]').first()).toContainText('Zekrya');
  await page.waitForFunction(() => (window as unknown as JoyBurDebug).simDebug.pose !== null);
  // A more upright handpiece clears the 37 and lets the bur go deeper.
  const release = await touch(page, '#joy-aim', 3, 0, -60);
  await page.waitForTimeout(500);
  await release();
  const releaseAction = await startDrill(page);
  await page.waitForTimeout(1500); // start delay
  const a0 = await burState(page);
  await page.waitForTimeout(3000); // the bur sinks by itself as it cuts
  const a = await burState(page);
  expect(deeper(a0.pose!, a.pose!)).toBeGreaterThan(1);
  let maxLead = 0;
  const drag = dragField(page, 0, -40, 12, 200);
  for (let i = 0; i < 6; i++) {
    await page.waitForTimeout(400);
    const s = await burState(page);
    const v = s.target!.tip.map((x, k) => x - s.pose!.tip[k]!);
    const along = v.reduce((t, x, k) => t + x * s.pose!.axis[k]!, 0);
    maxLead = Math.max(maxLead, Math.hypot(...v.map((x, k) => x - along * s.pose!.axis[k]!)));
  }
  await drag;
  const b = await burState(page);
  await releaseAction();
  // It went sideways at its depth, cutting with its side...
  const moved = Math.hypot(...b.pose!.tip.map((x, k) => x - a.pose!.tip[k]!));
  expect(moved).toBeGreaterThan(1.5);
  expect(deeper(a.pose!, b.pose!)).toBeGreaterThan(-0.5);
  expect(b.removed - a.removed).toBeGreaterThan(8);
  // ...and the hand never ran ahead of it (it would jump there on release).
  expect(maxLead).toBeLessThan(1);
  expect(errors).toEqual([]);
});

test('joysticks : la fraise boule remonte à la surface quand on la décale', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, 'gestures measured on the phone, where Binya tests');
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  await ready(page);
  await liftFlap(page);
  await page.locator('[data-tool="ball-2.3"]').click();
  await page.waitForFunction(() => (window as unknown as BurDebug).simDebug.pose !== null);
  // The intact surface where the bur will be moved to (not drilled: the finger only steers).
  const start = await burState(page);
  await dragField(page, 0, -60, 15, 30);
  const surface = await burState(page);
  await dragField(page, 0, 60, 15, 30);
  const back = await burState(page);
  expect(Math.hypot(back.x - start.x, back.y - start.y)).toBeLessThan(2);
  // Held still, it sinks as it cuts.
  const releaseAction = await startDrill(page);
  await page.waitForTimeout(1500);
  const a0 = await burState(page);
  await page.waitForTimeout(3000);
  const a = await burState(page);
  expect(deeper(a0.pose!, a.pose!)).toBeGreaterThan(0.8);
  // Moved there while drilling: it rides on the surface there, not at the depth of its pit.
  await dragField(page, 0, -60, 15, 100);
  await page.waitForFunction(
    ([x, y]) => {
      const p = (window as unknown as JoyBurDebug).simDebug.pointer;
      return Math.hypot(p.x - x!, p.y - y!) < 2;
    },
    [surface.x, surface.y],
    { timeout: 8_000 },
  );
  const b = await burState(page);
  await releaseAction();
  // On the intact surface there (held still again, it has begun to sink by its tip), much
  // shallower than it had sunk into its pit.
  expect(deeper(surface.pose!, b.pose!)).toBeLessThan(1);
  // Both measured below the intact surface: there, and where the pit was dug (`back`).
  expect(deeper(surface.pose!, b.pose!)).toBeLessThan(deeper(back.pose!, a.pose!) - 0.3);
  expect(errors).toEqual([]);
});

test('fraisage : la tête du contre-angle qui bute change seule l’angulation de la fraise boule', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, 'gestures measured on the phone, where Binya tests');
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  await ready(page);
  await liftFlap(page);
  await page.locator('[data-tool="ball-2.3"]').click();
  await page.waitForFunction(() => (window as unknown as BurDebug).simDebug.pose !== null);
  type TiltDebug = { simDebug: { tools: { tiltAngle: number }; removedMm3: number } };
  const tilt0 = await page.evaluate(
    () => (window as unknown as TiltDebug).simDebug.tools.tiltAngle,
  );
  // Held still, the ball sinks by its tip until the head of the handpiece meets the tooth or bone.
  const releaseAction = await startDrill(page);
  await expect(page.locator('#joy-autotilt')).toBeVisible({ timeout: 30_000 });
  await page.waitForFunction(
    (t0) => (window as unknown as TiltDebug).simDebug.tools.tiltAngle > t0 + (10 * Math.PI) / 180,
    tilt0,
    { timeout: 15_000 },
  );
  await releaseAction();
  await expect(page.locator('#joy-autotilt')).toBeHidden();
  expect(errors).toEqual([]);
});

test('fraisage : la Zekrya garde son angulation quand la tête du contre-angle bute', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, 'gestures measured on the phone, where Binya tests');
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  await ready(page);
  await liftFlap(page);
  await page.locator('[data-tool="fissure"]').click();
  await page.waitForFunction(() => (window as unknown as BurDebug).simDebug.pose !== null);
  type TiltDebug = {
    simDebug: { tools: { tiltAngle: number }; removedMm3: number; headStopped?: boolean };
  };
  const tilt0 = await page.evaluate(
    () => (window as unknown as TiltDebug).simDebug.tools.tiltAngle,
  );
  // Held still, the Zekrya plunges until the head of the handpiece meets the tooth or bone; the
  // angulation is the operator's (Binya, 10/12/2026): it does not turn by itself.
  const releaseAction = await startDrill(page);
  await page.waitForTimeout(12_000);
  const tilt = await page.evaluate(() => (window as unknown as TiltDebug).simDebug.tools.tiltAngle);
  await expect(page.locator('#joy-autotilt')).toBeHidden();
  expect(Math.abs(tilt - tilt0)).toBeLessThan(1e-6);
  await releaseAction();
  expect(errors).toEqual([]);
});

type M2Debug = {
  simDebug: {
    fragments: number;
    fractures: { status: string }[];
    tools: { tiltAngle: number; maxTilt: number };
  };
};

test('M2a : inclinaison limitée par l’instrument, syndesmotome tourné dans le champ', async ({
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
  await liftFlap(page);
  expect(await page.evaluate(() => (window as unknown as M2Debug).simDebug.fragments)).toBe(1);
  await page.locator('[data-tool="syndesmotome-straight"]').click();
  await expect(page.locator('[data-tool="syndesmotome-straight"]')).toHaveAttribute(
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
  // "Redresser": back to the default tilt of a straight instrument (20°, tip not under the pointer).
  await page.locator('#btn-straighten').click();
  await expect(page.locator('#tilt-value')).toHaveText(/: 20°/);
  // Syndesmotome turned on the intact crown: no fracture, a message tells why.
  const crown = await page.evaluate(() => {
    const d = (window as unknown as { simDebug: SimPointer }).simDebug;
    const c = d.caseInfo.landmarks.axis38.point;
    return d.pointerForTip([c[0] + 1.5, c[1] + 3, c[2]]);
  });
  await page.mouse.move(crown[0], crown[1]);
  await page.mouse.down();
  await page.mouse.move(crown[0] + 150, crown[1], { steps: 10 });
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
  simDebug: {
    luxations: { status: string; fragments: number }[];
    errors: unknown[];
    fragments: number;
  };
};

test('M2b : élévateur tourné sur la couronne intacte : pas inséré, pas de luxation, pas d’erreur', async ({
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
  await liftFlap(page);
  await expect(page.locator('#btn-luxate')).toHaveCount(0);
  await page.locator('[data-tool="elevator-straight"]').click();
  const crown = await page.evaluate(() => {
    const d = (window as unknown as { simDebug: SimPointer }).simDebug;
    const c = d.caseInfo.landmarks.axis38.point;
    return d.pointerForTip([c[0] + 1.5, c[1] + 3, c[2]]);
  });
  await page.mouse.move(crown[0], crown[1]);
  await page.mouse.down();
  await page.mouse.move(crown[0] + 150, crown[1], { steps: 10 });
  await page.waitForFunction(
    () => (window as unknown as LuxDebug).simDebug.luxations.length > 0,
    null,
    { timeout: 10_000 },
  );
  await page.mouse.up();
  const d = await page.evaluate(() => {
    const s = (window as unknown as LuxDebug).simDebug;
    return { lux: s.luxations, errors: s.errors.length, fragments: s.fragments };
  });
  expect(d.lux[0]).toMatchObject({ status: 'not-inserted', fragments: 0 });
  expect(d.fragments).toBe(1);
  expect(d.errors).toBe(0);
  expect(errors).toEqual([]);
});

type ExtDebug = {
  simDebug: {
    extractions: { status: string }[];
    errors: unknown[];
    fragments: number;
    extracted: number;
  };
};

test('M2c : davier sur la couronne non luxée : rien n’est extrait, pas d’erreur', async ({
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
  await liftFlap(page);
  await page.locator('[data-tool="forceps-third-molar"]').click();
  await expect(page.locator('[data-tool="forceps-third-molar"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const crown = await page.evaluate(() => {
    const d = (window as unknown as { simDebug: SimPointer }).simDebug;
    const c = d.caseInfo.landmarks.axis38.point;
    return d.pointerForTip([c[0] + 1.5, c[1] + 3, c[2]]);
  });
  await page.mouse.move(crown[0], crown[1]);
  await page.mouse.down();
  await page.mouse.move(crown[0], crown[1] + 80, { steps: 8 });
  await page.waitForFunction(
    () => (window as unknown as ExtDebug).simDebug.extractions.length > 0,
    null,
    { timeout: 10_000 },
  );
  await page.mouse.up();
  const d = await page.evaluate(() => {
    const s = (window as unknown as ExtDebug).simDebug;
    return { ext: s.extractions, errors: s.errors.length, fragments: s.fragments, n: s.extracted };
  });
  expect(['not-luxated', 'nothing']).toContain(d.ext[0]?.status);
  expect(d.n).toBe(0);
  expect(d.fragments).toBe(1);
  expect(d.errors).toBe(0);
  expect(errors).toEqual([]);
});

type SimDemo = {
  ready: boolean;
  demo?: { step: number; status: string } | null;
  demoControl?: { pause(): void; play(): void };
  pointer: { x: number; y: number };
};
const demoReady = (page: import('@playwright/test').Page) =>
  page.waitForFunction(
    () => {
      const d = (window as unknown as { simDebug?: SimDemo }).simDebug;
      return d?.ready === true && !!d.demo;
    },
    null,
    { timeout: 60_000 },
  );

test('démo : bouton, légende, commandes', async ({ page, isMobile }) => {
  await page.goto('/');
  await page.waitForFunction(
    () => (window as unknown as { simDebug?: SimDemo }).simDebug?.ready === true,
    null,
    { timeout: 60_000 },
  );
  const open = page.locator('.panel-toggle');
  if ((await open.getAttribute('aria-expanded')) !== 'true') await open.click();
  await expect(page.locator('#panel')).toBeVisible();
  // Above the tray on phones: opaque, or the tray's labels show through the legend.
  const bg = await page.locator('#panel').evaluate((e) => getComputedStyle(e).backgroundColor);
  if (isMobile) expect(bg).toMatch(/^rgb\(/);
  // The demo shows the operator the reference gesture (Binya, 9/12/2026): its button is back.
  await page.locator('#btn-demo').click();
  await expect(page).toHaveURL(/[?&]demo=1/);
  await demoReady(page);
  const bar = page.locator('#demo-bar');
  await expect(bar).toBeVisible();
  // The demo starts with the flap (M3): incision, elevation, retractor, then the drilling.
  await expect(page.locator('#demo-title')).toContainText('Incision');
  await expect(page.locator('#demo-source')).not.toBeEmpty();
  // The demo holds the instrument itself (played as an animation): no joysticks.
  await expect(page.locator('#joypad')).toBeHidden();
  await expect(page.locator('#demo-prev')).toBeDisabled();
  await expect(page.locator('#demo-next')).toBeEnabled();
  await page.locator('#demo-play').click();
  await expect(page.locator('#demo-play')).toHaveText('Lecture');
  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as { simDebug: SimDemo }).simDebug.demo?.status),
    )
    .toBe('paused');
  await page.locator('#demo-speed').click();
  await expect(page.locator('#demo-speed')).toHaveAttribute('aria-pressed', 'true');
  // Last step (0-based 15): « Étape suivante » is disabled, at once (before the replay ends).
  test.setTimeout(240_000);
  await page.goto('/?demo=1&step=15');
  await expect(page.locator('#demo-next')).toBeDisabled({ timeout: 180_000 });
  await expect(page.locator('#demo-prev')).toBeEnabled();
});

test('démo : le doigt de l’utilisateur ne bouge pas l’instrument pendant la lecture', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, 'gestures on the phone');
  await page.goto('/?demo=1');
  await demoReady(page);
  // The demo holds the instrument itself: no joysticks while it plays.
  await expect(page.locator('#joypad')).toBeHidden();
  await page.evaluate(() =>
    (window as unknown as { simDebug: SimDemo }).simDebug.demoControl!.pause(),
  );
  type Held = { demoInputs?: { pose: { tip: number[] } | null } };
  const at = () =>
    page.evaluate(() => {
      const p = (window as unknown as { simDebug: Held }).simDebug.demoInputs?.pose;
      return p ? [...p.tip] : null;
    });
  await expect.poll(at).not.toBeNull();
  const before = (await at())!;
  // A finger on the field does not move the demo's instrument.
  await dragField(page, 60, 0);
  await page.waitForTimeout(800);
  const after = (await at())!;
  expect(Math.hypot(...after.map((v, q) => v - before[q]!))).toBeLessThan(0.01);
});

test('démo : quitter rend la main et l’option inchangée', async ({ page, isMobile }) => {
  test.skip(isMobile, 'desktop: the joystick option is off by default');
  await page.goto('/?demo=1');
  await demoReady(page);
  const joy = page.locator('#tg-joysticks');
  const was = await joy.isChecked();
  await expect(page.locator('#joypad')).toBeHidden();
  await page.locator('#demo-quit').click();
  await expect(page.locator('#demo-bar')).toBeHidden();
  await expect(page.locator('#joypad')).toBeHidden();
  expect(await joy.isChecked()).toBe(was);
  expect(
    await page.evaluate(() => (window as unknown as { simDebug: SimDemo }).simDebug.demo ?? null),
  ).toBeNull();
});

type SimRun = {
  demo?: { step: number; status: string; why?: string; bridgeMm?: number } | null;
  demoControl: { speed(x: number): void };
  errors: { id: string }[];
  removedMm3?: number;
  fragments?: unknown;
  extracted?: number;
  flap?: { reflected: boolean; retractor: string | null; incision: Record<string, string> };
  lingualBoneSteps?: number;
  reminders?: { id: string }[];
};
const runDemo = async (page: import('@playwright/test').Page, from = 0) => {
  await page.goto(from ? `/?demo=1&step=${from}` : '/?demo=1');
  await demoReady(page);
  await page.evaluate(() => {
    const d = (window as unknown as { simDebug: SimRun }).simDebug;
    d.demoControl.speed(4);
    (window as unknown as { steps: number[] }).steps = [];
    setInterval(() => {
      const s = (window as unknown as { steps: number[] }).steps;
      const k = d.demo?.step ?? -1;
      if (s[s.length - 1] !== k) s.push(k);
    }, 250);
  });
  await page.waitForFunction(
    () => {
      const s = (window as unknown as { simDebug: SimRun }).simDebug.demo?.status;
      return s === 'stalled' || s === 'done';
    },
    null,
    { timeout: 280_000, polling: 1000 },
  );
  return page.evaluate(() => ({
    d: JSON.parse(JSON.stringify((window as unknown as { simDebug: SimRun }).simDebug)) as SimRun,
    steps: (window as unknown as { steps: number[] }).steps,
  }));
};

// The whole reference gesture, crown then roots (questions 66–71), on the phone.
test('démo complète : geste de référence sans erreur', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'the demo is checked on the phone, where Binya tests');
  test.setTimeout(300_000);
  // Steps 1–15 run without drawing (the same simulation, faster), the last one is played. The
  // first three raise the flap with the scalpel, the Molt and the retractor (M3).
  const { d, steps } = await runDemo(page, 15);
  expect(d.demo?.why ?? '').toBe('');
  expect(d.demo?.status).toBe('done');
  expect(steps.at(-1)).toBe(15);
  expect(d.flap?.reflected).toBe(true);
  expect(d.flap?.retractor).toBe('buccal');
  expect(d.flap?.incision).toEqual({ intrasulcular: 'ok', crest: 'ok', release: 'ok' });
  expect(d.errors).toEqual([]);
  // No bone lingual of the 38's middle touched (Binya, 14/12/2026).
  expect(d.lingualBoneSteps).toBe(0);
  // The reflected flap uncovers all the bone drilled: no bur stopped on the gingiva.
  const gum = (d.reminders ?? [])
    .map((r) => r.id)
    .filter((id) => id === 'LIFT_FLAP_FIRST' || id === 'PLACE_RETRACTOR');
  expect(gum).toEqual([]);
  // The crown, then the distal and the mesial roots.
  expect(d.extracted).toBe(3);
  expect(d.fragments).toBe(0);
  expect(d.demo?.bridgeMm ?? -1).toBeGreaterThanOrEqual(0.5);
  expect(d.demo?.bridgeMm ?? 99).toBeLessThanOrEqual(1.5);
});

test('démo : sur téléphone, la légende laisse voir le champ opératoire', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, 'phone layout');
  await page.goto('/?demo=1');
  await demoReady(page);
  const vh = page.viewportSize()!.height;
  const box = (await page.locator('#demo-bar').boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(0.3 * vh);
  // The five controls stay on one row, each a full touch target, with their full name for screen readers.
  const tops = await page
    .locator('.demo-controls .btn')
    .evaluateAll((bs) => bs.map((b) => Math.round(b.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBe(1);
  await expect(page.locator('#demo-prev')).toHaveAccessibleName('Étape précédente');
  await expect(page.locator('#demo-quit')).toHaveAccessibleName('Quitter la démo');
  // The instrument tray would cover half the field: it closes once the demo picks its instrument.
  await expect(page.locator('nav.tray')).toBeHidden();
  // The demo holds the controls: the depth help (« Tiens Fraiser… ») would only hide the field.
  await expect(page.locator('#joypad .joy-hint')).toBeHidden();
});

test('démo : clavier et volet des instruments ne changent pas l’instrument de la démo', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'keyboard and tray on the desktop');
  await page.goto('/?demo=1');
  await demoReady(page);
  type T = { tools: { toolId: string | null; irrigation: boolean; handpieceId: string } };
  const read = () =>
    page.evaluate(() => {
      const t = (window as unknown as { simDebug: T }).simDebug.tools;
      return { tool: t.toolId, irrigation: t.irrigation, handpiece: t.handpieceId };
    });
  await expect.poll(async () => (await read()).tool).not.toBeNull();
  // The demo is held still: its first step (the incision) is short, and the next one changes the
  // instrument by itself.
  await page.evaluate(() =>
    (window as unknown as { simDebug: SimRun }).simDebug.demoControl.speed(0),
  );
  const before = await read();
  for (const k of ['0', 'i', '2', 'a']) await page.keyboard.press(k);
  await page.locator('#tray [data-tool="none"]').click({ force: true });
  expect(await read()).toEqual(before);
  await expect(page.locator('#btn-tilt')).not.toHaveAttribute('aria-pressed', 'true');
});

test('volet Options : masquable sur tablette et ordinateur', async ({ page, isMobile }) => {
  test.skip(isMobile, 'wide screens: the panel starts open');
  await page.goto('/');
  await ready(page);
  const btn = page.locator('.panel-toggle');
  const panel = page.locator('#panel');
  await expect(btn).toBeVisible();
  await expect(panel).toBeVisible();
  await expect(btn).toHaveAttribute('aria-expanded', 'true');
  await btn.click();
  await expect(panel).toBeHidden();
  await expect(btn).toHaveAttribute('aria-expanded', 'false');
  await btn.click();
  await expect(panel).toBeVisible();
  // The joystick and « Fraiser » stay at the right edge, below the open panel (Binya, 8/12/2026).
  await page.locator('#tg-joysticks').check();
  await page.locator('[data-tool="ball-2.3"]').click();
  const width = page.viewportSize()!.width;
  for (const sel of ['#joy-action', '#joy-aim']) {
    const b = (await page.locator(sel).boundingBox())!;
    expect(b.x + b.width).toBeGreaterThan(width - 40);
  }
  const p = (await panel.boundingBox())!;
  const top = Math.min(
    ...(await page.locator('.joy-right > *').evaluateAll((els) =>
      els
        .map((e) => e.getBoundingClientRect())
        .filter((r) => r.height > 0)
        .map((r) => r.top),
    )),
  );
  expect(p.y + p.height).toBeLessThanOrEqual(top);
});

test('volet des erreurs : un encart rappelle les erreurs non simulées', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(
    () => (window as unknown as { simDebug?: { ready: boolean } }).simDebug?.ready === true,
  );
  const box = page.locator('#not-simulated');
  await expect(box).toContainText('Non simulées');
  for (const name of [
    'Fracture radiculaire',
    'Ostéotomie distale excessive',
    'Fragment oublié',
    'Déplacement d’un fragment dans l’espace sous-mandibulaire',
    'Ostéotomie excessive / risque de fracture mandibulaire',
  ])
    await expect(box).toContainText(name.replaceAll('’', "'"));
});

type Xyz = [number, number, number];
type FlapDebug = {
  simDebug: SimPointer & {
    flap: {
      lifted: number;
      reflected: boolean;
      retractor: 'buccal' | 'lingual' | null;
      incision: Record<'intrasulcular' | 'crest' | 'release', string>;
    };
    removedMm3: number;
    removedToothMm3: number;
    errors: { id: string }[];
    reminders: { id: string }[];
  };
};
const flapState = (page: import('@playwright/test').Page) =>
  page.evaluate(() => {
    const d = (window as unknown as FlapDebug).simDebug;
    return {
      ...d.flap,
      removed: d.removedMm3,
      tooth: d.removedToothMm3 ?? 0,
      errors: d.errors.map((e) => e.id),
      reminders: d.reminders.map((r) => r.id),
    };
  });
/** Pointer (on the handle) that brings the tip in hand over the 38's CEJ centre + `d` (mm). */
const aimAt38 = (page: import('@playwright/test').Page, d: Xyz) =>
  page.evaluate((d) => {
    const s = (window as unknown as { simDebug: SimPointer }).simDebug;
    const c = s.caseInfo.landmarks.axis38.point;
    return s.pointerForTip([c[0] + d[0], c[1] + d[1], c[2] + d[2]]);
  }, d);
/** Over the buccal bone of the 38 (case A: x ≈ 18, z ≈ 27.5), under the gingiva of the flap. */
const BUCCAL_BONE_38: Xyz = [0, -4, 7];
/** Over the lingual gingiva of the 38 (case A: z ≈ 12, 7 mm lingual of the crest at z 19). */
const LINGUAL_GUM_38: Xyz = [0, 3, -7];
/**
 * On the 38's crown, near its distal end (case A: the whole crown is uncovered): the Zekrya
 * sinks from there towards the cervical plane.
 */
const SECTION_38: Xyz = [1.5, 3, 0];
const pressFor = async (page: import('@playwright/test').Page, at: number[], ms: number) => {
  await page.mouse.move(at[0]!, at[1]!);
  await page.waitForTimeout(200);
  await page.mouse.down();
  await page.waitForTimeout(ms);
  await page.mouse.up();
};

test('M3 : la fraise ne coupe pas la gencive en place, rappel « Décollez d’abord le lambeau »', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'Le geste est vérifié à la souris sur ordinateur.');
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  await ready(page);
  // The gingiva stays shown when an instrument is taken (no more simulated flap).
  await page.locator('[data-tool="ball-2.3"]').click();
  await expect(page.locator('#tg-soft')).toBeChecked();
  await pressFor(page, await aimAt38(page, BUCCAL_BONE_38), 2000);
  const s = await flapState(page);
  expect(s.removed).toBe(0);
  expect(s.reminders.filter((id) => id === 'LIFT_FLAP_FIRST')).toHaveLength(1);
  await expect(page.getByText("Décollez d'abord le lambeau.")).toHaveCount(1);
  expect(s.errors).toEqual([]);
  expect(errors).toEqual([]);
});

test('M3 : incision, décollement et écarteur par le debug, puis la fraise coupe sans erreur', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'Le geste est vérifié à la souris sur ordinateur.');
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  await ready(page);
  // The reference gesture at full resolution tears nothing.
  const lift = await page.evaluate(() =>
    (
      window as unknown as { simDebug: { liftFlap: () => { torn: number; lifted: number } } }
    ).simDebug.liftFlap(),
  );
  expect(lift.torn).toBe(0);
  expect(lift.lifted).toBeGreaterThan(0);
  const s = await flapState(page);
  expect(s.reflected).toBe(true);
  expect(s.retractor).toBe('buccal');
  expect(s.lifted).toBeGreaterThan(0);
  expect(s.incision).toEqual({ intrasulcular: 'ok', crest: 'ok', release: 'ok' });
  // The drilling of « fraisage : retire du volume ».
  await page.locator('[data-tool="ball-2.3"]').click();
  const [cx, cy] = await aimAt38(page, [1.5, 3, 0]);
  await page.mouse.move(cx!, cy!);
  await page.mouse.down();
  for (let i = 0; i < 50; i++) {
    await page.mouse.move(cx! + Math.sin(i / 3) * 12, cy! + Math.cos(i / 3) * 8);
    await page.waitForTimeout(80);
  }
  await page.mouse.up();
  const t = await flapState(page);
  expect(t.removed).toBeGreaterThan(0);
  // The circles may reach the gingiva left in place distal of the reference flap (case A:
  // x > 22.9 over the 38's crown), which then stops the bur with its reminder: not an error.
  expect(t.reminders).not.toContain('PLACE_RETRACTOR');
  expect(t.errors).toEqual([]);
  expect(errors).toEqual([]);
});

test('M3 : reprendre l’écarteur rabat le lambeau, la fraise est bloquée avec « Posez l’écarteur »', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'Le geste est vérifié à la souris sur ordinateur.');
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  await ready(page);
  await liftFlap(page);
  // The retractor taken back in hand (shortcut E): the flap falls back onto the bone.
  await page.keyboard.press('E');
  expect(
    await page.evaluate(
      () =>
        (window as unknown as { simDebug: { tools: { toolId: string } } }).simDebug.tools.toolId,
    ),
  ).toBe('minnesota');
  let s = await flapState(page);
  expect(s.reflected).toBe(false);
  expect(s.retractor).toBeNull();
  await page.locator('[data-tool="ball-2.3"]').click();
  await pressFor(page, await aimAt38(page, BUCCAL_BONE_38), 2000);
  s = await flapState(page);
  expect(s.removed).toBe(0);
  expect(s.reminders.filter((id) => id === 'PLACE_RETRACTOR')).toHaveLength(1);
  expect(s.reminders).not.toContain('LIFT_FLAP_FIRST');
  await expect(page.getByText("Posez l'écarteur.")).toHaveCount(1);
  expect(s.errors).toEqual([]);
  expect(errors).toEqual([]);
});

test('M3 : écarteur posé côté lingual → LINGUAL_RETRACTOR', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Le geste est vérifié à la souris sur ordinateur.');
  await page.goto('/');
  await ready(page);
  // The tray lists the soft-tissue instruments first, under « Tissus mous ».
  await expect(page.locator('#tray h3').first()).toHaveText('Tissus mous');
  await page.locator('[data-tool="minnesota"]').click();
  await pressFor(page, await aimAt38(page, LINGUAL_GUM_38), 500);
  const s = await flapState(page);
  expect(s.retractor).toBe('lingual');
  expect(s.reflected).toBe(false);
  expect(s.errors).toEqual(['LINGUAL_RETRACTOR']);
});

test('M3 : après le décollement, la Zekrya coupe la couronne exposée, sans rappel du lambeau ni erreur', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'Le geste est vérifié à la souris sur ordinateur.');
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  await ready(page);
  await liftFlap(page);
  await page.locator('[data-tool="fissure"]').click();
  // A section pass: pressed on the crown, the Zekrya sinks by itself as it cuts, swept a little.
  const [cx, cy] = await aimAt38(page, SECTION_38);
  await page.mouse.move(cx!, cy!);
  await page.waitForTimeout(200);
  await page.mouse.down();
  for (let i = 0; i < 50; i++) {
    await page.mouse.move(cx! + Math.sin(i / 4) * 4, cy!);
    await page.waitForTimeout(80);
  }
  // Since the strip reaches the crown's lingual contour (Binya, 11/12/2026), no gingiva is left
  // beside the shank on case A (none within 2 mm at six aims tried on the crown): what is checked is
  // that the section pass on the uncovered crown cuts and nothing reminds of the flap.
  await page.mouse.up();
  const s = await flapState(page);
  expect(s.tooth).toBeGreaterThan(0);
  expect(s.reminders).not.toContain('LIFT_FLAP_FIRST');
  expect(s.reminders).not.toContain('PLACE_RETRACTOR');
  expect(s.errors).toEqual([]);
  expect(errors).toEqual([]);
});

type FlapRef = {
  intrasulcular: Xyz[];
  crest: Xyz[];
  release: Xyz[];
  mesialX: number;
  hingeY: number;
};
const flapRef = (page: import('@playwright/test').Page) =>
  page.evaluate(
    () =>
      (window as unknown as { simDebug: { caseInfo: { landmarks: { flap: FlapRef } } } }).simDebug
        .caseInfo.landmarks.flap,
  );
/** Pointer that brings the tip in hand onto `p` (the instrument rests on what is seen there). */
const pointerFor = (page: import('@playwright/test').Page, p: Xyz) =>
  page.evaluate(
    (p) => (window as unknown as { simDebug: SimPointer }).simDebug.pointerForTip(p),
    p,
  );
/**
 * Pressed at the first point, dragged through the others (the mouse's own gesture), released.
 * With `maxOffMm`, an aim the instrument cannot be brought to from this view (it would rest more
 * than that away, on what is seen in front of or beside it) is passed over, as a hand would.
 */
const drag = async (
  page: import('@playwright/test').Page,
  pts: Xyz[],
  pauseMs = 40,
  maxOffMm = Infinity,
) => {
  let first = true;
  for (const p of pts) {
    const [x, y] = await pointerFor(page, p);
    if (Number.isFinite(maxOffMm)) {
      const h = await page.evaluate(
        ([x, y]) =>
          (
            window as unknown as { simDebug: { hoverAt: (x: number, y: number) => Xyz | null } }
          ).simDebug.hoverAt(x!, y!),
        [x, y],
      );
      if (!h || Math.hypot(h[0] - p[0], h[1] - p[1], h[2] - p[2]) > maxOffMm) continue;
    }
    await page.mouse.move(x, y, { steps: 2 });
    if (first) {
      await page.waitForTimeout(150);
      await page.mouse.down();
      first = false;
    }
    await page.waitForTimeout(pauseMs);
  }
  await page.mouse.up();
  await page.waitForTimeout(150);
};
/**
 * The scalpel (shortcut B) drawn by the mouse along the three reference polylines. On case A the
 * distal trait leaves the crest's end up the steep lingual-facing slope of the ramus top (z 19 to
 * 20) to reach the oblique ridge: the default view does not show that slope, the blade would rest
 * on the lingual slope beyond it or on the ridge's top in front; those aims (over 1.5 mm off) are
 * passed over.
 */
const traceReference = async (page: import('@playwright/test').Page, ref: FlapRef) => {
  await page.keyboard.press('b');
  for (const poly of [ref.intrasulcular, ref.crest, ref.release]) await drag(page, poly, 40, 1.5);
};

test('M3 : à la souris, l’incision tracée le long des lignes de référence est juste et complète', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'Le geste est vérifié à la souris sur ordinateur.');
  // About 120 aims along the three lines (the distal trait runs 8 mm past the 38): 2-3 min.
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  await ready(page);
  await traceReference(page, await flapRef(page));
  let s = await flapState(page);
  expect(s.errors).not.toContain('LINGUAL_INCISION');
  expect(s.errors).toEqual([]);
  expect(s.incision).toEqual({ intrasulcular: 'ok', crest: 'ok', release: 'ok' });
  // The Molt taken (shortcut D): no « Incision incomplète » reminder.
  await page.keyboard.press('d');
  s = await flapState(page);
  expect(s.reminders).not.toContain('INCISION_INCOMPLETE');
  expect(errors).toEqual([]);
});

test('M3 : à la souris, le décolleur balayé du collet de la 37 vers le distal ne déchire pas', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'Le geste est vérifié à la souris sur ordinateur.');
  // The incision traced (2-3 min), then the crest swept to the 38's distal (x 25 on case A):
  // about 3.5 min of sweeping.
  test.setTimeout(420_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');
  await ready(page);
  const ref = await flapRef(page);
  await traceReference(page, ref);
  await page.keyboard.press('d');
  // Rows over the bone under the buccal gingiva, from the 37's margin down towards the
  // vestibule, each swept from the 37's mesial to the distal end of the crest, the Molt kept
  // pressed: aimed at the bone's surface, it rests on the gingiva in front of it until that is
  // lifted, then on the bone (not through the opening onto tissue beyond the flap).
  const boneZ = (x: number, y: number) =>
    page.evaluate(
      ([x, y]) => {
        type S = { sample: (p: number[]) => { label: number; density: number } | null };
        const d = (window as unknown as { simDebug: S }).simDebug;
        let gum = false;
        for (let z = 45; z > 0; z -= 0.25) {
          const q = d.sample([x!, y!, z]);
          if (!q || q.density <= 127.5) continue;
          if (q.label === 10) gum = true;
          else return gum ? z + 0.25 : null;
        }
        return null;
      },
      [x, y],
    );
  // Only the aims the hovered tip reaches (within the gingiva's thickness + 0.5 mm): distal of
  // x ~20 (case A) the default view does not show that bone, the tip lands up to 8 mm away.
  const reaches = async (aim: Xyz) => {
    const [x, y] = await pointerFor(page, aim);
    await page.mouse.move(x, y);
    await page.waitForTimeout(100);
    const tip = await page.evaluate(
      () => (window as unknown as { simDebug: { pose: { tip: number[] } } }).simDebug.pose.tip,
    );
    return Math.hypot(tip[0]! - aim[0], tip[1]! - aim[1], tip[2]! - aim[2]) <= 3.5;
  };
  const yTop = ref.intrasulcular[0]![1];
  const xEnd = ref.crest.at(-1)![0];
  const rows: Xyz[] = [];
  for (let dy = 0.5; yTop - dy >= ref.hingeY + 1; dy += 1.5)
    for (let x = ref.mesialX + 0.5; x <= xEnd; x += 1) {
      const z = await boneZ(x, yTop - dy);
      if (z !== null && (await reaches([x, yTop - dy, z]))) rows.push([x, yTop - dy, z]);
    }
  expect(rows.length).toBeGreaterThan(20);
  // Over the 37 too (mesial of the crest's start): the envelope up to the 37's buccal face (C2).
  expect(rows.filter((p) => p[0] < ref.crest[0]![0]).length).toBeGreaterThan(0);
  await drag(page, rows, 60);
  const s = await flapState(page);
  expect(s.lifted).toBeGreaterThan(0);
  expect(s.errors).not.toContain('FLAP_TEAR');
  expect(s.errors).toEqual([]);
  expect(errors).toEqual([]);
});
