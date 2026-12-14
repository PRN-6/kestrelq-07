import * as THREE from 'three';

const GRID = 6;
const SPOTS = (GRID + 1) ** 2;

const VERTEX = /* glsl */ `
  attribute vec3 aMark; // across, along, seed
  varying vec3 vMark;
  #include <fog_pars_vertex>
  void main() {
    vMark = aMark;
    vec4 mvPosition = viewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;

const FRAGMENT = /* glsl */ `
  varying vec3 vMark;
  #include <fog_pars_fragment>
  float hash(vec2 p) {
    vec3 h = fract(p.xyx * vec3(0.1031, 0.103, 0.0973));
    h += dot(h, h.yzx + 33.33);
    return fract((h.x + h.y) * h.z);
  }
  float noise(vec2 p) {
    vec2 b = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(b), hash(b + vec2(1.0, 0.0)), f.x),
      mix(hash(b + vec2(0.0, 1.0)), hash(b + 1.0), f.x), f.y);
  }
  void main() {
    float r = length(vMark.xy);
    if (r > 1.0) discard;
    // Rays of soot thrown outwards from a burnt middle.
    vec2 way = vMark.xy / max(r, 0.001);
    float rays = noise(way * 3.1 + vMark.z) * 0.6 + noise(way * 7.0 - vMark.z) * 0.4;
    float grit = noise(vMark.xy * 9.0 + vMark.z);
    float edge = r + (0.5 - rays) * 0.55 + (0.5 - grit) * 0.2;
    float alpha = (1.0 - smoothstep(0.28, 0.82, edge)) * 0.86;
    if (alpha < 0.01) discard;
    vec3 soil = mix(vec3(0.012, 0.011, 0.01), vec3(0.05, 0.041, 0.033),
      smoothstep(0.1, 0.6, r + grit * 0.2));
    gl_FragColor = vec4(soil, alpha);
    #include <fog_fragment>
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/**
 * Burnt ground that stays after a shell. Each mark is a small patch draped over
 * the terrain, so it follows slopes and crater rims. The oldest is reused first.
 */
export class ScorchMarks {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly position: THREE.BufferAttribute;
  private readonly mark: THREE.BufferAttribute;
  private next = 0;
  private used = 0;

  constructor(
    parent: THREE.Object3D,
    private readonly groundAt: (x: number, z: number) => number,
    private readonly capacity = 40,
  ) {
    const geometry = new THREE.BufferGeometry();
    this.position = new THREE.BufferAttribute(new Float32Array(capacity * SPOTS * 3), 3);
    this.mark = new THREE.BufferAttribute(new Float32Array(capacity * SPOTS * 3), 3);
    const index: number[] = [];
    for (let n = 0; n < capacity; n++)
      for (let j = 0; j < GRID; j++)
        for (let i = 0; i < GRID; i++) {
          const a = n * SPOTS + j * (GRID + 1) + i,
            b = a + GRID + 1;
          index.push(a, b, a + 1, a + 1, b, b + 1);
        }
    geometry.setIndex(index);
    geometry.setAttribute('position', this.position);
    geometry.setAttribute('aMark', this.mark);
    geometry.setDrawRange(0, 0);
    this.mesh = new THREE.Mesh(
      geometry,
      new THREE.ShaderMaterial({
        name: 'Scorched ground',
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        uniforms: THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
        fog: true,
        transparent: true,
        depthWrite: false,
        // Sits on the soil without flickering against it.
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -8,
      }),
    );
    this.mesh.name = 'Scorched ground';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.mesh.visible = false;
    parent.add(this.mesh);
  }

  get count(): number {
    return this.used;
  }

  /** Does nothing if the blast was too high over the ground to burn it. */
  burn(at: { readonly x: number; readonly y: number; readonly z: number }, radius: number): void {
    if (Math.abs(at.y - this.groundAt(at.x, at.z)) > radius * 0.6) return;
    const n = this.next;
    this.next = (n + 1) % this.capacity;
    this.used = Math.max(this.used, n + 1);
    const seed = Math.abs(at.x * 12.9 + at.z * 7.3) % 50;
    for (let j = 0, k = n * SPOTS; j <= GRID; j++)
      for (let i = 0; i <= GRID; i++, k++) {
        const u = (i / GRID) * 2 - 1,
          v = (j / GRID) * 2 - 1;
        const x = at.x + u * radius,
          z = at.z + v * radius;
        this.position.setXYZ(k, x, this.groundAt(x, z) + 0.035, z);
        this.mark.setXYZ(k, u, v, seed);
      }
    for (const data of [this.position, this.mark]) {
      data.addUpdateRange(n * SPOTS * 3, SPOTS * 3);
      data.needsUpdate = true;
    }
    this.mesh.geometry.setDrawRange(0, this.used * GRID * GRID * 6);
    this.mesh.visible = true;
  }

  reset(): void {
    this.next = this.used = 0;
    this.mesh.geometry.setDrawRange(0, 0);
    this.mesh.visible = false;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
