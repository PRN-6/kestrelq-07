import * as THREE from 'three';
import { fieldMap } from '@/game/world/terrain/Valley';

/** Corners of one window, in order around its rim, in cabin space. */
export type Pane = readonly [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3];

export interface CockpitUniforms {
  readonly uField: { value: THREE.Texture };
  /** Turns view space into cabin space, so light can be traced to the windows. */
  readonly uToCabin: { value: THREE.Matrix4 };
  readonly uPanes: { value: THREE.Vector3[] };
  /** Toward the sun, in cabin space. */
  readonly uSun: { value: THREE.Vector3 };
  /** 1 in the open, 0 while a building keeps the cabin in shade. */
  readonly uSunlight: { value: number };
  readonly uRain: { value: number };
  readonly uNight: { value: number };
  /** Muzzle flash from the gun overhead. */
  readonly uFlash: { value: number };
  readonly uTime: { value: number };
}

/**
 * The cabin takes the first slice of the depth range, so leaves and smoke
 * brushing past the hull can never show up inside it.
 */
export const CABIN_DEPTH = /* glsl */ `
gl_Position.z = mix(-gl_Position.w, gl_Position.z, 0.04);
`;

const VERTEX_HEAD = /* glsl */ `
attribute vec4 _mask;
varying vec4 vMask;
varying vec3 vPartPos;
varying vec3 vPartNormal;
`;

const VERTEX_BODY = /* glsl */ `
#include <begin_vertex>
vMask = _mask;
vPartPos = position;
vPartNormal = normal;
`;

const FRAGMENT_HEAD = /* glsl */ `
uniform sampler2D uField;
uniform mat4 uToCabin;
uniform vec3 uPanes[PANES * 4];
uniform float uSunlight, uFlash;
varying vec4 vMask;
varying vec3 vPartPos;
varying vec3 vPartNormal;
vec3 cabinPos;
vec3 triField(float scale) {
  vec3 w = pow(abs(normalize(vPartNormal)), vec3(4.0));
  w /= w.x + w.y + w.z;
  vec3 p = vPartPos * scale;
  return texture2D(uField, p.zy + 0.37).rgb * w.x
    + texture2D(uField, p.xz).rgb * w.y
    + texture2D(uField, p.xy + 0.71).rgb * w.z;
}
// Share of a distant light that reaches this point through the windows.
float windowLight(vec3 viewDirection) {
  vec3 d = normalize(mat3(uToCabin) * viewDirection);
  float open = 0.0;
  for (int i = 0; i < PANES; i++) {
    float inside = 1.0;
    for (int k = 0; k < 4; k++) {
      vec3 a = uPanes[i * 4 + k] - cabinPos;
      vec3 b = uPanes[i * 4 + ((k + 1) & 3)] - cabinPos;
      vec3 rim = cross(b, a);
      inside = min(inside, dot(rim, d) / max(length(rim), 1e-5));
    }
    open = max(open, smoothstep(-0.002, 0.014, inside));
  }
  return open * uSunlight;
}
`;

const CABIN_COLOR = /* glsl */ `
#include <color_fragment>
cabinPos = (uToCabin * vec4(-vViewPosition, 1.0)).xyz;
vec4 wear = clamp(vMask, 0.0, 1.0);
diffuseColor.rgb = clamp(diffuseColor.rgb, 0.0, 1.0);
vec3 broad = triField(1.1);
vec3 fine = triField(6.5);
float ao = wear.x;
bool soft = wear.z > 0.8;
diffuseColor.rgb *= 0.84 + 0.32 * smoothstep(0.25, 0.75, broad.r * 0.6 + fine.r * 0.4);
// Hands have polished the corners down to metal; cloth and rubber only fade.
float bare = smoothstep(0.56, 0.84, wear.y * 0.82 + (fine.r - 0.5) * 1.1 + (broad.g - 0.5) * 0.35);
float strands = texture2D(uField, vec2(vPartPos.x * 3.0 + vPartPos.y * 4.1, vPartPos.z * 0.35)).r;
float scuff = (1.0 - smoothstep(0.004, 0.014, abs(strands - 0.5))) * smoothstep(0.5, 0.66, broad.b);
bare = soft ? bare * 0.22 : max(bare * 0.85, scuff * 0.4);
diffuseColor.rgb = mix(diffuseColor.rgb, soft ? diffuseColor.rgb * 2.2 + 0.012 : vec3(0.36, 0.37, 0.38), bare);
// Dust lies on everything that faces up, dirt fills the corners.
float lying = smoothstep(0.35, 0.95, normalize(mat3(uToCabin) * normalize(vNormal)).y);
float dust = lying * smoothstep(0.3, 0.9, broad.g * 0.6 + fine.g * 0.45) * (soft ? 0.16 : 0.3);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.2, 0.165, 0.12), dust);
float grime = smoothstep(0.72, 0.28, ao + (fine.r - 0.5) * 0.35) * 0.6;
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.02, 0.018, 0.015), grime);
`;

const CABIN_NORMAL = /* glsl */ `
#include <normal_fragment_maps>
float grain = triField(soft ? 30.0 : 22.0).r * (soft ? 0.0011 : 0.00035) + fine.r * 0.0008;
vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
float det = dot(sx, r1);
vec3 bent = abs(det) * normal - sign(det) * (dFdx(grain) * r1 + dFdy(grain) * r2);
normal = length(bent) > 1e-12 ? normalize(bent) : normal;
`;

const CABIN_OCCLUSION = /* glsl */ `
#include <aomap_fragment>
// Daylight comes in through the glass, so it falls off toward the floor.
float reach = mix(0.22, 1.1, smoothstep(-0.85, -0.05, cabinPos.y));
float occ = pow(ao, 1.25) * reach;
reflectedLight.indirectDiffuse *= occ * (1.05 + 0.4 * uSunlight);
reflectedLight.indirectSpecular *= occ * mix(occ, 1.0, 0.2);
reflectedLight.directDiffuse *= smoothstep(0.08, 0.5, ao);
reflectedLight.directSpecular *= smoothstep(0.1, 0.5, ao);
reflectedLight.directSpecular = min(reflectedLight.directSpecular, vec3(2.0));
// The displays light whatever leans over them.
vec3 toScreen = vec3(clamp(cabinPos.x, -0.42, 0.42), -0.32, -0.63) - cabinPos;
float gap = dot(toScreen, toScreen) + 0.012;
vec3 cabinNormal = normalize(mat3(uToCabin) * normal);
float lit = max(0.0, dot(cabinNormal, toScreen) / sqrt(gap)) * 0.0032 / gap;
reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(0.62, 0.8, 0.42) * min(lit, 0.3) * ao;
reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(1.0, 0.72, 0.42) * uFlash
  * smoothstep(-0.4, 0.3, cabinPos.y) * max(0.0, dot(cabinNormal, normalize(vec3(0.0, 0.5, -1.0))) * 0.7 + 0.3) * ao;
`;

/** Every lamp in the scene only counts as far as it shines through a window. */
const CABIN_LIGHTS = THREE.ShaderChunk.lights_fragment_begin.replace(
  'getDirectionalLightInfo( directionalLight, directLight );',
  `getDirectionalLightInfo( directionalLight, directLight );
		directLight.color *= windowLight( directLight.direction );`,
);

export function createCabinMaterial(uniforms: CockpitUniforms): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    name: 'Cockpit_Cabin',
    vertexColors: true,
    fog: false,
  });
  const { defines } = material;
  if (defines) defines.PANES = uniforms.uPanes.value.length / 4;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader =
      VERTEX_HEAD +
      shader.vertexShader
        .replace('#include <begin_vertex>', VERTEX_BODY)
        .replace('#include <project_vertex>', '#include <project_vertex>' + CABIN_DEPTH);
    shader.fragmentShader =
      FRAGMENT_HEAD +
      shader.fragmentShader
        .replace('#include <color_fragment>', CABIN_COLOR)
        .replace(
          '#include <roughnessmap_fragment>',
          'float roughnessFactor = clamp(wear.z + (fine.r - 0.5) * 0.24 + dust * 0.4 - (soft ? 0.0 : bare * 0.16), 0.2, 1.0);',
        )
        .replace(
          '#include <metalnessmap_fragment>',
          'float metalnessFactor = mix(wear.w, 0.9, soft ? 0.0 : bare * 0.8) * (1.0 - dust);',
        )
        .replace('#include <normal_fragment_maps>', CABIN_NORMAL)
        .replace('#include <lights_fragment_begin>', CABIN_LIGHTS)
        .replace('#include <aomap_fragment>', CABIN_OCCLUSION);
  };
  material.customProgramCacheKey = () => 'cockpit-cabin';
  return material;
}

const GLASS_VERTEX = /* glsl */ `
attribute vec4 aRim;
varying vec4 vRim;
varying vec3 vCabin;
varying vec3 vRay;
void main() {
  vRim = aRim;
  vCabin = position;
  vRay = position - (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  ${CABIN_DEPTH}
}
`;

const GLASS_FRAGMENT = /* glsl */ `
uniform float uTime, uRain, uNight;
uniform sampler2D uField;
uniform vec3 uSun;
uniform float uSunlight, uFlash;
varying vec4 vRim;
varying vec3 vCabin;
varying vec3 vRay;
void main() {
  vec3 ray = normalize(vRay);
  vec2 at = vec2(vCabin.x + vCabin.z * 0.8, vCabin.y * 1.1 + vCabin.z * 0.2);
  vec3 a = texture2D(uField, at * 0.9).rgb;
  vec3 b = texture2D(uField, at * 5.3 + 0.3).rgb;
  // Distance to the nearest seal, in metres: rain and dust collect there.
  float rim = min(min(vRim.x, vRim.y), min(vRim.z, vRim.w));
  float film = smoothstep(0.085, 0.0, rim - (a.r - 0.5) * 0.09) * (0.35 + 0.65 * b.g);
  film = max(film * 0.5, smoothstep(0.02, 0.0, rim) * 0.7);
  float specks = smoothstep(0.7, 0.76, b.r) * 0.16 * smoothstep(0.45, 0.62, a.g);
  // Streaks left by rain running down the armour glass.
  float run = texture2D(uField, vec2(at.x * 4.6, at.y * 0.22)).g;
  float streak = smoothstep(0.6, 0.78, run) * 0.036;
  float dirt = film * 0.42 + specks + streak;

  // Against the light every scratch and grain of dust glows.
  float toward = max(dot(ray, uSun), 0.0);
  float glare = 0.05 * pow(toward, 4.0) + 0.2 * pow(toward, 22.0) + 0.42 * pow(toward, 160.0);
  vec3 side = normalize(cross(uSun, vec3(0.0, 1.0, 0.0)));
  vec3 over = cross(side, uSun);
  vec2 ring = vec2(dot(ray, side), dot(ray, over));
  float turn = atan(ring.y, ring.x);
  float arcs = texture2D(uField, vec2(length(ring) * 13.0, turn * 0.16)).r;
  float scratch = (1.0 - smoothstep(0.0, 0.02, abs(arcs - 0.5))) * smoothstep(0.42, 0.7, b.b);
  float light = glare * (0.35 + dirt * 2.4 + scratch * 1.5) * uSunlight;

  vec3 color = vec3(0.15, 0.125, 0.095) * dirt * (0.55 + 0.75 * uSunlight);
  color += vec3(1.0, 0.8, 0.55) * light;
  color += vec3(1.0, 0.7, 0.38) * uFlash * (0.02 + dirt * 0.5 + scratch * 0.03);
  float opacity=dirt*.8+.035;
  if(uRain>0.) {
    // Beads cling to the canopy, then slip down the glass at different speeds.
    vec2 pane=at*vec2(34.,16.);
    float column=fract(sin(floor(pane.x)*38.32)*835.2);
    pane.y+=uTime*(.26+1.7*column*column)+column*16.;
    vec3 seed=textureLod(uField,(floor(pane)+.5)/512.,0.).rgb;
    vec2 delta=fract(pane)-vec2(.35+.3*seed.g,.5);
    delta.y*=1.55;
    float r=length(delta);
    float bead=(1.-smoothstep(.13,.23,r))*smoothstep(.41,.92,seed.b)*uRain;
    float glint=1.-smoothstep(.02,.105,length(delta-vec2(-.05,.065)));
    color+=vec3(.63,.79,1.)*bead*(glint+.13*exp(-abs(r-.14)*38.))*(1.-.68*uNight);
    opacity+=bead*.45;
  }
  gl_FragColor = vec4(color, clamp(opacity, 0.0, 0.85));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/** Scratched armour glass in the window openings. */
export function createGlass(panes: readonly Pane[], uniforms: CockpitUniforms): THREE.Mesh {
  const position: number[] = [];
  const rim: number[] = [];
  const index: number[] = [];
  for (const pane of panes) {
    const base = position.length / 3;
    const middle = pane.reduce((sum, p) => sum.add(p), new THREE.Vector3()).multiplyScalar(0.25);
    for (const corner of pane) {
      // Seat the sheet slightly behind its frame.
      position.push(...corner.clone().addScaledVector(middle, 0.022).toArray());
      for (let k = 0; k < 4; k++) {
        const from = pane[k as 0 | 1 | 2 | 3];
        const along = pane[((k + 1) % 4) as 0 | 1 | 2 | 3].clone().sub(from);
        rim.push(corner.clone().sub(from).cross(along).length() / along.length());
      }
    }
    index.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('aRim', new THREE.Float32BufferAttribute(rim, 4));
  geometry.setIndex(index);
  const material = new THREE.ShaderMaterial({
    name: 'Cockpit_Glass',
    vertexShader: GLASS_VERTEX,
    fragmentShader: GLASS_FRAGMENT,
    uniforms: uniforms as unknown as Record<string, THREE.IUniform>,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'Cockpit_Glass';
  return mesh;
}

export function createCockpitUniforms(panes: readonly Pane[]): CockpitUniforms {
  const field = fieldMap();
  field.anisotropy = 4;
  return {
    uField: { value: field },
    uToCabin: { value: new THREE.Matrix4() },
    uPanes: { value: panes.flat() },
    uSun: { value: new THREE.Vector3(0, 1, 0) },
    uSunlight: { value: 1 },
    uRain: { value: 0 },
    uNight: { value: 0 },
    uFlash: { value: 0 },
    uTime: { value: 0 },
  };
}
