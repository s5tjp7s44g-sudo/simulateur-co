# Démo du geste de référence — plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a « Démo » button that performs the reference ostectomy and odontosection of the 38 through the same joystick inputs a user has, step by step, with captions.

**Architecture:**

- Pure modules compute the reference bur paths from the case (`src/demo/paths.ts`) and turn pose errors into stick deflections (`src/demo/controller.ts`).
- A `DemoPlayer` state machine (`src/demo/DemoPlayer.ts`) drives the `Joypad` each simulation step: move and aim sticks, depth slider, action button. The App then runs its normal path: `joystickStep` → `computePose` → `moveBur` → `applyDrill`, elevator, forceps.
- The demo runs on a fresh page load (`?demo=1`). « Étape précédente » reloads with `?demo=1&step=k` and fast-forwards, without drawing, to the start of step k.

**Tech Stack:** TypeScript, Three.js, Vite, Vitest, Playwright (existing).

**Spec:** `docs/superpowers/specs/2026-12-07-demo-geste-reference-design.md`

## Global Constraints

- Every clinical value goes in `content/demo.json` with a `source`; nothing clinical is hard-coded in `src/`.
- UI text in French (in `content/ui.json` / `content/demo.json`); code and comments in English.
- No teleporting: the demo never calls `debug.drillAt`, `tools.setTilt`, `pointer.*` or `drawnTip` directly to move the instrument. It only writes the joypad inputs (`move`, `aim`, `action`, depth).
- Exception, for set-up only: the instrument, the irrigation and the camera view change through the same App methods the UI buttons call.
- Lingual margin before the crown fracture: 1 mm (Binya, 7/12/2026); root separation goes all the way through (Binya, 7/12/2026).
- Trough: ball bur Ø 2.3 mm (`ball-2.3`), down to the cervical plane of the 38 (`landmarks.axis38`), from the mesial edge of the 38 crown to the middle of its distal face, never buccal to the 37, never disto-lingual.
- Crown blocked at extraction → widen the trough distally, then try again (Binya, 7/12/2026).
- Zero detected errors over the whole demo (`simDebug.errors` empty).
- Budget 0 €; no new dependency.

## Review Focus

1. **The handpiece head stops the bur short of the planned depth (question 60).** The step must stop with the message `demo.stalled` naming the step, never cut elsewhere. Test in Task 4.
2. **Phone at low frame rate (6–11 i/s seen).** Sticks are driven per simulation step, not per frame, so the result is the same at any frame rate. Test in Task 4 (player is stepped with a fixed `dt`).
3. **The user touches the screen or a stick during the demo.** User input must not move the instrument while the demo plays. Camera gestures are allowed only while paused. Test in Task 5 (e2e: drag on the move stick during play changes nothing).
4. **Desktop with the joystick option unchecked.** The pad must show during the demo and hide again on exit, with the option unchanged. Test in Task 5.
5. **« Étape précédente » at step 1, « Étape suivante » at the last step.** The button is disabled; nothing reloads. Test in Task 5.

---

### Task 1: Demo content and texts

**Files:**

- Create: `content/demo.json`
- Modify: `content/ui.json` (key `demo`)
- Test: `tests/unit/demoContent.test.ts`

**Interfaces:**

- Produces: `content/demo.json` shaped as `DemoContent`. This type is declared in `src/demo/types.ts`, created in this task:
  ```ts
  export type DemoStepKind = 'trough' | 'section' | 'fracture' | 'extract';
  export interface Sourced<T> {
    value: T;
    source: string;
  }
  export interface DemoStep {
    id: string; // 'trough-buccal' | 'trough-distal' | 'crown-section' | 'crown-fracture' | 'crown-extract' | 'roots-section'
    kind: DemoStepKind;
    title: string; // French
    caption: string; // French, one or two sentences
    source: string; // shown under the caption
    tool: string; // tools.json id
    irrigation: boolean;
    view: 'access' | 'axis38';
    plane?: 'crown' | 'roots'; // section steps
    lingualMarginMm?: Sourced<number>; // crown section: 1; roots: absent (cut through)
    arc?: 'buccal' | 'distal'; // trough steps
    passDepthMm?: Sourced<number>; // trough: deepening per pass (ergonomics)
    widenOnBlock?: Sourced<boolean>; // crown-extract
  }
  export interface DemoContent {
    steps: DemoStep[];
    stallSeconds: Sourced<number>;
  }
  ```
- `ui.demo`: `{ button, play, pause, next, previous, quit, speed, preparing, stalled, done }`:
  - `button`: « Démo du geste » ;
  - `stalled`: « Étape impossible avec les commandes : {why} » ;
  - `done`: « Démo terminée : racines séparées, prêtes à extraire. »

- [ ] **Step 1: Write the failing test** `tests/unit/demoContent.test.ts`:
  - `it('lists the six steps of the reference gesture in order')`: `steps.map(s => s.id)` equals `['trough-buccal','trough-distal','crown-section','crown-fracture','crown-extract','roots-section']`.
  - `it('sources every clinical value')`: each `Sourced` has a non-empty `source`; each step has a non-empty `source`.
  - `it('keeps 1 mm on the crown and cuts the roots through')`: `crown-section.lingualMarginMm.value === 1`; `roots-section.lingualMarginMm` is undefined.
  - `it('uses only known instruments')`: every `tool` is an id of `content/tools.json`. The trough steps use `ball-2.3`, the section steps `fissure`, the fracture `elevator-straight`, and the extraction `forceps-third-molar`.
- [ ] **Step 2:** Run `npx vitest run tests/unit/demoContent.test.ts`. Expected: FAIL (missing module).
- [ ] **Step 3:** Write `src/demo/types.ts`, `content/demo.json` and `ui.demo`.
  - Sources: the design's table and the decisions of 7/12/2026.
  - `passDepthMm` 1, source « ergonomie (non clinique) : profondeur gagnée à chaque passe ».
  - `stallSeconds` 8, source « ergonomie (non clinique) ».
- [ ] **Step 4:** Run the test. Expected: PASS.
- [ ] **Step 5:** Commit: `Demo: content and texts of the reference gesture`.

### Task 2: Reference paths (pure)

**Files:**

- Create: `src/demo/paths.ts`
- Test: `tests/unit/demoPaths.test.ts`, built on the procedural case (`generateCase` in `src/anatomy/procedural/generateCase.ts`, as `tests/unit/odontosection.test.ts` does).

**Interfaces:**

- Consumes: `VoxelVolume`, `CaseLandmarks`, `Label`, `sampleDensity` / `raycastVolume` (`src/sim/raycast.ts`).
- Produces:
  ```ts
  export interface PathPoint {
    tip: Vec3;
    axis: Vec3;
  } // bur pose: tip = deepest point
  export interface Pass {
    points: PathPoint[];
    depthMm: number;
  } // put down at points[0], plunge depthMm, sweep
  export function crownContour(
    vol: VoxelVolume,
    l: CaseLandmarks,
    heightMm: number,
    arc: 'buccal' | 'distal',
  ): Vec3[];
  export function troughPasses(
    vol: VoxelVolume,
    l: CaseLandmarks,
    o: {
      arc: 'buccal' | 'distal';
      ballRadiusMm: number;
      passDepthMm: number;
      accessAxis: Vec3;
      widenMm?: number;
    },
  ): Pass[];
  export function sectionPasses(
    vol: VoxelVolume,
    l: CaseLandmarks,
    o: {
      plane: 'crown' | 'roots';
      burRadiusMm: number;
      lingualMarginMm?: number;
      accessAxis: Vec3;
    },
  ): Pass[];
  export function lingualRemainderMm(
    vol: VoxelVolume,
    l: CaseLandmarks,
    plane: 'crown' | 'roots',
  ): number; // tooth left in the plane, lingual side
  ```
- Geometry, as decided in the design:
  - The crown section plane goes through `axis38.point`, normal `axis38.direction`; the roots plane is `rootSectionPlane`.
  - Contour (`crownContour`): in the plane at `heightMm` above the cervical plane, angles from the mesio-buccal edge round the buccal face to the distal face. Walk outward from the axis until the label leaves `Enamel38 | Dentin38`. The `buccal` arc stops at the most buccal point of the distal face; the `distal` arc goes on to its most distal point. Bur centre = contour + ball radius outward. Skip points where the bur would touch the 37: the rule `ADJACENT_TOOTH` fires on contact (`minDist37 <= 0`), so the bur surface must stay at least one voxel (0.25 mm) from the 37.
  - Trough: one pass per `passDepthMm` from the bone crest down to the cervical plane. Bur axis = the access axis. Tip = ball centre + axis · radius. `widenMm` shifts the distal arc outward.
  - Section: the bur axis is the access axis projected into the plane. Passes sweep from buccal to lingual, one bur diameter apart along the plane. Each pass is limited so that `lingualMarginMm` of tooth remains along the axis (measured by marching the volume); without a margin, it goes through, stopping 1 bur radius past the tooth.

- [ ] **Step 1: Write the failing tests:**
  - `it('trough stays buccal and distal: no point lingual to the axis of the 38, none buccal to the 37')`:
    - every tip satisfies `dot(tip − axis38.point, lingual) < 0` (lingual = −Z in the case frame) or lies in the distal sector;
    - no voxel labelled `Tooth37` lies within ball radius + 0.25 mm of any ball centre.
  - `it('trough reaches the cervical plane and not past it')`: the deepest tip's height above the cervical plane is in [−0.5, 0.5] mm.
  - `it('distal arc ends at the middle of the distal face')`: the last point's angle around `axis38` is within 10° of the most distal direction.
  - `it('crown section leaves 1 mm lingually')`:
    - on a volume copy, carve each pass with `applyDrill` along the sweep (test helper, not the demo);
    - then `lingualRemainderMm(vol, l, 'crown')` is in [0.5, 1.5].
  - `it('roots section cuts through')`: same carving with no margin; `lingualRemainderMm(vol, l, 'roots') === 0`.
- [ ] **Step 2:** Run `npx vitest run tests/unit/demoPaths.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement the functions above in `src/demo/paths.ts`.
- [ ] **Step 4:** Run the tests. Expected: PASS. Then break the margin (`lingualMarginMm: 0`) and check that the crown test fails; restore.
- [ ] **Step 5:** Commit: `Demo: reference trough and section paths from the case`.

### Task 3: Virtual thumb (pure)

**Files:**

- Create: `src/demo/controller.ts`
- Test: `tests/unit/demoController.test.ts`

**Interfaces:**

- Consumes: the joystick conventions of `src/input/joysticks.ts`:
  - move stick x right / y down in screen px;
  - aim x → `tilt[0] +`, aim y → `tilt[1] −`.
- Produces:

  ```ts
  export function moveStick(
    errPx: [number, number],
    o: { movePxPerS: number; dt: number; deadZone: number },
  ): [number, number];
  export function aimStick(
    errTiltRad: [number, number],
    o: { tiltRadPerS: number; dt: number; deadZone: number },
  ): [number, number];
  export function reached(
    errPx: [number, number],
    errTiltRad: [number, number],
    tol: { px: number; rad: number },
  ): boolean;
  ```

  Each stick is deflected proportionally so that one step covers the error, at most full deflection. Values under the dead zone are lifted just above it, so they still act; a zero error gives `[0, 0]`.

- [ ] **Step 1: Write the failing tests:**
  - `it('pushes towards the target and never overshoots in one step')`: `joystickStep` from `src/input/joysticks.ts`, fed with `moveStick(err)`, moves the pointer by at most `|err|` in the direction of `err`.
  - `it('aims with the joystick sign conventions')`: the error `[0.1, 0.1]` gives aim x > 0 and aim y < 0.
  - `it('acts on small errors despite the dead zone')`: `|moveStick([1, 0])| > deadZone`.
  - `it('rests at zero error')`: the output is `[0, 0]`.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit: `Demo: virtual thumb for the joysticks`.

### Task 4: Demo player (state machine)

**Files:**

- Create: `src/demo/DemoPlayer.ts`
- Test: `tests/unit/demoPlayer.test.ts` (with a fake `DemoHost`)

**Interfaces:**

- Consumes: Tasks 1–3.
- Produces:
  ```ts
  export interface DemoInputs {
    move: [number, number];
    aim: [number, number];
    action: boolean;
    depthMm: number;
  }
  export interface DemoHost {
    // implemented by App (Task 5)
    vol: VoxelVolume;
    landmarks: CaseLandmarks;
    accessAxis: Vec3;
    handTip(): Vec3 | null; // simDebug.burTarget tip, or the hover tip
    drawnTip(): Vec3 | null; // simDebug.pose tip
    axis(): Vec3 | null;
    project(p: Vec3): [number, number]; // client px
    tiltError(want: Vec3): [number, number]; // rad, in the joystick tilt frame
    selectTool(id: string): void;
    setIrrigation(on: boolean): void;
    setView(v: 'access' | 'axis38'): void;
    fragments(): number;
    extractedParts(): number;
    lastExtractBlock(): 'bone' | 'tooth37' | 'fragment' | null;
    bestPullPx(): [number, number] | null; // screen direction of the freest way out (partExits)
    errors(): number;
  }
  export type DemoState = {
    step: number;
    phase: string;
    status: 'playing' | 'paused' | 'stalled' | 'done';
    why?: string;
    bridgeMm?: number;
  }; // bridgeMm: lingualRemainderMm(…, 'crown') measured as the fracture step starts
  export class DemoPlayer {
    constructor(
      host: DemoHost,
      content: DemoContent,
      tuning: { movePxPerS: number; tiltRadPerS: number; deadZone: number },
    );
    update(dt: number): DemoInputs; // called once per simulation step, before joystickStep
    get state(): DemoState;
    pause(): void;
    play(): void;
    skipTo(step: number): void;
  }
  ```
- Phases per pass:
  1. `approach`: action off; reach the first point (tip and axis) within 0.25 mm / 2°.
  2. `press`: set the depth, action on; wait until the drawn tip has reached it (≤ 0.25 mm) or `stallSeconds`.
  3. `sweep`: target the next points; the drawn tip follows as it cuts.
  4. `release`: action off.
- `fracture`: approach the slot, press, push the move stick to the right until the fragment count rises.
- `extract`: grasp, pull along `bestPullPx()`. If `lastExtractBlock() === 'bone'`, run `troughPasses(… arc: 'distal', widenMm: 2.3)`, then retry, at most 3 times.
- Stall: no progress of the drawn tip for `stallSeconds` → `status = 'stalled'`. `why` is « la tête du contre-angle bute (question 60) » when the hand is deeper than the drawn bur along the axis, otherwise « la fraise n'avance plus ».

- [ ] **Step 1: Write the failing tests** (fake host: a straight groove volume, `project` = identity on x/y, the drawn tip follows the hand at 1 mm/s):
  - `it('goes through approach, press, sweep, release for one pass')`: the phase sequence is recorded.
  - `it('stalls with the head-stop reason when the drawn tip stops short of the hand')`: the fake keeps the drawn tip 2 mm above → after `stallSeconds` with dt = 1/60, `status === 'stalled'` and `why` mentions « question 60 ».
  - `it('gives the same inputs whatever the frame rate')`: running 1 s as 60 × (1/60) or as 6 × (1/6) reaches the same phase and the hand within 0.1 mm.
  - `it('widens the trough distally when the crown is blocked by bone, at most 3 times')`.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit: `Demo: player driving the joysticks step by step`.

### Task 5: App integration, controls and fast-forward

**Files:**

- Create: `src/app/demoBar.ts` (caption banner + controls)
- Modify:
  - `src/app/App.ts`: `DemoHost` implementation; `?demo=1&step=k` boot; in `simStep`, `player.update(dt)` before `joystickStep`; user input locked; speed ×1 / ×4 = simulation steps per frame.
  - `src/app/joypad.ts`: `drive(i: DemoInputs)` moves the knobs, the depth slider and the action button state; `locked` ignores user pointer events.
  - `src/app/ui.ts`: « Démo du geste » button in the top bar.
  - `src/style.css`: banner styles.
- Test: `tests/e2e/smoke.spec.ts`

**Interfaces:**

- Consumes: `DemoPlayer`, `DemoHost`, `DemoInputs` (Task 4).
- Produces: `simDebug.demo: DemoState`.

- [ ] **Step 1: Write the failing e2e tests:**
  - `test('démo : bouton, légende, commandes')` (both projects):
    - after clicking « Démo du geste », the URL has `demo=1`;
    - the banner shows the title of step 1, and the joypad is visible even on desktop with the option unchecked;
    - « Étape précédente » is disabled at step 1; after `skipTo(last)` through the URL `?demo=1&step=6`, « Étape suivante » is disabled.
  - `test('démo : le doigt de l'utilisateur ne bouge pas l'instrument pendant la lecture')` (mobile): a drag on `#joy-move` during play leaves `simDebug.pointer` driven by the demo only. The pointer delta matches the demo's within 1 px of a run without the drag.
  - `test('démo : quitter rend la main et l'option inchangée')` (desktop): after « Quitter », the joypad is hidden and `#tg-joysticks` is unchanged.
- [ ] **Step 2:** Run `npx playwright test --trace off -g "démo"`. Expected: FAIL.
- [ ] **Step 3:** Implement. Fast-forward: on boot with `step=k`, run `simStep` without rendering or meshing until the player reaches step k, with « Préparation… » shown, then remesh once.
- [ ] **Step 4:** Run the e2e tests. Expected: PASS.
- [ ] **Step 5:** Commit: `Demo: button, caption banner, controls and fast-forward`.

### Task 6: Full run, validation and publication

**Files:**

- Test: `tests/e2e/smoke.spec.ts`
- Modify: `docs/decisions.md`, `docs/questions-cliniques.md` (question 60 if a step stalls)
- Create: `docs/validation/demo/*.png`

- [ ] **Step 1: Write the e2e test** `test('démo complète : geste de référence sans erreur')` (mobile, ×4, timeout 5 min):
  - `simDebug.demo.status` becomes `'done'`;
  - `simDebug.errors` is empty;
  - the crown is out (`extracted >= 1`);
  - `fragments` counts the two roots as separate parts;
  - the bridge thickness logged just before the crown fracture is in [0.5, 1.5] mm (`simDebug.demo.bridgeMm`).
- [ ] **Step 2:** Run it. If it stalls, read `simDebug.demo.why`:
  - head stop: record the measured depth in question 60 and stop there; do not change the clinical values;
  - anything else: debug with superpowers:systematic-debugging.
- [ ] **Step 3:** Capture one phone screenshot per step into `docs/validation/demo/` (scratch script, like `fissure-demo.cjs`) and look at each one.
- [ ] **Step 4:** Run everything:
  - `npx prettier --check .`, `npx tsc --noEmit`, `npx eslint .`;
  - `npx vitest run`;
  - `npm run build && npx playwright test --trace off`.

  All pass.

- [ ] **Step 5:** Record in `docs/decisions.md` the bone volume removed per step (the reference), then commit: `Demo: full reference run validated`.
- [ ] **Step 6:** Push to `claude/new-session-6c8i6e`, then:
  - `npm run build:standalone`;
  - republish the private artifact (`publish_files`, mode replace, `index.html` + `assets/*`);
  - send the screenshots to Binya.

  No merge to `main`, no deployment.
