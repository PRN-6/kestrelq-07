/**
 * node assets-source/mech/forge/build.mjs [class...]
 * Generates 3 LOD GLBs (lod0/lod1/lod2) for each of the 7 player mech classes.
 */
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { exportPlayerGLB, prepareRigOcclusion } from './exporter.mjs';
import { PLAYER_FORGE_UNITS } from './chassis.mjs';

const LODS = [
  { suffix: '', error: 0.0007 },
  { suffix: '-lod1', error: 0.0036 },
  { suffix: '-lod2', error: 0.013 },
];

const wanted = process.argv.slice(2);
for (const [id, make] of Object.entries(PLAYER_FORGE_UNITS)) {
  if (wanted.length && !wanted.includes(id)) continue;
  const started = performance.now();
  const { rig, p } = make();
  prepareRigOcclusion(rig, 0.72);

  const outDir = fileURLToPath(
    new URL(`../../../public/assets/models/mech/${id}/`, import.meta.url),
  );
  mkdirSync(outDir, { recursive: true });

  const stats = [];
  for (const lod of LODS) {
    const file = `${outDir}player-mech${lod.suffix}.glb`;
    const { bytes, triangles } = await exportPlayerGLB(rig, {
      opticColor: p.opticColor,
      error: lod.error,
      extras: { mechId: id },
    });
    writeFileSync(file, bytes);
    stats.push(
      `${lod.suffix || 'lod0'}: ${triangles} tris / ${(statSync(file).size / 1024).toFixed(0)} KiB`,
    );
  }
  console.log(
    `${id} (${((performance.now() - started) / 1000).toFixed(1)}s) -> ${stats.join(' | ')}`,
  );
}
