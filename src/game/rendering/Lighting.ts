import * as THREE from 'three';
import { installAtmosphere, SUN_DIRECTION, SUN_OFFSET } from '@/game/rendering/atmosphereChunks';
import type { ShaderRegistry } from '@/game/shaders/ShaderRegistry';
import { fieldMap } from '@/game/world/terrain/Valley';
import type { QualityPresetConfig } from '@/types/engine';

const SKY_VERTEX_SHADER = /* glsl */ `
  varying vec3 vWorldDirection;
  void main() {
    vWorldDirection = position;
    gl_Position = (projectionMatrix * modelViewMatrix * vec4(position, 1.0)).xyww;
  }
`;

const SKY_FRAGMENT_SHADER = /* glsl */ `
  #include <common>
  uniform vec3 uZenithColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uGroundColor;
  uniform vec3 uSunDirection;
  uniform vec3 uSunColor;
  uniform sampler2D uWeather;
  float clouds(vec2 uv){
    mat2 spin=mat2(.82,.572,-.572,.82);
    float f=texture2D(uWeather,uv).r*.69;
    f+=.2*texture2D(uWeather,spin*uv*3.71).r;
    f+=.082*texture2D(uWeather,uv*10.13).r;
    return f+.028*texture2D(uWeather,uv*23.).r;
  }
  varying vec3 vWorldDirection;

  void main() {
    vec3 dir = normalize(vWorldDirection);
    float up = dir.y;
    vec3 sky = up >= 0.0
      ? mix(uHorizonColor, uZenithColor, pow(saturateFloat(up), 0.33))
      : mix(uHorizonColor, uGroundColor, pow(saturateFloat(-up), 0.65));

    float sunAlignment = max(dot(dir, normalize(uSunDirection)), 0.0);
    vec2 cloudUV=dir.xz/(max(0.,up)+.085)*vec2(.113,.177)+vec2(.55,.12);
    float t=clouds(cloudUV);
    float glow=pow(sunAlignment,7.);
    float silver=pow(sunAlignment,24.);
    float alpha=smoothstep(.442,.61,t)*smoothstep(.008,.185,up);
    vec3 bank=mix(vec3(.12,.153,.19),vec3(.5,.46,.408),1.-smoothstep(.44,.66,t));
    bank+=uSunColor*(.7*glow+.7*silver)*(1.-smoothstep(.45,.6,t));
    vec3 finalColor=mix(sky+uSunColor*(.24*glow+.35*silver),bank,alpha);
    finalColor+=uSunColor*(.63*pow(sunAlignment,98.)+1.8*pow(sunAlignment,900.)
      +6.*smoothstep(.99976,.99991,sunAlignment))*(1.-.84*alpha);
    gl_FragColor = vec4(finalColor, 1.0);
  }
`;

/** Half the width of the ground covered by sun shadows, in metres. */
const SHADOW_REACH = 52;

export class Lighting {
  readonly sunLight: THREE.DirectionalLight;
  readonly hemisphereLight: THREE.HemisphereLight;
  readonly fillLight: THREE.DirectionalLight;
  readonly skyMesh: THREE.Mesh;
  readonly fog: THREE.FogExp2;

  private readonly sunRight = new THREE.Vector3()
    .crossVectors(new THREE.Vector3(0, 1, 0), SUN_DIRECTION)
    .normalize();
  private readonly sunUp = new THREE.Vector3().crossVectors(SUN_DIRECTION, this.sunRight);
  private readonly shadowCentre = new THREE.Vector3();
  private readonly weather = fieldMap();
  private readonly skyMaterial: THREE.ShaderMaterial;
  private readonly skyGeometry: THREE.SphereGeometry;
  private readonly scene: THREE.Scene;

  constructor(scene: THREE.Scene, shaderRegistry: ShaderRegistry) {
    this.scene = scene;
    installAtmosphere();

    const horizonColor = new THREE.Color('#b6bcc2');
    this.fog = new THREE.FogExp2(horizonColor.getHex(), 0.0038);
    this.scene.fog = this.fog;
    this.scene.background = horizonColor.clone();

    // Primary angled sunlight casting crisp directional shadows without blowing out white armor.
    this.sunLight = new THREE.DirectionalLight('#ffd7a3', 3.15);
    this.sunLight.position.copy(SUN_OFFSET);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.radius = 2.2;
    this.sunLight.shadow.bias = -0.00035;
    this.sunLight.shadow.normalBias = 0.022;
    this.sunLight.shadow.camera.near = 2;
    this.sunLight.shadow.camera.far = 220;
    const shadowHalfExtent = SHADOW_REACH;
    this.sunLight.shadow.camera.left = -shadowHalfExtent;
    this.sunLight.shadow.camera.right = shadowHalfExtent;
    this.sunLight.shadow.camera.top = shadowHalfExtent;
    this.sunLight.shadow.camera.bottom = -shadowHalfExtent;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Cool steel atmospheric sky light + grounded dusty earth bounce.
    this.hemisphereLight = new THREE.HemisphereLight('#9cb6da', '#6e5743', 0.96);
    this.scene.add(this.hemisphereLight);

    // Subtle cool rim/fill from the opposite azimuth for readable mechanical silhouettes.
    this.fillLight = new THREE.DirectionalLight('#b2c6e6', 0.54);
    this.fillLight.position.set(-28, 18, 32);
    this.scene.add(this.fillLight);

    // Procedural atmospheric dome using the GLSL ShaderRegistry.
    const compiled = shaderRegistry.registerProgram(
      'sky_dome',
      SKY_VERTEX_SHADER,
      SKY_FRAGMENT_SHADER,
    );
    this.skyGeometry = new THREE.SphereGeometry(1, 48, 32);
    this.skyMaterial = new THREE.ShaderMaterial({
      vertexShader: compiled.vertexShader,
      fragmentShader: compiled.fragmentShader.replace(
        /}\s*$/,
        '#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}',
      ),
      uniforms: {
        uZenithColor: { value: new THREE.Color('#203d5a') },
        uHorizonColor: { value: horizonColor.clone() },
        uGroundColor: { value: new THREE.Color('#252a27') },
        uWeather: { value: this.weather },
        uSunDirection: { value: SUN_DIRECTION.clone() },
        uSunColor: { value: new THREE.Color('#ffbe70') },
      },
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });

    this.skyMesh = new THREE.Mesh(this.skyGeometry, this.skyMaterial);
    this.skyMesh.name = 'AtmosphericSkyDome';
    this.skyMesh.frustumCulled = false;
    this.skyMesh.renderOrder = 100;
    this.scene.add(this.skyMesh);
  }

  /** Unit vector from the ground toward the sun. */
  get sunDirection(): THREE.Vector3 {
    return SUN_DIRECTION.clone();
  }

  updateShadowTarget(targetWorldPos: THREE.Vector3, cameraWorldPos?: THREE.Vector3): void {
    const centre = this.shadowCentre.set(targetWorldPos.x, 0, targetWorldPos.z);
    if (cameraWorldPos) {
      // Spend the map on what lies ahead of the camera, not behind it.
      const dx = targetWorldPos.x - cameraWorldPos.x,
        dz = targetWorldPos.z - cameraWorldPos.z;
      const ahead = (SHADOW_REACH * 0.5) / Math.max(1, Math.hypot(dx, dz));
      centre.x += dx * ahead;
      centre.z += dz * ahead;
    }
    // Move in whole shadow texels, otherwise every shadow edge crawls.
    const texel = (SHADOW_REACH * 2) / this.sunLight.shadow.mapSize.width;
    for (const axis of [this.sunRight, this.sunUp]) {
      const along = centre.dot(axis);
      centre.addScaledVector(axis, Math.round(along / texel) * texel - along);
    }
    this.sunLight.target.position.copy(centre);
    this.sunLight.position.copy(centre).addScaledVector(SUN_DIRECTION, 90);
    this.sunLight.target.updateMatrixWorld();

    if (cameraWorldPos) {
      this.skyMesh.position.copy(cameraWorldPos);
    }
  }

  applyQualityConfig(preset: QualityPresetConfig, shadowsOverride?: boolean): void {
    const enableShadows = shadowsOverride ?? preset.shadowsEnabled;
    this.sunLight.castShadow = enableShadows;

    if (
      this.sunLight.shadow.mapSize.width !== preset.shadowMapSize ||
      this.sunLight.shadow.mapSize.height !== preset.shadowMapSize
    ) {
      this.sunLight.shadow.mapSize.set(preset.shadowMapSize, preset.shadowMapSize);
      if (this.sunLight.shadow.map) {
        this.sunLight.shadow.map.dispose();
        this.sunLight.shadow.map = null;
      }
    }

    // Scale fog slightly so far objects fade smoothly near drawDistance.
    this.fog.density = Math.max(0.0042, 1.9 / preset.drawDistance);
  }

  dispose(): void {
    this.scene.remove(this.sunLight);
    this.scene.remove(this.sunLight.target);
    this.scene.remove(this.hemisphereLight);
    this.scene.remove(this.fillLight);
    this.scene.remove(this.skyMesh);

    if (this.sunLight.shadow.map) {
      this.sunLight.shadow.map.dispose();
    }
    this.sunLight.dispose();
    this.hemisphereLight.dispose();
    this.fillLight.dispose();
    this.weather.dispose();
    this.skyGeometry.dispose();
    this.skyMaterial.dispose();
    this.scene.fog = null;
  }
}
