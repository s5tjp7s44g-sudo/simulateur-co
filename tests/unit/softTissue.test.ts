import { describe, expect, it, vi } from 'vitest';
import params from '../../content/case-procedural.json';
import {
  generateProceduralCase,
  type ProceduralParams,
} from '../../src/anatomy/procedural/generateCase';
import type { Vec3 } from '../../src/anatomy/caseFormat';
import { VoxelVolume } from '../../src/anatomy/VoxelVolume';
import { Label } from '../../src/anatomy/labels';
import { SoftTissue, type SoftTissueParams } from '../../src/app/softTissue';
import { crestZAt, lingualOfCrest } from '../../src/sim/incision';

// The reference gesture cuts and lifts the whole flap (distal trait along the oblique ridge,
// Binya 14/12/2026): 2-3 s alone, more beside the other suites.
vi.setConfig({ testTimeout: 30_000 });

// Case A (procedural mandible) at the app's resolution: on a 0.5 mm grid the 0.25 mm-wide blade
// misses the gingiva beside the steep wall of the operculum.
const q = structuredClone(params) as unknown as ProceduralParams;
(q.mandible as Record<string, { value: unknown }>).model = { value: 'procedural' };
const { info, volume } = generateProceduralCase(q, { spacingMm: 0.25 });
const ref = info.landmarks.flap!;
const P: SoftTissueParams = {
  cut: { halfWidthMm: 0.25, depthMm: params.softTissue.thicknessMm.value + 1 },
  reachMm: 4,
  stripMm: params.flap.distalLingualStripMm.value,
  envelopeTolMm: 0.5,
  incisionTolMm: 1,
  coverFraction: 0.8,
  lingualMarginMm: params.flap.lingualIncisionMarginMm.value,
  maxStrokeStepMm: 1.5,
};
const fresh = (reachMm = P.reachMm) => {
  const vol = new VoxelVolume({
    ...volume,
    labels: volume.labels.slice(),
    density: volume.density.slice(),
  });
  return { vol, soft: new SoftTissue(vol, ref, { ...P, reachMm }) };
};
const DOWN: Vec3 = [0, -1, 0];
/** The three reference cuts, straight down, through the scalpel's own function. */
const cutReference = (vol: VoxelVolume, soft: SoftTissue): void => {
  for (const poly of [ref.intrasulcular, ref.crest, ref.release])
    for (let n = 1; n < poly.length; n++) soft.cut(vol, poly[n - 1]!, poly[n]!, DOWN);
};
/**
 * Centre of the most buccal solid gingiva voxel at (x, y) outside the bone or tooth (coming from
 * the cheek), or null if the first solid tissue met is not gingiva.
 */
const gumOnBone = (vol: VoxelVolume, x: number, y: number): Vec3 | null => {
  const [i, j] = vol.worldToVoxel([x, y, 0]);
  for (let k = vol.nz - 1; k >= 0; k--) {
    const idx = vol.index(i, j, k);
    if (vol.density[idx]! <= 127.5) continue;
    return vol.labels[idx] === Label.SoftTissue ? vol.voxelToWorld(i, j, k) : null;
  }
  return null;
};
/** Centre of the solid gingiva voxel at (x, y) most buccal (side 1) or most lingual (-1). */
const gumAt = (vol: VoxelVolume, x: number, y: number, side: 1 | -1): Vec3 => {
  const [i, j] = vol.worldToVoxel([x, y, 0]);
  for (let n = 0; n < vol.nz; n++) {
    const k = side > 0 ? vol.nz - 1 - n : n;
    const idx = vol.index(i, j, k);
    if (vol.labels[idx] === Label.SoftTissue && vol.density[idx]! > 127.5)
      return vol.voxelToWorld(i, j, k);
  }
  throw new Error(`no gingiva at ${x}, ${y}`);
};
/** A solid gingiva voxel's centre buccal of the crest line, in the flap (x between the 37's). */
const buccalGum = (vol: VoxelVolume): Vec3 => {
  const x = (ref.mesialX + ref.crest[0]![0]) / 2;
  for (let k = vol.nz - 1; k >= 0; k--)
    for (let j = 0; j < vol.ny; j++) {
      const [i] = vol.worldToVoxel([x, 0, 0]);
      const idx = vol.index(i, j, k);
      const w = vol.voxelToWorld(i, j, k);
      if (w[1] < ref.hingeY + 2 || w[2] < crestZAt(ref, x)) continue;
      if (vol.labels[idx] === Label.SoftTissue && vol.density[idx]! > 127.5) return w;
    }
  throw new Error('no buccal gingiva');
};

describe('SoftTissue on case A', () => {
  it('liftReference: the three cuts ok, the flap lifted without a tear, held buccally', () => {
    const { vol, soft } = fresh();
    const at = buccalGum(vol);
    const r = soft.liftReference(vol);
    expect(r.torn).toBe(0);
    expect(r.opened).toBeGreaterThan(0);
    expect(r.lifted).toBeGreaterThan(1000);
    expect(soft.incision(vol)).toEqual({ intrasulcular: 'ok', crest: 'ok', release: 'ok' });
    expect(soft.flap.reflected).toBe(true);
    expect(soft.retractor?.side).toBe('buccal');
    expect(soft.retractor?.underLingual).toBe(false);
    // Gingiva no longer stops an instrument on the buccal flap's bone.
    expect(soft.blockedAt(vol, at, 1.15)).toBeNull();
  });

  /** 38 enamel or dentin above the cervical plane (the crown), solid. */
  const crown38 = (vol: VoxelVolume, i: number, j: number, k: number): boolean => {
    const c = info.landmarks.axis38.point;
    const u = info.landmarks.axis38.direction;
    const idx = vol.index(i, j, k);
    const l = vol.labels[idx];
    if ((l !== Label.Enamel38 && l !== Label.Dentin38) || vol.density[idx]! <= 127.5) return false;
    const p = vol.voxelToWorld(i, j, k);
    return (p[0] - c[0]) * u[0] + (p[1] - c[1]) * u[1] + (p[2] - c[2]) * u[2] >= 0;
  };

  it('liftReference uncovers the whole 38 crown (crest to its distal, strip to its lingual)', () => {
    // Controller ruling, 11/12/2026: no column whose top solid voxel is gingiva over the 38's
    // crown, anywhere on the crown. Binya: « On peut décoller un peu en lingual aussi ».
    const { vol, soft } = fresh();
    expect(soft.liftReference(vol).torn).toBe(0);
    const covered: Vec3[] = [];
    for (let k = 0; k < vol.nz; k++)
      for (let i = 0; i < vol.nx; i++) {
        let j = vol.ny - 1;
        while (j >= 0 && vol.density[vol.index(i, j, k)]! <= 127.5) j--;
        if (j < 0 || vol.labels[vol.index(i, j, k)] !== Label.SoftTissue) continue;
        for (let jj = j; jj >= 0; jj--)
          if (crown38(vol, i, jj, k)) {
            covered.push(vol.voxelToWorld(i, j, k));
            break;
          }
      }
    expect(covered.length, JSON.stringify(covered.slice(0, 5))).toBe(0);
  });

  it('after the lift, a line of sight to the exposed crown stops on it, not on cuts in mid-air', () => {
    // The cut mask keeps the cuts made in gingiva since lifted: those voxels float above the
    // crown with nothing solid next to them and are not an incision to rest on any more.
    const { vol, soft } = fresh();
    soft.liftReference(vol);
    const firstSolid = (o: Vec3, d: Vec3, max: number): number => {
      for (let t = 0; t <= max; t += vol.spacing / 2) {
        const [i, j, k] = vol.worldToVoxel([o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t]);
        if (vol.inBounds(i, j, k) && vol.density[vol.index(i, j, k)]! > 127.5) return t;
      }
      return Infinity;
    };
    const early: string[] = [];
    let aimed = 0;
    for (const raw of [
      [0, -1, 0],
      [-0.3, -0.8, 0.5],
    ] as Vec3[]) {
      const n = Math.hypot(...raw);
      const d: Vec3 = [raw[0] / n, raw[1] / n, raw[2] / n];
      for (let x = 15.5; x <= 25; x += 0.5)
        for (let z = 12; z <= 24; z += 0.5) {
          // Top solid voxel of the column, if it is the 38's crown.
          const [i, , k] = vol.worldToVoxel([x, 0, z]);
          let j = vol.ny - 1;
          while (j >= 0 && vol.density[vol.index(i, j, k)]! <= 127.5) j--;
          if (j < 0 || !crown38(vol, i, j, k)) continue;
          const top = vol.voxelToWorld(i, j, k);
          const o: Vec3 = [top[0] - d[0] * 20, top[1] - d[1] * 20, top[2] - d[2] * 20];
          const hit = firstSolid(o, d, 25);
          if (hit === Infinity) continue;
          aimed++;
          const onCut = soft.incisionOnRay(vol, o, d, hit);
          if (!onCut) continue;
          const t = (onCut[0] - o[0]) * d[0] + (onCut[1] - o[1]) * d[1] + (onCut[2] - o[2]) * d[2];
          // A cut against a solid surface may stop the ray a voxel short along an oblique ray.
          if (hit - t > 1)
            early.push(`${onCut.map((v) => v.toFixed(2))} (${(hit - t).toFixed(1)})`);
        }
    }
    expect(aimed).toBeGreaterThan(100);
    expect(early, `${early.length} rays stopped early`).toEqual([]);
  });

  it('the lingual strip lies along the crest only, not lingual of the release', () => {
    const { vol, soft } = fresh();
    const crestEndX = Math.max(...ref.crest.map((p) => p[0])) + P.envelopeTolMm;
    // Lingual of each release segment's middle, 1 and 3 mm across it, on the gingiva's height.
    let checked = 0;
    for (let n = 1; n < ref.release.length; n++) {
      const a = ref.release[n - 1]!;
      const b = ref.release[n]!;
      const l = Math.hypot(b[0] - a[0], b[2] - a[2]);
      for (const d of [1, 3]) {
        const p: Vec3 = [
          (a[0] + b[0]) / 2 + (d * (b[2] - a[2])) / l,
          (a[1] + b[1]) / 2,
          (a[2] + b[2]) / 2 - (d * (b[0] - a[0])) / l,
        ];
        if (p[0] <= crestEndX + vol.spacing) continue;
        const [i, j, k] = vol.worldToVoxel(p);
        expect(soft.flap.envelopePart(vol, i, j, k), `at ${p}`).toBeNull();
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(4);
    // Lingual of the crest, within the strip: still strip.
    const m = ref.crest[Math.floor(ref.crest.length / 2)]!;
    const [i, j, k] = vol.worldToVoxel([m[0], m[1], m[2] - 1]);
    expect(soft.flap.envelopePart(vol, i, j, k)).toBe('strip');
  });

  it('the strip width is the crest-to-crown lingual distance on case A, + tolerance, rounded', () => {
    // Controller ruling, 11/12/2026: measured on case A only (case B is not used).
    const vol = new VoxelVolume(volume);
    const crestOnly = { ...ref, release: [] };
    const x0 = ref.crest[0]![0];
    const x1 = Math.max(...ref.crest.map((p) => p[0])) + P.envelopeTolMm;
    let widest = -Infinity;
    for (let k = 0; k < vol.nz; k++)
      for (let j = 0; j < vol.ny; j++)
        for (let i = 0; i < vol.nx; i++) {
          if (!crown38(vol, i, j, k)) continue;
          const p = vol.voxelToWorld(i, j, k);
          if (p[0] <= x0 || p[0] > x1) continue;
          widest = Math.max(widest, lingualOfCrest(crestOnly, p));
        }
    expect(P.stripMm).toBe(Math.ceil((widest + P.envelopeTolMm) * 2) / 2);
  });

  it('the gingiva in place stops an instrument: lift it first, then place the retractor', () => {
    const { vol, soft } = fresh();
    const at = buccalGum(vol);
    expect(soft.blockedAt(vol, at, 1.15)).toBe('LIFT_FLAP_FIRST');
    soft.liftReference(vol);
    expect(soft.blockedAt(vol, at, 1.15)).toBeNull();
    // The retractor taken back: the flap falls back onto the bone.
    soft.pickUpRetractor(vol);
    expect(soft.flap.reflected).toBe(false);
    expect(soft.blockedAt(vol, at, 1.15)).toBe('PLACE_RETRACTOR');
    expect(soft.buccalAngle(110)).toBeNull();
  });

  it('the Molt reflects while held; released without the retractor, the flap falls back', () => {
    const { vol, soft } = fresh();
    const at = buccalGum(vol);
    soft.liftReference(vol);
    soft.pickUpRetractor(vol);
    soft.elevate(vol, at);
    expect(soft.flap.reflected).toBe(true);
    expect(soft.buccalAngle(110)).toBeCloseTo(110 * soft.flap.openFraction());
    soft.releaseMolt(vol);
    expect(soft.flap.reflected).toBe(false);
  });

  it('a retractor pressed on the lingual gingiva holds nothing and is LINGUAL_RETRACTOR', () => {
    const { vol, soft } = fresh();
    const x = ref.crest[ref.crest.length - 1]![0] + 1;
    const z = crestZAt(ref, x) - 7;
    // Resting on the lingual gingiva's surface, pressed down into it.
    let tip: Vec3 | null = null;
    for (let y = 45; y > 10 && !tip; y -= 0.25) {
      const [i, j, k] = vol.worldToVoxel([x, y, z]);
      if (!vol.inBounds(i, j, k)) continue;
      const idx = vol.index(i, j, k);
      if (vol.labels[idx] === Label.SoftTissue && vol.density[idx]! > 127.5) tip = [x, y + 0.25, z];
    }
    expect(tip).not.toBeNull();
    const r = soft.placeRetractor(vol, tip!, [0, -1, 0]);
    expect(r.side).toBe('lingual');
    expect(soft.retractor?.underLingual).toBe(true);
    expect(soft.flap.reflected).toBe(false);
  });

  // The envelope flap's textbook elevation over the 37: the Molt on the buccal gingiva, from the
  // margin down to the vestibule, after the three reference cuts; each press goes to the gingiva
  // still on the bone there (outside, it is the inner layer left by the press before).
  it.each([1.5, 4])(
    'reach %s mm: sweeping the buccal gingiva over the 37 tears nothing',
    (reach) => {
      for (const x of [8, 12]) {
        const { vol, soft } = fresh(reach);
        cutReference(vol, soft);
        let torn = 0;
        let lifted = 0;
        for (let y = 27; y >= 22 - 1e-9; y -= 0.5)
          for (let n = 0; n < 4; n++) {
            const tip = gumOnBone(vol, x, y);
            if (!tip) break;
            const r = soft.elevate(vol, tip);
            torn += r.torn;
            lifted += r.lifted;
          }
        expect(torn, `x ${x}`).toBe(0);
        expect(lifted, `x ${x}`).toBeGreaterThan(0);
        // Nothing left on the bone buccally from the margin to the vestibule.
        for (const y of [27, 24, 22]) expect(gumOnBone(vol, x, y), `x ${x} y ${y}`).toBeNull();
      }
    },
  );

  it("a press on the 37's lingual gingiva lifts nothing as the flap", () => {
    const { vol, soft } = fresh();
    cutReference(vol, soft);
    const tip = gumAt(vol, 10, 27, -1);
    const buccal: Vec3[] = [];
    for (let y = 27; y >= 22 - 1e-9; y -= 0.5) buccal.push(gumAt(vol, 10, y, 1));
    for (const t of buccal) soft.elevate(vol, t);
    expect(soft.lifted).toBeGreaterThan(0);
    const before = soft.lifted;
    const r = soft.elevate(vol, tip);
    expect(r.lifted).toBe(0);
    expect(soft.lifted).toBe(before);
    expect(soft.flap.isLifted(vol.index(...vol.worldToVoxel(tip)))).toBe(false);
  });

  // The mouse cuts along the line of sight, oblique to the gingiva: the stroke's course on the
  // surface says whether it goes lingually, not the depth the blade reaches along that line.
  it('a release traced on the line with an oblique blade is not lingual; 3 mm lingual is', () => {
    const { vol, soft } = fresh();
    const oblique: Vec3 = [0.3 / 1.01, -0.8 / 1.01, -0.5 / 1.01];
    let lingual = false;
    for (let n = 1; n < ref.release.length; n++)
      lingual ||= soft.cut(vol, ref.release[n - 1]!, ref.release[n]!, oblique).lingual;
    expect(lingual).toBe(false);
    // On the gingiva 3 mm lingual of the crest's distal stretch, across it (over the 38's crown).
    const a = ref.crest.at(-8)!;
    const b = ref.crest.at(-4)!;
    const l = Math.hypot(b[0] - a[0], b[2] - a[2]);
    const across = (p: Vec3): Vec3 => [
      p[0] + (3 * (b[2] - a[2])) / l,
      p[1] + 1,
      p[2] - (3 * (b[0] - a[0])) / l,
    ];
    expect(lingualOfCrest(ref, across(a))).toBeGreaterThan(2.5);
    expect(soft.cut(vol, across(a), across(b), DOWN).lingual).toBe(true);
  });

  it("a press on the 37's disto-lingual gingiva, lingual of the 38 crown, is not lifted", () => {
    // Mesial of crest[0].x the strip covers the 38's mesial crown, not the gingiva lingual of it
    // (the 37's disto-lingual gingiva): there the press tears or holds (C2), it does not lift.
    const { vol, soft } = fresh();
    cutReference(vol, soft);
    const tip: Vec3 = [15.5, 28, 15.5];
    const [i, j, k] = vol.worldToVoxel(tip);
    const idx = vol.index(i, j, k);
    expect(vol.labels[idx]).toBe(Label.SoftTissue);
    expect(tip[0]).toBeLessThan(ref.crest[0]![0]);
    expect(soft.flap.envelopePart(vol, i, j, k)).toBeNull();
    const r = soft.elevate(vol, tip);
    expect(soft.flap.isLifted(idx)).toBe(false);
    expect(r.torn > 0 || r.lifted === 0, JSON.stringify(r)).toBe(true);
  });

  // Where the crest turns lingually behind the 37, the strip is measured across the crest line
  // (as the lingual incision is): gingiva about 0.9 mm across from the turn (3.7 mm lingual in z
  // alone, beyond the strip as it was, 3 mm) is in the strip, and a press on it tears nothing.
  it('a press just lingual of the crest where it turns lingually tears nothing', () => {
    const { vol, soft } = fresh();
    cutReference(vol, soft);
    const tip: Vec3 = [16.3, 28.1, 22.86];
    expect(lingualOfCrest(ref, tip)).toBeLessThan(1);
    expect(crestZAt(ref, tip[0]) - tip[2]).toBeGreaterThan(3.5);
    const r = soft.elevate(vol, tip);
    expect(r.torn).toBe(0);
    expect(r.lifted).toBeGreaterThan(0);
  });

  describe('a jump of the pointer ends the stroke', () => {
    const dist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    const openCount = (soft: SoftTissue) => soft.flap.cut.reduce((n, c) => n + (c ? 1 : 0), 0);
    const CREST: Vec3 = [23.1, 34.1, 19];
    /** A walk of 0.5 mm steps a -> b. */
    const walk = (a: Vec3, b: Vec3): Vec3[] => {
      const n = Math.max(1, Math.ceil(dist(a, b) / 0.5));
      return Array.from({ length: n + 1 }, (_, s) => [
        a[0] + ((b[0] - a[0]) * s) / n,
        a[1] + ((b[1] - a[1]) * s) / n,
        a[2] + ((b[2] - a[2]) * s) / n,
      ]);
    };
    /** The press's samples through strokeCut; returns whether any was lingual. */
    const stroke = (vol: VoxelVolume, soft: SoftTissue, tips: Vec3[]): boolean => {
      let prev: Vec3 | null = null;
      let lingual = false;
      for (const t of tips) {
        lingual = soft.strokeCut(vol, prev, t, DOWN).lingual || lingual;
        prev = t;
      }
      return lingual;
    };

    it('a single jump from the crest onto lingual gingiva is not LINGUAL_INCISION', () => {
      // Lingual gingiva (solid, lingual of the crest line) at about 5, 6.8 and 8.2 mm.
      for (const want of [5, 6.8, 8.2]) {
        const { vol, soft } = fresh();
        let far: Vec3 | null = null;
        for (let dx = -8; dx <= 8; dx += 0.5)
          for (let dy = -8; dy <= 8; dy += 0.5) {
            let g: Vec3;
            try {
              g = gumAt(vol, CREST[0] + dx, CREST[1] + dy, -1);
            } catch {
              continue;
            }
            if (g[2] > CREST[2] - 2) continue;
            if (!far || Math.abs(dist(CREST, g) - want) < Math.abs(dist(CREST, far) - want))
              far = g;
          }
        if (!far) throw new Error('no lingual gingiva in range');
        expect(Math.abs(dist(CREST, far) - want)).toBeLessThan(0.5);
        const before = walk([CREST[0] - 2, CREST[1], CREST[2]], CREST);
        const after = walk(far, [far[0] + 1, far[1], far[2]]);
        // The jump alone would be lingual (the guard is what stops it).
        expect(soft.cut(fresh().vol, CREST, far, DOWN).lingual).toBe(true);
        stroke(vol, soft, before);
        const opened = openCount(soft);
        expect(opened).toBeGreaterThan(0);
        expect(stroke(vol, soft, [CREST, far])).toBe(false);
        // Nothing opened along the jumped segment (only the restart point's neighbours, none yet).
        expect(openCount(soft)).toBe(opened);
        // Cuts normally again on the far side, from the new tip.
        stroke(vol, soft, after);
        expect(openCount(soft)).toBeGreaterThan(opened);
      }
    });

    it('a 0.5 mm-step stroke along the reference crest is unchanged', () => {
      const { vol, soft } = fresh();
      for (const poly of [ref.intrasulcular, ref.crest, ref.release]) {
        const tips = poly.flatMap((p, n) => (n ? walk(poly[n - 1]!, p) : []));
        expect(stroke(vol, soft, tips)).toBe(false);
      }
      const st = soft.incision(vol);
      expect(st).toEqual({ intrasulcular: 'ok', crest: 'ok', release: 'ok' });
    });

    it('the Molt: a jump beyond the strip tears nothing and lifts nothing', () => {
      const { vol, soft } = fresh();
      cutReference(vol, soft);
      const a = gumAt(vol, 10, 27, 1);
      const far = gumAt(vol, 26, 33, -1);
      // Pressed there on its own, the Molt tears the flap (lingual, beyond the strip).
      const alone = fresh();
      cutReference(alone.vol, alone.soft);
      expect(alone.soft.elevate(alone.vol, far).torn).toBeGreaterThan(0);
      expect(soft.strokeElevate(vol, null, a).lifted).toBeGreaterThan(0);
      const lifted = soft.lifted;
      const r = soft.strokeElevate(vol, a, far);
      expect(r.lifted).toBe(0);
      expect(r.torn).toBe(0);
      expect(soft.lifted).toBe(lifted);
      // The stroke restarted at the far tip: the next step from there is a normal one.
      expect(dist(a, far)).toBeGreaterThan(1.5);
    });
  });
});
