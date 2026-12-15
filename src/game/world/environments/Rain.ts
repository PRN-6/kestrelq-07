import * as THREE from 'three';
import type { Weather } from '@/game/rendering/Weather';
import { GROUND_COVER_LAYER } from '@/game/rendering/detailLevels';
import type { QualityPresetName } from '@/types/engine';
import { HEIGHT_GLSL } from '../terrain/GroundSurface';
import { HALF, randomStream, SIZE } from '../terrain/Valley';

const drops = { low: 3800, medium: 7600, high: 14400, ultra: 22000 };

// Static roofs, decks and upper floors stop precipitation even when the
// camera is underneath. One byte per square metre, in half-metre steps.
export class RainCover {
  private readonly heights = new Uint8Array(SIZE * SIZE);
  readonly texture = new THREE.DataTexture(this.heights, SIZE, SIZE, THREE.RedFormat);

  constructor() {
    this.texture.needsUpdate = true;
  }

  add(x: number, y: number, z: number, w: number, d: number, yaw: number) {
    if (w < 1 || d < 1) return;
    const c = Math.cos(yaw),
      s = Math.sin(yaw);
    const r = Math.ceil(Math.hypot(w, d) * 0.5);
    for (let j = Math.max(-HALF, Math.floor(z) - r); j < Math.min(HALF, z + r); j++) {
      for (let i = Math.max(-HALF, Math.floor(x) - r); i < Math.min(HALF, x + r); i++) {
        const dx = i + 0.5 - x,
          dz = j + 0.5 - z;
        if (Math.abs(dx * c - dz * s) > w * 0.5 || Math.abs(dx * s + dz * c) > d * 0.5) continue;
        const k = (j + HALF) * SIZE + i + HALF;
        this.heights[k] = Math.max(this.heights[k]!, Math.ceil((y + 8) * 2));
      }
    }
  }

  /** True when a static roof sits overhead at this world point. */
  roofAbove(x: number, y: number, z: number): boolean {
    const i = Math.floor(x);
    const j = Math.floor(z);
    if (i < -HALF || i >= HALF || j < -HALF || j >= HALF) return false;
    const raw = this.heights[(j + HALF) * SIZE + i + HALF] ?? 0;
    return raw > 0 && y < raw * 0.5 - 8;
  }
}

const vertex =
  HEIGHT_GLSL +
  /* glsl */ `
  uniform float uWeatherTime, uRain;
  uniform sampler2D uCover;
  attribute vec4 seed;
  varying vec2 vUv;
  varying float vOpacity;
  void main(){
    // Two nested volumes supply fine nearby drops and a distant curtain.
    // Wrap in world metres, so drops stay put relative to a moving player.
    bool nearDrop=seed.w<.32;
    vec3 span=nearDrop ? vec3(19.,14.,19.) : vec3(56.,31.,56.);
    float t=uWeatherTime;
    float speed=9.+seed.w*3.+seed.x*2.;
    vec3 velocity=vec3(2.35+.8*sin(.93*t),-speed,.76);
    vec3 drift=vec3(2.35*t-.86*cos(.93*t),-speed*t,.76*t);
    vec3 local=mod(seed.xyz*span+drift-cameraPosition,span)-span*.5;
    vec3 world=cameraPosition+local;
    float roof=texture2D(uCover,world.xz/${SIZE}.+.5).r*127.5-8.;
    float floorY=max(roof,groundAt(world.xz).x);
    vec3 eye=(viewMatrix*vec4(world,1.)).xyz;
    vec3 fall=mat3(viewMatrix)*velocity;
    vec2 screen=fall.xy-fall.z*eye.xy/min(-.1,eye.z);
    vec2 side=normalize(vec2(-screen.y,screen.x)+vec2(.00001));
    float dist=length(local);
    float fade=1.-smoothstep(.34,.5,max(max(abs(local.x)/span.x,abs(local.z)/span.z),abs(local.y)/span.y));
    fade*=smoothstep(1.35,3.8,dist)*smoothstep(0.,.22,world.y-floorY);
    float width=max(.005,-eye.z*.00087);
    eye+=fall*position.y*(.013+.016*seed.z);
    eye.xy+=side*position.x*width;
    vUv=uv;
    vOpacity=fade*uRain*(.14+.4*seed.y)*min(1.,.007/width);
    gl_Position=projectionMatrix*vec4(eye,1.);
  }
`;

const fragment = /* glsl */ `
  uniform float uNight;
  varying vec2 vUv;
  varying float vOpacity;
  void main(){
    vec2 q=2.*vUv-1.;
    float a=(1.-q.x*q.x)*(1.-q.y*q.y);
    gl_FragColor=vec4(mix(vec3(.66,.8,.91),vec3(.19,.29,.44),uNight),a*vOpacity);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/** All the streaks share one quad and draw call. No CPU particle simulation. */
export class Rain {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;

  constructor(
    private readonly weather: Weather,
    grid: THREE.Texture,
    cover: RainCover,
  ) {
    const geometry = new THREE.InstancedBufferGeometry();
    const quad = new THREE.PlaneGeometry(2, 1);
    geometry.setIndex(quad.index);
    geometry.setAttribute('position', quad.getAttribute('position'));
    geometry.setAttribute('uv', quad.getAttribute('uv'));
    const rng = randomStream(78149);
    const seeds = new Float32Array(drops.ultra * 4);
    for (let i = 0; i < seeds.length; i++) seeds[i] = rng();
    geometry.setAttribute('seed', new THREE.InstancedBufferAttribute(seeds, 4));
    geometry.instanceCount = drops.high;
    const material = new THREE.ShaderMaterial({
      vertexShader: vertex,
      fragmentShader: fragment,
      uniforms: {
        ...weather.uniforms,
        reliefGrid: { value: grid },
        uCover: { value: cover.texture },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    material.forceSinglePass = true;
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.name = 'Wind-driven rain';
    this.mesh.layers.set(GROUND_COVER_LAYER);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this.update();
  }

  setQuality(preset: QualityPresetName) {
    this.mesh.geometry.instanceCount = drops[preset];
  }

  update() {
    this.mesh.visible = this.weather.uniforms.uRain.value > 0;
  }
}
