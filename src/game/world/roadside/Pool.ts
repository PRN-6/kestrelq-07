import * as THREE from 'three';
import { GROUND_COVER_LAYER } from '@/game/rendering/detailLevels';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import type { Weather } from '@/game/rendering/Weather';
import { RIPPLES_GLSL } from '../terrain/Ripples';

// A single shallow waterline. Keep it horizontal, even when the shore is sloped.
const shader = {
  name: 'Alder Bend • shallow water',
  uniforms: {
    color: { value: null },
    textureMatrix: { value: null },
    tDiffuse: { value: null },
    age: { value: 0 },
    uRain: { value: 0 },
    uWeatherTime: { value: 0 },
    uNight: { value: 0 },
    rings: { value: Array.from({ length: 6 }, () => new THREE.Vector4(0, 0, -100, 0)) },
  },
  vertexShader: /*glsl*/ `
 uniform mat4 textureMatrix;
 varying vec4 projection;
 varying vec3 world;
 varying vec2 local;
 void main(){
   local=vec2(position.x,-position.y);
   projection=textureMatrix*vec4(position,1.);
   world=(modelMatrix*vec4(position,1.)).xyz;
   gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
 }`,
  fragmentShader:
    RIPPLES_GLSL +
    /*glsl*/ `
 uniform float uNight;
 uniform sampler2D tDiffuse;
 uniform float age;
 uniform vec4 rings[6];
 varying vec4 projection;
 varying vec3 world;
 varying vec2 local;
 float hash(vec2 a){
   vec3 v=fract(a.xyx*vec3(.1031,.103,.0973));
   v+=dot(v,v.yzx+33.33);
   return fract((v.x+v.y)*v.z);
 }
 float noise(vec2 p){
   vec2 a=floor(p),t=fract(p);
   t=t*t*(3.-2.*t);
   return mix(mix(hash(a),hash(a+vec2(1,0)),t.x),
              mix(hash(a+vec2(0,1)),hash(a+vec2(1)),t.x),t.y);
 }
 void main(){
   vec2 p=local;
   // Multiple overlapping lows with a gravelly, eroded margin.
   float d=min(length((p-vec2(.15,-.34))/vec2(1.29,2.48)),
               length((p-vec2(-.37,1.54))/vec2(.57,1.81)));
   d=min(d,length((p-vec2(.86,.81))/vec2(.69,.96)));
   d+=.29*(noise(p*2.2)-.5)+.15*(noise(p*6.9)-.5)+.119*(noise(p*23.)-.5);
   if(d>1.08)discard;
   float shore=smoothstep(.81,1.04,d);
   vec2 distortion=vec2(noise(p*7.+age*.23),noise(p*11.-age*.28))-.5;
   distortion*=.0028;
   float glint=0.;
   if (uRain>0.) {
     vec3 drops=rainRipples(world.xz);
     distortion+=drops.xy*.017;
     glint+=drops.z*.12;
   }
   for(int i=0;i<6;i++){
     vec2 delta=p-rings[i].xy;
     float t=age-rings[i].z;
     float r=length(delta);
     float w=r-t*1.23;
     float amplitude=rings[i].w*exp(-2.1*t)*exp(-w*w*11.);
     float wave=amplitude*sin(46.*w);
     distortion+=delta/max(.03,r)*wave*.037;
     glint+=pow(max(0.,wave),2.)*.16;
   }
   vec2 projected=projection.xy/projection.w;
   vec3 reflection=texture2D(tDiffuse,clamp(projected+distortion,.001,.999)).rgb;
   float grazing=1.-clamp(normalize(cameraPosition-world).y,0.,1.);
   vec3 silt=mix(vec3(.026,.019,.014),vec3(.061,.043,.024),noise(p*5.));
   silt*=1.-.85*uNight;
   glint*=1.-.74*uNight;
   vec3 water=mix(silt,reflection*vec3(.89,.938,.998),.26+.61*pow(grazing,2.1));
   float alpha=(.71+grazing*.2)*(1.-smoothstep(.87,1.08,d));
   gl_FragColor=vec4(mix(water,silt*.64,shore*.8)+glint,alpha);
   #include <tonemapping_fragment>
   #include <colorspace_fragment>
 }`,
};

export interface PoolOptions {
  readonly weather?: Weather;
  readonly x?: number;
  readonly z?: number;
  readonly scale?: number;
  readonly yaw?: number;
  readonly name?: string;
}

/** Mirrors take turns, so one frame never pays for two of them. */
let mirrors = 0;

export class Pool {
  readonly mesh: Reflector;
  private readonly age: THREE.IUniform<number>;
  private readonly rings: THREE.Vector4[];
  private readonly cosYaw: number;
  private readonly sinYaw: number;
  private readonly poolScale: number;
  private next = 0;
  private readonly turn = mirrors++ % 2;
  private frame = 0;
  private drawnAt = -Infinity;

  constructor(y: number, options: PoolOptions = {}) {
    const { x = -1.74, z = -0.18, scale = 1, yaw = 0, name = 'Alder Bend • wheel rut' } = options;
    this.poolScale = Math.max(0.25, scale);
    this.cosYaw = Math.cos(yaw);
    this.sinYaw = Math.sin(yaw);

    this.mesh = new Reflector(new THREE.PlaneGeometry(4.28, 8.35), {
      shader,
      textureWidth: 640,
      textureHeight: 360,
      multisample: 0,
      clipBias: 0.002,
    });
    this.mesh.name = name;
    this.mesh.rotation.order = 'YXZ';
    this.mesh.rotation.set(-Math.PI / 2, yaw, 0);
    this.mesh.scale.set(this.poolScale, this.poolScale, 1);
    this.mesh.position.set(x, y + 0.014, z);
    this.mesh.renderOrder = 4;

    const mat = this.mesh.material as THREE.ShaderMaterial;
    if (options.weather) Object.assign(mat.uniforms, options.weather.uniforms);
    mat.transparent = true;
    mat.depthWrite = false;
    this.age = mat.uniforms.age as THREE.IUniform<number>;
    this.rings = Array.from({ length: 6 }, () => new THREE.Vector4(0, 0, -100, 0));
    mat.uniforms.rings!.value = this.rings;

    // Restrict the second pass to nearby mirrors, never recursing into another pool.
    const draw = this.mesh.onBeforeRender.bind(this.mesh);
    this.mesh.onBeforeRender = (renderer, scene, camera, geometry, material, group) => {
      if (camera.userData.roadsideMirror) return;
      // Every other frame is enough: the last picture is placed with the view it was taken from.
      const due = this.frame % 2 === this.turn || this.frame - this.drawnAt > 2;
      if (!due) return;
      this.drawnAt = this.frame;
      const reflection = this.mesh.getReflectionCamera(camera);
      reflection.userData.roadsideMirror = true;
      reflection.layers.disable(GROUND_COVER_LAYER);
      draw(renderer, scene, camera, geometry, material, group);
    };
  }

  advance(dt: number) {
    this.frame += 1;
    this.age.value += dt;
  }

  disturb(x: number, z: number, pressure: number) {
    const dx = x - this.mesh.position.x;
    const dz = z - this.mesh.position.z;
    const u = (dx * this.cosYaw - dz * this.sinYaw) / this.poolScale;
    const v = (dx * this.sinYaw + dz * this.cosYaw) / this.poolScale;
    if (Math.abs(u) > 1.91 || Math.abs(v) > 3.7) return;
    this.rings[this.next]!.set(u, v, this.age.value, pressure);
    this.next = (this.next + 1) % this.rings.length;
  }

  reset() {
    for (const ring of this.rings) ring.w = 0;
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.dispose();
  }
}
