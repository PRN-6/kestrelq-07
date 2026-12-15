import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import { COLLISION_GROUPS } from '@/game/physics/CollisionGroups';
import { StaticColliders } from '@/game/physics/StaticColliders';
import { fieldMap, heightAt, randomStream } from '../terrain/Valley';
import { disposeObject3D } from '@/utils/dispose';
import { GROUND_COVER_LAYER } from '@/game/rendering/detailLevels';
import { Weather } from '@/game/rendering/Weather';
import type { RainCover } from './Rain';
import { CITY_FACADE } from './CityFacade';
import type { WorldView } from '@/game/rendering/WorldView';

export type Point = [number, number, number];
type BatchKind =
  | 'dish'
  | 'dome'
  | 'cooler'
  | 'facade'
  | 'masonry'
  | 'steel'
  | 'beam'
  | 'bark'
  | 'scree'
  | 'roof'
  | 'drum'
  | 'sack'
  | 'lamp';
/** A large lit room. Its two lamps shine only while the player is inside. */
export interface Hall {
  readonly x0: number;
  readonly x1: number;
  readonly z0: number;
  readonly z1: number;
  readonly lamps: readonly [THREE.Vector3, THREE.Vector3];
}
type Batch = {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  shadow: boolean;
  transforms: THREE.Matrix4[];
  colors: THREE.Color[];
};
const vertical = new THREE.Vector3(0, 1, 0);
const quaternion = new THREE.Quaternion();
const euler = new THREE.Euler();
const middle = new THREE.Vector3();
const span = new THREE.Vector3();
const size = new THREE.Vector3();

/**
 * Weathering for the instanced scenery. Texture projection uses world metres,
 * independent of each instance's scale. Boxes also get bevelled, worn edges.
 */
export function weathered(
  field: THREE.DataTexture,
  metalness: number,
  roughness: number,
  surfaceKind: 'stone' | 'metal' | 'wood' | 'cloth' | 'facade',
  weather: Weather,
  boxy = false,
) {
  const stone = surfaceKind === 'stone' || surfaceKind === 'facade';
  const mat = new THREE.MeshStandardMaterial({ metalness, roughness });
  if (boxy) mat.defines = { ...mat.defines, BOXY: '' };
  mat.customProgramCacheKey = () => `weathered-${surfaceKind}-${boxy}`;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.field = { value: field };
    shader.uniforms.uWet = weather.uniforms.uWet;
    shader.vertexShader =
      /* glsl */ `
      attribute float footing;
      varying vec3 vWeather;
      varying float vAbove;
      #ifdef BOXY
        varying vec3 vBox;
        flat varying vec3 vHalf;
        flat varying vec3 vFace;
        flat varying mat3 vFrame;
        flat varying float vLying;
      #endif
    ` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        /* glsl */ `
      #include <begin_vertex>
      vec4 wPos=instanceMatrix*vec4(position,1.);
      vWeather=wPos.xyz;
      vAbove=wPos.y-footing;
      #ifdef BOXY
        mat3 turn=mat3(instanceMatrix);
        vec3 dims=vec3(length(turn[0]),length(turn[1]),length(turn[2]));
        vBox=position*dims;
        vHalf=dims*.5;
        vFace=normal;
        vLying=step(.7,abs(normalize(turn*(normal/(dims*dims))).y));
        vFrame=mat3(viewMatrix)*mat3(turn[0]/dims.x,turn[1]/dims.y,turn[2]/dims.z);
      #endif
    `,
      );
    shader.fragmentShader =
      /* glsl */ `
      uniform sampler2D field;
      uniform float uWet;
      varying vec3 vWeather;
      varying float vAbove;
      #ifdef BOXY
        varying vec3 vBox;
        flat varying vec3 vHalf;
        flat varying vec3 vFace;
        flat varying mat3 vFrame;
        flat varying float vLying;
      #endif
    ` +
      shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          /* glsl */ `
      #include <color_fragment>
      #ifdef BOXY
        // Floors and roofs lie flat, so no dirt runs down them.
        float lying=vLying;
      #else
        float lying=0.;
      #endif
      vec2 p=mix(vec2(vWeather.x+vWeather.z*.583,vWeather.y+vWeather.z*.123),vWeather.xz,lying);
      vec3 chips=texture2D(field,p*.36).rgb;
      vec3 stains=texture2D(field,p*mix(vec2(.126,.044),vec2(.071),lying)).rgb;
      vec3 fine=texture2D(field,p*mix(vec2(1.28,.24),vec2(.64),lying)).rgb;
      vec3 grain=texture2D(field,p*2.3).rgb;
      float streak=smoothstep(.24,.82,stains.r+.22*(fine.r-.5)+.14*(chips.g-.5));
      // Rain draws thin runs of dirt down every wall.
      float runs=smoothstep(.5,.78,texture2D(field,vec2(p.x*1.9,p.y*.035)).g*.7+stains.b*.12+chips.r*.3)*(1.-lying);
      float wearNoise=chips.r*.55+grain.r*.45;
      float bare=0.;
      vec3 bevel=vec3(0.);
      #ifdef BOXY
        // Distance to the two nearest edges of this face, in metres.
        vec3 toEdge=vHalf-abs(vBox)+abs(vFace)*99.;
        float slim=min(vHalf.x,min(vHalf.y,vHalf.z));
        float w=min(${stone ? '.075' : '.028'},slim*.45);
        vec3 px=fwidth(vBox)+1e-4;
        vec3 reach=max(vec3(w),px*1.1);
        vec3 round=(1.-smoothstep(vec3(0.),reach,toEdge))*clamp(w/px*1.3,0.,1.);
        bevel=vFrame*(round*sign(vBox))*.85;
        float rim=min(toEdge.x,min(toEdge.y,toEdge.z));
        float bite=w*(.7+4.6*smoothstep(.46,.76,wearNoise));
        bare=(1.-smoothstep(bite*.55,bite+.004+fwidth(rim),rim))*smoothstep(.3,.46,wearNoise);
        bare*=step(.05,slim);
      #endif
      diffuseColor.rgb*=.56+.46*streak+.14*fine.b+.12*chips.g;
      diffuseColor.rgb*=1.-.34*runs;
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.095,.055,.034),.34*smoothstep(.68,.84,stains.g*.4+chips.r*.6));
      ${
        stone
          ? /* glsl */ `
        // Poured concrete: lift seams, tie holes, hairline cracks and exposed aggregate.
        float seam=1.-smoothstep(.0,.03,abs(fract(vWeather.y*.82)-.5));
        float verticalJoint=1.-smoothstep(0.,.02,abs(fract((vWeather.x+vWeather.z)*.28)-.5));
        diffuseColor.rgb*=1.-max(seam*.2,verticalJoint*.14)*(1.-lying);
        vec2 tie=abs(fract(vec2((vWeather.x+vWeather.z)*.56,vWeather.y*.82+.25))-.5)/vec2(.56,.82);
        diffuseColor.rgb*=1.-.45*(1.-smoothstep(.028,.045,length(tie)))*(1.-lying);
        float line=abs(texture2D(field,p*.21+chips.rg*.06).r-.5);
        float crack=(1.-smoothstep(.0015,.009,line))*smoothstep(.5,.62,stains.g);
        diffuseColor.rgb*=1.-.6*crack;
        vec3 aggregate=mix(vec3(.2,.176,.148),vec3(.46,.42,.36),grain.b)*(.7+.5*grain.g);
        diffuseColor.rgb=mix(diffuseColor.rgb,aggregate,bare*.8);
        float spall=smoothstep(.7,.76,chips.r*.62+stains.b*.2+grain.r*.22);
        diffuseColor.rgb=mix(diffuseColor.rgb,aggregate*.7,spall*.7);
        float moss=smoothstep(.5,.78,stains.b*.35+chips.r*.65)*smoothstep(2.9,.1,vAbove);
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.085,.11,.035)*(.7+.6*grain.r),.62*moss);
      `
          : surfaceKind === 'wood'
            ? /* glsl */ `
        float ridges=sin(vWeather.x*22.+vWeather.z*22.+stains.g*9.)*.5+.5;
        diffuseColor.rgb*=.64+.46*ridges*(.75+.35*chips.r);
      `
            : surfaceKind === 'cloth'
              ? 'diffuseColor.rgb*=.74+.3*grain.g+.12*chips.r;'
              : /* glsl */ `
        // Painted steel: panel seams, primer and rust where the coat has chipped away.
        float panelSeam=1.-smoothstep(0.,.02,abs(fract(vWeather.x*.33)-.5));
        diffuseColor.rgb*=1.-panelSeam*.18;
        float blister=smoothstep(.61,.69,chips.r*.5+grain.r*.26+stains.g*.26);
        vec3 rust=mix(vec3(.078,.03,.014),vec3(.27,.105,.036),grain.r*.6+fine.g*.5);
        diffuseColor.rgb=mix(diffuseColor.rgb,rust,max(bare*.85,blister*.8));
        bare=max(bare,blister);
      `
      }
      // Splashed soil and damp climb the foot of everything that stands on the ground.
      float splash=smoothstep(1.15+chips.r*.9,-.1,vAbove);
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.088,.062,.04)*(.7+.6*grain.r),splash*.72);
      diffuseColor.rgb*=1.-.45*smoothstep(.5,-.15,vAbove);
      float film=uWet*(.46+.38*runs+.16*streak);
      diffuseColor.rgb*=1.-.38*film;
      ${surfaceKind === 'facade' ? CITY_FACADE : ''}
    `,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          /* glsl */ `
      float rNoise=texture2D(field,p*.29).g;
      float roughnessFactor=clamp(roughness+(rNoise-.5)*.28+bare*.2-runs*.08-film*.48,.16,.99);
      ${surfaceKind === 'facade' ? 'roughnessFactor=mix(roughnessFactor,.19,pane);' : ''}
    `,
        )
        .replace(
          '#include <metalnessmap_fragment>',
          'float metalnessFactor=metalness*(1.-.75*max(bare,splash));',
        )
        .replace(
          '#include <normal_fragment_maps>',
          /* glsl */ `
      #include <normal_fragment_maps>
      float h0=texture2D(field,p*.95).r+.35*grain.r;
      float hx=texture2D(field,p*.95+vec2(.012,0.)).r+.35*texture2D(field,p*2.3+vec2(.02,0.)).r;
      float hy=texture2D(field,p*.95+vec2(0.,.012)).r+.35*texture2D(field,p*2.3+vec2(0.,.02)).r;
      vec3 microN=vec3(hx-h0,hy-h0,(hx-h0)*.6)*${surfaceKind === 'wood' ? '3.4' : '2.1'};
      vec3 sumN=normal+mat3(viewMatrix)*microN+bevel;
      normal=length(sumN)>0.0001?normalize(sumN):normal;
    `,
        );
  };
  return mat;
}

/** A full sack: a soft cushion that thins towards its sewn edges. */
function sackGeometry() {
  const ball = new THREE.SphereGeometry(1, 18, 12);
  ball.deleteAttribute('uv');
  ball.deleteAttribute('normal');
  const geometry = mergeVertices(ball);
  ball.dispose();
  const at = geometry.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < at.count; i++) {
    const [x, y, z] = [at.getX(i), at.getY(i), at.getZ(i)];
    const k = 0.5 / (Math.abs(x) ** 3.6 + Math.abs(y) ** 3.6 + Math.abs(z) ** 3.6) ** (1 / 3.6);
    const rim = Math.max(Math.abs(x), Math.abs(z)) * k * 2;
    at.setXYZ(i, x * k, y * k * (1 - 0.42 * rim ** 5), z * k);
  }
  geometry.computeVertexNormals();
  return geometry;
}

export class Scenery {
  private readonly bulbs = new THREE.MeshBasicMaterial();
  private readonly streetLamps: THREE.Vector3[] = [];
  private hall?: Hall;
  // Reuse the same two lights down the whole road to keep shader costs fixed.
  private readonly lights = [
    new THREE.PointLight('#ffb260', 0, 17),
    new THREE.PointLight('#ffb260', 0, 17),
  ];
  readonly group = new THREE.Group();
  readonly random = randomStream(381623);
  readonly field = fieldMap();
  readonly body: RAPIER.RigidBody;
  // Fixed boxes and drums become compound colliders in `finish`.
  private readonly statics = new StaticColliders();
  private readonly batches: Record<BatchKind, Batch>;
  private readonly physics: PhysicsWorld;
  // Keep clearance queries local when placing trees and roadside props.
  private readonly fixed = new Map<number, { x: number; z: number; rx: number; rz: number }[]>();

  constructor(
    physics: PhysicsWorld,
    readonly weather = new Weather(),
    private readonly cover?: RainCover,
  ) {
    this.physics = physics;
    this.body = physics.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    this.group.name = 'Vesper Crossing • abandoned rail district';
    this.group.add(...this.lights);
    this.bulbs.color.setScalar(0.25);
    const box = new THREE.BoxGeometry();
    const stone = weathered(this.field, 0.03, 0.94, 'stone', weather, true);
    const boulder = weathered(this.field, 0.03, 0.94, 'stone', weather);
    const plate = weathered(this.field, 0.52, 0.62, 'metal', weather, true);
    const metal = weathered(this.field, 0.52, 0.62, 'metal', weather);
    const wood = weathered(this.field, 0.02, 0.93, 'wood', weather);
    const curved = weathered(this.field, 0.31, 0.72, 'metal', weather);
    curved.side = THREE.DoubleSide;
    // Open shells use a unit diameter and rise from their local base.
    const shell = (profile: (t: number) => THREE.Vector2) =>
      new THREE.LatheGeometry(
        Array.from({ length: 17 }, (_, i) => profile(i / 16)),
        40,
      );
    const batch = (
      geometry: THREE.BufferGeometry,
      material: THREE.Material,
      shadow = true,
    ): Batch => ({ geometry, material, shadow, transforms: [], colors: [] });
    this.batches = {
      dish: batch(
        shell((t) => new THREE.Vector2(t / 2, t * t)),
        curved,
      ),
      dome: batch(new THREE.SphereGeometry(0.5, 36, 15, 0, Math.PI * 2, 0, Math.PI / 2), metal),
      cooler: batch(
        shell((t) => new THREE.Vector2(0.3 + 0.4 * (t - 0.7) ** 2, t)),
        curved,
      ),
      lamp: batch(new THREE.BoxGeometry(), this.bulbs, false),
      masonry: batch(box, stone),
      facade: batch(box.clone(), weathered(this.field, 0.06, 0.92, 'facade', weather, true)),
      steel: batch(box.clone(), plate),
      beam: batch(new THREE.CylinderGeometry(0.5, 0.5, 1, 7), metal),
      bark: batch(new THREE.CylinderGeometry(0.32, 0.52, 1, 6), wood),
      drum: batch(new THREE.CylinderGeometry(0.5, 0.5, 1, 24), metal),
      scree: batch(new THREE.IcosahedronGeometry(0.61), boulder, false),
      roof: batch(new THREE.ConeGeometry(0.5, 1, 24), metal),
      sack: batch(sackGeometry(), weathered(this.field, 0, 1, 'cloth', weather)),
    };
  }

  streetLamp(x: number, y: number, z: number) {
    this.block('steel', x, y + 0.17, z, 1.02, 0.23, 0.53, '#363532');
    this.block('lamp', x, y, z, 0.89, 0.15, 0.44, '#ffbd66');
    this.streetLamps.push(new THREE.Vector3(x, y - 0.22, z));
  }

  lightHall(hall: Hall) {
    this.hall = hall;
  }

  private indoors(x: number, z: number): boolean {
    if (!this.hall) return false;
    const { x0, x1, z0, z1 } = this.hall;
    return x > x0 && x < x1 && z > z0 && z < z1;
  }

  updateLamps(observer: THREE.Vector3) {
    const u = this.weather.uniforms;
    const brightness = Math.max(u.uNight.value, 0.37 * u.uOvercast.value);
    this.bulbs.color.setScalar(0.23 + 6.9 * brightness);
    for (const light of this.lights) light.intensity = 0;
    if (this.hall) {
      // The doors are the only way in, so the lamps fade with the way to them.
      const { z0, lamps } = this.hall;
      const fill = THREE.MathUtils.smoothstep(observer.z - z0, 1, 7);
      if (fill > 0 && this.indoors(observer.x, observer.z)) {
        this.lights.forEach((light, i) => {
          light.position.copy(lamps[i]!);
          light.distance = 40;
          light.intensity = 270 * fill;
        });
        return;
      }
    }
    if (brightness === 0) return;
    // Poles are 22 metres apart. Only two lamps can be inside this radius,
    // and both fade out before a slot can change hands.
    let slot = 0;
    for (const lamp of this.streetLamps) {
      const distance = observer.distanceTo(lamp);
      if (distance >= 22) continue;
      const light = this.lights[slot++]!;
      light.position.copy(lamp);
      light.distance = 17;
      light.intensity = 95 * brightness * (1 - THREE.MathUtils.smoothstep(distance, 14, 22));
    }
  }

  place(
    kind: BatchKind,
    p: Point,
    dims: Point,
    color: string | THREE.Color,
    rotation: THREE.Quaternion,
  ) {
    const batch = this.batches[kind];
    batch.transforms.push(
      new THREE.Matrix4().compose(middle.set(...p), rotation, size.set(...dims)),
    );
    batch.colors.push(new THREE.Color(color));
  }

  block(
    kind: BatchKind,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    color: string | THREE.Color,
    yaw = 0,
    tilt = 0,
    roll = 0,
  ) {
    quaternion.setFromEuler(euler.set(tilt, yaw, roll, 'YXZ'));
    this.place(kind, [x, y, z], [w, h, d], color, quaternion);
  }

  /** Curved landmarks use the actual surface for footing, camera rays and grappling. */
  shell(
    kind: 'dish' | 'dome' | 'cooler',
    p: Point,
    dims: Point,
    color: string,
    rotation = new THREE.Quaternion(),
  ) {
    this.place(kind, p, dims, color, rotation);
    const geometry = this.batches[kind].geometry;
    const vertices = new Float32Array(geometry.getAttribute('position').array);
    for (let i = 0; i < vertices.length; i++) vertices[i] = vertices[i]! * dims[i % 3]!;
    const surface = RAPIER.ColliderDesc.trimesh(vertices, new Uint32Array(geometry.index!.array))
      .setTranslation(...p)
      .setRotation(rotation)
      .setCollisionGroups(COLLISION_GROUPS.ENVIRONMENT);
    this.physics.world.createCollider(surface, this.body);
  }

  solidDrum(x: number, y: number, z: number, radius: number, height: number) {
    // Rapier's default friction, as these drums had before they were batched.
    const cylinder = new RAPIER.Cylinder(height / 2, radius);
    this.statics.add(cylinder, x, y, z, undefined, 0.5, COLLISION_GROUPS.ENVIRONMENT);
    this.cover?.add(x, y + height / 2, z, radius * 2, radius * 2, 0);
    this.reserve(x, z, radius, radius);
  }

  solid(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    yaw = 0,
    tilt = 0,
    roll = 0,
  ) {
    const q = quaternion.setFromEuler(euler.set(tilt, yaw, roll, 'YXZ'));
    const box = new RAPIER.Cuboid(w / 2, h / 2, d / 2);
    this.statics.add(box, x, y, z, q, 0.7, COLLISION_GROUPS.ENVIRONMENT);
    if (Math.abs(roll) < 0.2 && Math.abs(tilt) < 0.2) this.cover?.add(x, y + h / 2, z, w, d, yaw);
    if (y - h / 2 < heightAt(x, z) + 0.65) {
      const c = Math.abs(Math.cos(yaw)),
        s = Math.abs(Math.sin(yaw));
      this.reserve(x, z, (c * w + s * d) * 0.5, (c * d + s * w) * 0.5);
    }
  }

  /** Keeps trees and roadside props off a rectangle, given its half extents. */
  reserve(x: number, z: number, rx: number, rz: number) {
    const b = { x, z, rx, rz };
    for (const key of this.footprintBins(x, z, rx, rz)) {
      const bin = this.fixed.get(key);
      if (bin) bin.push(b);
      else this.fixed.set(key, [b]);
    }
  }

  private *footprintBins(x: number, z: number, rx: number, rz: number) {
    for (let i = Math.floor((x - rx) / 16); i <= Math.floor((x + rx) / 16); i++) {
      for (let j = Math.floor((z - rz) / 16); j <= Math.floor((z + rz) / 16); j++)
        yield i * 65536 + j;
    }
  }

  clear(x: number, z: number, buffer: number) {
    for (const key of this.footprintBins(x, z, buffer, buffer)) {
      const bin = this.fixed.get(key);
      if (bin?.some((b) => Math.abs(x - b.x) < b.rx + buffer && Math.abs(z - b.z) < b.rz + buffer))
        return false;
    }
    return true;
  }

  span(
    a: Point,
    b: Point,
    diameter: number,
    color: string,
    kind: 'beam' | 'steel' | 'bark' | 'masonry' = 'beam',
  ) {
    const v = span.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const length = v.length();
    if (length < 0.0001) return;
    quaternion.setFromUnitVectors(vertical, v.normalize());
    this.place(
      kind,
      [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2],
      [diameter, length, diameter],
      color,
      quaternion,
    );
  }

  line(a: Point, b: Point, sag: number, thickness = 0.045) {
    let p = a;
    for (let i = 1; i <= 9; i++) {
      const t = i / 9;
      const q: Point = [
        a[0] + (b[0] - a[0]) * t,
        a[1] + (b[1] - a[1]) * t - 4 * sag * t * (1 - t),
        a[2] + (b[2] - a[2]) * t,
      ];
      this.span(p, q, thickness, '#282525');
      p = q;
    }
  }

  rubble(x: number, z: number, r: number, count: number) {
    for (let i = 0; i < count; i++) {
      const a = this.random() * 6.283,
        rho = this.random() * r;
      const u = x + Math.cos(a) * rho,
        v = z + Math.sin(a) * rho;
      const scale = 0.05 + this.random() ** 3 * Math.min(1.35, r * 0.4) * (1.16 - rho / r);
      const color = this.random() < 0.27 ? '#6b4236' : this.random() < 0.44 ? '#877964' : '#514940';
      this.block(
        'scree',
        u,
        heightAt(u, v) + scale * 0.1,
        v,
        scale * 1.5,
        scale * 0.73,
        scale,
        color,
        a,
        this.random(),
        this.random(),
      );
    }
  }

  finish(view?: WorldView) {
    this.statics.build(this.physics.world, this.body);
    // Tree stands and their LOD children stay put. Leave the lights,
    // animated rotors and camera-following grass under their own control.
    for (const root of this.group.children) {
      if (root instanceof THREE.LOD || (root instanceof THREE.Mesh && root.frustumCulled))
        view?.addFixed(root);
    }
    for (const [kind, batch] of Object.entries(this.batches)) {
      // Each sector has its own bounds and per-instance dirt line. Share the
      // material, so distant settlements can be culled without extra shaders.
      const sectors = new Map<string, number[]>();
      const diameters = new Float32Array(batch.transforms.length);
      batch.transforms.forEach(({ elements }, index) => {
        // The diagonal of the transformed unit box bounds each piece.
        diameters[index] = Math.hypot(
          elements[0],
          elements[1],
          elements[2],
          elements[4],
          elements[5],
          elements[6],
          elements[8],
          elements[9],
          elements[10],
        );
        const key = Math.round(elements[12] / 144) + ',' + Math.round(elements[14] / 144);
        const sector = sectors.get(key);
        if (sector) sector.push(index);
        else sectors.set(key, [index]);
      });
      for (const indices of sectors.values()) {
        indices.sort((a, b) => diameters[b]! - diameters[a]!);
        const geometry = batch.geometry.clone();
        const instances = new THREE.InstancedMesh(geometry, batch.material, indices.length);
        const footing = new Float32Array(indices.length);
        instances.name = 'Valley • ' + kind;
        if (kind === 'scree') instances.layers.set(GROUND_COVER_LAYER);
        indices.forEach((index, i) => {
          const matrix = batch.transforms[index]!;
          instances.setMatrixAt(i, matrix);
          instances.setColorAt(i, batch.colors[index]!);
          const [x, z] = [matrix.elements[12], matrix.elements[14]];
          // The weather never reaches what stands under a roof.
          footing[i] = heightAt(x, z) - (this.indoors(x, z) ? 3 : 0);
        });
        geometry.setAttribute('footing', new THREE.InstancedBufferAttribute(footing, 1));
        instances.castShadow = batch.shadow;
        instances.receiveShadow = true;
        instances.computeBoundingSphere();
        this.group.add(instances);
        view?.addFixed(
          instances,
          Float32Array.from(indices, (i) => diameters[i]!),
        );
      }
      batch.geometry.dispose();
      batch.transforms.length = 0;
      batch.colors.length = 0;
    }
  }
  dispose() {
    for (const light of this.lights) light.dispose();
    this.group.removeFromParent();
    this.group.traverse((obj) => {
      if (obj instanceof THREE.InstancedMesh) obj.dispose();
    });
    this.physics.removeRigidBody(this.body);
    disposeObject3D(this.group);
    this.field.dispose();
  }
}
