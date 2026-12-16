import * as THREE from 'three';
import { RenderGroup, RENDER_GROUP_COUNT } from '../anatomy/labels';
import type { ChunkResult } from '../meshing/protocol';
import { LABEL_COLORS } from './palette';

/** Holds one Three.js mesh per (chunk, render group) and the group materials. */
export class VolumeRenderer {
  readonly root = new THREE.Group();
  readonly groups: THREE.Group[] = [];
  readonly materials: THREE.MeshStandardMaterial[] = [];
  private meshes = new Map<number, THREE.Mesh>();
  private readonly colorLut = new Map<number, THREE.Color>();

  constructor() {
    for (let g = 0; g < RENDER_GROUP_COUNT; g++) {
      const group = new THREE.Group();
      group.name = `group-${g}`;
      this.groups.push(group);
      this.root.add(group);
      this.materials.push(
        new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0 }),
      );
    }
    const canal = this.materials[RenderGroup.Canal] as THREE.MeshStandardMaterial;
    canal.roughness = 0.5;
    canal.emissive = new THREE.Color(0x3a2a00);
    const t38 = this.materials[RenderGroup.Tooth38] as THREE.MeshStandardMaterial;
    t38.roughness = 0.45;
    const t37 = this.materials[RenderGroup.Tooth37] as THREE.MeshStandardMaterial;
    t37.roughness = 0.45;
    for (const [label, hex] of Object.entries(LABEL_COLORS)) {
      this.colorLut.set(Number(label), new THREE.Color(hex));
    }
    const soft = this.materials[RenderGroup.SoftTissue] as THREE.MeshStandardMaterial;
    soft.roughness = 0.6;
    this.setBoneTransparent(false);
    this.setCanalXray(false);
  }

  setBoneTransparent(on: boolean): void {
    const m = this.materials[RenderGroup.Bone] as THREE.MeshStandardMaterial;
    m.transparent = on;
    m.opacity = on ? 0.28 : 1;
    m.depthWrite = !on;
    m.needsUpdate = true;
    (this.groups[RenderGroup.Bone] as THREE.Group).renderOrder = on ? 2 : 0;
  }

  /** Gingiva/mucosa: shown, transparent or hidden. */
  setSoftTissue(mode: 'opaque' | 'transparent' | 'hidden'): void {
    const m = this.materials[RenderGroup.SoftTissue] as THREE.MeshStandardMaterial;
    const g = this.groups[RenderGroup.SoftTissue] as THREE.Group;
    g.visible = mode !== 'hidden';
    m.transparent = mode === 'transparent';
    m.opacity = mode === 'transparent' ? 0.35 : 1;
    m.depthWrite = mode !== 'transparent';
    m.needsUpdate = true;
    g.renderOrder = mode === 'transparent' ? 2 : 0;
  }

  /** Canal drawn "through" bone with transparency (guided/debug view, Spec §8.1). */
  setCanalXray(on: boolean): void {
    const m = this.materials[RenderGroup.Canal] as THREE.MeshStandardMaterial;
    m.transparent = on;
    m.opacity = on ? 0.6 : 1;
    m.depthTest = !on;
    m.depthWrite = !on;
    m.needsUpdate = true;
    (this.groups[RenderGroup.Canal] as THREE.Group).renderOrder = on ? 3 : 0;
  }

  /** A mesh with the colours and material of `group`, not managed here (e.g. a luxated part). */
  buildMesh(data: Omit<ChunkResult, 'chunk' | 'group'>, group: number): THREE.Mesh {
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
    geom.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
    const colors = new Float32Array(data.positions.length);
    const fallback = new THREE.Color(0xff00ff);
    for (let v = 0; v < data.vertexLabels.length; v++) {
      const c = this.colorLut.get(data.vertexLabels[v] as number) ?? fallback;
      colors[v * 3] = c.r;
      colors[v * 3 + 1] = c.g;
      colors[v * 3 + 2] = c.b;
    }
    geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geom.computeBoundingSphere();
    return new THREE.Mesh(geom, this.materials[group]);
  }

  setChunk(chunk: number, group: number, data: ChunkResult | null): void {
    const key = chunk * RENDER_GROUP_COUNT + group;
    const existing = this.meshes.get(key);
    if (!data) {
      if (existing) {
        existing.geometry.dispose();
        existing.removeFromParent();
        this.meshes.delete(key);
      }
      return;
    }
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
    geom.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
    const colors = new Float32Array(data.positions.length);
    const fallback = new THREE.Color(0xff00ff);
    for (let v = 0; v < data.vertexLabels.length; v++) {
      const c = this.colorLut.get(data.vertexLabels[v] as number) ?? fallback;
      colors[v * 3] = c.r;
      colors[v * 3 + 1] = c.g;
      colors[v * 3 + 2] = c.b;
    }
    geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geom.computeBoundingSphere();
    if (existing) {
      existing.geometry.dispose();
      existing.geometry = geom;
      return;
    }
    const mesh = new THREE.Mesh(geom, this.materials[group]);
    mesh.name = `chunk-${chunk}-g${group}`;
    mesh.renderOrder = (this.groups[group] as THREE.Group).renderOrder;
    (this.groups[group] as THREE.Group).add(mesh);
    this.meshes.set(key, mesh);
  }

  /** Propagate group renderOrder to children (Three.js sorts per object). */
  syncRenderOrder(): void {
    for (const g of this.groups) for (const c of g.children) c.renderOrder = g.renderOrder;
  }

  stats(): { meshes: number; triangles: number } {
    let triangles = 0;
    for (const m of this.meshes.values()) triangles += m.geometry.attributes.position!.count / 3;
    return { meshes: this.meshes.size, triangles };
  }
}
