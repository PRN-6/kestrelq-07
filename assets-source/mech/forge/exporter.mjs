import * as THREE from 'three';
import { MeshoptSimplifier, V, bakeOcclusion, reduce } from '../../enemies/forge/kit.mjs';

/** Six shared PBR materials so painted armor, dark frames, steel, rubber, and optics shade crisply. */
function makeMaterials(opticColor) {
  const emissive = opticColor.toArray();
  return [
    { name: 'MAT_Paint', pbrMetallicRoughness: { metallicFactor: 0.28, roughnessFactor: 0.44 } },
    { name: 'MAT_Trim', pbrMetallicRoughness: { metallicFactor: 0.36, roughnessFactor: 0.38 } },
    { name: 'MAT_Frame', pbrMetallicRoughness: { metallicFactor: 0.66, roughnessFactor: 0.54 } },
    { name: 'MAT_Steel', pbrMetallicRoughness: { metallicFactor: 0.9, roughnessFactor: 0.26 } },
    { name: 'MAT_Rubber', pbrMetallicRoughness: { metallicFactor: 0.0, roughnessFactor: 0.88 } },
    {
      name: 'MAT_Optic',
      pbrMetallicRoughness: {
        baseColorFactor: [0.05, 0.08, 0.1, 1],
        metallicFactor: 0,
        roughnessFactor: 0.18,
      },
      emissiveFactor: emissive,
      extensions: { KHR_materials_emissive_strength: { emissiveStrength: 3.4 } },
    },
  ];
}

export function createPalette({ armor, trim, optic, frame = '#1e2226' }) {
  const entry = (name, hex, rough, metal, matIndex, glow = false) => {
    const color = new THREE.Color(hex);
    return { name, color, rough, metal, matIndex, glow };
  };
  return {
    armorHex: armor,
    trimHex: trim,
    opticColor: new THREE.Color(optic),
    ARMOR: entry('ARMOR', armor, 0.52, 0.16, 0),
    TRIM: entry('TRIM', trim, 0.46, 0.22, 1),
    FRAME: entry('FRAME', frame, 0.54, 0.66, 2),
    STEEL: entry('STEEL', '#8d959c', 0.26, 0.9, 3),
    BRASS: entry('BRASS', '#a6703c', 0.34, 0.85, 3),
    RUBBER: entry('RUBBER', '#111315', 0.88, 0.0, 4),
    OPTIC: entry('OPTIC', optic, 0.18, 0.0, 5, true),
  };
}

function bakeCornerColor(c) {
  const { color, glow, matIndex } = c.paint;
  if (glow) return [1, 1, 1];
  const ao = 0.34 + 0.66 * Math.pow(Math.max(0, Math.min(1, c.ao ?? 1)), 1.15);
  // Subtle bare-steel gleam along beveled armor seams and edges.
  const wear = matIndex <= 1 ? Math.max(0, (c.edge ?? 0) - 0.32) * 0.38 : 0;
  const r = (color.r * (1 - wear) + 0.58 * wear) * ao;
  const g = (color.g * (1 - wear) + 0.61 * wear) * ao;
  const b = (color.b * (1 - wear) + 0.64 * wear) * ao;
  return [Math.min(1, r), Math.min(1, g), Math.min(1, b)];
}

/** Ensures AO is baked once on a Rig (re-usable across LOD0/1/2 exports). */
export function prepareRigOcclusion(rig, reach = 0.72) {
  bakeOcclusion(rig.nodes, reach);
}

/**
 * Exports a Rig to a quantized glTF binary (.glb).
 * Nodes with `node.sharedFrom` reuse the target node's glTF mesh index directly
 * so identical leg links share GPU vertex buffers across all four corners.
 */
export async function exportPlayerGLB(rig, { opticColor, error = 0.0008, extras = {} } = {}) {
  await MeshoptSimplifier.ready;
  const chunks = [];
  let size = 0;
  const bufferViews = [];
  const accessors = [];
  const meshes = [];
  const nodeMeshes = new Map();

  const view = (array, target, byteStride) => {
    const bytes = Buffer.from(array.buffer, array.byteOffset, array.byteLength);
    const pad = (4 - (size % 4)) % 4;
    chunks.push(Buffer.alloc(pad), bytes);
    size += pad;
    bufferViews.push({ buffer: 0, byteOffset: size, byteLength: bytes.length, target, byteStride });
    size += bytes.length;
    return bufferViews.length - 1;
  };
  const accessor = (bufferView, componentType, count, type, more = {}) =>
    accessors.push({ bufferView, componentType, count, type, ...more }) - 1;

  let triangles = 0;
  for (const node of rig.nodes) {
    if (node.sharedFrom) continue;
    if (!node.part || node.part.corners.length === 0) continue;

    const primitives = [];
    const byMaterial = new Map();
    for (let i = 0; i < node.part.corners.length; i += 3) {
      const matIndex = node.part.corners[i].paint.matIndex ?? 0;
      let bucket = byMaterial.get(matIndex);
      if (!bucket) {
        bucket = [];
        byMaterial.set(matIndex, bucket);
      }
      bucket.push(node.part.corners[i], node.part.corners[i + 1], node.part.corners[i + 2]);
    }

    const tinyPart = /Shoe|Sleeve|Rod/i.test(node.name);
    const partError = tinyPart ? Math.min(error, 0.003) : error;

    for (const [matIndex, source] of byMaterial.entries()) {
      const ids = new Map();
      let verts = [];
      let index = [];
      for (let i = 0; i < source.length; i += 3) {
        const tri = [];
        for (let k = 0; k < 3; k++) {
          const c = source[i + k];
          const key = [
            ...[c.p.x, c.p.y, c.p.z].map((v) => Math.round(v * 8192)),
            ...[c.n.x, c.n.y, c.n.z].map((v) => Math.round(v * 60)),
            c.paint.name,
            Math.round((c.ao ?? 1) * 20),
            Math.round((c.edge ?? 0) * 16),
          ].join();
          let id = ids.get(key);
          if (id === undefined) {
            id = verts.push(c) - 1;
            ids.set(key, id);
          }
          tri.push(id);
        }
        if (tri[0] !== tri[1] && tri[1] !== tri[2] && tri[2] !== tri[0]) index.push(...tri);
      }
      if (!index.length) continue;
      if (partError > 0 && index.length >= 24) {
        const reduced = reduce(verts, index, partError);
        if (reduced.index.length >= 3) {
          verts = reduced.verts;
          index = reduced.index;
        }
      }
      triangles += index.length / 3;
      const n = verts.length;
      const pos = new Float32Array(n * 3);
      const nor = new Int8Array(n * 4);
      const col = new Uint16Array(n * 4);
      const min = [1e9, 1e9, 1e9];
      const max = [-1e9, -1e9, -1e9];

      verts.forEach((c, i) => {
        c.p.toArray(pos, i * 3);
        for (let k = 0; k < 3; k++) {
          min[k] = Math.min(min[k], pos[i * 3 + k]);
          max[k] = Math.max(max[k], pos[i * 3 + k]);
        }
        nor.set(
          [c.n.x, c.n.y, c.n.z].map((v) => Math.round(Math.max(-1, Math.min(1, v)) * 127)),
          i * 4,
        );
        const [cr, cg, cb] = bakeCornerColor(c);
        col.set(
          [cr, cg, cb, 1].map((v) => Math.round(Math.max(0, Math.min(1, v)) * 65535)),
          i * 4,
        );
      });

      const wide = n > 65535;
      primitives.push({
        attributes: {
          POSITION: accessor(view(pos, 34962), 5126, n, 'VEC3', { min, max }),
          NORMAL: accessor(view(nor, 34962, 4), 5120, n, 'VEC3', { normalized: true }),
          COLOR_0: accessor(view(col, 34962, 8), 5123, n, 'VEC4', { normalized: true }),
        },
        indices: accessor(
          view(wide ? new Uint32Array(index) : new Uint16Array(index), 34963),
          wide ? 5125 : 5123,
          index.length,
          'SCALAR',
        ),
        material: matIndex,
      });
    }

    if (primitives.length) {
      const meshIdx = meshes.push({ name: node.name, primitives }) - 1;
      nodeMeshes.set(node, meshIdx);
    }
  }

  for (const node of rig.nodes) {
    if (node.sharedFrom) {
      const meshIdx = nodeMeshes.get(node.sharedFrom);
      if (meshIdx !== undefined) {
        nodeMeshes.set(node, meshIdx);
      }
    }
  }

  const doc = {
    asset: { version: '2.0', generator: 'Project 86 player mech forge' },
    extensionsUsed: ['KHR_mesh_quantization', 'KHR_materials_emissive_strength'],
    extensionsRequired: ['KHR_mesh_quantization'],
    scene: 0,
    scenes: [{ nodes: rig.nodes.filter((n) => !n.parent).map((n) => n.index) }],
    nodes: rig.nodes.map((n) => {
      const out = { name: n.name };
      if (n.position.lengthSq() > 0) out.translation = n.position.toArray();
      if (Math.abs(n.turn.w) < 1) out.rotation = n.turn.toArray();
      if (n.children.length) out.children = n.children.map((c) => c.index);
      const meshIdx = nodeMeshes.get(n);
      if (meshIdx !== undefined) out.mesh = meshIdx;
      if (!n.parent) out.extras = extras;
      return out;
    }),
    materials: makeMaterials(opticColor),
    meshes,
    accessors,
    bufferViews,
    buffers: [{ byteLength: size }],
  };

  const bin = Buffer.concat(chunks);
  let json = Buffer.from(JSON.stringify(doc));
  json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
  const body = Buffer.concat([bin, Buffer.alloc((4 - (bin.length % 4)) % 4)]);
  const head = Buffer.alloc(20);
  head.write('glTF', 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(28 + json.length + body.length, 8);
  head.writeUInt32LE(json.length, 12);
  head.write('JSON', 16);
  const mid = Buffer.alloc(8);
  mid.writeUInt32LE(body.length, 0);
  mid.write('BIN\0', 4);
  return { bytes: Buffer.concat([head, json, mid, body]), triangles };
}

export { V };
