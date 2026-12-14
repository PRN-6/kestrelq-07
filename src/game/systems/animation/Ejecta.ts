import * as THREE from 'three';

const VERTEX = /* glsl */ `
  attribute vec4 aBirth;  // origin xyz, birth time
  attribute vec4 aMotion; // velocity xyz, lifetime
  attribute vec4 aLook;   // size, length along flight, floor height, seed
  attribute vec3 aTint;
  uniform float uClock;
  uniform float uDrag;
  varying vec2 vSt;
  varying vec3 vTint;
  varying float vLife;
  varying float vSeed;
  #include <fog_pars_vertex>
  void main() {
    float age = uClock - aBirth.w;
    float life = age / max(aMotion.w, 0.001);
    vec3 at = aBirth.xyz + aMotion.xyz * (1.0 - exp(-age * uDrag)) / uDrag;
    at.y -= 4.905 * age * age;
    if (life < 0.0 || life >= 1.0 || at.y < aLook.z - 0.25) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    vec3 speed = aMotion.xyz * exp(-age * uDrag);
    speed.y -= 9.81 * age;
    vec4 mvPosition = viewMatrix * vec4(at, 1.0);
    vec2 run = (viewMatrix * vec4(speed, 0.0)).xy;
    float pace = length(run);
    vec2 along = pace > 0.01 ? run / pace : vec2(0.0, 1.0);
    if (aLook.y < 0.001) {
      // Clods tumble, so their long side keeps turning.
      float angle = aLook.w * 6.28 + age * (4.0 + 9.0 * fract(aLook.w * 7.7));
      along = vec2(cos(angle), sin(angle));
    }
    vec2 extent = vec2(aLook.x, aLook.x + aLook.y * pace);
    // A negative seed marks a spent casing: a plain little cylinder.
    if (aLook.w < 0.0) extent.y = aLook.x * 3.2;
    vec2 corner = position.xy * 2.0;
    mvPosition.xy += vec2(along.y, -along.x) * corner.x * extent.x + along * corner.y * extent.y;
    vSt = corner;
    vTint = aTint;
    vLife = life;
    vSeed = aLook.w;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;

/** Earth, concrete and brass: solid little lumps with a lit upper side. */
const SOLID = /* glsl */ `
  varying vec2 vSt;
  varying vec3 vTint;
  varying float vLife;
  varying float vSeed;
  #include <fog_pars_fragment>
  void main() {
    float angle = atan(vSt.y, vSt.x);
    float edge = 0.76 + 0.13 * sin(angle * 2.0 + vSeed * 40.0) + 0.09 * sin(angle * 5.0 + vSeed * 90.0);
    bool casing = vSeed < 0.0;
    if (!casing && length(vSt) > edge) discard;
    float lit = casing ? 1.25 - 1.1 * abs(vSt.x - 0.25) : 0.62 + 0.5 * vSt.y;
    gl_FragColor = vec4(vTint * lit, 1.0);
    #include <fog_fragment>
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const HOT = /* glsl */ `
  varying vec2 vSt;
  varying vec3 vTint;
  varying float vLife;
  varying float vSeed;
  #include <fog_pars_fragment>
  void main() {
    float across = 1.0 - abs(vSt.x);
    float along = 1.0 - smoothstep(0.1, 1.0, abs(vSt.y));
    float glow = across * across * along * (1.0 - vLife * vLife);
    vec3 color = mix(vTint, vTint * vec3(1.0, 0.42, 0.14), vLife) * glow;
    gl_FragColor = vec4(color, glow);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface Fragment {
  readonly at: Vec3;
  readonly velocity: Vec3;
  readonly life: number;
  readonly size: number;
  /** Stretches a piece along its flight, in metres per m/s of speed. */
  readonly streak?: number;
  /** Height at which the piece reaches the ground and disappears. */
  readonly floor: number;
  /** 0 to 1 gives every lump its own outline; below 0 draws a spent casing. */
  readonly seed: number;
  readonly color: THREE.Color;
}

/**
 * Anything small that flies and falls: earth out of a crater, sparks, spent
 * casings. The GPU follows each piece along its arc, so one piece costs a few
 * numbers when it is thrown and nothing afterwards.
 */
export class Ejecta {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly attributes: THREE.InstancedBufferAttribute[];
  private readonly clock = { value: 0 };
  private next = 0;
  private until = 0;

  constructor(
    parent: THREE.Object3D,
    hot: boolean,
    private readonly capacity: number,
  ) {
    const quad = new THREE.PlaneGeometry();
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setIndex(quad.index);
    geometry.setAttribute('position', quad.getAttribute('position'));
    geometry.instanceCount = 0;
    this.attributes = (
      [
        ['aBirth', 4],
        ['aMotion', 4],
        ['aLook', 4],
        ['aTint', 3],
      ] as const
    ).map(([name, size]) => {
      const data = new THREE.InstancedBufferAttribute(new Float32Array(capacity * size), size);
      data.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute(name, data);
      return data;
    });
    const name = hot ? 'Sparks' : 'Thrown earth';
    this.mesh = new THREE.Mesh(
      geometry,
      new THREE.ShaderMaterial({
        name,
        vertexShader: VERTEX,
        fragmentShader: hot ? HOT : SOLID,
        uniforms: {
          ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
          uClock: this.clock,
          uDrag: { value: hot ? 1.6 : 0.55 },
        },
        fog: true,
        transparent: hot,
        depthWrite: !hot,
        blending: hot ? THREE.AdditiveBlending : THREE.NormalBlending,
      }),
    );
    this.mesh.name = name;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = hot ? 8 : 0;
    this.mesh.visible = false;
    parent.add(this.mesh);
  }

  toss({ at, velocity, life, size, streak = 0, floor, seed, color }: Fragment): void {
    const i = this.next;
    this.next = (i + 1) % this.capacity;
    const now = this.clock.value;
    this.attributes[0]!.setXYZW(i, at.x, at.y, at.z, now);
    this.attributes[1]!.setXYZW(i, velocity.x, velocity.y, velocity.z, life);
    this.attributes[2]!.setXYZW(i, size, streak, floor, seed);
    this.attributes[3]!.setXYZ(i, color.r, color.g, color.b);
    for (const data of this.attributes) {
      data.addUpdateRange(i * data.itemSize, data.itemSize);
      data.needsUpdate = true;
    }
    this.mesh.geometry.instanceCount = Math.max(i + 1, this.mesh.geometry.instanceCount);
    this.until = Math.max(this.until, now + life);
    this.mesh.visible = true;
  }

  advance(dt: number): void {
    if (!this.mesh.visible) return;
    this.clock.value += dt;
    if (this.clock.value >= this.until) this.reset();
  }

  reset(): void {
    this.next = this.until = this.clock.value = this.mesh.geometry.instanceCount = 0;
    this.mesh.visible = false;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
