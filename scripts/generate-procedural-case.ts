/**
 * Writes public/cases/<id>/{volume.bin,case.json} from content/case-procedural.json: the default
 * case (procedural mandible, approach A) and the "atlas" case (scanned mandible, approach B).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import params from '../content/case-procedural.json' with { type: 'json' };
import {
  generateProceduralCase,
  type ProceduralParams,
} from '../src/anatomy/procedural/generateCase';
import { packVolume } from '../src/anatomy/caseFormat';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
for (const model of ['procedural', 'atlas']) {
  const p = structuredClone(params) as unknown as ProceduralParams;
  (p.mandible as Record<string, { value: unknown }>).model = { value: model };
  const t0 = performance.now();
  const { info, volume } = generateProceduralCase(p);
  const outDir = resolve(root, 'public/cases', info.id);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(resolve(outDir, 'volume.bin'), packVolume(volume));
  writeFileSync(resolve(outDir, 'case.json'), JSON.stringify(info, null, 2));
  const ms = Math.round(performance.now() - t0);
  console.log(`Cas « ${info.id} » ${info.dims.join('×')} généré en ${ms} ms`);
  console.log(info.measurements);
}
