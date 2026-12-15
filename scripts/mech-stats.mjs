// Report the actual GLB payload, including linked meshes and KTX2 mip levels.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

for (const name of ['player-mech', 'player-mech-lod1', 'player-mech-lod2']) {
  const file = readFileSync(join('public/assets/models/mech/q07', name + '.glb'));
  const size = file.readUInt32LE(12);
  const gltf = JSON.parse(file.toString('utf8', 20, 20 + size));
  const prims = gltf.nodes.flatMap((n) => gltf.meshes[n.mesh]?.primitives ?? []);
  const triangles = prims.reduce((sum, p) => sum + gltf.accessors[p.indices].count / 3, 0);
  let bytes = 0;
  const dimensions = new Set();
  for (const image of gltf.images) {
    const offset = 28 + size + gltf.bufferViews[image.bufferView].byteOffset;
    if (
      image.mimeType !== 'image/ktx2' ||
      file.toString('ascii', offset + 1, offset + 7) !== 'KTX 20'
    )
      throw Error('Expected KTX2');
    const w = file.readUInt32LE(offset + 20),
      h = file.readUInt32LE(offset + 24);
    const levels = file.readUInt32LE(offset + 40);
    dimensions.add(w + 'x' + h + ' / ' + levels + ' mip');
    // BC7 and BC3 take one 16-byte block per 4x4 pixels. Actual GPU format varies.
    for (let i = 0; i < levels; i++)
      bytes += 16 * Math.ceil(Math.max(w >> i, 1) / 4) * Math.ceil(Math.max(h >> i, 1) / 4);
  }
  console.log(name, {
    bytes: file.length,
    triangles,
    primitives: prims.length,
    materials: gltf.materials.length,
    textures: gltf.images.length,
    dimensions: [...dimensions],
    BC7MiB: bytes / 1048576,
    codecs: gltf.extensionsRequired,
  });
}
