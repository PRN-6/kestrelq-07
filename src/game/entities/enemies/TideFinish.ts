import * as THREE from 'three';
import { fieldMap } from '@/game/world/terrain/Valley';

/** Values the armour shader reads. One set per machine, shared by all its parts. */
export interface TideFinishUniforms {
  readonly uThermal: { value: boolean };
  /** Reactor output: 1 idle, 0 dead. */
  readonly uPower: { value: number };
  readonly uAlert: { value: number };
  /** Soot coverage from battle damage, 0…1. */
  readonly uChar: { value: number };
  /** Heat left in the scorched plates, 0…1. */
  readonly uEmber: { value: number };
  /** Short white-hot flash when a shell lands. */
  readonly uFlash: { value: number };
  readonly uTime: { value: number };
  /** World height of the ground underneath; mud fades out above it. */
  readonly uGround: { value: number };
  readonly uField: { value: THREE.Texture };
  /** 1 for hard-level elite units, 0 for standard units. */
  readonly uElite: { value: number };
}

const VERTEX_HEAD = /* glsl */ `
attribute vec4 _mask;
varying vec4 vMask;
varying vec3 vPartPos;
varying vec3 vPartNormal;
varying float vWorldY;
`;

const VERTEX_BODY = /* glsl */ `
#include <begin_vertex>
vMask = _mask;
vPartPos = position;
vPartNormal = normal;
vWorldY = (modelMatrix * vec4(position, 1.0)).y;
`;

const FRAGMENT_HEAD = /* glsl */ `
uniform bool uThermal;
uniform sampler2D uField;
uniform float uAlert, uPower, uChar, uEmber, uFlash, uTime, uGround, uElite;
varying vec4 vMask;
varying vec3 vPartPos;
varying vec3 vPartNormal;
varying float vWorldY;
vec3 triField(float scale) {
  vec3 w = pow(abs(normalize(vPartNormal)), vec3(4.0));
  w /= w.x + w.y + w.z;
  vec3 p = vPartPos * scale;
  return texture2D(uField, p.zy + 0.37).rgb * w.x
    + texture2D(uField, p.xz).rgb * w.y
    + texture2D(uField, p.xy + 0.71).rgb * w.z;
}
// Long hairline scuffs running front to back, the way brush drags over plates.
float scuffs(vec3 p) {
  float a = texture2D(uField, vec2(p.x * 1.1 + p.y * 1.4, p.z * 0.07)).r;
  float b = texture2D(uField, vec2(p.x * 0.6 - p.y * 1.1, p.z * 0.16 + 0.4)).r;
  float breaks = texture2D(uField, p.xz * 0.43 + p.y * 0.31).r;
  vec2 line = 1.0 - smoothstep(0.004, 0.015, abs(vec2(a - 0.5, b - 0.46)));
  return max(line.x, line.y * 0.7) * smoothstep(0.46, 0.6, breaks);
}
`;

const ARMOUR_COLOR = /* glsl */ `
#include <color_fragment>
// Multisampling can read just outside a small triangle, so keep the baked data in range.
vec4 wear = clamp(vMask, 0.0, 1.0);
diffuseColor.rgb = clamp(diffuseColor.rgb, 0.0, 1.0);
vec3 broad = triField(0.21);
vec3 fine = triField(1.35);
float ao = wear.x;
float bare = 0.0;
// Bone plates and paint carry soft tonal drift; nothing on a battlefield is one colour.
diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.42, 0.37, 0.39) + vec3(0.014, 0.01, 0.012), uElite);
diffuseColor.rgb *= 0.8 + 0.4 * smoothstep(0.25, 0.75, broad.r * 0.7 + fine.r * 0.3);
diffuseColor.rgb *= 0.95 + 0.1 * fine.b;
float scuff = scuffs(vPartPos) * smoothstep(0.45, 0.9, ao);
// Paint gives way to metal on corners first, then along the scuffs.
bare = smoothstep(0.55, 0.8, wear.y * 0.86 + (fine.r - 0.5) * 1.1 + (broad.g - 0.5) * 0.25);
bare = max(bare, scuff * 0.55 * smoothstep(0.35, 0.65, broad.g));
bool ceramic = diffuseColor.r > diffuseColor.b * 1.25 && wear.w < 0.12;
vec3 under = ceramic ? diffuseColor.rgb * 1.22 + 0.03 : vec3(0.36, 0.38, 0.4);
diffuseColor.rgb = mix(diffuseColor.rgb, under, bare * (ceramic ? 0.5 : 0.85));
// Oil and soot settle in the recesses and weep downward.
float weep = texture2D(uField, vec2((vPartPos.x + vPartPos.z) * 1.7, vPartPos.y * 0.16)).r;
float grime = smoothstep(0.78, 0.3, ao + (fine.r - 0.5) * 0.4) * 0.72
  + smoothstep(0.5, 0.75, weep) * 0.26 * (1.0 - abs(normalize(vPartNormal).y));
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.036, 0.031, 0.026), clamp(grime, 0.0, 0.85));
// Valley mud on everything near the ground.
float height = vWorldY - uGround;
float mud = smoothstep(0.75, 0.0, height + (broad.r - 0.5) * 0.9 + (fine.g - 0.5) * 0.3);
mud = max(mud * 0.8, smoothstep(0.16, 0.0, height) * 0.9);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.105, 0.076, 0.05) * (0.7 + 0.6 * fine.r), mud);
// Battle damage: soot grows out of the noise until only patches of paint are left.
float burn = broad.r * 0.62 + fine.r * 0.3 + broad.g * 0.16 - (1.0 - ao) * 0.12;
float soot = uChar <= 0.0 ? 0.0 : smoothstep(0.62, 0.36, burn + 0.28 - uChar * 0.46);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.014, 0.0125, 0.0115) + 0.02 * fine.b, soot * 0.93);
`;

const ARMOUR_EMISSIVE = /* glsl */ `
#include <emissivemap_fragment>
// Embers crawl along the burnt edges, then cool.
float crawl = texture2D(uField, vPartPos.xz * 0.9 + vec2(uTime * 0.013, vPartPos.y * 0.6)).r;
float seam = 1.0 - smoothstep(0.0, 0.022, abs(burn + crawl * 0.3 - 0.64));
float hearth = smoothstep(0.52, 0.72, broad.g * 0.6 + (1.0 - ao) * 0.55 + crawl * 0.12);
totalEmissiveRadiance += vec3(2.6, 0.5, 0.05) * (seam + 0.16 * hearth) * hearth * soot * uEmber;
totalEmissiveRadiance += vec3(1.9, 0.95, 0.4) * uFlash * (0.07 + wear.y * 0.5);
`;

/** Baked occlusion belongs to ambient light only, plus a touch in deep gaps. */
const ARMOUR_OCCLUSION = /* glsl */ `
#include <aomap_fragment>
float occ = pow(wear.x, 1.35);
reflectedLight.indirectDiffuse *= occ;
reflectedLight.indirectSpecular *= mix(occ * occ, 1.0, 0.12);
reflectedLight.directDiffuse *= mix(0.55, 1.0, smoothstep(0.05, 0.45, wear.x));
reflectedLight.directSpecular *= smoothstep(0.08, 0.5, wear.x);
reflectedLight.directSpecular = min(reflectedLight.directSpecular, vec3(2.4));
`;

const ARMOUR_NORMAL = /* glsl */ `
#include <normal_fragment_maps>
// Cast-plate texture, faded with distance so it never shimmers.
float grain = fine.r * 0.007 + triField(3.1).r * 0.0025;
float near = 1.0 - smoothstep(5.0, 22.0, length(vViewPosition));
vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
float det = dot(sx, r1);
vec3 bent = abs(det) * normal - sign(det) * (dFdx(grain) * r1 + dFdy(grain) * r2) * near;
normal = length(bent) > 1e-9 ? normalize(bent) : normal;
`;

const CORE_EMISSIVE = /* glsl */ `
#include <emissivemap_fragment>
float swirl = texture2D(uField, vec2(vPartPos.x + vPartPos.z * 0.7, vPartPos.y * 0.6 - uTime * 0.16) * 0.8).r;
float facing = saturate(dot(normalize(normal), normalize(vViewPosition)));
vec3 idleCore = mix(vec3(0.0, 0.42, 0.40), vec3(0.72, 0.11, 0.06), uElite);
vec3 brightCore = mix(vec3(0.34, 1.0, 0.86), vec3(1.15, 0.34, 0.14), uElite);
vec3 plasma = mix(idleCore, brightCore, pow(facing, 2.2));
plasma = mix(plasma, vec3(1.55, 0.52 - 0.49*uAlert, 0.016) * (1.0 + uAlert), smoothstep(0.0,0.5,uAlert));
plasma *= 0.55 + 0.95 * smoothstep(0.32, 0.72, swirl);
totalEmissiveRadiance = plasma * uPower * 2.7 + vec3(1.6, 2.2, 2.0) * uFlash;
// A dead lantern keeps a dull ember at the bottom of the glass for a while.
totalEmissiveRadiance += vec3(1.1, 0.2, 0.02) * uEmber * (1.0 - min(1.0, uPower)) * smoothstep(0.5, 0.7, swirl);
`;

function withUniforms(
  material: THREE.MeshStandardMaterial,
  uniforms: TideFinishUniforms,
  key: string,
  fragment: (source: string) => string,
): THREE.MeshStandardMaterial {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader =
      VERTEX_HEAD + shader.vertexShader.replace('#include <begin_vertex>', VERTEX_BODY);
    // Reserve negative HDR alpha for heat so additive effects cannot look like hulls.
    // Use the normal depth test so terrain and structures still mask it.
    shader.fragmentShader =
      FRAGMENT_HEAD +
      fragment(shader.fragmentShader).replace(
        '#include <fog_fragment>',
        /* glsl */ `
      #include <fog_fragment>
      if (uThermal) {
        float incidence = abs(dot(normalize(normal), normalize(vViewPosition)));
        float heat = 0.28 + 0.32 * incidence + 0.16 * clamp(vMask.x, 0., 1.)
          + 0.14 * uAlert + 0.35 * uFlash;
        gl_FragColor.a = -${key === 'tide-core' ? '1.0' : 'min(heat, 0.95)'};
      }`,
      );
  };
  // Every machine shares two GPU programs; only the uniform values differ.
  material.customProgramCacheKey = () => key;
  return material;
}

/**
 * Surface finish for one machine: painted plate over steel, bone ceramic, mud,
 * battle soot and a reactor glow that can fail. Everything is driven by the
 * baked vertex data in the model, so no texture files are needed.
 */
export class TideFinish {
  readonly uniforms: TideFinishUniforms;
  readonly armour: THREE.MeshStandardMaterial;
  readonly core: THREE.MeshStandardMaterial;
  private readonly field = fieldMap();

  constructor(meshes: readonly THREE.Mesh[], elite = false) {
    this.field.anisotropy = 4;
    this.uniforms = {
      uThermal: { value: false },
      uPower: { value: 1 },
      uAlert: { value: 0 },
      uChar: { value: 0 },
      uEmber: { value: 0 },
      uFlash: { value: 0 },
      uTime: { value: 0 },
      uGround: { value: 0 },
      uField: { value: this.field },
      uElite: { value: elite ? 1 : 0 },
    };
    this.armour = withUniforms(
      new THREE.MeshStandardMaterial({ name: 'Tide_Armour', vertexColors: true }),
      this.uniforms,
      'tide-armour',
      (source) =>
        source
          .replace('#include <color_fragment>', ARMOUR_COLOR)
          .replace(
            '#include <roughnessmap_fragment>',
            /* glsl */ `
float roughnessFactor = mix(wear.z + (fine.r - 0.5) * 0.3, 0.34, bare * (ceramic ? 0.0 : 0.7));
roughnessFactor = mix(roughnessFactor, 0.92, max(mud, soot * 0.85));
roughnessFactor = clamp(roughnessFactor + grime * 0.14, 0.16, 1.0);
// Small bevels merge into one broad highlight far away instead of sparkling.
roughnessFactor = max(roughnessFactor, 0.62 * smoothstep(8.0, 45.0, length(vViewPosition)));
`,
          )
          .replace(
            '#include <metalnessmap_fragment>',
            /* glsl */ `
float metalnessFactor = mix(wear.w, ceramic ? wear.w : 0.9, bare * 0.85);
metalnessFactor *= (1.0 - mud) * (1.0 - soot * 0.8);
`,
          )
          .replace('#include <normal_fragment_maps>', ARMOUR_NORMAL)
          .replace('#include <emissivemap_fragment>', ARMOUR_EMISSIVE)
          .replace('#include <aomap_fragment>', ARMOUR_OCCLUSION),
    );
    this.core = withUniforms(
      new THREE.MeshStandardMaterial({
        name: 'Tide_Core',
        color: '#0a1716',
        roughness: 0.18,
        metalness: 0,
      }),
      this.uniforms,
      'tide-core',
      (source) => source.replace('#include <emissivemap_fragment>', CORE_EMISSIVE),
    );
    for (const mesh of meshes) {
      const source = mesh.material as THREE.Material;
      mesh.material = /Lantern/.test(source.name) ? this.core : this.armour;
    }
  }

  dispose(): void {
    this.armour.dispose();
    this.core.dispose();
    this.field.dispose();
  }
}
