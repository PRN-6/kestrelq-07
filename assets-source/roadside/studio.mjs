import { readFileSync } from 'node:fs';
import { PlaneGeometry, Float32BufferAttribute, MathUtils } from 'three';

// Editor copy only. In the game, interactive terrain and water occupy this space.
export function addTerrain({ doc, append, addMesh, random, place }) {
  function texture(name) {
    const data = readFileSync(
      new URL('../../public/assets/textures/valley/' + name + '.jpg', import.meta.url),
    );
    const bufferView =
      doc.bufferViews.push({ buffer: 0, byteOffset: append(data), byteLength: data.length }) - 1;
    const source = doc.images.push({ bufferView, mimeType: 'image/jpeg', name }) - 1;
    return { index: doc.textures.push({ source, sampler: 0 }) - 1 };
  }
  function add(name, geo, mat) {
    const material = doc.materials.push({ name, ...mat }) - 1;
    const { mesh } = addMesh(name, geo, material);
    doc.scenes[0].nodes.push(doc.nodes.push({ name, mesh }) - 1);
  }
  const mud = texture('brown_mud_02-Diffuse'),
    arm = texture('brown_mud_02-arm');
  const normal = texture('brown_mud_02-nor_gl');
  const ground = new PlaneGeometry(10, 12, 200, 240).rotateX(-Math.PI / 2);
  const p = ground.attributes.position,
    uv = ground.attributes.uv;
  const col = [];
  const { sin, cos, hypot, min } = Math;
  const trim = (x, z) => {
    const u = x + 1.74,
      v = z + 0.18;
    return (
      min(
        hypot((u - 0.15) / 1.29, (v + 0.34) / 2.48),
        hypot((u + 0.37) / 0.57, (v - 1.54) / 1.81),
        hypot((u - 0.86) / 0.69, (v - 0.81) / 0.96),
      ) +
      0.056 * sin(8 * x + 4 * z) +
      0.036 * cos(23 * z - 14 * x) +
      0.018 * sin(56 * z + 41 * x)
    );
  };
  const anchors = doc.nodes.filter((n) => n.extras?.width).map((n) => n.extras);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      z = p.getZ(i),
      d = trim(x, z);
    const wet = 1 - MathUtils.smoothstep(d, 0.88, 1.33);
    const verge = MathUtils.smoothstep(x + 0.27 * cos(z * 2.3), -0.25, 2.2);
    const light =
      0.52 +
      0.079 * sin(0.91 * z + 3 * x) * cos(z * 3) +
      0.095 * sin(4 * z - x) * sin(6 * x + z) +
      random() * 0.15;
    p.setY(
      i,
      -0.041 * wet +
        0.004 * cos(12 * x + 14 * z) +
        0.007 * sin(5 * x - z) * cos(3 * z) +
        0.01 * (random() - 0.5),
    );
    uv.setXY(i, x * 0.409 + 0.034 * sin(x * 1.3 + z), z * 0.409 + 0.039 * cos(x - 1.53 * z));
    let shade = 1;
    for (const o of anchors) {
      const a = 1 - ((x - o.x) ** 2 + (z - o.z) ** 2) / (0.39 * o.width * o.width);
      if (a > 0) shade *= 1 - (o.plant ? 0.36 : 0.87) * a * a;
    }
    const b = light * (1 - 0.68 * wet) * Math.max(0.11, shade);
    col.push(b * (0.83 - 0.41 * verge), b * (0.72 + 0.09 * verge), b * (0.56 - 0.28 * verge));
  }
  ground.setAttribute('color', new Float32BufferAttribute(col, 3));
  ground.computeVertexNormals();
  add('Damp soil', ground, {
    normalTexture: normal,
    occlusionTexture: arm,
    pbrMetallicRoughness: {
      baseColorTexture: mud,
      metallicFactor: 0,
      roughnessFactor: 0.82,
      metallicRoughnessTexture: arm,
    },
  });
  // Clip to the depression. A 4 mm waterline intersects the sloping bank.
  const pool = new PlaneGeometry(4.28, 8.35, 104, 200)
    .rotateX(-Math.PI / 2)
    .translate(-1.74, -0.004, -0.18);
  const q = pool.attributes.position,
    idx = pool.index.array,
    kept = [];
  for (let i = 0; i < q.count; i++) {
    const x = q.getX(i),
      z = q.getZ(i);
    q.setY(i, -0.004 + 0.00032 * cos(x * 34 + z * 7) * sin(z * 17) + 0.00062 * sin(13 * x - 7 * z));
  }
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i];
    if (trim(q.getX(a), q.getZ(a)) < 1.53) kept.push(a, idx[i + 1], idx[i + 2]);
  }
  pool.setIndex(kept);
  pool.computeVertexNormals();
  add('Still water', pool, {
    alphaMode: 'BLEND',
    pbrMetallicRoughness: {
      baseColorFactor: [0.038, 0.029, 0.018, 0.65],
      metallicFactor: 0.21,
      roughnessFactor: 0.083,
    },
  });
  for (let i = 0; i < 370; i++) {
    const x = 0.26 + random() * 4.27,
      z = random() * 10.84 - 5.42;
    const w = (0.27 + 0.57 * random()) * (0.78 + 0.21 * sin(x * 3 - z));
    place('sedge', i % 6, x, z, w, random() * 6.28, 0.014);
  }
}
