# M3 partie 1 : incision, décollement, écarteur, nerf lingual — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the simulated flap with a real one. The operator incises the gingiva with a blade 15, elevates the buccal flap with a Molt elevator and holds it with a Minnesota retractor. The four soft-tissue errors (`LINGUAL_INCISION`, `FLAP_TEAR`, `LINGUAL_RETRACTOR`, `LINGUAL_NERVE`) become active, and the demo starts with the flap.

**Architecture:** The gingiva stays as voxels (label `SoftTissue`, 10).

- Two pure modules:
  - `src/sim/incision.ts`: the cut and its evaluation;
  - `src/sim/flap.ts`: progressive elevation, tear, reflection and restoration of the flap voxels.
- One pure check module, `src/sim/softTissueChecks.ts`, for the nerve tube and the retractor side.
- The generator writes a reference flap into the case landmarks.
- `App` wires the gestures, blocks the bur and elevators on gingiva still in place, and draws the reflected flap as its own mesh, like a luxated part.
- The rules get a new `contactStep` event.

**Tech Stack:** TypeScript, three.js, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-10-m3-incision-lambeau-design.md`. Also see `docs/SPEC-simulateur-38.md` §5, §6 and §9.

## Global Constraints

- UI 100 % French; code and comments in English. Budget 0 €.
- Every clinical value goes in `content/*.json` with a `source`. Unsourced values say « à valider ». Non-clinical settings say « non clinique ».
- Reminders are messages, never errors. Their texts live in `content/ui.json` and are quoted verbatim from the spec:
  - « Décollez d'abord le lambeau. »
  - « Posez l'écarteur. »
- Same gesture with a finger and with the mouse: press and drag on the field, as for the bur.
- The full demo must end with `status: 'done'`, no error, 3 extractions and 0 fragments.
- Nothing is merged into `main` or deployed without Binya's agreement. Push only to `claude/new-session-6c8i6e`.
- Commit messages end with the two attribution lines from the session reminder. No model identifier goes in any repository content.
- Case A (`procedural`) is the simulator's case. Case B (`atlas`) must still generate, and its tests must pass.

## Review Focus

1. **Skipping ahead in the demo bar.** Someone skips to a drilling step before the flap is raised. The demo should raise the flap at once and then play the step, never stall on the gingiva. The test is in Task 6.
2. **The retractor is taken back after drilling.** The flap falls back over bone that has been drilled away. Restoring it must only put back flap voxels, never overwrite bone, tooth or air left by drilling with gingiva in the wrong place. The test is in Task 3.
3. **The elevator is held against a torn edge.** `FLAP_TEAR` must be recorded once per episode, not every frame. Likewise, the « Posez l'écarteur » / « Décollez d'abord le lambeau » reminders are shown once per press, not every frame. The tests are in Task 4 and Task 5.
4. **A tap with the scalpel, or a stroke dragged across air or tooth.** A zero-length segment cuts a dot without throwing. A stroke never changes a voxel that is not gingiva. The tests are in Task 2.
5. **Gingiva beside the bur's shaft, not under its tip.** A Zekrya cutting the crown passes lingual gingiva left in place along its length. It must not be blocked. Only gingiva at the tip blocks it. The test is in Task 5. The full demo in Task 6 is the real check.

---

### Task 1: Content, tools, reference flap in the case

**Files:**

- Modify:
  - `content/tools.json`: new array `softTissue`.
  - `content/case-procedural.json`: new section `flap`.
  - `content/tuning.json`: new section `flap`.
  - `content/errors.json`.
  - `content/ui.json`.
  - `src/anatomy/caseFormat.ts`.
  - `src/anatomy/procedural/generateCase.ts`.
  - `src/tools/ToolState.ts`.
- Test:
  - `tests/unit/tools.test.ts`.
  - `tests/unit/proceduralCase.test.ts`.

**Interfaces:**

- Produces in `src/anatomy/caseFormat.ts`:

  ```ts
  /** Reference flap (Binya, question 15; Kumar 2014). Polylines on the outer gingiva surface. */
  export interface FlapLandmarks {
    /** Buccal gingival margin of the 37, mesial → distal. */
    intrasulcular: Vec3[];
    /** Along the crest, from the distal of the 37 to over the distal of the 38 crown. */
    crest: Vec3[];
    /** Buccal, from the crest's end along the external oblique line. */
    release: Vec3[];
    /** Mesial contact of the 37 (x, mm): the flap stops there, without a tear. */
    mesialX: number;
    /** Vestibule fold (y, mm): gingiva below it does not lift (the flap's hinge). */
    hingeY: number;
  }
  ```

  `CaseLandmarks.flap?: FlapLandmarks`. It is optional, like `rootSectionPlane`.

- Produces in `src/tools/ToolState.ts`:

  ```ts
  export type SoftToolRole = 'incision' | 'elevation' | 'retraction';
  export interface SoftToolDef {
    id: string; name: string; shortcut: string; role: SoftToolRole;
    /** Width of the working end (mm): cut width (blade), reach (elevator), blade (retractor). */
    workingWidthMm: number;
    bladeLengthMm: number; shaftLengthMm: number; gripMm: number;
    maxTilt: number; defaultTilt: number;
  }
  export const SOFT_TOOLS: SoftToolDef[];
  // ToolState:
  get softTool(): SoftToolDef | null;
  ```

- [ ] **Step 1: Write the failing tests**

  In `tests/unit/tools.test.ts`:

  ```ts
  it('three soft-tissue instruments, each sourced, with free shortcuts', () => {
    expect(SOFT_TOOLS.map((t) => [t.id, t.role, t.shortcut])).toEqual([
      ['scalpel-15', 'incision', 'b'],
      ['molt', 'elevation', 'd'],
      ['minnesota', 'retraction', 'e'],
    ]);
    const all = [...BURS, ...ELEVATORS, ...FORCEPS, ...SOFT_TOOLS].map((t) => t.shortcut);
    expect(new Set(all).size).toBe(all.length);
    for (const t of toolsJson.softTissue)
      for (const v of Object.values(t))
        if (v && typeof v === 'object' && 'value' in v) expect(v.source).toMatch(/\S/);
  });
  ```

  In `tests/unit/proceduralCase.test.ts`, inside describe 'procedural mandible (approach A)', add `it('reference flap: …')`. It checks, on `caseA.info.landmarks.flap`:

  1. `intrasulcular` runs from x ≤ mesial of the 37 + 1 to x ≥ distal of the 37 − 1. Its z is buccal of the 37's axis by more than 3 mm.
  2. `crest[0]` is within 1.5 mm of `intrasulcular.at(-1)`.
  3. The polyline length of `crest` + `release` is in [15, 19].
  4. Every `release` point after the first is more buccal (larger z) than `crest.at(-1)`.
  5. Each point of the three polylines lies within 0.75 mm of a voxel with label `SoftTissue` and density > 127.5.
  6. `hingeY` = crest y − `softTissue.extentBelowCrestMm` + `flap.hingeBandMm`.

  Also add one line to the atlas describe: `caseB.info.landmarks.flap` is defined.

- [ ] **Step 2: Run the tests to verify they fail**

  Run: `npx vitest run tests/unit/tools.test.ts tests/unit/proceduralCase.test.ts`

  Expected: FAIL on `SOFT_TOOLS` missing and `landmarks.flap` undefined.

- [ ] **Step 3: Content**

  - **`tools.json` `softTissue`**: three entries `{id, name, shortcut, role, workingWidthMm, bladeLengthMm, shaftLengthMm, gripMm, defaultTiltDeg, maxTiltDeg}`, each value a `{value, source}`.
    - Names: « Bistouri lame 15 », « Décolleur de Molt », « Écarteur de Minnesota ».
    - Source the blade 15, Molt n° 9 and Minnesota dimensions from manufacturers' catalogues with WebSearch, citing the catalogue. Any dimension not found is the proposal marked « à valider (proposition de Claude) ».
    - The scalpel's `workingWidthMm` is the cut width: 0.5, « à valider (spec M3 : de l'ordre de 0,5 mm) » unless a source is found.
    - Drawing-only lengths are « dessin (non clinique) ».
  - **`case-procedural.json` `flap`**:
    - `distalIncisionMm` `[15, 19]`, source Kumar 2014, doi:10.4103/0976-237X.132308 (Ward, Koener).
    - `lingualIncisionMarginMm` 2, « à valider (proposition de Claude ; spécification §6 : angle de l'incision rétromolaire, ici distance en lingual de la ligne de crête) ».
    - `distalLingualStripMm` 3, « à valider par Binya (proposition de Claude, 10/12/2026 : « décoller un peu en distal ») ».
    - `hingeBandMm` 1, « non clinique ».
    - `obliqueLineBelowCrestMm`: the height below the crest at which the oblique line is taken. Proposal 2, « non clinique, déduit de l'écart vestibulaire du cas, à confirmer par Binya ».
  - **`tuning.json` `flap`**, all « non clinique »:
    - `reflectDeg` 110;
    - `stripReflectDeg` 60;
    - `incisionTolMm` 1.0;
    - `segmentCoverFraction` 0.8;
    - `envelopeTolMm` 0.5;
    - `remeshMs` 100.
  - **`errors.json`**: set `active: true` on `LINGUAL_NERVE`, `LINGUAL_INCISION`, `LINGUAL_RETRACTOR` and `FLAP_TEAR`.
    - Add `consequence` and `explanation` in French, like the active errors.
    - `LINGUAL_INCISION` cites Kumar 2014 and the spec §6 line.
    - `FLAP_TEAR`'s `sources` stays `[]` with the explanation « à valider ».
  - **`ui.json` `reminders`**:
    - `liftFlapFirst`: « Décollez d'abord le lambeau. »
    - `placeRetractor`: « Posez l'écarteur. »
    - `incisionIncomplete`: « Incision incomplète : {segments}. »
    - `segmentNames`: `{intrasulcular: "intrasulculaire", crest: "crête", release: "décharge"}`.
  - **`ui.json` `help`**: the three new shortcuts (B, D, E).

- [ ] **Step 4: Implement**

  - **`SOFT_TOOLS` and `ToolState.softTool`**: as for `ELEVATORS`, degrees converted to radians.
  - **The generator's `landmarks.flap`**, computed once the volume is final, for both models.
    - `intrasulcular`: x from the 37's mesial to distal contact, at y = 37 CEJ y + `softTissue.marginAboveCej37Mm`. Each point is pushed buccally until it leaves the tooth and lands on the outer gingiva surface.
    - `crest`: x from the distal of the 37 to over the distal of the 38 crown. At each x, the highest point of the gingiva surface across z (the ridge).
    - `release`: a straight segment from `crest.at(-1)` to a point of the external oblique line.
      - The oblique line at x is the most buccal bone point at y = crest − `obliqueLineBelowCrestMm`, lifted to the gingiva surface.
      - Choose its x so that crest + release = 17 mm, the middle of 15–19.
    - `mesialX`: the mesial contact of the 37.
    - `hingeY`: as in the test.

- [ ] **Step 5: Run the tests to verify they pass**

  Run: `npx vitest run`

  Expected: all pass. Atlas generation may add a few seconds.

- [ ] **Step 6: Commit**

  `git commit -m "M3 : instruments des tissus mous, lambeau de référence dans le cas, erreurs activées"`

---

### Task 2: Incision (pure)

**Files:**

- Create: `src/sim/incision.ts`.
- Test: `tests/unit/incision.test.ts`. Use a small synthetic volume: a slab of bone under 2.5 mm of gingiva, a tooth block standing through it, spacing 0.25.

**Interfaces:**

- Consumes: `FlapLandmarks` (Task 1).

- Produces:

  ```ts
  export interface IncisionParams {
    halfWidthMm: number;
    depthMm: number;
  }
  /** Cut mask over the volume: 1 where the blade opened the gingiva (or the flap tore). */
  export type CutMask = Uint8Array;
  /**
   * Opens the solid SoftTissue voxels within `halfWidthMm` of the quad swept by the segment
   * a→b along `axis` over `depthMm` (full thickness: only gingiva is ever changed). Sets their
   * density to 0 and marks them in `cut`. a === b cuts a dot.
   */
  export function incise(
    vol: VoxelVolume,
    cut: CutMask,
    a: Vec3,
    b: Vec3,
    axis: Vec3,
    p: IncisionParams,
  ): { opened: number[]; changed: VoxelBox | null };
  export type SegmentId = 'intrasulcular' | 'crest' | 'release';
  export type SegmentStatus = 'ok' | 'incomplete' | 'missing';
  /** Samples each reference polyline every 0.5 mm; a sample is covered when a cut voxel lies within tolMm. */
  export function evaluateIncision(
    vol: VoxelVolume,
    cut: CutMask,
    ref: FlapLandmarks,
    tolMm: number,
    coverFraction: number,
  ): Record<SegmentId, SegmentStatus>;
  /** z of the crest line at x: crest[0].z before it, the crest polyline, then its last z. */
  export function crestZAt(ref: FlapLandmarks, x: number): number;
  /** Any of `points` behind the 37 (x > crest[0].x) and lingual of the crest line by > marginMm. */
  export function incisionGoesLingual(
    points: Vec3[],
    ref: FlapLandmarks,
    marginMm: number,
  ): boolean;
  ```

  Status rules: `ok` when covered ≥ `coverFraction`; `missing` when covered < 0.2; otherwise `incomplete`.

- [ ] **Step 1: Write the failing tests**
  1. `incise opens the gingiva along the stroke down to the bone, and nothing else`:
     - every opened index had label `SoftTissue`;
     - no bone or tooth voxel changes density;
     - voxels at 1 mm from the stroke are untouched.
  2. `a tap (a === b) cuts a dot without throwing`: `opened.length` > 0 and ≤ 10 at 0.25 mm.
  3. `evaluateIncision: ok for the three reference segments cut, missing for an uncut one, incomplete for a release cut over half its length`.
  4. `cuts in several strokes and in any order give the same evaluation`.
  5. `incisionGoesLingual`:
     - true for a point 2.5 mm lingual of the crest line behind the 37;
     - false at 1.5 mm;
     - false for a point lingual but mesial of `crest[0]`.

- [ ] **Step 2: Run to verify failure**

  Run: `npx vitest run tests/unit/incision.test.ts`

  Expected: FAIL, module not found.

- [ ] **Step 3: Implement `src/sim/incision.ts`**

  Bounding box of the quad expanded by the half width. For each voxel, distance to the quad: project onto the plane spanned by (b − a) and `axis`, clamp to the parallelogram, then measure the distance. When a = b, use the segment along `axis`.

- [ ] **Step 4: Run to verify pass**

  Run: `npx vitest run tests/unit/incision.test.ts`

  Expected: PASS.

- [ ] **Step 5: Commit**

  `git commit -m "M3 : incision de pleine épaisseur et évaluation du tracé (module pur)"`

---

### Task 3: Flap: progressive elevation, tear, reflection (pure)

**Files:**

- Create: `src/sim/flap.ts`.
- Test: `tests/unit/flap.test.ts`. Use the synthetic volume of Task 2, extended:
  - a crest along x;
  - buccal and lingual gingiva down to a fold;
  - a tooth-37 block at the mesial end.
  - Build the reference `FlapLandmarks` for it by hand.

**Interfaces:**

- Consumes: `CutMask`, `incise`, `crestZAt` (Task 2); `FlapLandmarks` (Task 1).

- Produces:

  ```ts
  export interface FlapParams {
    reachMm: number; // Molt working width / 2
    distalLimitMm: number; // distalIncisionMm max (19) + envelopeTolMm, behind crest[0].x
    stripMm: number; // distalLingualStripMm
    envelopeTolMm: number;
  }
  export interface ElevateResult {
    lifted: number;
    torn: number;
    tornAt: Vec3 | null;
    changed: VoxelBox | null;
  }
  export class FlapState {
    readonly cut: CutMask; // shared with incise()
    constructor(vol: VoxelVolume, ref: FlapLandmarks, p: FlapParams);
    /** Lifts, step by step, the gingiva the elevator reaches (see rule below). */
    elevate(vol: VoxelVolume, tip: Vec3): ElevateResult;
    /** Buccal flap off the bone (true) or back in place (false); the lingual strip stays lifted. */
    setReflected(vol: VoxelVolume, on: boolean): VoxelBox | null;
    readonly reflected: boolean;
    isLifted(idx: number): boolean;
    /** 0..1: (crest y − lowest lifted buccal y) / (crest y − hingeY). */
    openFraction(): number;
    /** Lifted voxels as two pieces to draw (LuxatedPart-like boxes), with their pivot lines. */
    pieces(vol: VoxelVolume): { buccal: FlapPiece | null; strip: FlapPiece | null };
  }
  export interface FlapPiece {
    part: LuxatedPart;
    hinge: { point: Vec3; dir: Vec3 };
  }
  ```

**Elevation rule:**

- The candidates are solid `SoftTissue` voxels within `reachMm` of the tip, not lifted and not cut, with y ≥ `hingeY` and x ≥ `mesialX`.
  - Below the hinge, or mesial of the 37, there is simply nothing to lift: no tear.
- Seeds are the candidates 6-adjacent to a lifted or cut voxel.
- Breadth-first search goes from the seeds through the candidates.
- A reached voxel **tears** when it is:
  - outside the envelope, or
  - 6-adjacent to a solid `Tooth37` voxel (an uncut intrasulcular attachment).
- The envelope is:
  - x ≤ `crest[0].x` + `distalLimitMm`, and
  - lingual distance `crestZAt(x) − z` ≤ `stripMm` behind `crest[0].x`, and ≤ `envelopeTolMm` elsewhere.
- A torn voxel is opened (density 0, marked in `cut`) and does not spread the search further.
- Other reached voxels are lifted:
  - Buccal ones (lingual distance ≤ 0) are removed from the volume while the flap is reflected. `elevate` reflects the flap.
  - Strip ones are removed for good.
  - Their density is saved for `setReflected(false)`.
- `setReflected(false)` restores the saved density only where the voxel is still `SoftTissue` with density 0. It never writes over a voxel whose label is not `SoftTissue`.

**Steps:**

- [ ] **Step 1: Write the failing tests**
  1. `with the three reference cuts, elevating along the flap lifts it without a tear`:
     - sweep the tip over a grid of the buccal envelope;
     - `torn` stays 0;
     - every solid buccal `SoftTissue` voxel above `hingeY` between `mesialX` and the release is lifted.
  2. `without the crest cut, elevation reaching the lingual side tears (FLAP_TEAR case)`: torn > 0, `tornAt` lingual.
  3. `without the release, elevating beyond distalLimitMm tears`.
  4. `without the intrasulcular cut, lifting at the 37's collar tears`.
  5. `the lingual strip lifts up to stripMm without a tear, and tears beyond`.
  6. `nothing lifts from untouched gingiva without a cut: no seed`.
  7. `setReflected(false) after bone under the flap was drilled restores only flap voxels`:
     - lift and reflect;
     - set some bone voxels under the flap to density 0 (drilled);
     - restore;
     - those bone voxels keep label `Cortical` and density 0, and every lifted voxel is back to its saved density.
  8. `openFraction grows from 0 to 1 as elevation goes down to the hinge`.

- [ ] **Step 2: Run to verify failure**

  Run: `npx vitest run tests/unit/flap.test.ts`

  Expected: FAIL, module not found.

- [ ] **Step 3: Implement `src/sim/flap.ts`**

  The pieces are boxes copied like `LuxatedPart` (see `src/sim/luxation.ts:79`), `offset` [0, 0, 0].
  - The buccal hinge is the line along the crest's mean direction through (x of the flap's middle, `hingeY`, the most buccal lifted z at `hingeY`).
  - The strip's hinge is along the crest line at `stripMm` lingual, at the gingiva top.

- [ ] **Step 4: Run to verify pass**

  Run: `npx vitest run tests/unit/flap.test.ts`

  Expected: PASS.

- [ ] **Step 5: Commit**

  `git commit -m "M3 : décollement progressif, déchirure, lambeau rabattu et remis en place (module pur)"`

---

### Task 4: Soft-tissue checks and rules

**Files:**

- Create: `src/sim/softTissueChecks.ts`.
- Modify:
  - `src/sim/events.ts`;
  - `src/rules/RuleEngine.ts`;
  - `src/sim/drilling.ts`: the new tip test, next to `sdBur`.
- Test:
  - `tests/unit/softTissueChecks.test.ts`;
  - `tests/unit/rules.test.ts`.

**Interfaces:**

- Consumes: `crestZAt` (Task 2).

- Produces:

  ```ts
  // softTissueChecks.ts
  /** Any point within radiusMm of the nerve polyline (segments between landmarks.lingualNerve.points). */
  export function inLingualNerve(nerve: CaseLandmarks['lingualNerve'], points: Vec3[]): boolean;
  /** Retractor tip lingual of the crest line (crestZAt) and below the gingiva surface. */
  export function retractorIsLingual(vol: VoxelVolume, ref: FlapLandmarks, tip: Vec3): boolean;
  /** Index of a solid SoftTissue voxel within radiusMm of the tip, or -1. */
  export function gingivaAtTip(vol: VoxelVolume, tip: Vec3, radiusMm: number): number;

  // events.ts — SimEvents gains contactStep
  export interface ContactStepEvent {
    t: number; position: Vec3; toolId: string;
    lingualNerve: boolean; lingualIncision: boolean; lingualRetractor: boolean; flapTear: boolean;
  }

  // RuleEngine
  onContactStep(e: ContactStepEvent): void; // LINGUAL_NERVE, LINGUAL_INCISION, LINGUAL_RETRACTOR, FLAP_TEAR via check()
  ```

  `check()` takes `{ t, position }` instead of `DrillStepEvent`. It only uses those two fields.

- [ ] **Step 1: Write the failing tests**
  - **softTissueChecks:**
    1. `inLingualNerve`: a point on the polyline gives true; a point at `radiusMm` + 0.1 gives false.
    2. `retractorIsLingual`: true for a tip in lingual gingiva behind the 37; false for buccal gingiva.
    3. `gingivaAtTip`: returns an index on gingiva in place and −1 over bone the flap has uncovered.
  - **rules:**
    1. `each soft-tissue error once per episode`: emit 60 steps with `flapTear: true` → one `FLAP_TEAR`; same for the other three.
    2. `LINGUAL_NERVE and LINGUAL_PLATE_PERFORATION can both be recorded`.
    3. Update the existing tests that list all active error ids, if any.

- [ ] **Step 2: Run to verify failure**

  Run: `npx vitest run tests/unit/softTissueChecks.test.ts tests/unit/rules.test.ts`

  Expected: FAIL.

- [ ] **Step 3: Implement**

- [ ] **Step 4: Run to verify pass**

  Run: `npx vitest run`

  Expected: all pass.

- [ ] **Step 5: Commit**

  `git commit -m "M3 : nerf lingual, écarteur lingual, déchirure et incision linguale dans les règles"`

---

### Task 5: App integration

**Files:**

- Modify:
  - `src/app/App.ts`;
  - `src/app/tray.ts`: the tool list, and the reminder ids `LIFT_FLAP_FIRST`, `PLACE_RETRACTOR` and `INCISION_INCOMPLETE` mapped to the `ui.json` texts;
  - `src/app/ui.ts`.
- Create:
  - `src/render/SoftToolRenderer.ts`: blade, Molt end, retractor, drawn from `SoftToolDef` like `ElevatorRenderer`;
  - `src/render/FlapRenderer.ts`: meshes a `FlapPiece` like `App.meshPart`, group `SoftTissue`, and rotates it about its hinge.
- Test: `tests/e2e/smoke.spec.ts`.

**Interfaces:**

- Consumes:
  - Task 2: `incise`, `evaluateIncision`, `incisionGoesLingual`;
  - Task 3: `FlapState`;
  - Task 4: `inLingualNerve`, `retractorIsLingual`, `gingivaAtTip`, `ContactStepEvent`, `RuleEngine.onContactStep`.

- Produces (`AppDebug`):

  ```ts
  flap?: { lifted: number; reflected: boolean; retractor: 'buccal' | 'lingual' | null; incision: Record<SegmentId, SegmentStatus> };
  /** E2e and demo skip: reference incision, full elevation, retractor placed buccally. */
  liftFlap?: () => void;
  ```

**Behaviour to wire:**

1. **End of the simulated flap.** `selectTool()` no longer calls `ui.setSoftTissueHidden()`. The « Gencive » toggles stay.
2. **Scalpel.**
   - The tip comes from a ray from the pointer that stops at the first solid voxel, gingiva included (`raycastVolume` with an empty ignore table).
   - While the pointer is pressed, each sim step calls `incise(prevTip, tip, viewAxis)`, with:
     - `halfWidthMm` = `workingWidthMm` / 2;
     - `depthMm` = `softTissue.thicknessMm` + 1, a non-clinical full-thickness depth.
   - Remesh as for drilling.
   - It emits `contactStep` with `lingualIncision = incisionGoesLingual(opened voxel centres)` and `lingualNerve = inLingualNerve(nerve, [tip])`.
3. **Molt elevator.**
   - On selection, `evaluateIncision`: every segment that is not `ok` gives one `INCISION_INCOMPLETE` reminder. `{segments}` is the French names joined with « , ».
   - Pressed, each step calls `flap.elevate(vol, tip)`. The flap is reflected while it is held.
   - It emits `contactStep` with `flapTear = torn > 0` and the nerve test.
4. **Minnesota retractor.**
   - A press places it at the tip and it stays when another instrument is taken.
   - **Buccal:** the flap is reflected (`setReflected(true)`).
   - **Lingual** (`retractorIsLingual`): it holds nothing and emits `lingualRetractor`.
   - **Picking it up again:** selecting the retractor drops it, and the flap falls back (`setReflected(false)`) until the next press.
   - When the Molt is put down and no retractor is placed buccally, the flap falls back too.
   - The placed retractor is drawn where it was put.
5. **Blocking on gingiva.**
   - **Bur:** before `drillToward`, if `gingivaAtTip(vol, pose.tip, bur.shape.radius)` ≥ 0, nothing is cut.
   - **Elevator or syndesmotome:** same test with `bladeWidthMm / 2`, before `attemptLuxation` and the fracture.
   - One reminder per press: `PLACE_RETRACTOR` if `flap.isLifted(idx)`, else `LIFT_FLAP_FIRST`.
6. **Lingual nerve for every instrument.** The bur emits `contactStep` with `inLingualNerve(nerve, [tip, the working part's centre])` while pressed. The elevators and the forceps emit it with their tip.
7. **Flap drawing.** `FlapRenderer` draws:
   - the buccal piece at `openFraction() × reflectDeg` while the Molt is held;
   - the buccal piece at `reflectDeg` when the retractor holds it;
   - nothing when it is back in place, since its voxels are back in the volume;
   - the strip at `stripReflectDeg`.
   - Remesh the pieces at most every `remeshMs`.
8. **Shortcuts.** b, d and e select the three tools (lower and upper case). The tray lists them in a group « Tissus mous », before the burs.

**Steps:**

- [ ] **Step 1: Write the failing e2e tests** in `tests/e2e/smoke.spec.ts`:
  1. `M3 : la fraise ne coupe pas la gencive en place, rappel « Décollez d'abord le lambeau »`:
     - select the ball bur and press over the 38 buccal bone for 2 s;
     - `removedMm3` stays 0;
     - the reminder text is shown once;
     - no error.
  2. `M3 : incision, décollement et écarteur par le debug, puis la fraise coupe sans erreur`:
     - call `simDebug.liftFlap()`;
     - `flap.reflected` is true and `flap.retractor` is `'buccal'`;
     - all three incision segments are `ok`;
     - the same drilling as the existing test gives `removedMm3` > 0;
     - `errors` is empty.
  3. `M3 : reprendre l'écarteur rabat le lambeau, la fraise est bloquée avec « Posez l'écarteur »`.
  4. `M3 : écarteur posé côté lingual → LINGUAL_RETRACTOR`.
  5. `M3 : la Zekrya qui coupe la couronne n'est pas bloquée par la gencive linguale le long de sa tige`:
     - after `liftFlap()`, a section pass at the 38's cervical plane;
     - tooth is removed.
  6. Update the existing drilling, elevator and forceps e2e tests: they call `simDebug.liftFlap()` once the page is ready.

- [ ] **Step 2: Run to verify failure**

  Run: `npx playwright test --trace off -g "M3"`

  Expected: FAIL.

- [ ] **Step 3: Implement the behaviour above**

  `liftFlap()` uses the same functions as the gestures:
  1. `incise` along the three reference polylines, the axis straight down;
  2. `elevate` over a 1 mm grid of the envelope above `hingeY` and over the strip;
  3. the retractor placed buccally at the hinge's middle.

- [ ] **Step 4: Run to verify pass**

  Run: `npx tsc --noEmit && npx eslint . && npx vitest run && npx playwright test --trace off`

  Expected: all pass. The full-demo test is fixed in Task 6.

- [ ] **Step 5: Check the gestures by hand and with screenshots**

  - Restart `npx vite preview --port 4173 --strictPort` in the background after `npm run build`.
  - Screenshot (Playwright, deviceScaleFactor 1, desktop) at each stage:
    - the incision traced;
    - the flap half elevated;
    - retracted;
    - fallen back.
  - Look at each one.

- [ ] **Step 6: Commit**

  `git commit -m "M3 : bistouri, décolleur et écarteur dans l'app ; la gencive bloque la fraise ; fin du lambeau simulé"`

---

### Task 6: Demo starts with the flap

**Files:**

- Modify:
  - `src/demo/types.ts`: `DemoStepKind` gains `'incise' | 'elevate' | 'retract'`;
  - `src/demo/DemoPlayer.ts`;
  - `src/demo/paths.ts`;
  - `content/demo.json`;
  - `src/app/App.ts`: `demoHost()`.
- Test:
  - `tests/unit/demoPlayer.test.ts`;
  - `tests/unit/demoContent.test.ts`;
  - `tests/unit/demoPaths.test.ts`;
  - `tests/e2e/smoke.spec.ts`: 'démo complète'.

**Interfaces:**

- Consumes:
  - Task 1: `landmarks.flap`;
  - Task 5: `liftFlap()`, and the scalpel, Molt and retractor gestures.

- Produces:

  ```ts
  // paths.ts
  /** Scalpel passes along the three reference polylines (points every 0.5 mm), axis down into the gingiva. */
  export function incisionPasses(ref: FlapLandmarks): Pass[];
  /** Molt passes: rows every 1 mm from the crest cut down to hingeY over the buccal flap, then the strip. */
  export function elevationPasses(vol: VoxelVolume, ref: FlapLandmarks, stripMm: number): Pass[];
  /** Where the retractor goes: buccal, mid-flap, at hingeY + 1 mm. */
  export function retractorPoint(ref: FlapLandmarks): PathPoint;
  // DemoHost gains
  flapReady(): boolean;        // reflected and held by the retractor buccally
  ensureFlapRaised(): void;    // App: liftFlap() when not flapReady()
  ```

  `DemoPlayer.skipTo(n)` calls `host.ensureFlapRaised()` when step n comes after the last flap step.
  - `incise` and `elevate` steps are made of `pass` actions.
  - `retract` is one press at `retractorPoint`, then a release.
  - The `retract` step is done when `host.flapReady()`. Otherwise it stops with a French `why`.

- [ ] **Step 1: Write the failing tests**
  1. **demoContent:** the first three steps are `incise`, `elevate` and `retract`, with the tools `scalpel-15`, `molt` and `minnesota`. Each has a French caption and a non-empty source.
     - Caption sources:
       - incise: Kumar 2014 and Binya's question 15;
       - elevate: Binya 10/12/2026, « décoller un peu en distal »;
       - retract: Pichler 2001 for keeping off the lingual side.
     - All later steps are unchanged.
  2. **demoPaths:** on the procedural case at 0.5 mm:
     - `incisionPasses` covers each reference segment;
     - running `incise` along them gives `evaluateIncision` all `ok` and `incisionGoesLingual` false;
     - running `elevate` along `elevationPasses` gives `torn` 0.
  3. **demoPlayer** with a fake host:
     - `skipTo(5) calls ensureFlapRaised`;
     - `skipTo(1) does not`;
     - `retract stops with a why when flapReady stays false`.

- [ ] **Step 2: Run to verify failure**

  Run: `npx vitest run tests/unit/demo*.test.ts`

  Expected: FAIL.

- [ ] **Step 3: Implement**

  Add the three steps at the head of `content/demo.json`. The demo now has 16 steps.

- [ ] **Step 4: Update the full-demo e2e test**

  - `runDemo(page, 15)`, `steps.at(-1)` is 15.
  - Still expected: 0 errors, `extracted` 3, `fragments` 0, the same `bridgeMm` bounds.
  - Add: `flap.reflected` true, `flap.incision` all `ok`.

- [ ] **Step 5: Run the full check**

  Run: `npx vitest run && npx playwright test --trace off`

  Expected: all pass, the full demo included.

  If a drilling step stalls with the bur blocked by gingiva:
  - Report the position and the step.
  - Do not widen `distalLingualStripMm`: it is Binya's value to validate. Ask instead.

- [ ] **Step 6: Commit**

  `git commit -m "Démo : incision, décollement et écarteur avant le fraisage"`

---

### Task 7: Verification, screenshots, docs, republish

**Files:**

- Modify:
  - `docs/decisions.md`: the M3 part 1 section with the choices of this plan, including:
    - blocking at the tip only;
    - the strip that stays lifted;
    - the distance instead of an angle for `LINGUAL_INCISION`;
    - the envelope of 19 mm behind the 37.
  - `docs/questions-cliniques.md`: new questions for Binya:
    - the `LINGUAL_INCISION` threshold (2 mm lingual of the crest line, or an angle?);
    - the 3 mm strip, still to validate;
    - the instrument dimensions left « à valider »;
    - the height of the external oblique line taken for the release.

- [ ] **Step 1: Run the full check**

  Run: `npx tsc --noEmit && npx eslint . && npx prettier --check . && npx vitest run && npx playwright test --trace off`

  Expected: everything passes. Prettier may only warn on the known `decisions.md` line.

- [ ] **Step 2: Phone screenshots of the demo**

  Screenshot the first three demo steps on the phone (Playwright device, as the demo e2e does): incision, elevation and retractor. Look at each and send them to Binya (SendUserFile).

- [ ] **Step 3: Write the docs and commit**

  `git commit -m "M3 partie 1 : décisions et questions cliniques"`

  Then push to `claude/new-session-6c8i6e`.

- [ ] **Step 4: Republish the main artifact (private, owner-only)**

  Slug `3f6a0bfb-1129-417c-bef6-ecd86256fb71`:
  1. `npm run build:standalone`;
  2. `list_files`;
  3. `publish_files` with mode "replace", sending `index.html` and every file from `find dist-standalone -type f -not -path "*/cases/*"`.

  Do not touch the trial-B artifact.
