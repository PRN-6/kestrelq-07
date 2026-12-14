import * as THREE from 'three';

interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

const COMMON_VERTEX = /* glsl */ `
  attribute vec4 aCentre; // origin xyz, birth time
  attribute vec4 aForm;   // radius, life, strength, seed
  attribute vec3 aAxis;
  uniform float uClock;
  varying float vLife;
  varying float vStrength;
  varying float vSeed;
  bool gone() {
    float life = (uClock - aCentre.w) / max(aForm.y, 0.001);
    vLife = life;
    vStrength = aForm.z;
    vSeed = aForm.w;
    return life < 0.0 || life >= 1.0;
  }
  // Fast at first, then nearly still: a wave losing its pressure.
  float spread() { return 1.0 - pow(1.0 - vLife, 2.6); }
`;

const DOME_VERTEX = /* glsl */ `
  ${COMMON_VERTEX}
  varying float vFacing;
  varying vec3 vSpot;
  void main() {
    if (gone()) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    vSpot = position;
    vec4 mv = viewMatrix * vec4(aCentre.xyz + position * aForm.x * spread(), 1.0);
    vFacing = abs(dot(normalize(mat3(viewMatrix) * position), normalize(-mv.xyz)));
    gl_Position = projectionMatrix * mv;
  }
`;

const RING_VERTEX = /* glsl */ `
  ${COMMON_VERTEX}
  varying vec2 vDisc;
  void main() {
    if (gone()) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    vDisc = position.xy;
    vec3 side = normalize(cross(aAxis, abs(aAxis.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
    vec3 lift = cross(side, aAxis);
    float radius = aForm.x * (0.28 + 0.72 * spread());
    vec3 at = aCentre.xyz + (side * position.x + lift * position.y) * radius;
    gl_Position = projectionMatrix * viewMatrix * vec4(at, 1.0);
  }
`;

const NOISE = /* glsl */ `
  float hash(vec2 p) {
    vec3 h = fract(p.xyx * vec3(0.1031, 0.103, 0.0973));
    h += dot(h, h.yzx + 33.33);
    return fract((h.x + h.y) * h.z);
  }
  float cloud(vec2 p) {
    vec2 b = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(b), hash(b + vec2(1.0, 0.0)), f.x),
      mix(hash(b + vec2(0.0, 1.0)), hash(b + 1.0), f.x), f.y);
  }
`;

/** Air squeezed until its moisture shows, so the wave is brightest at its rim. */
const DOME_FRAGMENT = /* glsl */ `
  varying float vLife;
  varying float vStrength;
  varying float vSeed;
  varying float vFacing;
  varying vec3 vSpot;
  ${NOISE}
  void main() {
    // The silhouette itself is feathered: a hard edge would look like glass.
    float rim = pow(1.0 - vFacing, 2.6) * smoothstep(0.0, 0.34, vFacing);
    float puffs = cloud(vSpot.xz * 4.0 + vSpot.y * 2.6 + vSeed) * 0.65
      + cloud(vSpot.zy * 11.0 + vSpot.x * 7.0 - vSeed) * 0.35;
    float torn = smoothstep(0.26, 0.8, puffs);
    float alpha = (rim * 1.15 + 0.012) * torn * vStrength * pow(1.0 - vLife, 1.7);
    gl_FragColor = vec4(vec3(0.86, 0.91, 0.97) * alpha, alpha * 0.45);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const RING_FRAGMENT = /* glsl */ `
  varying float vLife;
  varying float vStrength;
  varying float vSeed;
  varying vec2 vDisc;
  ${NOISE}
  void main() {
    float r = length(vDisc);
    float angle = atan(vDisc.y, vDisc.x);
    float torn = cloud(vec2(angle * 3.2 + vSeed, r * 5.0 - vLife * 3.0));
    float band = smoothstep(0.5, 0.86, r) * (1.0 - smoothstep(0.88, 1.0, r));
    float alpha = band * (0.35 + 0.75 * torn) * vStrength * pow(1.0 - vLife, 1.3);
    if (alpha < 0.003) discard;
    gl_FragColor = vec4(vec3(0.9, 0.93, 0.97) * alpha, alpha * 0.7);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/** One wave the screen can bend around. */
export interface ShockLens {
  readonly at: THREE.Vector3;
  /** Final radius in metres. */
  radius: number;
  strength: number;
  life: number;
  born: number;
}

class Waves {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly centre: THREE.InstancedBufferAttribute;
  private readonly form: THREE.InstancedBufferAttribute;
  private readonly axis: THREE.InstancedBufferAttribute;
  private next = 0;
  private until = 0;

  constructor(
    name: string,
    shape: THREE.BufferGeometry,
    private readonly capacity: number,
    vertexShader: string,
    fragmentShader: string,
    private readonly clock: { value: number },
  ) {
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setIndex(shape.index);
    geometry.setAttribute('position', shape.getAttribute('position'));
    geometry.instanceCount = 0;
    const attribute = (key: string, size: number) => {
      const data = new THREE.InstancedBufferAttribute(new Float32Array(capacity * size), size);
      data.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute(key, data);
      return data;
    };
    this.centre = attribute('aCentre', 4);
    this.form = attribute('aForm', 4);
    this.axis = attribute('aAxis', 3);
    this.mesh = new THREE.Mesh(
      geometry,
      new THREE.ShaderMaterial({
        name,
        vertexShader,
        fragmentShader,
        uniforms: { uClock: clock },
        side: THREE.DoubleSide,
        transparent: true,
        depthWrite: false,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
      }),
    );
    this.mesh.name = name;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 9;
    this.mesh.visible = false;
  }

  emit(at: Vec3, axis: Vec3, radius: number, life: number, strength: number, seed: number): void {
    const i = this.next;
    this.next = (i + 1) % this.capacity;
    this.centre.setXYZW(i, at.x, at.y, at.z, this.clock.value);
    this.form.setXYZW(i, radius, life, strength, seed);
    this.axis.setXYZ(i, axis.x, axis.y, axis.z);
    for (const data of [this.centre, this.form, this.axis]) data.needsUpdate = true;
    this.mesh.geometry.instanceCount = Math.max(i + 1, this.mesh.geometry.instanceCount);
    this.until = Math.max(this.until, this.clock.value + life);
    this.mesh.visible = true;
  }

  settle(): void {
    if (this.mesh.visible && this.clock.value >= this.until) this.reset();
  }

  reset(): void {
    this.next = this.until = this.mesh.geometry.instanceCount = 0;
    this.mesh.visible = false;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

/** The strongest waves also bend the picture. More than this many cannot be told apart. */
export const MAX_LENSES = 4;
const UP: Vec3 = { x: 0, y: 1, z: 0 };

/**
 * The visible side of a sonic boom: domes of squeezed air around a blast, and
 * the vapour rings a shell punches while it breaks the sound barrier.
 */
export class ShockFronts {
  readonly lenses: ShockLens[] = Array.from({ length: MAX_LENSES }, () => ({
    at: new THREE.Vector3(),
    radius: 0,
    strength: 0,
    life: 1,
    born: -10,
  }));
  private readonly clock = { value: 0 };
  private readonly domes: Waves;
  private readonly rings: Waves;
  private nextLens = 0;
  private seed = 0;

  constructor(parent: THREE.Object3D) {
    const sphere = new THREE.IcosahedronGeometry(1, 5);
    const disc = new THREE.RingGeometry(0.5, 1, 36, 1);
    this.domes = new Waves('Shock domes', sphere, 14, DOME_VERTEX, DOME_FRAGMENT, this.clock);
    this.rings = new Waves('Vapour rings', disc, 48, RING_VERTEX, RING_FRAGMENT, this.clock);
    parent.add(this.domes.mesh, this.rings.mesh);
  }

  /** Expands to `radius` metres within `life` seconds. `bend` also refracts the screen. */
  dome(at: Vec3, radius: number, life: number, strength: number, bend = 0): void {
    this.domes.emit(at, UP, radius, life, strength, (this.seed += 3.7));
    if (bend <= 0) return;
    const lens = this.lenses[this.nextLens]!;
    this.nextLens = (this.nextLens + 1) % MAX_LENSES;
    lens.at.set(at.x, at.y, at.z);
    lens.radius = radius * 1.25;
    lens.strength = bend;
    lens.life = life * 1.5;
    lens.born = this.clock.value;
  }

  /** A hoop of vapour standing across the line of flight. */
  ring(at: Vec3, axis: Vec3, radius: number, life: number, strength: number): void {
    this.rings.emit(at, axis, radius, life, strength, (this.seed += 5.3));
  }

  /** How far a lens has run, 0 at birth and 1 when it is gone. */
  progress(lens: ShockLens): number {
    return (this.clock.value - lens.born) / lens.life;
  }

  advance(dt: number): void {
    this.clock.value += dt;
    this.domes.settle();
    this.rings.settle();
  }

  reset(): void {
    this.clock.value = 0;
    this.domes.reset();
    this.rings.reset();
    for (const lens of this.lenses) lens.born = -10;
  }

  dispose(): void {
    this.domes.dispose();
    this.rings.dispose();
  }
}
