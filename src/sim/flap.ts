/**
 * Flap (M3): the Molt periosteal elevator lifts, step by step, the gingiva bounded by the
 * operator's cuts; lifting past an uncut border, beyond the reference flap, tears it
 * (FLAP_TEAR). The buccal flap is taken out of the volume while reflected and put back in
 * place; the small lingual strip behind the 37 stays lifted. Pure logic, testable without WebGL.
 */
import type { FlapLandmarks, Vec3 } from '../anatomy/caseFormat';
import { Label } from '../anatomy/labels';
import type { VoxelVolume } from '../anatomy/VoxelVolume';
import type { VoxelBox } from './drilling';
import {
  covered,
  crestZAt,
  incise,
  lingualOfCrest,
  type CutMask,
  type IncisionParams,
} from './incision';
import type { LuxatedPart } from './luxation';

const SOLID = 127.5;
const NONE = 0;
const BUCCAL = 1;
const STRIP = 2;
const UNKNOWN = 255;
/** Node kinds of the elevation search (in the reach ball), and the visited bit. */
const NODE_NONE = 0;
const NODE_CANDIDATE = 1;
const NODE_LIFTED = 2;
const VISITED = 4;

export interface FlapParams {
  /** Molt working width / 2: radius around the tip within which gingiva can be lifted. */
  reachMm: number;
  /** distalLingualStripMm: lingual width (from the crest line) liftable behind crest[0].x. */
  stripMm: number;
  /**
   * Tolerance of the envelope: lingually of the 37's buccal face mesial of crest[0].x, and
   * distally beyond the reference flap's distal end (max x of the crest and release).
   */
  envelopeTolMm: number;
  /**
   * The intrasulcular incision counts as made at x when a cut lies within this distance of the
   * reference intrasulcular line there (as evaluateIncision grades it); default 1 mm.
   */
  incisionTolMm?: number;
}

export interface ElevateResult {
  /** Voxels lifted by this step. */
  lifted: number;
  /** Voxels torn (opened) by this step. */
  torn: number;
  /** Centre of the first voxel torn by this step (the search goes outward from the tip). */
  tornAt: Vec3 | null;
  /** Box of the voxels whose density changed, or null. */
  changed: VoxelBox | null;
}

export interface FlapPiece {
  /** Lifted voxels in a box of the volume grid, `offset` [0, 0, 0]. */
  part: LuxatedPart;
  /**
   * Pivot line. A positive turn about `dir` (right-hand rule) folds the piece away from the
   * crest: the buccal flap toward the vestibule, the strip toward the tongue.
   */
  hinge: { point: Vec3; dir: Vec3 };
}

/** Growing box of voxel indices (exclusive upper bounds once read). */
class Bounds {
  i0 = Infinity;
  j0 = Infinity;
  k0 = Infinity;
  i1 = -1;
  j1 = -1;
  k1 = -1;
  add(i: number, j: number, k: number): void {
    if (i < this.i0) this.i0 = i;
    if (j < this.j0) this.j0 = j;
    if (k < this.k0) this.k0 = k;
    if (i > this.i1) this.i1 = i;
    if (j > this.j1) this.j1 = j;
    if (k > this.k1) this.k1 = k;
  }
  merge(b: VoxelBox | null): void {
    if (!b) return;
    this.add(b.i0, b.j0, b.k0);
    this.add(b.i1 - 1, b.j1 - 1, b.k1 - 1);
  }
  box(): VoxelBox | null {
    return this.i1 < 0
      ? null
      : {
          i0: this.i0,
          j0: this.j0,
          k0: this.k0,
          i1: this.i1 + 1,
          j1: this.j1 + 1,
          k1: this.k1 + 1,
        };
  }
}

export class FlapState {
  /**
   * Cut mask: blade cuts and tears. Read it freely; write it only through incise() (severedAt
   * keeps its answers until the mask changes).
   */
  readonly cut: CutMask;
  /** Bumped by every change to `cut` (incise(), tears). */
  private cutVersion = 0;
  private readonly ref: FlapLandmarks;
  private readonly p: FlapParams;
  /** NONE, BUCCAL or STRIP per voxel. */
  private readonly lifted: Uint8Array;
  /** Density of each lifted voxel before it was lifted. */
  private readonly saved: Uint8Array;
  private readonly buccalList: number[] = [];
  private readonly stripList: number[] = [];
  private readonly crestX0: number;
  /** Envelope's distal bound: max x over the reference crest and release + envelopeTolMm. */
  private readonly distalX: number;
  private readonly crestY: number;
  /**
   * Mesial of crest[0].x (voxel columns i37..): the 37's most buccal z per (i, j) row, the
   * nearest row's where that row has no 37, crest[0].z if the 37 is nowhere.
   */
  private readonly buccal37: Float32Array;
  private readonly i37: number;
  private readonly n37: number;
  /** lingualDist per voxel column (i, k) behind crest[0].x, NaN until computed. */
  private readonly lingualCache: Float32Array;
  /** Per voxel column (i, k): STRIP or NONE (inStrip), UNKNOWN until computed. */
  private readonly stripCache: Uint8Array;
  /** The reference crest alone: the strip lies lingual of it, not of the release. */
  private readonly crestOnly: FlapLandmarks;
  /** The strip's distal bound: max x of the crest + envelopeTolMm. */
  private readonly stripX: number;
  /**
   * The strip reaches mesially past crest[0].x to here (x): the 38 crown's mesial contour (its
   * most mesial solid enamel), which lies under the 37's distal bulge; crest[0].x with no 38.
   */
  private readonly behindX: number;
  /** Per voxel column i: the lowest z of solid 38 enamel (its lingual contour), or Infinity. */
  private readonly lingual38: Float32Array;
  /** Per voxel column i: 1 once the intrasulcular incision is made there (cuts never heal). */
  private readonly severed: Uint8Array;
  /** Per voxel column i: the cutVersion at which severedAt found it not severed, or -1. */
  private readonly notSevered: Int32Array;
  /** y of the lowest voxel row at or above hingeY. */
  private readonly hingeRowY: number;
  private readonly spacing: number;
  private readonly originY: number;
  /** Lowest lifted buccal voxel row (j), or Infinity. */
  private lowestBuccalJ = Infinity;
  private _reflected = false;
  /** BFS scratch over the reach ball's box, reused between steps (grows as needed). */
  private state = new Uint8Array(0);
  private queue = new Int32Array(0);

  constructor(vol: VoxelVolume, ref: FlapLandmarks, p: FlapParams) {
    const n = vol.nx * vol.ny * vol.nz;
    this.cut = new Uint8Array(n);
    this.lifted = new Uint8Array(n);
    this.saved = new Uint8Array(n);
    this.ref = ref;
    this.p = p;
    const c = ref.crest;
    const first = c[0] ?? [0, 0, 0];
    this.crestX0 = first[0];
    let maxX = -Infinity;
    for (const q of [...c, ...ref.release]) if (q[0] > maxX) maxX = q[0];
    if (maxX === -Infinity) maxX = this.crestX0;
    this.distalX = maxX + p.envelopeTolMm;
    this.crestY = c.length > 0 ? c.reduce((s, q) => s + q[1], 0) / c.length : 0;
    this.spacing = vol.spacing;
    this.originY = vol.origin[1];
    this.hingeRowY =
      this.originY + Math.ceil((ref.hingeY - this.originY) / vol.spacing - 1e-9) * vol.spacing;
    this.i37 = Math.max(0, Math.floor((ref.mesialX - vol.origin[0]) / vol.spacing));
    const iEnd = Math.min(vol.nx - 1, Math.floor((this.crestX0 - vol.origin[0]) / vol.spacing));
    this.n37 = Math.max(0, iEnd - this.i37 + 1);
    this.buccal37 = buccalFaceOf37(vol, this.i37, this.n37, first[2]);
    this.severed = new Uint8Array(vol.nx);
    this.notSevered = new Int32Array(vol.nx).fill(-1);
    this.lingualCache = new Float32Array(vol.nx * vol.nz).fill(NaN);
    this.stripCache = new Uint8Array(vol.nx * vol.nz).fill(UNKNOWN);
    this.crestOnly = { ...ref, release: [] };
    this.stripX = c.reduce((m, q) => Math.max(m, q[0]), this.crestX0) + p.envelopeTolMm;
    this.lingual38 = lingualEnamel38(vol);
    let mesial38 = Infinity;
    for (let i = 0; i < vol.nx && mesial38 === Infinity; i++)
      if (this.lingual38[i]! < Infinity) mesial38 = vol.origin[0] + i * vol.spacing;
    this.behindX = Math.min(this.crestX0, mesial38 - vol.spacing / 2);
  }

  /**
   * The gingiva at voxel column i is no longer attached to the 37: the intrasulcular incision
   * was made there (a cut within incisionTolMm of the reference intrasulcular line's point at
   * that x). The blade runs in the sulcus; the line is drawn on the gingiva's outer face.
   */
  private severedAt(vol: VoxelVolume, i: number): boolean {
    if (this.severed[i]) return true;
    if (this.notSevered[i] === this.cutVersion) return false;
    const line = this.ref.intrasulcular;
    const x = vol.origin[0] + i * vol.spacing;
    const tol = this.p.incisionTolMm ?? 1;
    let best: Vec3 | null = null;
    for (const q of line) if (!best || Math.abs(q[0] - x) < Math.abs(best[0] - x)) best = q;
    if (best && Math.abs(best[0] - x) <= tol && covered(vol, this.cut, best, tol)) {
      this.severed[i] = 1;
      return true;
    }
    this.notSevered[i] = this.cutVersion;
    return false;
  }

  /** A blade cut a→b along `axis` (incision.ts incise()) into this flap's cut mask. */
  incise(
    vol: VoxelVolume,
    a: Vec3,
    b: Vec3,
    axis: Vec3,
    p: IncisionParams,
  ): ReturnType<typeof incise> {
    const r = incise(vol, this.cut, a, b, axis, p);
    if (r.opened.length > 0) this.cutVersion++;
    return r;
  }

  get reflected(): boolean {
    return this._reflected;
  }

  isLifted(idx: number): boolean {
    return (this.lifted[idx] ?? NONE) !== NONE;
  }

  /**
   * > 0 lingual of the crest line: behind crest[0].x, across the crest + release line
   * (lingualOfCrest, as the lingual incision is measured), so that a crest turning lingually
   * behind the 37 does not push the tissue beside it out of the strip; mesially, crestZAt − z.
   */
  private lingualDist(x: number, z: number): number {
    if (x > this.crestX0) {
      const l = lingualOfCrest(this.ref, [x, 0, z]);
      if (!Number.isNaN(l)) return l;
    }
    return crestZAt(this.ref, x) - z;
  }

  /** The 37's most buccal z in the voxel row (i, j) (mesial of crest[0].x). */
  private buccal37At(i: number, j: number, ny: number): number {
    const c = Math.min(this.n37 - 1, Math.max(0, i - this.i37));
    return this.buccal37[c * ny + j]!;
  }

  /**
   * Which part of the reference flap the voxel (i, j, k) belongs to, or NONE (outside the
   * envelope). Mesial of crest[0].x: the buccal flap, buccal of the 37 (its most buccal z in
   * that row − envelopeTolMm; the 37's lingual gingiva stays outside), and the strip from the
   * 38 crown's mesial contour on (behindX), over the crown only (not lingual of its lingual
   * contour − envelopeTolMm: the 37's disto-lingual gingiva stays outside). Behind crest[0].x: the buccal flap buccal of the
   * crest + release line, the strip lingual of it (inStrip). Never distal of the reference
   * flap's end + envelopeTolMm.
   */
  private part(vol: VoxelVolume, i: number, j: number, k: number): number {
    const x = vol.origin[0] + i * vol.spacing;
    const z = vol.origin[2] + k * vol.spacing;
    if (x > this.distalX) return NONE;
    if (x <= this.crestX0) {
      if (this.n37 === 0) return this.lingualDist(x, z) <= this.p.envelopeTolMm ? BUCCAL : NONE;
      if (z >= this.buccal37At(i, j, vol.ny) - this.p.envelopeTolMm) return BUCCAL;
      if (x <= this.behindX || z < this.lingual38[i]! - this.p.envelopeTolMm) return NONE;
      return this.inStrip(vol, i, k, x, z);
    }
    // lingualDist depends on (x, z) only: cached per voxel column (i, k).
    const c = i + vol.nx * k;
    let l = this.lingualCache[c]!;
    if (Number.isNaN(l)) l = this.lingualCache[c] = this.lingualDist(x, z);
    return l <= 0 ? BUCCAL : this.inStrip(vol, i, k, x, z);
  }

  /**
   * STRIP or NONE for a voxel column lingual of the crest line: within stripMm across the crest
   * alone (Binya, 11/12/2026: up to the 38 crown's lingual contour), no further distal than
   * the crest's end + envelopeTolMm (the ramus mucosa lingual of the release is not the strip).
   */
  private inStrip(vol: VoxelVolume, i: number, k: number, x: number, z: number): number {
    const c = i + vol.nx * k;
    const known = this.stripCache[c]!;
    if (known !== UNKNOWN) return known;
    let part = NONE;
    if (x <= this.stripX) {
      let l = lingualOfCrest(this.crestOnly, [x, 0, z]);
      if (Number.isNaN(l)) l = crestZAt(this.ref, x) - z;
      if (l <= this.p.stripMm) part = STRIP;
    }
    this.stripCache[c] = part;
    return part;
  }

  /** The point lies on the flap's buccal side (mesial of crest[0].x: buccal of the 37). */
  isBuccalSide(vol: VoxelVolume, p: Vec3): boolean {
    if (p[0] <= this.crestX0 && this.n37 > 0) {
      const [i, j] = vol.worldToVoxel(p);
      const jc = Math.min(vol.ny - 1, Math.max(0, j));
      return p[2] >= this.buccal37At(i, jc, vol.ny) - this.p.envelopeTolMm;
    }
    return this.lingualDist(p[0], p[2]) <= 0;
  }

  /** Part (BUCCAL / STRIP) of the reference flap the voxel lies in, or null outside it. */
  envelopePart(vol: VoxelVolume, i: number, j: number, k: number): 'buccal' | 'strip' | null {
    const p = this.part(vol, i, j, k);
    return p === BUCCAL ? 'buccal' : p === STRIP ? 'strip' : null;
  }

  /**
   * Lifts, step by step, the gingiva the elevator reaches, and reflects the flap.
   * - Candidates: solid SoftTissue within reachMm of the tip, not lifted, not cut, with
   *   y ≥ hingeY and x ≥ mesialX (below the hinge or mesial of the 37: nothing to lift).
   * - Only one piece of gingiva is worked: the 6-connected component, inside the reach ball,
   *   of the candidate or lifted voxel nearest the tip, through candidates and lifted voxels
   *   (lifted ones are the flap the elevator is already under; cut voxels are borders). So a
   *   press never reaches tissue on the other side of a cut.
   * - It is elevated only if it holds a lifted voxel or a candidate 6-adjacent to a cut or
   *   lifted voxel (an edge to start from); otherwise nothing happens.
   * - Its candidates outside the envelope or 6-adjacent to solid Tooth37 where the
   *   intrasulcular incision was not made (severedAt) are "held". Envelope (part()): x ≤ max
   *   x of the reference crest and release + envelopeTolMm; mesial of crest[0].x, buccal of
   *   the 37's buccal face (− envelopeTolMm); behind it, lingual distance across the crest
   *   line (lingualDist) ≤ stripMm.
   * - The tear is decided where the tip presses: if the component's voxel nearest the tip is
   *   held, the held voxels tear (opened, marked in `cut`, FLAP_TEAR); otherwise they stay in
   *   place, untouched (the reach ball is a coarse model of the blade's contact).
   * - The other candidates are lifted (density saved, then 0): buccal ones are out of the
   *   volume while reflected, strip ones for good.
   * Local: only the bounding box of the reach ball is scanned.
   */
  elevate(vol: VoxelVolume, tip: Vec3): ElevateResult {
    const changed = new Bounds();
    changed.merge(this.setReflected(vol, true));

    const h = vol.spacing;
    const o = vol.origin;
    const r = this.p.reachMm;
    const r2 = r * r;
    const i0 = Math.max(
      0,
      Math.ceil((tip[0] - r - o[0]) / h),
      Math.ceil((this.ref.mesialX - o[0]) / h - 1e-9),
    );
    const j0 = Math.max(
      0,
      Math.ceil((tip[1] - r - o[1]) / h),
      Math.ceil((this.ref.hingeY - o[1]) / h - 1e-9),
    );
    const k0 = Math.max(0, Math.ceil((tip[2] - r - o[2]) / h));
    const i1 = Math.min(vol.nx - 1, Math.floor((tip[0] + r - o[0]) / h));
    const j1 = Math.min(vol.ny - 1, Math.floor((tip[1] + r - o[1]) / h));
    const k1 = Math.min(vol.nz - 1, Math.floor((tip[2] + r - o[2]) / h));
    const result: ElevateResult = { lifted: 0, torn: 0, tornAt: null, changed: null };
    if (i0 > i1 || j0 > j1 || k0 > k1) {
      result.changed = changed.box();
      return result;
    }

    const bx = i1 - i0 + 1;
    const by = j1 - j0 + 1;
    const bz = k1 - k0 + 1;
    const size = bx * by * bz;
    if (this.state.length < size) {
      this.state = new Uint8Array(size);
      this.queue = new Int32Array(size);
    } else this.state.fill(0, 0, size);
    const state = this.state;
    const queue = this.queue;
    const { labels, density } = vol;
    const nx = vol.nx;
    const nxy = vol.nx * vol.ny;

    // 1. Nodes in the ball: candidates and lifted voxels; the nearest one to the tip.
    let nearest = -1;
    let nearestD2 = Infinity;
    for (let k = k0; k <= k1; k++)
      for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
          const dx = o[0] + i * h - tip[0];
          const dy = o[1] + j * h - tip[1];
          const dz = o[2] + k * h - tip[2];
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 > r2) continue;
          const idx = i + nx * j + nxy * k;
          if (labels[idx] !== Label.SoftTissue) continue;
          let node = NODE_NONE;
          if (this.lifted[idx] !== NONE) node = NODE_LIFTED;
          else if (!this.cut[idx] && (density[idx] ?? 0) > SOLID) node = NODE_CANDIDATE;
          if (node === NODE_NONE) continue;
          const l = i - i0 + bx * (j - j0 + by * (k - k0));
          state[l] = node;
          if (d2 < nearestD2) {
            nearestD2 = d2;
            nearest = l;
          }
        }
    if (nearest < 0) {
      result.changed = changed.box();
      return result;
    }

    // 2. Its 6-connected component (breadth-first, outward from the tip).
    const N6: [number, number, number][] = [
      [1, 0, 0],
      [-1, 0, 0],
      [0, 1, 0],
      [0, -1, 0],
      [0, 0, 1],
      [0, 0, -1],
    ];
    const candidates: number[] = [];
    let anchored = false;
    let tail = 0;
    queue[tail++] = nearest;
    state[nearest]! |= VISITED;
    for (let head = 0; head < tail; head++) {
      const l = queue[head]!;
      const li = l % bx;
      const lj = Math.floor(l / bx) % by;
      const lk = Math.floor(l / (bx * by));
      const i = i0 + li;
      const j = j0 + lj;
      const k = k0 + lk;
      if ((state[l]! & ~VISITED) === NODE_LIFTED) anchored = true;
      else candidates.push(l);
      for (const [di, dj, dk] of N6) {
        const ni = i + di;
        const nj = j + dj;
        const nk = k + dk;
        if (!vol.inBounds(ni, nj, nk)) continue;
        const n = ni + nx * nj + nxy * nk;
        if (this.cut[n] || this.lifted[n] !== NONE) anchored = true;
        if (ni < i0 || ni > i1 || nj < j0 || nj > j1 || nk < k0 || nk > k1) continue;
        const ln = li + di + bx * (lj + dj + by * (lk + dk));
        const st = state[ln]!;
        if (st === NODE_NONE || st & VISITED) continue;
        state[ln] = st | VISITED;
        queue[tail++] = ln;
      }
    }
    if (!anchored || candidates.length === 0) {
      result.changed = changed.box();
      return result;
    }

    // 3. Held voxels (outside the envelope or attached to the 37) tear only when the tip presses
    //    on one; the others lift.
    const held = (l: number): boolean => {
      const i = i0 + (l % bx);
      const j = j0 + (Math.floor(l / bx) % by);
      const k = k0 + Math.floor(l / (bx * by));
      if (this.part(vol, i, j, k) === NONE) return true;
      if (this.severedAt(vol, i)) return false;
      for (const [di, dj, dk] of N6) {
        if (!vol.inBounds(i + di, j + dj, k + dk)) continue;
        const n = i + di + nx * (j + dj) + nxy * (k + dk);
        if (labels[n] === Label.Tooth37 && (density[n] ?? 0) > SOLID) return true;
      }
      return false;
    };
    // A lifted voxel is never held: it was in the envelope and unattached when it lifted.
    const tearing = (state[nearest]! & ~VISITED) === NODE_CANDIDATE && held(nearest);
    for (const l of candidates) {
      const i = i0 + (l % bx);
      const j = j0 + (Math.floor(l / bx) % by);
      const k = k0 + Math.floor(l / (bx * by));
      const idx = i + nx * j + nxy * k;
      const x = o[0] + i * h;
      const y = o[1] + j * h;
      const z = o[2] + k * h;
      if (held(l)) {
        if (!tearing) continue;
        changed.add(i, j, k);
        density[idx] = 0;
        this.cut[idx] = 1;
        this.cutVersion++;
        result.torn++;
        result.tornAt ??= [x, y, z];
        continue;
      }
      changed.add(i, j, k);
      this.saved[idx] = density[idx]!;
      density[idx] = 0;
      if (this.part(vol, i, j, k) === BUCCAL) {
        this.lifted[idx] = BUCCAL;
        this.buccalList.push(idx);
        if (j < this.lowestBuccalJ) this.lowestBuccalJ = j;
      } else {
        this.lifted[idx] = STRIP;
        this.stripList.push(idx);
      }
      result.lifted++;
    }
    result.changed = changed.box();
    return result;
  }

  /**
   * Buccal flap off the bone (true) or back in place (false); the lingual strip stays lifted.
   * Putting it back restores the saved density only where the voxel is still uncut SoftTissue
   * with density 0, so nothing drilled or cut meanwhile is overwritten.
   */
  setReflected(vol: VoxelVolume, on: boolean): VoxelBox | null {
    if (on === this._reflected) return null;
    this._reflected = on;
    const changed = new Bounds();
    const { labels, density } = vol;
    for (const idx of this.buccalList) {
      if (labels[idx] !== Label.SoftTissue) continue;
      if (on) {
        if (density[idx] === 0) continue;
        density[idx] = 0;
      } else {
        if (density[idx] !== 0 || this.cut[idx]) continue;
        density[idx] = this.saved[idx]!;
      }
      const i = idx % vol.nx;
      const j = Math.floor(idx / vol.nx) % vol.ny;
      const k = Math.floor(idx / (vol.nx * vol.ny));
      changed.add(i, j, k);
    }
    return changed.box();
  }

  /**
   * 0..1: (crest y − lowest lifted buccal y) / (crest y − hinge row y), the hinge row being the
   * lowest voxel row at or above hingeY (so that the full elevation reads exactly 1).
   */
  openFraction(): number {
    if (this.lowestBuccalJ === Infinity) return 0;
    const span = this.crestY - this.hingeRowY;
    if (span <= 0) return 0;
    const f = (this.crestY - (this.originY + this.lowestBuccalJ * this.spacing)) / span;
    return Math.min(1, Math.max(0, f));
  }

  /**
   * Fold line of a lifted piece: z = at + slope·x fitted (least squares) through its outermost
   * voxel per column (side 1: most buccal, -1: most lingual) in its lowest 1 mm; y: its lowest
   * row.
   */
  private fold(
    vol: VoxelVolume,
    list: number[],
    side: 1 | -1,
  ): { at: number; slope: number; y: number } {
    const h = vol.spacing;
    const o = vol.origin;
    const nx = vol.nx;
    const nxy = vol.nx * vol.ny;
    let low = Infinity;
    for (const idx of list) if (!this.cut[idx]) low = Math.min(low, Math.floor(idx / nx) % vol.ny);
    const top = low + Math.max(0, Math.round(1 / h));
    const outer = new Map<number, number>();
    for (const idx of list) {
      if (this.cut[idx] || Math.floor(idx / nx) % vol.ny > top) continue;
      const i = idx % nx;
      const k = Math.floor(idx / nxy);
      const prev = outer.get(i);
      if (prev === undefined || side * k > side * prev) outer.set(i, k);
    }
    let n = 0;
    let sx = 0;
    let sz = 0;
    let sxx = 0;
    let sxz = 0;
    for (const [i, k] of outer) {
      const x = o[0] + i * h;
      const z = o[2] + k * h;
      n++;
      sx += x;
      sz += z;
      sxx += x * x;
      sxz += x * z;
    }
    const den = n * sxx - sx * sx;
    const slope = n > 1 && den > 1e-9 ? (n * sxz - sx * sz) / den : 0;
    return { at: n > 0 ? (sz - slope * sx) / n : 0, slope, y: o[1] + low * h };
  }

  /**
   * Lifted voxels as two pieces to draw (LuxatedPart-like boxes), with their pivot lines. The
   * buccal piece exists only while the flap is reflected (otherwise it is back in the volume).
   */
  pieces(vol: VoxelVolume): { buccal: FlapPiece | null; strip: FlapPiece | null } {
    const buccal = this._reflected ? this.piece(vol, this.buccalList) : null;
    const strip = this.piece(vol, this.stripList);
    const h = vol.spacing;
    if (buccal) {
      // Along the vestibule's fold, so that the flap folds down against the cheek side.
      const f = this.fold(vol, this.buccalList, 1);
      const xMid = buccal.part.origin[0] + ((buccal.part.dims[0] - 1) * h) / 2;
      const l = Math.hypot(1, f.slope);
      buccal.hinge = {
        point: [xMid, this.ref.hingeY, f.at + f.slope * xMid],
        dir: [1 / l, 0, f.slope / l],
      };
    }
    if (strip) {
      // The lingual strip (up to the 38 crown's lingual contour, Binya 11/12/2026) folds toward
      // the tongue about its own fold: along its most lingual voxels in its lowest 1 mm, at its
      // lowest row, pointing mesially so that a positive turn folds it lingually.
      const f = this.fold(vol, this.stripList, -1);
      const xMid = strip.part.origin[0] + ((strip.part.dims[0] - 1) * h) / 2;
      const l = Math.hypot(1, f.slope);
      strip.hinge = {
        point: [xMid, f.y, f.at + f.slope * xMid],
        dir: [-1 / l, 0, -f.slope / l],
      };
    }
    return { buccal, strip };
  }

  /** The listed voxels not cut since, in a box (hinge filled in by the caller); null if none. */
  private piece(vol: VoxelVolume, list: number[]): FlapPiece | null {
    const b = new Bounds();
    const nx = vol.nx;
    const nxy = vol.nx * vol.ny;
    const kept: number[] = [];
    for (const idx of list) {
      if (this.cut[idx]) continue;
      kept.push(idx);
      b.add(idx % nx, Math.floor(idx / nx) % vol.ny, Math.floor(idx / nxy));
    }
    const box = b.box();
    if (!box) return null;
    const sx = box.i1 - box.i0;
    const sy = box.j1 - box.j0;
    const sz = box.k1 - box.k0;
    const labels = new Uint8Array(sx * sy * sz);
    const density = new Uint8Array(sx * sy * sz);
    for (const idx of kept) {
      const i = (idx % nx) - box.i0;
      const j = (Math.floor(idx / nx) % vol.ny) - box.j0;
      const k = Math.floor(idx / nxy) - box.k0;
      const n = i + sx * (j + sy * k);
      labels[n] = Label.SoftTissue;
      density[n] = this.saved[idx]!;
    }
    const h = vol.spacing;
    const o = vol.origin;
    return {
      part: {
        dims: [sx, sy, sz],
        origin: [o[0] + box.i0 * h, o[1] + box.j0 * h, o[2] + box.k0 * h],
        spacing: h,
        labels,
        density,
        voxels: kept.length,
        offset: [0, 0, 0],
      },
      hinge: { point: [0, 0, 0], dir: [1, 0, 0] },
    };
  }
}

/** Per voxel column i: the lowest z of solid 38 enamel, Infinity where there is none. */
function lingualEnamel38(vol: VoxelVolume): Float32Array {
  const { nx, ny, nz, labels, density } = vol;
  const out = new Float32Array(nx).fill(Infinity);
  for (let i = 0; i < nx; i++)
    for (let k = 0; k < nz && out[i] === Infinity; k++)
      for (let j = 0; j < ny; j++) {
        const idx = i + nx * (j + ny * k);
        if (labels[idx] === Label.Enamel38 && (density[idx] ?? 0) > SOLID) {
          out[i] = vol.origin[2] + k * vol.spacing;
          break;
        }
      }
  return out;
}

/**
 * The 37's most buccal z (solid Tooth37) per (i, j) row for the n columns from i0, as
 * [column * ny + j]. A row without the 37 takes the nearest row's value along x, then along y;
 * `fallback` if the 37 is in none.
 */
function buccalFaceOf37(vol: VoxelVolume, i0: number, n: number, fallback: number): Float32Array {
  const { nx, ny, nz, labels, density } = vol;
  const out = new Float32Array(n * ny).fill(NaN);
  for (let c = 0; c < n; c++)
    for (let j = 0; j < ny; j++)
      for (let k = nz - 1; k >= 0; k--) {
        const idx = i0 + c + nx * (j + ny * k);
        if (labels[idx] === Label.Tooth37 && (density[idx] ?? 0) > SOLID) {
          out[c * ny + j] = vol.origin[2] + k * vol.spacing;
          break;
        }
      }
  // Nearest along x within each y row, then whole rows from the nearest y row.
  const fill = (
    len: number,
    get: (a: number) => number,
    set: (a: number, from: number) => void,
  ) => {
    let last = -1;
    const near = new Int32Array(len).fill(-1);
    for (let a = 0; a < len; a++) {
      if (!Number.isNaN(get(a))) last = a;
      near[a] = last;
    }
    last = -1;
    for (let a = len - 1; a >= 0; a--) {
      if (!Number.isNaN(get(a))) last = a;
      const m = near[a]!;
      const pick = m < 0 ? last : last < 0 ? m : a - m <= last - a ? m : last;
      near[a] = pick;
    }
    for (let a = 0; a < len; a++) if (near[a]! >= 0 && near[a] !== a) set(a, near[a]!);
  };
  for (let j = 0; j < ny; j++)
    fill(
      n,
      (c) => out[c * ny + j]!,
      (c, from) => (out[c * ny + j] = out[from * ny + j]!),
    );
  fill(
    ny,
    (j) => (n > 0 ? out[j]! : NaN),
    (j, from) => {
      for (let c = 0; c < n; c++) out[c * ny + j] = out[c * ny + from]!;
    },
  );
  for (let a = 0; a < out.length; a++) if (Number.isNaN(out[a]!)) out[a] = fallback;
  return out;
}
