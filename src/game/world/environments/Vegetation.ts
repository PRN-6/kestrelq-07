import * as THREE from 'three';
import { patrolClearance } from '@/game/entities/enemies/LegionDeployment';
import { DISTANT_LAYER } from '@/game/rendering/detailLevels';
import {
  BRIDGE_Z,
  HALF,
  heightAt,
  hollows,
  meadow,
  noise,
  randomStream,
  ridgeHeight,
  siteDistance,
  verge,
} from '../terrain/Valley';
import type { SandboxTerrain } from '../terrain/SandboxTerrain';
import { TRACK_GLSL } from '../terrain/Footprints';
import type { Scenery, Point } from './Scenery';
import { ALPHA_CUT, FoliagePainter, foliageTexture, tileUv, type TileName } from './FoliageAtlas';
import { MeadowField } from './MeadowField';
import { paintCanopyShade, type ShadeCaster } from './CanopyShade';
import { broadleaf, BROADLEAF_HEIGHT, conifer, CONIFER_HEIGHT, type TreeModel } from './TreeModels';

const UP = new THREE.Vector3(0, 1, 0);
const FIR_GREEN = '#5f7a52';
/** Larches turn gold among the evergreens. */
const LARCH = new THREE.Color('#b08a34');
/** Bramble, hazel and dogwood in their autumn colours. */
const UNDERGROWTH = ['#a0522d', '#b5733a', '#8c3b26', '#a68a3c', '#6f7436', '#7d4a2a', '#5d6a34'];

const FIR_TILES = ['firA', 'firB', 'firC'] as const;
const PATCH = 48;

/** Sunlight passes through thin leaves and glows when the camera faces the sun. */
const LEAF_LIGHT = /* glsl */ `
  varying float vLeaf;
  #include <lights_physical_pars_fragment>
  void RE_Direct_Leaf( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
    RE_Direct_Physical( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
    float through = saturate( .3 - .7 * dot( geometryNormal, directLight.direction ) );
    float halo = pow( saturate( dot( geometryViewDir, - directLight.direction ) ), 4. );
    vec3 glow = material.diffuseColor * mix( vec3( 1. ), vec3( 1.25, 1.1, .55 ), .6 );
    reflectedLight.directDiffuse += directLight.color * glow * vLeaf * RECIPROCAL_PI * ( .42 * through + .62 * halo );
  }
  #undef RE_Direct
  #define RE_Direct RE_Direct_Leaf
`;

/**
 * Leaf normals follow the rounded crown rather than the flat card, so the back
 * of a card must not turn them around.
 */
const ROUNDED_NORMAL = THREE.ShaderChunk.normal_fragment_begin.replace(
  'normal *= faceDirection;',
  '',
);

function cutoutMaterial(map: THREE.Texture) {
  return new THREE.MeshStandardMaterial({
    vertexColors: true,
    map,
    side: THREE.DoubleSide,
    alphaTest: ALPHA_CUT,
    // Multisampled targets turn the cutout rim into coverage, so leaves have soft edges.
    alphaToCoverage: true,
    roughness: 0.86,
    metalness: 0,
    envMapIntensity: 0.7,
  });
}

/** Instanced tree models: bark and leaves share one material and one draw call. */
function treeMaterial(map: THREE.Texture, field: THREE.Texture, time: { value: number }) {
  const material = cutoutMaterial(map);
  material.customProgramCacheKey = () => 'woodland-model';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.windTime = time;
    shader.uniforms.barkField = { value: field };
    shader.vertexShader =
      /* glsl */ `
      uniform float windTime;
      attribute vec3 limb;
      varying vec3 vBark;
      varying vec2 vLimb;
      varying float vLeaf;
    ` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        /* glsl */ `
      #include <begin_vertex>
      vBark=position;
      vLimb=limb.xz;
      vLeaf=1.-limb.x;
      #ifdef USE_INSTANCING
        vec3 stand=instanceMatrix[3].xyz;
      #else
        vec3 stand=vec3(0.);
      #endif
      float gust=sin(windTime*.83+stand.x*.11+stand.z*.17)+.4*sin(windTime*1.9+stand.z*.3);
      float flutter=sin(windTime*3.7+dot(position,vec3(2.1,1.3,1.7)));
      transformed.x+=limb.y*(.075*gust+.026*flutter);
      transformed.z+=limb.y*(.03*gust-.02*flutter);
    `,
      );
    shader.fragmentShader =
      'uniform sampler2D barkField;\nvarying vec3 vBark;\nvarying vec2 vLimb;\n' +
      shader.fragmentShader
        .replace('#include <lights_physical_pars_fragment>', LEAF_LIGHT)
        .replace('#include <normal_fragment_begin>', ROUNDED_NORMAL)
        .replace(
          '#include <alphatest_fragment>',
          /* glsl */ `
        // Deep vertical fissures with paler plates and moss on the weather side.
        vec2 barkUv=vec2((vBark.x-vBark.z)*.74,vBark.y*.17);
        vec3 plate=texture2D(barkField,barkUv).rgb;
        float crack=texture2D(barkField,barkUv*vec2(1.7,1.3)+.37).g;
        float ridge=smoothstep(.3,.72,plate.r*.62+crack*.5);
        vec3 wood=mix(vec3(.036,.028,.022),vec3(.135,.108,.084),ridge)*(.88+.24*plate.b);
        wood=mix(wood,vec3(.052,.066,.024),.55*smoothstep(.5,.75,plate.g)*smoothstep(2.6,.1,vBark.y));
        diffuseColor=mix(diffuseColor,vec4(wood*vLimb.y,1.),step(.5,vLimb.x));
        #include <alphatest_fragment>
      `,
        );
  };
  return material;
}

/** Merged cards: meadow tufts close by, pictures of the fir models far away. */
function cardMaterial(map: THREE.Texture, time: { value: number }, terrain?: SandboxTerrain) {
  const material = cutoutMaterial(map);
  material.customProgramCacheKey = () => 'woodland-cards';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.windTime = time;
    shader.uniforms.tracks = { value: terrain?.surface.tracks.map ?? null };
    shader.uniforms.tracksCenter = { value: terrain?.surface.tracks.center ?? new THREE.Vector2() };
    shader.uniforms.bladeCenter = { value: terrain?.grass.focus ?? new THREE.Vector2(1000, 1000) };
    shader.vertexShader =
      TRACK_GLSL +
      'uniform float windTime; uniform vec2 bladeCenter; attribute vec4 cardRoot; varying float vLeaf;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        /* glsl */ `
      #include <begin_vertex>
      float lift=position.y-cardRoot.y;
      float sway=sin(windTime*1.64+position.x*.32+position.z*.61)+.37*sin(windTime*2.61+position.z*1.27);
      transformed.x+=sway*min(lift*.1,.07);
      vLeaf=.8;
      if(cardRoot.w>.5){
        // Modelled blades replace the cards around the player.
        float d=distance(cardRoot.xz,bladeCenter);
        float flatten=imprint(cardRoot.xz).a;
        float fade=.3+.7*smoothstep(9.,23.,d);
        // A card seen edge-on is only a dark sliver, so it sinks out of sight.
        vec2 along=normalize(position.xz-cardRoot.xz+vec2(1e-4));
        vec2 gaze=normalize(cardRoot.xz-cameraPosition.xz+vec2(1e-4));
        fade*=smoothstep(.06,.3,abs(along.x*gaze.y-along.y*gaze.x));
        transformed=cardRoot.xyz+(transformed-cardRoot.xyz)*fade*(1.-.99*flatten);
      }
    `,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <lights_physical_pars_fragment>', LEAF_LIGHT)
      .replace('#include <normal_fragment_begin>', ROUNDED_NORMAL);
  };
  return material;
}

class Grove {
  readonly points: number[] = [];
  readonly normals: number[] = [];
  readonly roots: number[] = [];
  readonly colors: number[] = [];
  readonly uv: number[] = [];
  readonly indices: number[] = [];

  card(
    tile: TileName,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    angle: number,
    tint: THREE.Color,
    crown?: Point,
  ) {
    const a = Math.cos(angle) * w * 0.5;
    const b = Math.sin(angle) * w * 0.5;
    const n = this.points.length / 3;
    const tuft = crown ? 0 : 1;
    for (const [side, rise] of [
      [-1, 0],
      [1, 0],
      [1, 1],
      [-1, 1],
    ] as const) {
      const vx = x + a * side,
        vy = y + h * rise,
        vz = z + b * side;
      this.roots.push(x, y, z, tuft);
      this.points.push(vx, vy, vz);
      if (crown) {
        // Rounded normals light one flank of the crown and shade the other.
        let nx = vx - crown[0],
          ny = (vy - crown[1]) * 0.5 + h * 0.12,
          nz = vz - crown[2];
        const len = Math.hypot(nx, ny, nz) || 1;
        nx /= len;
        ny /= len;
        nz /= len;
        this.normals.push(nx, ny, nz);
      } else this.normals.push(0, 1, 0);
      const f = crown ? 0.9 + 0.1 * rise : 0.5 + 0.5 * rise;
      this.colors.push(tint.r * f, tint.g * f, tint.b * f);
    }
    const t = tileUv(tile);
    this.uv.push(t.u, t.v, t.u + t.w, t.v, t.u + t.w, t.v + t.h, t.u, t.v + t.h);
    this.indices.push(n, n + 1, n + 2, n, n + 2, n + 3);
  }

  mesh(material: THREE.Material, name: string) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('cardRoot', new THREE.Float32BufferAttribute(this.roots, 4));
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.points, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geometry.setIndex(this.indices);
    geometry.computeBoundingSphere();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.receiveShadow = true;
    return mesh;
  }
}

interface Planted {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly h: number;
  readonly yaw: number;
  readonly kind: number;
  readonly tint: THREE.Color;
}

const standing = new THREE.Matrix4();
const turn = new THREE.Quaternion();
const spot = new THREE.Vector3();
const stretch = new THREE.Vector3();

function stand(
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  trees: readonly Planted[],
  modelHeight: number,
  name: string,
) {
  const mesh = new THREE.InstancedMesh(geometry, material, trees.length);
  trees.forEach((tree, i) => {
    const scale = tree.h / modelHeight;
    turn.setFromAxisAngle(UP, tree.yaw);
    standing.compose(spot.set(tree.x, tree.y, tree.z), turn, stretch.setScalar(scale));
    mesh.setMatrixAt(i, standing);
    mesh.setColorAt(i, tree.tint);
  });
  mesh.name = name;
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.computeBoundingSphere();
  return mesh;
}

interface Woodland {
  readonly conifers: readonly TreeModel[];
  readonly broadleaves: readonly TreeModel[];
  readonly levels: ReturnType<FoliagePainter['bake']>;
}

/** Models and their painted sheet are immutable, so every world shares one set. */
let woodland: Woodland | undefined;
function growWoodland(): Woodland {
  if (woodland) return woodland;
  const conifers = [conifer(211, 0.235), conifer(907, 0.2), conifer(4409, 0.26)];
  const painter = new FoliagePainter();
  conifers.forEach((tree, i) => painter.portrait(FIR_TILES[i]!, tree, 0.7 + i));
  return (woodland = {
    conifers,
    broadleaves: [
      broadleaf(83, 'oak', { spread: 0.8, fork: 0.54, rise: 0.8 }),
      broadleaf(1291, 'oak', { spread: 0.92, fork: 0.5, rise: 0.5 }),
      broadleaf(577, 'birch', { spread: 0.56, fork: 0.58, rise: 1.5 }),
      broadleaf(2203, undefined, { spread: 0.76, fork: 0.54, rise: 0.8 }),
    ],
    levels: painter.bake(),
  });
}

export function vegetation(s: Scenery, terrain?: SandboxTerrain) {
  const rng = randomStream(1187);
  const uplandRandom = randomStream(6719);
  const frontierRandom = randomStream(9371);
  const { conifers, broadleaves, levels } = growWoodland();
  const atlas = foliageTexture(levels);
  const time = { value: 0 };
  const cards = cardMaterial(atlas, time, terrain);
  const models = treeMaterial(atlas, s.field, time);
  const firGeometry = conifers.map((tree) => tree.geometry());

  // Rich muted battlefield autumn and evergreen hues, matched to the soil.
  const oak = ['#9a6c38', '#945033', '#a98a48', '#7f4630', '#94793f', '#7c7c42'];
  const grassColors = [
    new THREE.Color('#8f9a48'),
    new THREE.Color('#a39a52'),
    new THREE.Color('#bda55c'),
  ] as const;
  const straw = new THREE.Color('#cdb274');
  const white = new THREE.Color(0.72, 0.72, 0.72);
  const tint = new THREE.Color();
  const broad: Planted[] = [];
  const casters: ShadeCaster[] = [];
  const uplandFirs: Planted[] = [];

  const plantBroadleaf = (x: number, z: number, h: number, color: number, open = true) => {
    const y = heightAt(x, z);
    const tree = {
      ...{ x, y, z, h, yaw: rng() * Math.PI * 2 },
      kind: color < 0 ? 3 : color === 2 || color === 4 ? 2 : Math.floor(rng() * 2),
      tint: new THREE.Color(color < 0 ? '#ffffff' : oak[color]).multiplyScalar(0.8 + rng() * 0.34),
    };
    if (!open) return;
    s.solid(x, y + h * 0.22, z, h * 0.06, h * 0.55, h * 0.06);
    broad.push(tree);
  };

  const patches = HALF / PATCH;
  for (let ix = -patches; ix < patches; ix++) {
    for (let iz = -patches; iz < patches; iz++) {
      // Keep the town's dense meadows on their original random stream.
      // The outer valley uses the camera-following grass and larger groves.
      const town = ix >= -3 && ix < 3 && iz >= -3 && iz < 3;
      // Outside the old valley, group four patches into one draw at distance.
      // Separate seeds keep the original woodland intact as the world grows.
      const frontier = Math.max(Math.abs(ix + 0.5), Math.abs(iz + 0.5)) * PATCH > 576;
      if (frontier && (ix % 2 || iz % 2)) continue;
      const scale = frontier ? 2 : 1;
      const random = town ? rng : frontier ? frontierRandom : uplandRandom;
      const patch = new Grove();
      for (let k = 0; town && k < 1950; k++) {
        const x = (ix + rng()) * PATCH;
        const z = (iz + rng()) * PATCH;
        const margin = verge(x, z);
        if (
          margin < 0.36 ||
          hollows.some(([cx, cz, r]) => (x - cx) ** 2 + (z - cz) ** 2 < r * r * 0.67) ||
          Math.max(Math.abs(x), Math.abs(z)) > 132
        ) {
          continue;
        }
        const clump = meadow(x, z);
        if (clump < 0.336 && rng() > 0.14) continue;
        const y = heightAt(x, z);
        const h = (0.3 + 0.4 * rng()) * (clump + 0.62);
        const a = rng() * Math.PI;
        const flowers = clump > 0.49 && noise(x * 0.061 + 17, z * 0.064) > 0.52 && rng() > 0.85;
        const dry = !flowers && noise(x * 0.043 + 71, z * 0.047) > 0.5 && rng() > 0.45;
        tint
          .copy(dry ? straw : grassColors[clump > 0.62 ? 0 : rng() > 0.3 ? 1 : 2])
          .multiplyScalar(0.72 + rng() * 0.5);
        const lush = dry ? 1.5 : 1;
        patch.card(dry ? 'sedge' : 'grass', x, y - 0.06, z, h * 1.9, (h + 0.12) * lush, a, tint);
        if (flowers) patch.card('flowers', x, y - 0.05, z, h * 1.3, h + 0.28, a + 1.07, white);
        else if (margin < 4 || clump > 0.5)
          patch.card('grass', x, y - 0.06, z, h * 1.8, h, a + 1.45, tint);
      }
      if (patch.indices.length) s.group.add(patch.mesh(cards, 'Meadow'));

      const firs: Planted[] = [];
      const density = noise(ix * 0.39, iz * 0.39);
      // Northern spruce forests give way to more open grassland in the south.
      const attempts = town
        ? 82
        : frontier
          ? Math.round(3 + (iz < 0 ? 79 : 45) * density ** 2)
          : Math.round(2 + 30 * density * density);
      for (let i = 0; i < attempts; i++) {
        const x = (ix + scale * random()) * PATCH;
        const z = (iz + scale * random()) * PATCH;
        const d = Math.max(Math.abs(x), Math.abs(z));
        if (d < 110 && i > 12) continue;
        if (
          d > HALF - 3 ||
          verge(x, z) < 4 ||
          (town && Math.abs(z - BRIDGE_Z) < 6) ||
          !s.clear(x, z, 3)
        )
          continue;
        const y = heightAt(x, z);
        const h = 5.4 + (random() + noise(x * 0.031, z * 0.031)) * 7;
        // The random sequence runs on either way, so the rest of the forest stays put.
        const open = patrolClearance(x, z) > 3;
        if (d > 108 || random() < 0.58) {
          const fir = {
            ...{ x, y, z, h, yaw: random() * Math.PI * 2, kind: Math.floor(random() * 3) },
            tint: new THREE.Color(FIR_GREEN).multiplyScalar(0.72 + 0.6 * random()),
          };
          if (!open) continue;
          if (!town && noise(x * 0.045 + 13, z * 0.045 - 5) > (frontier && z > 0 ? 0.42 : 0.68))
            fir.tint.lerp(LARCH, 0.7);
          firs.push(fir);
          s.solid(x, y + h * 0.21, z, 0.43, h * 0.52, 0.43);
        } else plantBroadleaf(x, z, h, Math.floor(rng() * oak.length), open);
      }
      if (!firs.length) continue;
      casters.push(...firs);
      if (!town) uplandFirs.push(...firs);
      const lod = new THREE.LOD();
      lod.name = 'Firs';
      lod.position.set((ix + scale * 0.5) * PATCH, 2, (iz + scale * 0.5) * PATCH);
      const near = new THREE.Group();
      firGeometry.forEach((geometry, kind) => {
        const trees = firs.filter((tree) => tree.kind === kind);
        if (trees.length)
          near.add(stand(geometry, models, trees, CONIFER_HEIGHT, 'Woodland • spruce'));
      });
      const distant = new Grove();
      for (const tree of firs) distantFir(distant, tree, 3);
      const far = distant.mesh(cards, 'Woodland • distant spruce');
      far.layers.set(DISTANT_LAYER);
      near.position.copy(lod.position).negate();
      far.position.copy(near.position);
      lod.addLevel(near, 0);
      lod.addLevel(far, frontier ? 94 : 64, 0.06);
      s.group.add(lod);
    }
  }

  // Forest beyond the playable rim obscures the ends of the old roads.
  const forest = new Grove();
  const farRandom = randomStream(4481);
  for (let i = 0; i < 5600; i++) {
    const angle = farRandom() * Math.PI * 2;
    const dx = Math.cos(angle);
    const dz = Math.sin(angle);
    const r = HALF / Math.max(Math.abs(dx), Math.abs(dz)) + 2 + farRandom() ** 1.3 * 92;
    const x = dx * r;
    const z = dz * r;
    const density = noise(x * 0.032, z * 0.032);
    const y = ridgeHeight(x, z);
    if (density < 0.2 + y * 0.004 || Math.abs(z - BRIDGE_Z) < 6) continue;
    const h = 7 + farRandom() * 8 + density * 5;
    casters.push({ x, z, h });
    distantFir(
      forest,
      {
        ...{ x, y, z, h, yaw: angle + farRandom() },
        kind: Math.floor(farRandom() * 3),
        tint: tint.set(FIR_GREEN).multiplyScalar(0.66 + farRandom() * 0.56),
      },
      2,
    );
  }
  const rim = forest.mesh(cards, 'Woodland • valley rim');
  rim.layers.set(DISTANT_LAYER);
  s.group.add(rim);

  for (const [x, z, h, c] of [
    [-12, -4, 9, 0],
    [-15, -16, 7.9, -1],
    [15, -10, 8, 1],
    [12, -27, 12.4, 3],
    [-14, -34, 12, 2],
    [-42, -9, 14, 0],
    [18, 9, 9.8, -1],
    [-9, 11, 9, 4],
    [38, -8, 11, 3],
    [-36, 5, 11, 2],
    [-18, 19, 11, 2],
    [-38, 18, 11, -1],
    [46, -23, 13, 3],
    [-36, -60, 13, 0],
    [17, -71, 12, 1],
    [38, 33, 10, 1],
    [79, 69, 13, 0],
  ] as const)
    plantBroadleaf(x, z, h, c);
  undergrowth(s, cards, uplandFirs, casters);
  for (const { x, z, h } of broad) casters.push({ x, z, h, crown: 0.36 });
  if (terrain) {
    terrain.surface.shade.value.dispose();
    terrain.surface.shade.value = paintCanopyShade(casters);
    const tufts = new MeadowField(atlas, s.field, terrain, time);
    terrain.grass.extend(tufts);
    s.group.add(tufts.mesh);
  }
  // One draw per tree, so those outside the view cost nothing.
  const broadGeometry = broadleaves.map((tree) => tree.geometry());
  for (const tree of broad)
    s.group.add(
      stand(broadGeometry[tree.kind]!, models, [tree], BROADLEAF_HEIGHT, 'Woodland • broadleaf'),
    );

  for (const [cx, cz, r] of hollows) {
    for (let i = 0; i < 48; i++) {
      const a = rng() * Math.PI * 2;
      const x = cx + Math.sin(a) * r;
      const z = cz + Math.cos(a) * r;
      const w = 0.19 + rng() * 0.93;
      s.block(
        'scree',
        x,
        heightAt(x, z) - 0.097,
        z,
        w,
        0.48 * w,
        w * 0.78,
        '#504236',
        a,
        rng(),
        rng(),
      );
    }
  }
  return time;
}

/**
 * Autumn bushes along the edges of the upland woods and in thickets out in the
 * open. They are merged into a few large batches, so they cost few draw calls.
 */
function undergrowth(
  s: Scenery,
  cards: THREE.Material,
  firs: readonly Planted[],
  casters: ShadeCaster[],
) {
  const random = randomStream(9173);
  const block = PATCH * 4;
  const groves = new Map<string, Grove>();
  const tint = new THREE.Color();
  const free = (x: number, z: number) =>
    Math.max(Math.abs(x), Math.abs(z)) < HALF - 4 &&
    Math.max(Math.abs(x), Math.abs(z)) > 150 &&
    verge(x, z) > 2.5 &&
    siteDistance(x, z) > 14 &&
    s.clear(x, z, 1.2) &&
    patrolClearance(x, z) > 2;
  const bush = (x: number, z: number, h: number) => {
    const y = heightAt(x, z);
    const key = `${Math.floor(x / block)},${Math.floor(z / block)}`;
    let grove = groves.get(key);
    if (!grove) groves.set(key, (grove = new Grove()));
    const color = UNDERGROWTH[Math.floor(random() * UNDERGROWTH.length)]!;
    tint.set(color).multiplyScalar(0.55 + random() * 0.4);
    const tile = random() < 0.7 ? 'oak' : 'birch';
    const yaw = random() * Math.PI;
    const crown: Point = [x, y + h * 0.45, z];
    for (let k = 0; k < 3; k++)
      grove.card(tile, x, y - h * 0.1, z, h * 1.4, h, yaw + (k * Math.PI) / 3, tint, crown);
    casters.push({ x, z, h, crown: 0.45 });
  };
  for (const fir of firs) {
    const count = 1 + Math.floor(random() * 4);
    for (let k = 0; k < count; k++) {
      const a = random() * Math.PI * 2;
      const r = 1.8 + random() * 5;
      const x = fir.x + Math.cos(a) * r;
      const z = fir.z + Math.sin(a) * r;
      const h = 1.1 + random() * 1.8;
      if (free(x, z)) bush(x, z, h);
    }
  }
  for (let i = 0; i < 1400; i++) {
    const cx = (random() * 2 - 1) * HALF;
    const cz = (random() * 2 - 1) * HALF;
    const thick = noise(cx * 0.021 + 31, cz * 0.021 + 7);
    const size = 4 + Math.floor(random() * 9);
    if (thick < 0.6) continue;
    for (let k = 0; k < size; k++) {
      const x = cx + (random() - 0.5) * 13;
      const z = cz + (random() - 0.5) * 13;
      const h = 0.9 + random() * 1.7;
      if (free(x, z)) bush(x, z, h);
    }
  }
  for (const grove of groves.values()) {
    const mesh = grove.mesh(cards, 'Woodland • autumn undergrowth');
    mesh.castShadow = true;
    s.group.add(mesh);
  }
}

function distantFir(grove: Grove, tree: Planted, planes: number) {
  const { x, y, z, h } = tree;
  const crown: Point = [x, y + h * 0.4, z];
  for (let k = 0; k < planes; k++)
    grove.card(
      FIR_TILES[tree.kind]!,
      x,
      y - h * 0.01,
      z,
      h * 0.5,
      h * 1.02,
      tree.yaw + (k * Math.PI) / planes,
      tree.tint,
      crown,
    );
}
