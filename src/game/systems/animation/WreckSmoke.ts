import * as THREE from 'three';
import { fieldMap } from '@/game/world/terrain/Valley';

const VERTEX = /* glsl */ `
  attribute vec4 aBirth;  // origin xyz, birth time
  attribute vec4 aMotion; // velocity xyz, lifetime
  attribute vec4 aLook;   // size, angle, heat, opacity
  attribute vec4 aKick;   // sudden shove in metres, tone (0 soot, 1 pale dust)
  uniform float uClock;
  uniform vec3 uWind;
  varying vec2 vSt;
  varying vec4 vInfo; // life 0…1, seed, heat, opacity
  varying float vAbove;
  varying float vAge;
  varying float vTone;
  #include <fog_pars_vertex>
  void main() {
    float age = uClock - aBirth.w;
    float life = age / max(aMotion.w, 0.001);
    if (aMotion.w <= 0.0 || life < 0.0 || life >= 1.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    // Hot gas leaves fast, slows down, then the valley wind takes it.
    float travel = (1.0 - exp(-age * 0.2)) / 0.2;
    vec3 centre = aBirth.xyz + aMotion.xyz * travel + uWind * age * age * 0.032;
    centre += aKick.xyz * (1.0 - exp(-age * 5.2));
    bool plume = aKick.w < 0.0;
    vTone = plume ? -aKick.w - 1.0 : aKick.w;
    centre.x += sin(age * 0.9 + aLook.y * 3.0) * 0.13 * age * 0.4;
    vec4 mvPosition = viewMatrix * vec4(centre, 1.0);
    float size = aLook.x * (0.36 + 1.25 * sqrt(life) + life * 1.7);
    float angle = aLook.y + age * (fract(aLook.y * 1.7) - 0.5) * 0.5;
    mat2 turn = mat2(cos(angle), sin(angle), -sin(angle), cos(angle));
    vAge = age;
    // The sign of heat marks expanding fireballs. Flames stand upright.
    bool flame = aLook.z > 0.9;
    bool fireball = aLook.z < 0.0;
    vSt = flame ? position.xy * 2.0 : turn * (position.xy * 2.0);
    vInfo = vec4(life, aLook.y * 7.13, aLook.z, aLook.w);
    if (flame) size = aLook.x * (0.75 + 0.5 * life);
    if (fireball) size = aLook.x * (0.24 + 0.87 * (1.0 - exp(-life * 7.0)) + 0.3 * life);
    vec2 offset = position.xy * 2.0 * size * (flame ? vec2(0.72, 1.35) : vec2(1.0));
    if (plume) {
      // Stretch along the projected throw. Wind breaks up the streak as it slows.
      vec2 path = (mat3(viewMatrix) * aKick.xyz).xy;
      vec2 axis = path / max(0.001, length(path));
      float elongation = (1.0 - exp(-age * 7.0)) * (1.0 - smoothstep(0.12, 0.72, life));
      offset += path * dot(axis, position.xy) * elongation * 0.46;
    }
    mvPosition.xy += offset;
    // World height of this corner over the fire, for a soft meeting with the ground.
    vAbove = centre.y + offset.y * viewMatrix[1][1] - aBirth.y;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;

const FRAGMENT = /* glsl */ `
  uniform sampler2D uField;
  uniform vec3 uSunView;
  uniform vec3 uSunColor;
  varying vec2 vSt;
  varying vec4 vInfo;
  varying float vAbove;
  varying float vAge;
  varying float vTone;
  #include <common>
  #include <fog_pars_fragment>
  void main() {
    float r = length(vSt);
    if (r > 1.0) discard;
    float life = vInfo.x;
    if (vInfo.z < 0.0) {
      // Advect fine detail around slower billows. The hotter pockets stay
      // luminous after the outer skin has cooled into dark, curling soot.
      vec2 q = vSt * 0.19 + vec2(vInfo.y, -vInfo.y - life * 0.14);
      vec2 warp = texture2D(uField, q).rg - 0.5;
      vec2 cell = q + warp * vec2(0.16, 0.008);
      float coarse = texture2D(uField, cell * 2.4 + life * 0.05).r;
      float grain = texture2D(uField, cell * 1.43 - life * 0.025).g;
      float turbulence = warp.x * 0.62 + (coarse - 0.5) * 0.87 + (grain - 0.5) * 0.28;
      float body = 1.0 - r + turbulence;
      float alpha = smoothstep(0.02, 0.34, body) * (1.0 - smoothstep(0.76, 1.0, r));
      alpha *= vInfo.w * smoothstep(0.0, 0.048, life) * (1.0 - smoothstep(0.53, 1.0, life));
      alpha *= smoothstep(-0.16, 0.48, vAbove + turbulence * 0.42);
      if (alpha < 0.004) discard;
      float heat = saturate(-vInfo.z + 0.38 * body + turbulence * 1.1 - life * 1.43 - r * 0.27);
      vec3 soot = mix(vec3(0.023, 0.016, 0.013), vec3(0.12, 0.083, 0.06), coarse);
      vec3 fire = vec3(3.7, 1.28, 0.27) * vec3(heat * heat, pow(heat, 4.5), pow(heat, 8.0));
      gl_FragColor = vec4(soot + fire, alpha);
      #include <fog_fragment>
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      gl_FragColor.rgb *= alpha;
      return;
    }
    vec2 uv = vSt * 0.21 + vec2(vInfo.y, vInfo.y * 0.37 - life * 0.18);
    float big = texture2D(uField, uv).r;
    float small = texture2D(uField, uv * 3.1 + 0.3).r;
    float cloud = big * 0.66 + small * 0.34;
    // The puff erodes from the rim inward as it ages.
    float body = 1.0 - r * 0.86 + (cloud - 0.5) * 1.75;
    float density = smoothstep(0.2 + life * 0.24, 0.74 + life * 0.22, body);
    density *= 1.0 - smoothstep(0.82, 1.0, r);
    float alpha = density * vInfo.w * smoothstep(0.0, 0.07, life) * pow(1.0 - life, 0.85);
    alpha *= smoothstep(-0.75, 0.35, vAbove);
    if (alpha < 0.004 && vInfo.z < 0.01) discard;

    // Treat each puff as a lumpy ball so the sun models its edge.
    vec2 e = vec2(0.035, 0.0);
    vec2 slope = vec2(
      texture2D(uField, uv + e.xy).r - big,
      texture2D(uField, uv + e.yx).r - big) * 7.0;
    vec3 n = normalize(vec3(vSt * 0.9 - slope, sqrt(max(0.05, 1.0 - r * r))));
    float lit = saturate(dot(n, uSunView) * 0.55 + 0.45);
    // Sunlight bleeding through thin smoke when it stands between sun and eye.
    float through = pow(saturate(-uSunView.z), 3.0) * (1.0 - density) * 0.6;
    vec3 soot = mix(vec3(0.021, 0.019, 0.018), vec3(0.15, 0.135, 0.122), smoothstep(0.0, 0.85, life));
    soot = mix(soot, vec3(0.41, 0.37, 0.32), vTone);
    vec3 color = soot * (0.5 + 0.62 * small) + (uSunColor * (lit * lit * 0.24 + through)) * (soot + 0.035);
    // Sky light on drifting dust follows the horizon. Flames keep their own radiance.
    #ifdef USE_FOG
      color *= clamp(fogColor * vec3(1.86,1.52,1.38),vec3(.09),vec3(1.));
    #endif

    vec3 glow = vec3(0.0);
    if (vInfo.z > 0.9) {
      // Tongues: noise streams upward through a tapering mask.
      vec2 f = vec2(vSt.x * 0.17, vSt.y * 0.1 - vAge * 0.42) + vInfo.y;
      float tongue = texture2D(uField, f).r * 0.6 + texture2D(uField, f * 2.7).r * 0.4;
      float taper = 1.0 - length(vec2(vSt.x * (1.15 + max(0.0, vSt.y) * 1.5), vSt.y * 0.92));
      float heat = smoothstep(0.1, 0.75, taper + (tongue - 0.5) * 2.1 - life * 0.25);
      heat *= smoothstep(0.0, 0.12, life) * (1.0 - smoothstep(0.45, 1.0, life));
      glow = mix(vec3(0.9, 0.09, 0.008), vec3(4.6, 1.75, 0.36), heat * heat) * heat;
      alpha *= 0.4;
    } else {
      // Smoke is lit from below by the fire for its first moments only.
      float lick = smoothstep(0.4, 0.75, cloud + (1.0 - r) * 0.3);
      glow = vec3(0.95, 0.17, 0.018) * lick * vInfo.z * exp(-vAge * 2.9) * density;
    }

    gl_FragColor = vec4(color, alpha);
    #include <fog_fragment>
    gl_FragColor.rgb = gl_FragColor.rgb * alpha + glow * (1.0 - smoothstep(0.7, 1.0, r));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

interface Puff {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly rise: number;
  readonly spread: number;
  readonly life: number;
  readonly size: number;
  /** Above 0.9 the puff is drawn as a flame, below it is glowing smoke. */
  readonly heat: number;
  /** Expanding, cooling gas in the same draw as the smoke left behind. */
  readonly fireball?: boolean;
  /** Stretch a debris trail in the direction of the kick. */
  readonly plume?: boolean;
  readonly opacity: number;
  /** Metres the blast throws this puff before drag stops it. */
  readonly kick?: THREE.Vector3Like;
  /** 0 is oily soot, 1 is pale dust or propellant smoke. */
  readonly tone?: number;
  /** Seconds before the puff appears. */
  readonly delay?: number;
}

/**
 * World-anchored smoke and fire for damaged machines and wrecks. Every puff is
 * one instance in a ring buffer; the GPU does the motion, so a puff costs one
 * small buffer write when it is born and nothing afterwards.
 */
export class WreckSmoke {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly birth: THREE.InstancedBufferAttribute;
  private readonly motion: THREE.InstancedBufferAttribute;
  private readonly look: THREE.InstancedBufferAttribute;
  private readonly kick: THREE.InstancedBufferAttribute;
  private readonly field = fieldMap();
  private readonly capacity: number;
  private next = 0;
  private clock = 0;
  private until = 0;
  private seed = 4171;

  constructor(parent: THREE.Object3D, sunDirection: THREE.Vector3, capacity = 720) {
    this.capacity = capacity;
    const quad = new THREE.PlaneGeometry();
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setIndex(quad.index);
    geometry.setAttribute('position', quad.getAttribute('position'));
    geometry.instanceCount = 0;
    const attribute = (name: string) => {
      const data = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
      data.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute(name, data);
      return data;
    };
    this.birth = attribute('aBirth');
    this.motion = attribute('aMotion');
    this.look = attribute('aLook');
    this.kick = attribute('aKick');

    const sun = sunDirection.clone().normalize();
    const sunView = new THREE.Vector3();
    const material = new THREE.ShaderMaterial({
      name: 'Wreck smoke and fire',
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: {
        ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
        uClock: { value: 0 },
        uWind: { value: new THREE.Vector3(1, 0.05, 0.28) },
        uField: { value: this.field },
        uSunView: { value: sunView },
        uSunColor: { value: new THREE.Color('#ffd7a3').multiplyScalar(3) },
      },
      fog: true,
      transparent: true,
      depthWrite: false,
      // Premultiplied: one pass carries both dark smoke and bright flame.
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.name = 'Wreck smoke and fire';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this.mesh.visible = false;
    this.mesh.onBeforeRender = (_renderer, _scene, camera) => {
      sunView.copy(sun).transformDirection(camera.matrixWorldInverse);
    };
    parent.add(this.mesh);
  }

  get livePuffs(): number {
    let live = 0;
    for (let i = 0; i < this.mesh.geometry.instanceCount; i++)
      if (this.clock - this.birth.getW(i) < this.motion.getW(i)) live++;
    return live;
  }

  emit(puff: Puff): void {
    const i = this.next;
    this.next = (i + 1) % this.capacity;
    const a = this.rand() * Math.PI * 2,
      d = Math.sqrt(this.rand()) * puff.spread;
    this.birth.setXYZW(
      i,
      puff.x + Math.cos(a) * d,
      puff.y,
      puff.z + Math.sin(a) * d,
      this.clock + (puff.delay ?? 0),
    );
    const { x = 0, y = 0, z = 0 } = puff.kick ?? {};
    const tone = puff.tone ?? 0;
    this.kick.setXYZW(i, x, y, z, puff.plume ? -1 - tone : tone);
    const life = puff.life * (0.8 + this.rand() * 0.4);
    this.motion.setXYZW(
      i,
      Math.cos(a) * puff.spread * 0.35,
      puff.rise * (0.8 + this.rand() * 0.45),
      Math.sin(a) * puff.spread * 0.35,
      life,
    );
    this.look.setXYZW(
      i,
      puff.size * (0.75 + this.rand() * 0.5),
      this.rand() * Math.PI * 2,
      puff.fireball ? -puff.heat : puff.heat,
      puff.opacity,
    );
    for (const data of [this.birth, this.motion, this.look, this.kick]) {
      data.addUpdateRange(i * 4, 4);
      data.needsUpdate = true;
    }
    this.mesh.geometry.instanceCount = Math.max(i + 1, this.mesh.geometry.instanceCount);
    this.until = Math.max(this.until, this.clock + (puff.delay ?? 0) + life);
    this.mesh.visible = true;
  }

  /** Fireball and first black cloud when a reactor lets go. */
  burst(at: THREE.Vector3, scale: number): void {
    for (let i = 0; i < 26; i++) {
      const hot = i < 12;
      this.emit({
        x: at.x,
        y: at.y + this.rand() * 0.5 * scale,
        z: at.z,
        rise: (hot ? 1.2 : 2.4) * scale + this.rand() * 2.4,
        spread: (hot ? 1.05 : 1.5) * scale,
        life: hot ? 1.5 + this.rand() : 4.5 + this.rand() * 2.5,
        size: (hot ? 0.95 : 1.15) * scale,
        heat: hot ? (i % 3 ? 0.88 : 1) : 0.5,
        opacity: hot ? 0.75 : 0.85,
      });
    }
  }

  advance(dt: number): void {
    if (!this.mesh.visible) return;
    this.clock += dt;
    this.mesh.material.uniforms.uClock!.value = this.clock;
    if (this.clock > this.until) this.reset();
  }

  reset(): void {
    this.next = 0;
    this.clock = 0;
    this.until = 0;
    this.mesh.material.uniforms.uClock!.value = 0;
    this.mesh.geometry.instanceCount = 0;
    this.mesh.visible = false;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.field.dispose();
  }

  private rand(): number {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }
}
