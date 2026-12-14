// Run from the project root with node assets-source/roadside/build.mjs.
// All positions use metres. The centre of the 10 x 12 m patch is (0,0,0).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { Box3, Vector3, Quaternion, Euler } from 'three';
import { sedge } from './botany.mjs';
import { addTerrain } from './studio.mjs';
const folder = new URL('./', import.meta.url);
const output = new URL('../../public/assets/roadside/', import.meta.url);
mkdirSync(output, { recursive: true });
let seed = 16071;
const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
const doc = {
  asset: {
    version: '2.0',
    generator: 'Vesper Crossing • road shoulder',
    copyright: 'Poly Haven • CC0. Source links are in each mesh group.',
  },
  scene: 0,
  scenes: [{ name: 'Alder Bend', nodes: [] }],
  nodes: [],
  meshes: [],
  buffers: [],
  bufferViews: [],
  accessors: [],
  images: [],
  materials: [],
  samplers: [],
  textures: [],
};
const parts = [];
let length = 0;
function align(blob, pad = 0) {
  return Buffer.concat([blob, Buffer.alloc((4 - (blob.length % 4)) % 4, pad)]);
}
function append(blob) {
  const buf = align(blob),
    offset = length;
  parts.push(buf);
  length += buf.length;
  return offset;
}
const types = {};
for (const name of [
  'tree_stump_01',
  'dead_tree_trunk',
  'rock_moss_set_01',
  'fern_02',
  'periwinkle_plant',
  'weed_plant_02',
]) {
  const f = readFileSync(new URL(name + '.glb', folder));
  const end = 20 + f.readUInt32LE(12);
  const raw = JSON.parse(f.subarray(20, end));
  const base = append(f.subarray(end + 8));
  const view = doc.bufferViews.length,
    acc = doc.accessors.length,
    mat = doc.materials.length;
  const img = doc.images.length,
    tex = doc.textures.length,
    sampler = doc.samplers.length;
  for (const v of raw.bufferViews)
    doc.bufferViews.push({ ...v, byteOffset: (v.byteOffset ?? 0) + base });
  for (const a of raw.accessors) doc.accessors.push({ ...a, bufferView: a.bufferView + view });
  for (const im of raw.images) doc.images.push({ ...im, bufferView: im.bufferView + view });
  doc.samplers.push(...raw.samplers);
  for (const t of raw.textures)
    doc.textures.push({ ...t, source: t.source + img, sampler: t.sampler + sampler });
  for (const m of raw.materials) {
    const pbr = m.pbrMetallicRoughness;
    for (const map of [
      pbr.baseColorTexture,
      pbr.metallicRoughnessTexture,
      m.normalTexture,
      m.occlusionTexture,
    ])
      if (map) map.index += tex;
    if (m.alphaMode === 'BLEND') {
      m.alphaMode = 'MASK';
      m.alphaCutoff = 0.42;
    }
    if (name !== 'rock_moss_set_01')
      m.occlusionTexture = { index: pbr.metallicRoughnessTexture.index, strength: 0.82 };
    pbr.baseColorFactor = mat >= 3 ? [0.71, 0.8, 0.49, 1] : [0.82, 0.8, 0.75, 1];
    doc.materials.push(m);
  }
  const group = { name, children: [], extras: { source: 'https://polyhaven.com/a/' + name } };
  doc.scenes[0].nodes.push(doc.nodes.push(group) - 1);
  types[name] = raw.meshes.map((mesh) => {
    for (const p of mesh.primitives) {
      p.indices += acc;
      p.material += mat;
      for (const key of Object.keys(p.attributes)) p.attributes[key] += acc;
    }
    const bounds = doc.accessors[mesh.primitives[0].attributes.POSITION];
    const box = new Box3(new Vector3(...bounds.min), new Vector3(...bounds.max));
    return { mesh: doc.meshes.push(mesh) - 1, box, group };
  });
}
// Additional procedural meshes use the same glTF buffers as the scans.
function addMesh(name, g, material) {
  g.computeBoundingBox();
  const box = g.boundingBox;
  function accessor(attr, index = false) {
    const blob = Buffer.from(attr.array.buffer, attr.array.byteOffset, attr.array.byteLength);
    const bufferView =
      doc.bufferViews.push({
        buffer: 0,
        byteOffset: append(blob),
        byteLength: blob.length,
        target: index ? 34963 : 34962,
      }) - 1;
    return (
      doc.accessors.push({
        bufferView,
        componentType: index ? (attr.array instanceof Uint16Array ? 5123 : 5125) : 5126,
        count: attr.count,
        type: ['', 'SCALAR', 'VEC2', 'VEC3'][attr.itemSize],
        ...(attr === g.attributes.position
          ? { min: box.min.toArray(), max: box.max.toArray() }
          : {}),
      }) - 1
    );
  }
  const attributes = {
    POSITION: accessor(g.attributes.position),
    NORMAL: accessor(g.attributes.normal),
  };
  if (g.attributes.color) attributes.COLOR_0 = accessor(g.attributes.color);
  if (g.attributes.uv) attributes.TEXCOORD_0 = accessor(g.attributes.uv);
  const mesh =
    doc.meshes.push({
      name,
      primitives: [{ material, attributes, indices: accessor(g.index, true) }],
    }) - 1;
  return { mesh, box };
}
const [stump, log, rock, fern, flower, weed] = Object.keys(types);
function place(type, variant, x, z, size, yaw, sink = 0.015, tilt = 0) {
  const { mesh, box, group } = types[type][variant];
  const center = box.getCenter(new Vector3()),
    dims = box.getSize(new Vector3());
  const scale = size / Math.max(dims.x, dims.z);
  const q = new Quaternion().setFromEuler(new Euler(tilt, yaw, 0, 'YXZ'));
  const anchor = new Vector3(center.x, box.min.y, center.z)
    .multiplyScalar(scale)
    .applyQuaternion(q);
  const node = {
    name: type + '_' + group.children.length,
    mesh,
    translation: [x - anchor.x, -anchor.y - sink, z - anchor.z],
    rotation: q.toArray(),
    scale: [scale, scale, scale],
    extras: {
      x,
      z,
      width: size,
      plant: type === fern || type === flower || type === weed || type === 'sedge',
    },
  };
  group.children.push(doc.nodes.push(node) - 1);
}
// A raised, broken bank to the right, with the wet ruts kept open on the left.
place(stump, 0, 1.37, 0.45, 2.45, -0.92, 0.076);
place(log, 0, 2.46, -2.57, 3.68, -1.14, 0.085);
for (const [i, x, z, w, a] of [
  [3, 2.85, 1.54, 1.38, 0.35],
  [1, 3.78, 1.83, 1.8, 1.36],
  [4, 0.51, -2.47, 1.55, 0.8],
  [0, 1.44, -2.05, 1.12, -0.23],
  [2, 0.22, 2.73, 0.7, 1.09],
  [5, 1.86, 3.26, 1.26, 1.86],
  [2, 0.29, -0.49, 0.58, -0.8],
  [0, 0.06, 1.81, 0.66, -0.42],
  [2, 3.22, -4.67, 0.96, 0.67],
  [1, 1.16, 4.27, 1.54, 1.28],
  [2, 3.89, -1.45, 0.74, 0.63],
])
  place(rock, i, x, z, w, a, w * 0.125);
for (let j = 0; j < 21; j++) {
  const z = -4.25 + random() * 9,
    x = -0.31 + 0.24 * Math.sin(z * 2.11) + random() * 0.74;
  const w = 0.1 + random() ** 2 * 0.33;
  place(rock, 2, x, z, w, random() * 6.28, w * 0.14);
}
const clumps = [
  [0.43, 0.95, 1.05],
  [0.82, -0.48, 0.82],
  [1.81, 1.36, 1.2],
  [2.7, 0.32, 1.42],
  [0.04, -1.7, 0.74],
  [1.25, -3.36, 1.22],
  [1.9, -4.11, 1.1],
  [3.31, -2.47, 1.28],
  [3.7, -0.25, 1.6],
  [3.89, 3.15, 1.26],
  [1.29, 2.6, 0.88],
  [0.44, 3.78, 1.11],
  [2.4, 4.34, 1.4],
  [-0.34, 1.41, 0.48],
  [1.67, -1.04, 0.91],
  [2.48, 2.51, 0.96],
  [1.02, -4.64, 0.86],
  [0.04, -3.85, 0.71],
  [3.29, -3.66, 0.89],
];
for (const [j, [x, z, w]] of clumps.entries()) {
  place(fern, j % 4, x, z, w, random() * 6.28, 0.019);
  for (let k = 0; k < 3; k++) {
    const angle = random() * 6.283;
    const u = x + Math.sin(angle) * w * 0.6,
      v = z + Math.cos(angle) * w * 0.6;
    if (k === 0) place(flower, j % 6, u, v, 0.14 + random() * 0.18, angle, 0.01);
    else place(weed, (j + k) % 5, u, v, 0.22 + random() * 0.28, angle, 0.009);
  }
}
for (let j = 0; j < 36; j++) {
  const z = random() * 9.9 - 4.93;
  place(
    weed,
    j % 5,
    -0.48 + random() * 1.03 + 0.22 * Math.sin(z * 1.55),
    z,
    0.18 + 0.34 * random(),
    random() * 6.28,
    0.009,
  );
}
const group = { name: 'Sedges', children: [] };
doc.scenes[0].nodes.push(doc.nodes.push(group) - 1);
const grassMaterial =
  doc.materials.push({
    name: 'Sedges • ochre and olive',
    doubleSided: true,
    pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 0.83 },
  }) - 1;
types.sedge = Array.from({ length: 6 }, (_, i) => ({
  ...addMesh('Sedge ' + i, sedge(random, i), grassMaterial),
  group,
}));
for (const [x, z, radius, n] of [
  [-0.32, -3.48, 0.65, 14],
  [-0.24, -1.06, 0.57, 11],
  [0.13, 0.78, 0.39, 8],
  [0.29, 2.47, 0.65, 20],
  [0.05, 4.13, 0.64, 15],
  [1.09, 1.85, 0.39, 7],
  [1.64, -1.48, 0.51, 13],
  [2.31, 1.29, 0.54, 10],
  [3.38, 2.77, 0.7, 16],
  [2.63, -3.96, 0.64, 14],
  [3.37, -1.05, 0.88, 24],
  [1.48, -4.42, 0.42, 12],
  [1.96, 4.43, 0.64, 18],
  [-0.98, -3.95, 0.48, 6],
  [-0.88, 3.61, 0.57, 9],
]) {
  for (let i = 0; i < n; i++) {
    const angle = random() * Math.PI * 2,
      d = radius * Math.sqrt(random());
    const w = (0.31 + random() * 0.53) * (1 - (0.47 * d) / radius);
    place(
      'sedge',
      Math.floor(random() * 6),
      x + Math.sin(angle) * d,
      z + Math.cos(angle) * d,
      w,
      random() * Math.PI * 2,
      0.014,
    );
  }
}
function emit(file) {
  doc.buffers = [{ byteLength: length }];
  const json = align(Buffer.from(JSON.stringify(doc)), 32);
  const head = Buffer.alloc(20);
  head.write('glTF');
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(json.length + length + 28, 8);
  head.writeUInt32LE(json.length, 12);
  head.write('JSON', 16);
  const bh = Buffer.alloc(8);
  bh.writeUInt32LE(length);
  bh.write('BIN', 4);
  writeFileSync(file, Buffer.concat([head, json, bh, ...parts]));
  console.log(
    file.pathname.split('/').pop(),
    doc.nodes.filter((n) => n.mesh !== undefined).length,
    'placements,',
    doc.meshes.length,
    'shared meshes,',
    length,
    'bytes',
  );
}
emit(new URL('bank.glb', output));
const studio = new URL('../../docs/roadside/', folder);
mkdirSync(studio, { recursive: true });
addTerrain({ doc, append, addMesh, random, place });
emit(new URL('Alder-Bend.glb', studio));
