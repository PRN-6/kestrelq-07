import * as THREE from 'three';
import { GROUND_COVER_LAYER } from '@/game/rendering/detailLevels';
import type { QualityPresetName } from '@/types/engine';
import { FIELD_GLSL, HEIGHT_GLSL, VIEW_GLSL } from '../terrain/GroundSurface';
import type { SandboxTerrain } from '../terrain/SandboxTerrain';
import { randomStream } from '../terrain/Valley';
import { ALPHA_CUT, tileUv } from './FoliageAtlas';

/** Side of the square of tufts that travels with the player, in metres. */
const SPAN = 128;
const counts = { low: 0, medium: 7000, high: 12000, ultra: 17000 };

/** Two crossed upright cards, standing on their bottom edge. */
function crossedCards() {
  const geometry = new THREE.InstancedBufferGeometry();
  const points: number[] = [];
  const uv: number[] = [];
  const indices: number[] = [];
  for (const [ax, az] of [
    [1, 0],
    [0, 1],
  ] as const) {
    const n = points.length / 3;
    for (const [side, rise] of [
      [-1, 0],
      [1, 0],
      [1, 1],
      [-1, 1],
    ] as const) {
      points.push(ax * side * 0.5, rise, az * side * 0.5);
      uv.push((side + 1) / 2, rise);
    }
    indices.push(n, n + 1, n + 2, n, n + 2, n + 3);
  }
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  geometry.setAttribute(
    'normal',
    new THREE.Float32BufferAttribute(
      points.map(() => 0),
      3,
    ),
  );
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(indices);
  const rng = randomStream(3307);
  const seeds = new Float32Array(counts.ultra * 4);
  for (let i = 0; i < seeds.length; i++) seeds[i] = rng();
  geometry.setAttribute('tuftSeed', new THREE.InstancedBufferAttribute(seeds, 4));
  geometry.instanceCount = counts.high;
  return geometry;
}

const FACING_UP = THREE.ShaderChunk.normal_fragment_begin.replace('normal *= faceDirection;', '');

const rect = (tile: 'grass' | 'sedge') => {
  const t = tileUv(tile);
  return new THREE.Vector4(t.u, t.v, t.w, t.h);
};

/**
 * Painted tufts between the modelled blades and the open ground beyond. They
 * share the blades' colours, so the meadow keeps its texture into the distance
 * without a visible edge. The town keeps its own hand-placed meadows.
 */
export class MeadowField {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.MeshLambertMaterial>;

  constructor(
    atlas: THREE.Texture,
    field: THREE.Texture,
    terrain: SandboxTerrain,
    time: { value: number },
  ) {
    const material = new THREE.MeshLambertMaterial({
      map: atlas,
      side: THREE.DoubleSide,
      alphaTest: ALPHA_CUT,
      alphaToCoverage: true,
    });
    material.customProgramCacheKey = () => 'meadow-field';
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, {
        windTime: time,
        uNight: terrain.weather.uniforms.uNight,
        fieldCenter: { value: terrain.grass.focus },
        reliefGrid: { value: terrain.surface.grid },
        craterMap: { value: terrain.surface.scars },
        valleyField: { value: field },
        grassTile: { value: rect('grass') },
        sedgeTile: { value: rect('sedge') },
      });
      shader.vertexShader =
        HEIGHT_GLSL +
        FIELD_GLSL +
        VIEW_GLSL +
        /*glsl*/ `
        attribute vec4 tuftSeed;
        uniform vec2 fieldCenter;
        uniform float windTime;
        uniform vec4 grassTile, sedgeTile;
        varying vec3 vTuft;
      ` +
        shader.vertexShader
          .replace('#include <beginnormal_vertex>', 'vec3 objectNormal=vec3(0.,1.,0.);')
          .replace(
            '#include <begin_vertex>',
            /*glsl*/ `
        vec2 rel=mod(tuftSeed.xy*${SPAN}.-fieldCenter,${SPAN}.)-${SPAN / 2}.;
        vec2 root=rel+fieldCenter;
        float d=length(rel);
        if(d<11.||d>${SPAN / 2 - 2}.) SKIP_UNSEEN
        float groundY=groundAt(root).x;
        if(outOfView(vec3(root.x,groundY+.7,root.y),1.9)) SKIP_UNSEEN
        float ring=smoothstep(11.,18.,d)*(1.-smoothstep(44.,${SPAN / 2 - 2}.,d));
        float town=smoothstep(118.,136.,max(abs(root.x),abs(root.y)));
        float cover=densityAt(root);
        float rough=texture2D(valleyField,root*.178).r;
        float lush=smoothstep(.17,.82,cover*.78+rough*.66-.16);
        float rim=smoothstep(-.89,.84,vergeDistance(root)+.83*(rough-.5));
        float scale=ring*town*rim*smoothstep(.03,.25,cover)*(1.-smoothstep(.1,.58,craterAt(root).r));
        vec2 tone=swardTone(root,lush);
        float dry=clamp(tone.x+(tuftSeed.w-.5)*.3,0.,1.);
        bool tall=fract(tuftSeed.z*7.31)<dry*.7-.15;
        float h=(.32+.42*lush)*(.62+.76*tuftSeed.w)*(tall?1.45:1.)*scale;
        float angle=tuftSeed.z*6.283185;
        mat2 spin=mat2(cos(angle),sin(angle),-sin(angle),cos(angle));
        vec3 q=position*vec3(h*1.9,h,h*1.9);
        q.xz=spin*q.xz;
        float gust=sin(windTime*1.8+root.x*.56+root.y*.74);
        q.x+=gust*.06*position.y*h;
        vec3 transformed=vec3(root.x,groundY-.05,root.y)+q;
        if(scale<.03)transformed=vec3(root.x,-32.,root.y);
        vec4 tile=tall?sedgeTile:grassTile;
        vTuft=bladeColor(dry,tone.y,.62)*(tall?1.12:1.24)*(.78+.44*fract(tuftSeed.z*13.7))*(.55+.45*position.y);
      `,
          )
          .replace(
            '#include <project_vertex>',
            'vMapUv=tile.xy+uv*tile.zw;\n#include <project_vertex>',
          );
      shader.fragmentShader =
        'varying vec3 vTuft; uniform float uNight;\n' +
        shader.fragmentShader
          .replace('#include <color_fragment>', 'diffuseColor.rgb*=vTuft;')
          // Tufts are lit like the ground they stand on, from either side.
          .replace('#include <normal_fragment_begin>', FACING_UP)
          .replace(
            '#include <emissivemap_fragment>',
            'totalEmissiveRadiance+=diffuseColor.rgb*.13*(1.-uNight);',
          );
    };
    this.mesh = new THREE.Mesh(crossedCards(), material);
    this.mesh.name = 'Meadow • far tufts';
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.layers.set(GROUND_COVER_LAYER);
  }

  setQuality(quality: QualityPresetName) {
    this.mesh.geometry.instanceCount = counts[quality];
    this.mesh.visible = counts[quality] > 0;
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
