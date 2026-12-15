import type { HitSurface } from '@/game/physics/CollisionGroups';
import * as THREE from 'three';
import { Ejecta } from '@/game/systems/animation/Ejecta';
import { ScorchMarks } from '@/game/systems/animation/ScorchMarks';
import { ShockFronts } from '@/game/systems/animation/ShockFronts';
import { WreckSmoke } from '@/game/systems/animation/WreckSmoke';
import { SUN_DIRECTION } from '@/game/rendering/atmosphereChunks';
import { heightAt } from '@/game/world/terrain/Valley';

type Point = { x: number; y: number; z: number };
const tau = Math.PI * 2;
const vertex = /*glsl*/ `
  attribute vec4 originBirth, driftLife, sizeSpin, tint;
  uniform float seconds;
  varying vec2 st;
  varying vec4 dye;
  varying float life, seed;
  void main(){
    float age=seconds-originBirth.w;
    if(driftLife.w<=0. || age<0. || age>=driftLife.w) {
      gl_Position=vec4(2.,2.,2.,1.);return;
    }
    life=age/driftLife.w;
    seed=originBirth.w*19.+float(gl_InstanceID)*2.37;
    float lift=1.-exp(-life*3.6);
    vec3 center=originBirth.xyz+driftLife.xyz*lift;
    #ifndef GLOW
      center.y+=life*life*sizeSpin.y*.22;
    #endif
    vec4 mv=modelViewMatrix*vec4(center,1.);
    float angle=sizeSpin.z+life*sizeSpin.w;
    mat2 turn=mat2(cos(angle),sin(angle),-sin(angle),cos(angle));
    st=position.xy*2.;
    dye=tint;
    #ifdef GLOW
      if(sizeSpin.w>2.)seed=-1.-abs(seed);
    #endif
    float scale=.3+.7*sqrt(lift);
    #ifdef GLOW
      scale=.86+.26*lift;
      if(sizeSpin.w < -2.){
        // Orient a spark along its projected arc in either camera view.
        vec2 trail=(modelViewMatrix*vec4(driftLife.xyz,0.)).xy;
        vec2 d=trail/max(length(trail),.001);
        turn=mat2(d.x,d.y,-d.y,d.x);
        mv.y-=life*life*.78;
        scale*=1.-.77*life;
      }
    #endif
    mv.xy+=turn*(position.xy*sizeSpin.xy)*scale;
    gl_Position=projectionMatrix*mv;
  }
`;
const fragment = /*glsl*/ `
  varying vec2 st;
  varying vec4 dye;
  varying float life,seed;
  float hash(vec2 p){
    vec3 h=fract(p.xyx*vec3(.1031,.103,.0973));
    h+=dot(h,h.yzx+33.33);
    return fract((h.x+h.y)*h.z);
  }
  float noise(vec2 p){
    vec2 b=floor(p),f=fract(p);
    f=f*f*(3.-2.*f);
    return mix(mix(hash(b),hash(b+vec2(1.,0.)),f.x),
      mix(hash(b+vec2(0.,1.)),hash(b+1.),f.x),f.y);
  }
  void main(){
    float r=length(st);
    if(r>1.) discard;
    #ifdef GLOW
      if(seed<0.) {
        vec2 flame=st*3.+vec2(seed,life*2.5);
        float turbulence=mix(noise(flame),noise(flame*2.76),.36);
        r=clamp(r+(.5-turbulence)*.66,0.,1.);

      }
      float core=1.-smoothstep(.04,.48,r);
      float beams=pow(max(0.,1.-r),2.);
      float fade=1.-smoothstep(.07,1.,life);
      gl_FragColor=vec4(dye.rgb*mix(.84,2.6,core),dye.a*(core*.5+beams)*fade);
    #else
      vec2 q=st*2.35+vec2(seed,-life*.93);
      float n=.57*noise(q)+.28*noise(q*2.21+life)+.15*noise(q*5.12);
      float edge=r+(n-.48)*.69;
      float alpha=(1.-smoothstep(.19,.92,edge))*(1.-smoothstep(.79,1.,r));
      alpha*=smoothstep(0.,.078,life)*(1.-smoothstep(.14,1.,life));
      vec3 color=dye.rgb*(.53+.77*n+.25*st.y);
      gl_FragColor=vec4(color,dye.a*alpha);
    #endif
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

// Recycle fixed buffers. Both layers are world anchored so a fast-moving
// player leaves clouds behind. No sprite textures or per-frame JS particles.
class Layer {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly attributes: THREE.InstancedBufferAttribute[];
  private next = 0;
  private until = 0;
  private readonly clock = { value: 0 };
  private readonly color = new THREE.Color();
  constructor(
    private capacity: number,
    glow: boolean,
  ) {
    const quad = new THREE.PlaneGeometry();
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setIndex(quad.index);
    geometry.setAttribute('position', quad.getAttribute('position'));
    geometry.instanceCount = 0;
    this.attributes = ['originBirth', 'driftLife', 'sizeSpin', 'tint'].map((name) => {
      const data = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
      data.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute(name, data);
      return data;
    });
    const mat = new THREE.ShaderMaterial({
      vertexShader: vertex,
      fragmentShader: fragment,
      uniforms: { seconds: this.clock },
      defines: glow ? { GLOW: 1 } : {},
      transparent: true,
      depthWrite: false,
      blending: glow ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.mesh = new THREE.Mesh(geometry, mat);
    this.mesh.name = glow ? 'Incandescent streaks' : 'Turbulent dust and smoke';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = glow ? 8 : 7;
    this.mesh.visible = false;
  }
  emit(
    p: Point,
    dx: number,
    dy: number,
    dz: number,
    life: number,
    w: number,
    h: number,
    color: number,
    opacity: number,
    angle = 0,
    spin = 0,
    delay = 0,
  ) {
    const i = this.next;
    this.next = (i + 1) % this.capacity;
    const start = this.clock.value + delay;
    this.color.setHex(color);
    this.attributes[0]!.setXYZW(i, p.x, p.y, p.z, start);
    this.attributes[1]!.setXYZW(i, dx, dy, dz, life);
    this.attributes[2]!.setXYZW(i, w, h, angle, spin);
    this.attributes[3]!.setXYZW(i, this.color.r, this.color.g, this.color.b, opacity);
    for (const a of this.attributes) a.needsUpdate = true;
    this.mesh.geometry.instanceCount = Math.max(i + 1, this.mesh.geometry.instanceCount);
    this.until = Math.max(this.until, start + life);
    this.mesh.visible = true;
  }
  advance(dt: number) {
    if (!this.mesh.visible) return;
    this.clock.value += dt;
    if (this.clock.value >= this.until) this.reset();
  }
  reset() {
    this.next = this.until = this.clock.value = this.mesh.geometry.instanceCount = 0;
    this.mesh.visible = false;
  }
  dispose() {
    this.mesh.removeFromParent();
    this.mesh.material.dispose();
    this.mesh.geometry.dispose();
  }
}

/** What a round struck decides what flies off it. */

const DIRT = ['#2c2219', '#3d3023', '#1d1712', '#574532'].map((hex) => new THREE.Color(hex));
const RUBBLE = ['#8b857a', '#6d675e', '#a39b8d', '#57524b'].map((hex) => new THREE.Color(hex));
const PLATE = ['#2a3036', '#4a4f52', '#16191b', '#5d4a38'].map((hex) => new THREE.Color(hex));
const BRASS = new THREE.Color('#a8793a');
const SPARK = new THREE.Color(9, 5.2, 1.7);
const EMBER = new THREE.Color(7, 2.6, 0.5);
const THROWN = { earth: DIRT, concrete: RUBBLE, steel: PLATE } as const;
const UP = new THREE.Vector3(0, 1, 0);

/**
 * Every short-lived battle effect: muzzle blasts, explosions, bullet strikes
 * and the dust under the feet. Each call writes a few instances into fixed
 * buffers and the GPU does the rest.
 */
export class MechEffects {
  /** Only shell contacts confirmed against the valley floor reshape the terrain. */
  onCrater?: (point: THREE.Vector3, size: number) => void;
  readonly shocks: ShockFronts;
  readonly scorch: ScorchMarks;
  private readonly smoke = new Layer(160, false);
  private readonly shine = new Layer(260, true);
  private readonly haze: WreckSmoke;
  private readonly clods: Ejecta;
  private readonly sparks: Ejecta;
  private readonly flash = new THREE.PointLight(0xffcc82, 0, 18);
  private readonly fire = new THREE.PointLight(0xff9339, 0, 30);
  private readonly tip = new THREE.Vector3();
  private readonly way = new THREE.Vector3();
  private readonly side = new THREE.Vector3();
  private readonly lift = new THREE.Vector3();
  private seed = 73;

  constructor(
    group: THREE.Group,
    sunDirection: THREE.Vector3 = SUN_DIRECTION,
    private readonly groundAt: (x: number, z: number) => number = heightAt,
  ) {
    group.add(this.smoke.mesh, this.shine.mesh, this.flash, this.fire);
    this.haze = new WreckSmoke(group, sunDirection, 900);
    this.haze.mesh.name = 'Gun smoke and blast dust';
    this.clods = new Ejecta(group, false, 900);
    this.sparks = new Ejecta(group, true, 420);
    this.shocks = new ShockFronts(group);
    this.scorch = new ScorchMarks(group, groundAt);
  }

  private rand() {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  private spread(range: number) {
    return (this.rand() * 2 - 1) * range;
  }

  footfall(p: Point, vx: number, vz: number, impact: number) {
    const speed = Math.hypot(vx, vz);
    if (speed < 4 && impact < 0.12) return;
    const intensity = Math.min(1, speed / 18);
    const count = impact > 0.12 ? 10 : speed > 10 ? 3 : 1;
    for (let i = 0; i < count; i++) {
      const a = ((i + this.rand()) * tau) / count;
      const r = (0.17 + this.rand() * 0.36) * (1 + impact * 2.5);
      const w = (0.41 + intensity * 0.59 + impact * 1.81) * (0.71 + this.rand() * 0.61);
      this.smoke.emit(
        p,
        Math.sin(a) * r - vx * 0.033,
        0.09 + this.rand() * 0.28 + impact * 0.37,
        Math.cos(a) * r - vz * 0.033,
        0.31 + intensity * 0.22 + impact * 0.56 + this.rand() * 0.19,
        w,
        w * 0.73,
        i % 2 ? 0x80695a : 0xa0856b,
        0.18 + intensity * 0.18 + impact * 0.26,
        this.rand() - 0.5,
        this.rand() - 0.5,
      );
    }
  }

  /** Gravel thrown ahead of toes that are dragged sideways. */
  skid(p: Point, vx: number, vz: number, strength: number) {
    const floor = p.y;
    for (let i = 0; i < 2 + strength * 3; i++) {
      this.clods.toss({
        at: p,
        velocity: {
          x: vx * (0.35 + this.rand() * 0.5) + this.spread(1.6),
          y: 0.8 + this.rand() * 2.6 * strength,
          z: vz * (0.35 + this.rand() * 0.5) + this.spread(1.6),
        },
        life: 0.9,
        size: 0.025 + this.rand() * 0.05,
        floor,
        seed: this.rand(),
        color: DIRT[i % DIRT.length]!,
      });
    }
    this.haze.emit({
      ...{ x: p.x, y: p.y + 0.12, z: p.z, rise: 0.35, spread: 0.2, life: 1.3 },
      ...{ size: 0.34 + strength * 0.3, heat: 0, opacity: 0.2 + strength * 0.22, tone: 0.72 },
      kick: { x: vx * 0.09, y: 0.12, z: vz * 0.09 },
    });
  }

  /** The main gun: flash, pressure wave, smoke jet and dust beaten off the ground. */
  burst(p: THREE.Vector3, dir: THREE.Vector3, size = 1) {
    const q = this.tip.copy(p).addScaledVector(dir, 0.39);
    this.light(this.flash, q, 150 * size);
    this.shine.emit(q, 0, 0, 0, 0.14, 4.2 * size, 4.2 * size, 0xff9423, 1);
    this.shine.emit(q, 0, 0, 0, 0.1, 2.7 * size, 2.7 * size, 0xfffac7, 1);
    this.shine.emit(q, 0, 0, 0, 0.15, 8.4 * size, 0.18, 0xffbf55, 0.96);
    for (let j = 0; j < 8; j++) {
      const a = j * 2.4 + 0.18;
      const w = (2 + this.rand() * 3.4) * size;
      const h = (0.22 + 0.36 * this.rand()) * size;
      this.shine.emit(q, 0, 0, 0, 0.07 + 0.045 * this.rand(), w, h, 0xffce61, 0.96, a);
    }
    // A tongue of burning gas follows the shell out of the barrel.
    for (let j = 0; j < 6; j++) {
      const reach = (0.6 + j * 0.75) * size;
      this.shine.emit(
        q,
        dir.x * reach,
        dir.y * reach,
        dir.z * reach,
        0.11 + this.rand() * 0.07,
        (2.1 - j * 0.22) * size,
        (1.8 - j * 0.2) * size,
        j % 2 ? 0xff7a1c : 0xffb347,
        0.8,
        this.rand() * tau,
        2.4,
      );
    }
    this.shocks.dome(q, 8.5 * size, 0.3, 0.6 * size, 0.55 * size);
    for (let j = 0; j < 3; j++) {
      const at = this.way.copy(q).addScaledVector(dir, (1.4 + j * 2.6) * size);
      this.shocks.ring(at, dir, (2.1 - j * 0.35) * size, 0.42 + j * 0.08, 0.5);
    }
    this.frame(dir);
    for (let j = 0; j < 9; j++) {
      const reach = (0.8 + this.rand() * 4.6) * size;
      this.haze.emit({
        ...{ x: q.x, y: q.y, z: q.z, rise: 0.3, spread: 0.12, life: 1.5 + this.rand() * 1.5 },
        ...{
          size: (0.46 + reach * 0.07) * size,
          heat: j < 4 ? 0.7 : 0.1,
          opacity: 0.4,
          tone: 0.82,
        },
        kick: this.cone(dir, reach, 0.55 * size),
      });
    }
    this.groundWash(q, dir, size);
  }

  /** Pressure pressing down on dry soil: a ring of dust around the gun. */
  private groundWash(q: THREE.Vector3, dir: THREE.Vector3, size: number) {
    const floor = this.groundAt(q.x, q.z);
    const clearance = q.y - floor;
    if (clearance < 0 || clearance > 4.6 * size) return;
    const strength = 1 - clearance / (4.6 * size);
    const count = Math.round(8 + 6 * strength);
    for (let j = 0; j < count; j++) {
      const a = ((j + this.rand() * 0.6) / count) * tau;
      const reach = (2 + this.rand() * 2.2) * size;
      const x = q.x + Math.cos(a) * 0.9,
        z = q.z + Math.sin(a) * 0.9;
      this.haze.emit({
        ...{ x, y: floor + 0.18, z, rise: 0.22, spread: 0.2, life: 1.3 + this.rand() * 1.1 },
        ...{ size: 0.6 * size, heat: 0, opacity: 0.24 + 0.2 * strength, tone: 0.74 },
        kick: {
          x: Math.cos(a) * reach + dir.x * 1.1,
          y: 0.15 + this.rand() * 0.3,
          z: Math.sin(a) * reach + dir.z * 1.1,
        },
      });
    }
  }

  /** One round from a machine gun. `beat` counts rounds, so smoke is not drawn for each. */
  rapidShot(p: THREE.Vector3, dir: THREE.Vector3, beat: number, right?: THREE.Vector3) {
    const q = this.tip.copy(p).addScaledVector(dir, 0.18);
    this.light(this.flash, q, 26);
    const w = 0.55 + this.rand() * 0.5;
    this.shine.emit(q, 0, 0, 0, 0.05, w, w, 0xffd27a, 1);
    this.shine.emit(q, 0, 0, 0, 0.045, w * 2.3, w * 0.3, 0xffa640, 0.9, this.rand() * tau);
    this.shine.emit(
      ...([q, dir.x * 0.5, dir.y * 0.5, dir.z * 0.5] as const),
      ...([0.06, w * 0.8, w * 0.8, 0xff8a2c, 0.75, this.rand() * tau, 2.4] as const),
    );
    if (right) {
      this.clods.toss({
        at: { x: p.x - dir.x * 0.7, y: p.y - 0.05, z: p.z - dir.z * 0.7 },
        velocity: {
          x: right.x * (2.2 + this.rand()) + this.spread(0.4),
          y: 1.6 + this.rand() * 1.1,
          z: right.z * (2.2 + this.rand()) + this.spread(0.4),
        },
        life: 1.1,
        size: 0.014,
        floor: this.groundAt(p.x, p.z),
        seed: -0.01 - this.rand(),
        color: BRASS,
      });
    }
    if (beat % 3 === 0) {
      this.haze.emit({
        ...{ x: q.x, y: q.y, z: q.z, rise: 0.45, spread: 0.05, life: 1.1 + this.rand() * 0.7 },
        ...{ size: 0.2, heat: 0, opacity: 0.24, tone: 0.9 },
        kick: this.cone(dir, 0.6 + this.rand() * 1.2, 0.12),
      });
    }
  }

  /** Barrels too hot to fire let off steam. */
  ventSteam(p: Point) {
    for (let j = 0; j < 12; j++) {
      this.haze.emit({
        ...{ x: p.x, y: p.y, z: p.z, rise: 1.1 + this.rand() * 0.8, spread: 0.12 },
        ...{ life: 1 + this.rand() * 1.1, size: 0.26, heat: 0, opacity: 0.4, tone: 1 },
        delay: this.rand() * 0.6,
        kick: { x: this.spread(0.5), y: 0.4 + this.rand() * 0.5, z: this.spread(0.5) },
      });
    }
  }

  /** A bullet striking something: a spurt, chips and sometimes sparks. */
  bulletHit(p: Point, normal: THREE.Vector3, surface: HitSurface) {
    const steel = surface === 'steel';
    if (steel) {
      this.shine.emit(p, 0, 0, 0, 0.07, 0.55, 0.55, 0xffd58a, 1);
      this.shine.emit(p, 0, 0, 0, 0.05, 1.1, 0.1, 0xfff0c8, 0.9, this.rand() * tau);
      this.shower(p, normal, 5, 7, 0.3);
      return;
    }
    this.chips(p, normal, surface, 4, 4.4, 0.045);
    this.haze.emit({
      ...{ x: p.x, y: p.y + 0.06, z: p.z, rise: 0.3, spread: 0.06, life: 0.8 + this.rand() * 0.5 },
      ...{ size: 0.24, heat: 0, opacity: 0.42, tone: surface === 'concrete' ? 0.95 : 0.6 },
      kick: {
        x: normal.x * 0.5 + this.spread(0.15),
        y: normal.y * 0.8 + 0.25,
        z: normal.z * 0.5 + this.spread(0.15),
      },
    });
  }

  /**
   * A Legion gun going off. `weight` runs from 0 for a scout to 1 for a heavy
   * tank. Their propellant burns red and leaves black smoke.
   */
  legionMuzzle(p: THREE.Vector3, dir: THREE.Vector3, weight: number) {
    const size = 0.5 + weight * 0.75;
    const q = this.tip.copy(p).addScaledVector(dir, 0.25);
    this.light(this.flash, q, 40 + weight * 110);
    this.shine.emit(q, 0, 0, 0, 0.15, 3.4 * size, 3.4 * size, 0xff3c16, 1);
    this.shine.emit(q, 0, 0, 0, 0.1, 2 * size, 2 * size, 0xffd2a0, 1);
    this.shine.emit(q, 0, 0, 0, 0.13, 6.4 * size, 0.16, 0xff6a32, 0.95);
    for (let j = 0; j < 5; j++) {
      const a = j * 2.4 + this.rand();
      const w = (1.4 + this.rand() * 2.2) * size;
      this.shine.emit(q, 0, 0, 0, 0.08 + this.rand() * 0.04, w, 0.3 * size, 0xff7a3a, 0.9, a);
    }
    if (weight > 0.3) {
      this.shocks.dome(q, 7 * size, 0.28, 0.42, weight * 0.4);
      this.shocks.ring(q, dir, 1.7 * size, 0.4, 0.42);
      this.groundWash(q, dir, size);
    }
    this.frame(dir);
    const puffs = Math.round(4 + weight * 6);
    for (let j = 0; j < puffs; j++) {
      const reach = (0.5 + this.rand() * 3.4) * size;
      this.haze.emit({
        ...{ x: q.x, y: q.y, z: q.z, rise: 0.45, spread: 0.1, life: 1.5 + this.rand() * 1.8 },
        ...{
          size: (0.4 + reach * 0.08) * size,
          heat: j < 3 ? 0.8 : 0.1,
          opacity: 0.46,
          tone: 0.28,
        },
        kick: this.cone(dir, reach, 0.45 * size),
      });
    }
  }

  /** The end of a Legion pulse. */
  pulseHit(p: THREE.Vector3, weight = 0) {
    const size = 1 + weight * 1.1;
    this.light(this.fire, p, 40 + weight * 90);
    this.shine.emit(p, 0, 0, 0, 0.17, 2.2 * size, 2.2 * size, 0xff4924, 1);
    this.shine.emit(p, 0, 0, 0, 0.11, 3.6 * size, 0.2, 0xffdeaa, 1);
    this.shower(p, UP, Math.round(7 + weight * 12), 8 + weight * 5, 0.5);
    this.chips(p, UP, 'earth', Math.round(5 + weight * 14), 6 + weight * 4, 0.07);
    this.shocks.dome(p, 3 * size, 0.2, 0.34, weight * 0.3);
    for (let j = 0; j < 4 + weight * 6; j++) {
      const a = this.rand() * tau;
      this.haze.emit({
        ...{ x: p.x, y: p.y, z: p.z, rise: 0.8, spread: 0.2, life: 1.4 + this.rand() * 1.4 },
        ...{ size: 0.46 * size, heat: j < 2 ? 0.8 : 0, opacity: 0.46, tone: 0.4 },
        kick: { x: Math.cos(a) * size, y: 0.3 + this.rand() * size, z: Math.sin(a) * size },
      });
    }
    // A compact flare keeps repeated hits readable from inside the cockpit.
    this.fireball(p, UP, size * 0.22);
    if (weight > 0.3) this.scorch.burn(p, 1 + weight);
  }

  /**
   * A shell going off. `size` 1 is the Juggernaut's own gun; a howitzer is
   * about 1.8. Earth goes up, the wave runs out, then smoke hangs over the spot.
   */
  impact(p: THREE.Vector3, normal: THREE.Vector3, size = 1, hit?: HitSurface) {
    const surface = hit ?? 'earth';
    const at = this.tip.copy(p).addScaledVector(normal, 0.86 * size);
    this.light(this.fire, at, 410 * size * size);
    this.shine.emit(p, 0, 0.3, 0, 0.21, 9 * size, 9 * size, 0xffbd61, 1);
    this.shine.emit(p, 0, 0.3, 0, 0.12, 5 * size, 5 * size, 0xfff3cf, 1);
    this.shine.emit(p, 0, 0.29, 0, 0.18, 17 * size, 0.5, 0xffdec0, 1);
    this.shine.emit(at, 0, 0.6 * size, 0, 0.48, 11 * size, 9 * size, 0xff6419, 0.27);
    this.shower(p, normal, Math.round((surface === 'steel' ? 42 : 24) * size), 19 * size, 1.05);
    const earth = surface === 'earth';
    this.chips(p, normal, surface, Math.round((earth ? 34 : 24) * size), 12 * size, 0.1 * size);
    if (earth) this.fountain(p, Math.round(22 * size), size);
    this.shocks.dome(p, 14 * size, 0.34 + size * 0.06, 0.62, 0.8);
    this.smokeColumn(p, normal, size, surface);
    this.plumes(p, normal, size, surface);
    this.fireball(p, normal, size);
    if (hit === 'earth' && this.onCrater) this.onCrater(p, size);
    else if (earth) this.scorch.burn(p, 2.5 * size);
  }

  /** A rising crown with a low, hotter centre and smaller delayed eruptions. */
  private fireball(p: Point, normal: THREE.Vector3, size: number) {
    const count = size < 0.5 ? 2 : size > 1.4 ? 12 : 9;
    const phase = this.rand() * tau;
    for (let i = 0; i < count; i++) {
      const core = i === count - 1;
      const angle = phase + i * 2.4;
      const reach = core ? 0 : (0.85 + this.rand() * 1.95) * size;
      const height = core ? 0.76 : 0.25 + (i % 3) * 1.15 + this.rand() * 0.95;
      this.haze.emit({
        x: p.x,
        y: p.y + 0.22 * size,
        z: p.z,
        rise: size * (1.15 + this.rand() * 1.6),
        spread: 0.22 * size,
        life: (core ? 0.75 : 0.67 + this.rand() * 0.49) * Math.sqrt(size),
        size: (core ? 2.65 : 1.31 + this.rand() * 1.18) * size,
        fireball: true,
        heat: core ? 1.13 : 0.77 + this.rand() * 0.27,
        opacity: 0.97,
        delay: core ? 0 : this.rand() * 0.12 + (i % 3 === 2 ? 0.08 * size : 0),
        kick: {
          x: Math.cos(angle) * reach + normal.x * 1.7 * size,
          y: (height + normal.y * 0.35) * size,
          z: Math.sin(angle) * reach + normal.z * 1.7 * size,
        },
      });
    }
  }

  /** Narrow trails fan out along the surface normal, then break up in the wind. */
  private plumes(p: Point, normal: THREE.Vector3, size: number, surface: HitSurface) {
    const count = surface === 'steel' ? 3 : size > 1.4 ? 7 : 5;
    this.frame(normal);
    const phase = this.rand() * tau;
    for (let i = 0; i < count; i++) {
      const a = phase + ((i + this.rand() * 0.58) * tau) / count;
      const reach = (3.6 + this.rand() * 4.2) * size;
      const rise = (3.1 + this.rand() * 5.2) * size;
      this.way
        .copy(normal)
        .multiplyScalar(rise)
        .addScaledVector(this.side, Math.cos(a) * reach)
        .addScaledVector(this.lift, Math.sin(a) * reach);
      this.way.y = Math.max(0.4, this.way.y);
      for (let j = 0; j < 4; j++) {
        const along = 0.37 + 0.2 * j;
        this.haze.emit({
          x: p.x,
          y: p.y + 0.24,
          z: p.z,
          rise: 0.19 + this.rand() * 0.54,
          spread: 0.13 * size,
          life: 1.1 + this.rand() * 0.76,
          size: (1.18 - j * 0.2) * size,
          plume: true,
          heat: 0.07 * (3 - j),
          opacity: 0.94,
          tone: surface === 'concrete' ? 0.62 : 0.06,
          kick: { x: this.way.x * along, y: this.way.y * along, z: this.way.z * along },
        });
      }
    }
  }

  /** Soil driven straight up out of the crater, falling back over seconds. */
  private fountain(p: Point, count: number, size: number) {
    for (let i = 0; i < count; i++) {
      const a = this.rand() * tau,
        out = this.rand() * 3.4 * size;
      this.clods.toss({
        at: { x: p.x + this.spread(0.5), y: p.y + 0.1, z: p.z + this.spread(0.5) },
        velocity: {
          x: Math.cos(a) * out,
          y: (9 + this.rand() * 11) * Math.sqrt(size),
          z: Math.sin(a) * out,
        },
        life: 3.4,
        size: (0.05 + this.rand() ** 2 * 0.2) * Math.sqrt(size),
        streak: 0.012,
        floor: p.y,
        seed: this.rand(),
        color: DIRT[i % DIRT.length]!,
      });
    }
  }

  private smokeColumn(p: Point, normal: THREE.Vector3, size: number, surface: HitSurface) {
    const concrete = surface === 'concrete';
    for (let i = 0; i < 12; i++) {
      const a = i * 2.4,
        out = (0.4 + this.rand() * 1.5) * size;
      this.haze.emit({
        ...{ x: p.x, y: p.y + 0.2, z: p.z, rise: 0.7 + this.rand() * 0.8, spread: 0.3 * size },
        ...{ life: 2.6 + this.rand() * 2.8, size: (0.85 + this.rand() * 0.5) * size },
        ...{ heat: i < 6 ? 0.56 : 0.16, opacity: 0.78, tone: concrete ? 0.75 : 0.12 },
        kick: {
          x: Math.cos(a) * out + normal.x * 1.6 * size,
          y: (0.8 + (i / 12) * 4.4) * size,
          z: Math.sin(a) * out + normal.z * 1.6 * size,
        },
      });
    }
    // The wave scours a low ring of dust out along the ground.
    for (let i = 0; i < 12; i++) {
      const a = ((i + this.rand() * 0.5) / 12) * tau,
        out = (3.4 + this.rand() * 2.6) * size;
      this.haze.emit({
        ...{ x: p.x, y: p.y + 0.25, z: p.z, rise: 0.24, spread: 0.4 },
        ...{ life: 1.7 + this.rand() * 1.4, size: 1.22 * size, heat: 0 },
        ...{ opacity: 0.48, tone: concrete ? 0.95 : 0.66 },
        kick: { x: Math.cos(a) * out, y: 0.25, z: Math.sin(a) * out },
      });
    }
  }

  private chips(
    p: Point,
    normal: THREE.Vector3,
    surface: HitSurface,
    count: number,
    speed: number,
    size: number,
  ) {
    const colors = THROWN[surface];
    const floor = Math.min(p.y, this.groundAt(p.x, p.z));
    for (let i = 0; i < count; i++) {
      const pace = speed * (0.35 + this.rand() * 0.75);
      this.clods.toss({
        at: p,
        velocity: {
          x: (normal.x + this.spread(0.75)) * pace,
          y: (normal.y * 0.6 + 0.25 + this.rand() * 0.6) * pace,
          z: (normal.z + this.spread(0.75)) * pace,
        },
        life: 2.4,
        size: size * (0.4 + this.rand() ** 2 * 1.5),
        floor,
        seed: this.rand(),
        color: colors[i % colors.length]!,
      });
    }
  }

  private shower(p: Point, normal: THREE.Vector3, count: number, speed: number, life: number) {
    for (let i = 0; i < count; i++) {
      const pace = speed * (0.3 + this.rand());
      this.sparks.toss({
        at: p,
        velocity: {
          x: (normal.x * 0.7 + this.spread(0.9)) * pace,
          y: (normal.y * 0.5 + this.rand() * 0.9) * pace,
          z: (normal.z * 0.7 + this.spread(0.9)) * pace,
        },
        life: life * (0.5 + this.rand() * 0.8),
        size: life >= 1 ? 0.026 + this.rand() * 0.035 : 0.028,
        streak: life >= 1 ? 0.015 + this.rand() * 0.033 : 0.03,
        floor: -1000,
        seed: this.rand(),
        color: i % 3 ? SPARK : EMBER,
      });
    }
  }

  private light(lamp: THREE.PointLight, at: THREE.Vector3, power: number) {
    if (lamp.intensity > power * 1.4) return;
    lamp.position.copy(at);
    lamp.intensity = power;
  }

  /** Two directions across the line of fire. */
  private frame(dir: THREE.Vector3) {
    this.side.crossVectors(dir, UP);
    if (this.side.lengthSq() < 1e-4) this.side.set(1, 0, 0);
    this.side.normalize();
    this.lift.crossVectors(this.side, dir);
  }

  /** A throw along `dir`, scattered sideways. Uses the last `frame`. */
  private cone(dir: THREE.Vector3, reach: number, width: number): THREE.Vector3Like {
    const a = this.rand() * tau,
      w = this.rand() * width;
    const u = Math.cos(a) * w,
      v = Math.sin(a) * w;
    return {
      x: dir.x * reach + this.side.x * u + this.lift.x * v,
      y: dir.y * reach + this.side.y * u + this.lift.y * v,
      z: dir.z * reach + this.side.z * u + this.lift.z * v,
    };
  }

  update(dt: number) {
    this.smoke.advance(dt);
    this.shine.advance(dt);
    this.haze.advance(dt);
    this.clods.advance(dt);
    this.sparks.advance(dt);
    this.shocks.advance(dt);
    this.flash.intensity *= Math.exp(-25 * dt);
    this.fire.intensity *= Math.exp(-6.8 * dt);
  }

  reset() {
    for (const part of [this.smoke, this.shine, this.haze, this.clods, this.sparks]) part.reset();
    this.shocks.reset();
    this.scorch.reset();
    this.fire.intensity = this.flash.intensity = 0;
  }

  dispose() {
    this.reset();
    for (const part of [this.smoke, this.shine, this.haze, this.clods, this.sparks]) part.dispose();
    this.shocks.dispose();
    this.scorch.dispose();
    this.flash.removeFromParent();
    this.fire.removeFromParent();
    this.flash.dispose();
    this.fire.dispose();
  }
}
