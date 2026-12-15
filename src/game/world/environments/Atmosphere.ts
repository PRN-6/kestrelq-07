import * as THREE from 'three';
import type { Scenery } from './Scenery';
import { heightAt } from '../terrain/Valley';

// View-aligned, soft smoke strata. Only the shared clock advances per frame.
export function addSmoke(s: Scenery, time: { value: number }) {
  const points: number[] = [],
    uv: number[] = [],
    seeds: number[] = [],
    index: number[] = [];
  for (const [x, z, offset, scale] of [
    [-69, -97, 36, 0.81],
    [-85, -114, 29, 0.67],
    [103, 78, 41, 0.83],
    [-29, -23, 11, 0.56],
    [42, -38, 7, 0.96],
    [32, 83, 2, 0.64],
    [-108, 6, 3, 1.23],
    [-18, -104, 1, 1.27],
    [336, -81, 15, 1.46],
    [384, 67, 10, 1.14],
    [288, 111, 4, 0.93],
    [196, -31, 11, 0.71],
  ] as const) {
    const y = heightAt(x, z) + offset;
    for (let j = 0; j < 14; j++) {
      const n = points.length / 3;
      for (let k = 0; k < 4; k++) {
        points.push(x, y, z);
        seeds.push(j / 14, scale, (x + z) * 0.31);
      }
      uv.push(-1, -1, 1, -1, 1, 1, -1, 1);
      index.push(n, n + 1, n + 2, n, n + 2, n + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('seed', new THREE.Float32BufferAttribute(seeds, 3));
  g.setIndex(index);
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
    uniforms: { field: { value: s.field }, clock: time, ...s.weather.uniforms },
    vertexShader: `
      uniform float clock;
      attribute vec3 seed;
      varying vec2 pt;
      varying vec3 info;
      void main(){
        float t=fract(clock*.025+seed.x);
        float size=(2.4+18.*t)*seed.y;
        vec3 p=position+vec3(t*t*51.+sin(t*17.+seed.z)*t*2.,t*38.,t*t*9.)*seed.y;
        vec4 mv=modelViewMatrix*vec4(p,1.);
        pt=uv;
        info=vec3(t,seed.z+seed.x,-mv.z);
        mv.xy+=uv*size;
        gl_Position=projectionMatrix*mv;
      }`,
    fragmentShader: `
      uniform sampler2D field;
      uniform float uNight, uOvercast;
      uniform vec3 uHorizonColor;
      uniform float clock;
      varying vec2 pt;
      varying vec3 info;
      void main(){
        vec2 uv=pt*.257+info.y;
        float cloud=texture2D(field,uv+vec2(0.,-.018*clock)).r*.81+texture2D(field,uv*4.-.014*clock).r*.19;
        float density=smoothstep(.17,.87,1.-length(pt)+cloud*1.94-.98);
        float a=density*(1.-smoothstep(.08,1.,info.x))*.54*smoothstep(0.,.07,info.x);
        float mist=1.-exp(-.000035*info.z*info.z);
        vec3 ash=mix(vec3(.045,.042,.041),vec3(.25,.218,.193),info.x+.21*pt.y+.29-cloud*.61);
        ash*=mix(vec3(1.),vec3(.11,.16,.26),uNight);
        gl_FragColor=vec4(mix(ash,uHorizonColor,mist*.7),a*(1.-mist*.62)*(1.-.4*uOvercast));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const plumes = new THREE.Mesh(g, material);
  plumes.frustumCulled = false;
  plumes.name = 'Drifting smoke over the rail district and Eastgate';
  s.group.add(plumes);
}
