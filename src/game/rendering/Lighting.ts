import * as THREE from 'three';
import { installAtmosphere } from '@/game/rendering/atmosphereChunks';
import { DISTANT_LAYER } from '@/game/rendering/detailLevels';
import type { Weather } from './Weather';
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
  uniform vec3 uSunDirection;
  uniform vec3 uMoonDirection;
  uniform float uNight, uDusk, uOvercast, uWeatherTime;
  uniform sampler2D uWeather;
  float clouds(vec2 uv){
    mat2 spin=mat2(.82,.572,-.572,.82);
    float f=texture2D(uWeather,uv).r*.69;
    f+=.2*texture2D(uWeather,spin*uv*3.71).r;
    f+=.082*texture2D(uWeather,uv*10.13).r;
    return f+.028*texture2D(uWeather,uv*23.).r;
  }
  // A direction-space lattice keeps stars fixed as the camera turns.
  float stars(vec3 dir){
    vec3 p=dir*126.;
    vec3 cell=floor(p);
    vec3 h=fract(cell*vec3(.1031,.103,.0973));
    h+=dot(h,h.yzx+33.33);
    vec3 center=.2+.6*fract((h.xxy+h.yzz)*h.zyx);
    float size=clamp(length(fwidth(p))*.42,.075,.27);
    float d=length(fract(p)-center);
    float seed=fract(dot(h,vec3(14.7,8.31,31.5)));
    return smoothstep(.978,1.,seed)*(1.-smoothstep(0.,size*1.45,d));
  }
  varying vec3 vWorldDirection;

  void main() {
    vec3 dir = normalize(vWorldDirection);
    float up = dir.y;
    vec3 sky=mix(uHorizonColor,uZenithColor,1.-exp(-max(up,0.)*4.3));
    float sun=max(dot(dir,uSunDirection),0.);
    float moon=max(dot(dir,uMoonDirection),0.);
    float day=(1.-uNight)*(1.-uNight);
    vec3 amber=mix(vec3(1.,.81,.53),vec3(1.,.32,.084),uDusk);
    vec3 sunlight=amber*smoothstep(-.085,.14,uSunDirection.y)*(1.-uOvercast);
    vec3 moonlight=vec3(.53,.73,1.)*uNight*(1.-uOvercast);
    sky+=sunlight*(.24*pow(sun,7.)+.49*pow(sun,32.)+.76*pow(sun,150.));
    sky+=moonlight*(.037*pow(moon,12.)+.094*pow(moon,160.));
    sky+=stars(dir)*smoothstep(.01,.31,up)*uNight*uNight*(1.-uOvercast);
    // Limb shading and two scales of lunar surface detail.
    vec2 disk=(dir.xy-uMoonDirection.xy)*45.;
    float maria=clouds(disk*.38);
    float radius=length(dir-uMoonDirection)*45.;
    vec3 lunar=vec3(.86,.93,1.)*smoothstep(.0,.14,uMoonDirection.y)*(1.-uOvercast)
      * (1.12+1.55*smoothstep(.29,.64,maria))*(1.-.4*radius*radius);
    sky+=lunar*(1.-smoothstep(.935,1.02,radius));
    sky+=moonlight*.27*pow(moon,1200.);
    sky+=sunlight*(1.8*pow(sun,900.)+9.*smoothstep(.99985,.99995,sun));

    // Sample a second, higher deck through gaps in the low, wind-driven layer.
    vec2 plane=dir.xz/(max(0.,up)+.078);
    vec2 drift=vec2(.0027,.00084)*uWeatherTime;
    vec2 cloudUV=plane*vec2(.115,.165)+vec2(.55,.12)-drift;
    float t=clouds(cloudUV);
    float veil=clouds(plane*vec2(.08,.29)+.41-drift*.43);
    float edge=mix(.512,.245,uOvercast);
    float cover=smoothstep(edge-.055,edge+.102,t);
    float horizon=smoothstep(.002,.17,up);
    float shadow=clouds(cloudUV+mix(uSunDirection.xz,uMoonDirection.xz,uNight)*.032);
    float rim=saturateFloat(.34+(t-shadow)*4.5);
    vec3 bank=mix(vec3(.012,.024,.052),vec3(.27,.38,.51),day);
    bank*=mix(1.18,.32,uOvercast)*(.6+.56*rim);
    float thin=1.-smoothstep(edge-.028,edge+.17,t);
    bank+=day*vec3(.73,.72,.67)*(thin+.6*rim)*(1.-.81*uOvercast);
    bank+=(sunlight*(.38+1.82*pow(sun,17.))+moonlight*(.028+.23*pow(moon,20.)))*(thin+.39*rim);
    bank=mix(bank,uHorizonColor,exp(-4.4*max(0.,up))*.66);
    sky=mix(sky,uHorizonColor,horizon*smoothstep(.4,.72,veil)*(.21+.56*uOvercast));
    vec3 finalColor=mix(sky,bank,horizon*mix(cover,1.,.92*uOvercast));
    gl_FragColor = vec4(finalColor, 1.0);
  }
`;

/** Half the width of the ground covered by sun shadows, in metres. */
const SHADOW_REACH = 52;

const warm = new THREE.Color('#ffe1b7'),
  dusk = new THREE.Color('#ff9a57');
const moon = new THREE.Color('#98bfff'),
  rain = new THREE.Color('#b4c8e2');
const skylight = new THREE.Color('#a9c9f2'),
  starlight = new THREE.Color('#759ad9');
const earth = new THREE.Color('#786250'),
  darkEarth = new THREE.Color('#393d58');

export class Lighting {
  readonly sunLight: THREE.DirectionalLight;
  readonly hemisphereLight: THREE.HemisphereLight;
  readonly fillLight: THREE.DirectionalLight;
  readonly skyMesh: THREE.Mesh;
  readonly fog: THREE.FogExp2;

  private readonly sunRight = new THREE.Vector3();
  private readonly sunUp = new THREE.Vector3();
  private readonly key = new THREE.Vector3();
  private readonly headlight = new THREE.SpotLight('#fff0cb', 0, 52, 0.53, 0.8, 2);
  private fogFloor = 0;
  private readonly shadowCentre = new THREE.Vector3();
  private readonly lastShadowCentre = new THREE.Vector3();
  private readonly lastShadowKey = new THREE.Vector3();
  private shadowElapsed = 0;
  private shadowPeriod = 1 / 30;
  private readonly field = fieldMap();
  private readonly skyMaterial: THREE.ShaderMaterial;
  private readonly skyGeometry: THREE.SphereGeometry;
  private readonly scene: THREE.Scene;

  constructor(
    scene: THREE.Scene,
    shaderRegistry: ShaderRegistry,
    private readonly weather: Weather,
  ) {
    this.scene = scene;
    installAtmosphere();

    const horizonColor = weather.uniforms.uHorizonColor.value;
    this.fog = new THREE.FogExp2(horizonColor, 0.0038);
    this.scene.fog = this.fog;
    this.scene.background = horizonColor;

    // Primary angled sunlight casting crisp directional shadows without blowing out white armor.
    this.sunLight = new THREE.DirectionalLight('#ffd7a3', 3.15);
    this.sunLight.castShadow = true;
    // Cache only the world sun. The hangar uses a different light and
    // remains independent of the world's shadow cadence.
    this.sunLight.shadow.autoUpdate = false;
    this.sunLight.shadow.needsUpdate = true;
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
    this.sunLight.shadow.camera.layers.enable(DISTANT_LAYER);
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Cool steel atmospheric sky light + grounded dusty earth bounce.
    this.hemisphereLight = new THREE.HemisphereLight('#9cb6da', '#6e5743', 0.96);
    this.scene.add(this.hemisphereLight);

    // Subtle cool rim/fill from the opposite azimuth for readable mechanical silhouettes.
    this.fillLight = new THREE.DirectionalLight('#b2c6e6', 0.54);
    this.fillLight.position.set(-28, 18, 32);
    this.scene.add(this.fillLight);
    this.scene.add(this.headlight, this.headlight.target);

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
        ...weather.uniforms,
        uWeather: { value: this.field },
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
    this.updateLighting();
  }

  updateLighting(): void {
    const u = this.weather.uniforms;
    const n = u.uNight.value,
      cloud = u.uOvercast.value;
    const day = (1 - n) ** 2;
    const change = THREE.MathUtils.smoothstep(n, 0.32, 0.68);
    this.key.copy(u.uSunDirection.value).lerp(u.uMoonDirection.value, change);
    this.key.y = Math.max(this.key.y, 0.13);
    this.key.normalize();
    this.sunRight.set(this.key.z, 0, -this.key.x).normalize();
    this.sunUp.crossVectors(this.key, this.sunRight);
    this.sunLight.position.copy(this.sunLight.target.position).addScaledVector(this.key, 90);
    this.sunLight.color
      .copy(warm)
      .lerp(dusk, u.uDusk.value)
      .lerp(moon, change)
      .lerp(rain, cloud * 0.8);
    this.sunLight.intensity = (3.35 * day + 0.76 * n * n) * (1 - 0.78 * cloud);
    this.sunLight.shadow.radius = 2.2 + 3 * cloud;
    this.sunLight.shadow.intensity = 1 - 0.64 * cloud;
    this.hemisphereLight.color
      .copy(skylight)
      .lerp(starlight, n)
      .lerp(rain, cloud * 0.48);
    this.hemisphereLight.groundColor.copy(earth).lerp(darkEarth, n);
    this.hemisphereLight.intensity = 0.62 + day * 0.45 + cloud * (0.09 + 0.68 * day);
    this.fillLight.color.copy(skylight).lerp(starlight, n);
    this.fillLight.intensity = 0.46 + 0.1 * day;
    this.scene.environmentIntensity = 0.115 + 0.3 * day;
    this.fog.color.copy(u.uHorizonColor.value);
    this.fog.density = Math.max(this.fogFloor, 0.0042 + 0.0011 * n) + 0.0046 * cloud;
    this.headlight.intensity = 295 * n * n;
  }

  updateShadowTarget(
    targetWorldPos: THREE.Vector3,
    cameraWorldPos: THREE.Vector3,
    yaw: number,
  ): void {
    const dx = -Math.sin(yaw),
      dz = -Math.cos(yaw);
    this.headlight.position.copy(targetWorldPos);
    this.headlight.position.x += dx * 1.7;
    this.headlight.position.z += dz * 1.7;
    this.headlight.position.y += 1.95;
    this.headlight.target.position.set(
      targetWorldPos.x + 14 * dx,
      targetWorldPos.y,
      targetWorldPos.z + 14 * dz,
    );
    const centre = this.shadowCentre.set(targetWorldPos.x, 0, targetWorldPos.z);
    // Spend the map on what lies ahead of the camera.
    const vx = targetWorldPos.x - cameraWorldPos.x,
      vz = targetWorldPos.z - cameraWorldPos.z;
    const ahead = (SHADOW_REACH * 0.5) / Math.max(1, Math.hypot(vx, vz));
    centre.x += vx * ahead;
    centre.z += vz * ahead;
    // Move in whole shadow texels, otherwise every shadow edge crawls.
    const texel = (SHADOW_REACH * 2) / this.sunLight.shadow.mapSize.width;
    for (const axis of [this.sunRight, this.sunUp]) {
      const along = centre.dot(axis);
      centre.addScaledVector(axis, Math.round(along / texel) * texel - along);
    }
    this.sunLight.target.position.copy(centre);
    this.sunLight.position.copy(centre).addScaledVector(this.key, 90);
    this.sunLight.target.updateMatrixWorld();

    this.skyMesh.position.copy(cameraWorldPos);
  }

  prepareShadows(dt: number): void {
    if (!this.sunLight.castShadow) return;
    const shadow = this.sunLight.shadow;
    this.shadowElapsed += dt;
    // Refresh immediately after a large move or change in light direction.
    if (
      !shadow.needsUpdate &&
      this.shadowElapsed + 0.001 < this.shadowPeriod &&
      this.lastShadowCentre.distanceToSquared(this.shadowCentre) < 64 &&
      this.lastShadowKey.distanceToSquared(this.key) < 0.0001
    )
      return;
    this.lastShadowCentre.copy(this.shadowCentre);
    this.lastShadowKey.copy(this.key);
    this.shadowElapsed = 0;
    shadow.needsUpdate = true;
  }

  applyQualityConfig(preset: QualityPresetConfig, shadowsOverride?: boolean): void {
    const enableShadows = shadowsOverride ?? preset.shadowsEnabled;
    this.sunLight.castShadow = enableShadows;
    this.shadowPeriod = preset.shadowMapSize >= 2048 ? 1 / 30 : 1 / 20;
    this.sunLight.shadow.needsUpdate = true;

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
    this.fogFloor = 1.9 / preset.drawDistance;
    this.updateLighting();
  }

  dispose(): void {
    this.scene.remove(this.sunLight);
    this.scene.remove(this.sunLight.target);
    this.scene.remove(this.hemisphereLight);
    this.scene.remove(this.fillLight);
    this.scene.remove(this.skyMesh);
    this.scene.remove(this.headlight, this.headlight.target);
    this.headlight.dispose();

    if (this.sunLight.shadow.map) {
      this.sunLight.shadow.map.dispose();
    }
    this.sunLight.dispose();
    this.hemisphereLight.dispose();
    this.fillLight.dispose();
    this.field.dispose();
    this.skyGeometry.dispose();
    this.skyMaterial.dispose();
    this.scene.fog = null;
    this.scene.background = null;
  }
}
