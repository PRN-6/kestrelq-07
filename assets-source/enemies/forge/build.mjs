/** node assets-source/enemies/forge/build.mjs [unit…] writes the game's enemy GLBs. */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { writeGLB } from './kit.mjs';
import { UNITS } from './units.mjs';

const wanted = process.argv.slice(2);
for (const [id, make] of Object.entries(UNITS)) {
  if (wanted.length && !wanted.includes(id)) continue;
  const t = performance.now();
  const { rig, ride } = make();
  const { bytes, triangles } = await writeGLB(rig, {
    reach: id === 'mine' ? 0.4 : 0.34 + ride * 0.3,
    error: id === 'dinosauria' ? 0.0016 * 2.2 : 0.0016,
    extras: { unitId: id },
  });
  const out = new URL(`../../../public/assets/models/enemies/${id}.glb`, import.meta.url);
  writeFileSync(fileURLToPath(out), bytes);
  console.log(
    `${id}: ${triangles} triangles, ${(bytes.length / 1024).toFixed(0)} KiB, ` +
      `${((performance.now() - t) / 1000).toFixed(1)} s`,
  );
}
