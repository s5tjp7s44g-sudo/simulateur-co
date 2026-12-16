import * as THREE from 'three';
import { CHUNK_SIZE } from '../anatomy/VoxelVolume';
import { RenderGroup } from '../anatomy/labels';
import { meshChunk, MesherScratch, type ChunkMesh } from '../meshing/mesher';
import type { FlapPiece } from '../sim/flap';

/** Builds a mesh with the gingiva's colours and material (VolumeRenderer.buildMesh). */
export type BuildMesh = (data: ChunkMesh, group: number) => THREE.Mesh;

/** One piece of the flap: meshed once, turned about its hinge each frame. */
class PieceView {
  /** At the hinge point, turned about the hinge direction. */
  readonly pivot = new THREE.Group();
  /** The piece's mesh, in world coordinates, moved so that the hinge point is the origin. */
  private readonly body = new THREE.Group();
  private dir = new THREE.Vector3(1, 0, 0);

  constructor() {
    this.pivot.add(this.body);
    this.pivot.visible = false;
  }

  set(piece: FlapPiece | null, build: BuildMesh, scratch: MesherScratch): void {
    for (const c of [...this.body.children]) {
      (c as THREE.Mesh).geometry.dispose();
      this.body.remove(c);
    }
    if (!piece) return;
    const { part, hinge } = piece;
    const v = {
      nx: part.dims[0],
      ny: part.dims[1],
      nz: part.dims[2],
      spacing: part.spacing,
      origin: part.origin,
      labels: part.labels,
      density: part.density,
    };
    const cs = CHUNK_SIZE;
    for (let cz = 0; cz < Math.ceil(v.nz / cs); cz++)
      for (let cy = 0; cy < Math.ceil(v.ny / cs); cy++)
        for (let cx = 0; cx < Math.ceil(v.nx / cs); cx++) {
          const m = meshChunk(v, cx, cy, cz, RenderGroup.SoftTissue, scratch);
          if (m) this.body.add(build(m, RenderGroup.SoftTissue));
        }
    const [px, py, pz] = hinge.point;
    this.pivot.position.set(px, py, pz);
    this.body.position.set(-px, -py, -pz);
    this.dir.set(...hinge.dir).normalize();
  }

  /** Turn about the hinge (degrees); null hides the piece. */
  turn(deg: number | null, renderOrder: number): void {
    const shown = deg !== null && this.body.children.length > 0;
    this.pivot.visible = shown;
    if (!shown) return;
    this.pivot.quaternion.setFromAxisAngle(this.dir, (deg * Math.PI) / 180);
    for (const c of this.body.children) c.renderOrder = renderOrder;
  }
}

/**
 * The lifted gingiva (M3), out of the volume and drawn on its own, like a luxated part: the
 * buccal flap turned about its hinge (the vestibule fold), the distal lingual strip about its
 * own. Its root goes into the gingiva's render group, so the « Gencive » options apply to it.
 */
export class FlapRenderer {
  readonly root = new THREE.Group();
  private readonly buccal = new PieceView();
  private readonly strip = new PieceView();
  private readonly scratch = new MesherScratch();

  constructor(private readonly build: BuildMesh) {
    this.root.name = 'flap';
    this.root.add(this.buccal.pivot, this.strip.pivot);
  }

  /** New pieces to draw (only when the lifted voxels or the reflection changed). */
  setPieces(pieces: { buccal: FlapPiece | null; strip: FlapPiece | null }): void {
    this.buccal.set(pieces.buccal, this.build, this.scratch);
    this.strip.set(pieces.strip, this.build, this.scratch);
  }

  /** Angles of the two pieces (degrees); null hides one. */
  update(buccalDeg: number | null, stripDeg: number | null, renderOrder: number): void {
    this.buccal.turn(buccalDeg, renderOrder);
    this.strip.turn(stripDeg, renderOrder);
  }
}
