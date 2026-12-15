import * as THREE from 'three';
import { randomStream } from './Valley';
import { FIELD_GLSL, HEIGHT_GLSL, VIEW_GLSL, type GroundSurface } from './GroundSurface';
import { TRACK_GLSL } from './Footprints';
import type { QualityPresetName } from '@/types/engine';

const counts = { low: 10000, medium: 24000, high: 46000, ultra: 68000 };

/** Five tapered curved ribbons per tuft. World-space wrapping reuses the same
 * vertices at the far edge of the field as the player travels. */
function bladeTufts() {
  const geometry = new THREE.InstancedBufferGeometry();
  const points: number[] = [],
    indices: number[] = [],
    uv: number[] = [],
    normals: number[] = [];
  for (let i = 0; i < 5; i++) {
    const n = points.length / 3;
    const a = i * 2.399;
    const w = 0.011 + 0.004 * (i % 3);
    const h = 0.8 + 0.28 * Math.sin(i * 4.15);
    for (const [v, t] of [
      [-1, 0],
      [1, 0],
      [-0.62, 0.57],
      [0.62, 0.57],
      [0, 1],
    ] as const) {
      const offset = 0.029 + 0.02 * i + t * t * (0.075 + 0.041 * i);
      points.push(
        offset * Math.cos(a) - v * w * Math.sin(a),
        h * t,
        offset * Math.sin(a) + v * w * Math.cos(a),
      );
      normals.push(-Math.cos(a) * 0.41, 0.91, -Math.sin(a) * 0.41);
      uv.push(t, i / 5);
    }
    indices.push(n, n + 1, n + 2, n + 2, n + 1, n + 3, n + 2, n + 3, n + 4);
  }
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(indices);
  const rng = randomStream(1255);
  const seeds = new Float32Array(counts.ultra * 4);
  for (let i = 0; i < seeds.length; i++) seeds[i] = rng();
  geometry.setAttribute('rootSeed', new THREE.InstancedBufferAttribute(seeds, 4));
  geometry.instanceCount = counts.high;
  return geometry;
}

export class Grass {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.MeshLambertMaterial>;
  private readonly clock = { value: 0 };
  readonly focus = new THREE.Vector2();
  constructor(surface: GroundSurface, field: THREE.DataTexture) {
    const mat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, {
        windTime: this.clock,
        uNight: surface.weather.uniforms.uNight,
        uRain: surface.weather.uniforms.uRain,
        fieldCenter: { value: this.focus },
        reliefGrid: { value: surface.grid },
        craterMap: { value: surface.scars },
        tracks: { value: surface.tracks.map },
        tracksCenter: { value: surface.tracks.center },
        valleyField: { value: field },
      });
      shader.vertexShader =
        HEIGHT_GLSL +
        TRACK_GLSL +
        FIELD_GLSL +
        VIEW_GLSL +
        /*glsl*/ `
        attribute vec4 rootSeed;
        uniform vec2 fieldCenter;
        uniform float windTime;
        uniform float uRain;
        varying vec3 vBlade;
      ` +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          /*glsl*/ `
        vec2 rel=mod(rootSeed.xy*44.-fieldCenter,44.)-22.;
        vec2 root=rel+fieldCenter;
        float groundY=groundAt(root).x;
        if(outOfView(vec3(root.x,groundY+.4,root.y),1.)) SKIP_UNSEEN
        float distanceFade=1.-smoothstep(14.5,21.8,length(rel));
        float cover=densityAt(root);
        float rough=texture2D(valleyField,root*.178).r;
        float fine=texture2D(valleyField,root*.47).r;
        float lush=smoothstep(.17,.82,cover*.78+rough*.66+fine*.26-.29);
        float edge=vergeDistance(root)+.83*(rough-.5);
        float rim=smoothstep(-.89,.84,edge);
        // Short, occasional pioneer growth down the centre of the washed-out lane.
        float centre=(1.-smoothstep(.09,.82,abs(roadOffset(root).x)))*(1.-smoothstep(22.,27.,abs(root.y+8.)));
        rim+=centre*.37*smoothstep(.53,.71,rough);
        float scale=distanceFade*rim*smoothstep(.062,.21,cover)*(1.-smoothstep(.1,.58,craterAt(root).r));
        float t=uv.x;
        float height=(.18+.5*lush)*(.34+.85*rootSeed.w)*scale*(.61+.79*fine);
        float rot=rootSeed.z*6.283185;
        mat2 spin=mat2(cos(rot),sin(rot),-sin(rot),cos(rot));
        vec2 planar=spin*position.xz*min(1.,scale*1.29);
        float gust=sin(windTime*1.8+root.x*.56+root.y*.74)+.4*sin(windTime*2.6+root.y*1.63);
        float pressed=imprint(root+planar*.38).a;
        float lean=gust*(.167+.11*uRain)+.08+.26*uRain+.21*(rootSeed.x-.5);
        vec2 bent=vec2(lean,lean*.38)*height*t*t;
        bent+=normalize(planar+vec2(.0001))*pressed*height*t*.63;
        float y=groundY-.023+position.y*height*(1.-pressed*.94);
        vec2 pos=root+planar+bent;
        vec3 transformed=vec3(pos.x,y,pos.y);
        if(scale<.025)transformed=vec3(root.x,-32.,root.y);
        vec2 tone=swardTone(root,lush);
        float dry=clamp(tone.x+(rootSeed.w-.5)*.24+(uv.y-.4)*.22,0.,1.);
        vBlade=bladeColor(dry,tone.y,pow(t,.82))*(.4+.56*rootSeed.z)*(.52+.76*fine)*(1.-.61*pressed);
      `,
        );
      shader.fragmentShader =
        'varying vec3 vBlade; uniform float uNight;\n' +
        shader.fragmentShader
          .replace('#include <color_fragment>', 'diffuseColor.rgb=vBlade;')
          .replace(
            '#include <normal_fragment_begin>',
            '#include <normal_fragment_begin>\nnormal*=faceDirection;',
          )
          .replace(
            '#include <emissivemap_fragment>',
            'totalEmissiveRadiance+=vBlade*.13*(1.-uNight);',
          );
    };
    this.mesh = new THREE.Mesh(bladeTufts(), mat);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.name = 'Meadow • bent blades';
  }
  update(x: number, z: number, dt: number) {
    this.focus.set(x, z);
    this.clock.value += dt;
  }
  private quality: QualityPresetName = 'high';
  private far?: { setQuality(quality: QualityPresetName): void };
  /** Painted tufts that carry the meadow on past the blades, once the foliage sheet exists. */
  extend(far: { setQuality(quality: QualityPresetName): void }) {
    this.far = far;
    far.setQuality(this.quality);
  }
  setQuality(quality: QualityPresetName) {
    this.quality = quality;
    this.mesh.geometry.instanceCount = counts[quality];
    this.far?.setQuality(quality);
  }
}
