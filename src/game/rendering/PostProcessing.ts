import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import type { Weather } from './Weather';
import type { Renderer } from '@/game/rendering/Renderer';
import { MAX_LENSES, type ShockFronts } from '@/game/systems/animation/ShockFronts';
import type { QualityPresetConfig } from '@/types/engine';

const VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4( position.xy, 0., 1. );
  }
`;

/** Contact shade from the depth buffer alone, so the scene is drawn only once. */
const OCCLUSION = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tDepth;
  uniform vec2 uTexel;
  uniform vec4 uLens;
  uniform int uSamples;
  float eyeDepth( vec2 uv ) {
    float d = texture2D( tDepth, uv ).r;
    return uLens.x * uLens.y / ( uLens.y - d * ( uLens.y - uLens.x ) );
  }
  vec3 place( vec2 uv, float z ) {
    return vec3( ( uv * 2. - 1. ) * uLens.zw * z, - z );
  }
  void main() {
    float z = eyeDepth( vUv );
    gl_FragColor = vec4( 1., min( z * .01, 1. ), 0., 1. );
    if ( z > 95. ) return;
    vec3 p = place( vUv, z );
    vec2 dx = vec2( uTexel.x, 0. ), dy = vec2( 0., uTexel.y );
    float zr = eyeDepth( vUv + dx ), zl = eyeDepth( vUv - dx );
    float zu = eyeDepth( vUv + dy ), zd = eyeDepth( vUv - dy );
    vec3 tx = abs( zr - z ) < abs( zl - z ) ? place( vUv + dx, zr ) - p : p - place( vUv - dx, zl );
    vec3 ty = abs( zu - z ) < abs( zd - z ) ? place( vUv + dy, zu ) - p : p - place( vUv - dy, zd );
    vec3 n = normalize( cross( tx, ty ) );
    float radius = .55 + z * .012;
    vec2 reach = min( radius / ( uLens.zw * z * 2. ), vec2( .09 ) );
    float turn = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( .06711056, .00583715 ) ) ) ) * 6.2832;
    float shade = 0.;
    for ( int i = 0; i < uSamples; i ++ ) {
      float t = ( float( i ) + .5 ) / float( uSamples );
      float a = turn + t * 18.85;
      vec2 uv = vUv + vec2( cos( a ), sin( a ) ) * reach * t;
      vec3 v = place( uv, eyeDepth( uv ) ) - p;
      float d = dot( v, v );
      float fade = max( 0., 1. - d / ( radius * radius ) );
      shade += fade * fade * max( 0., dot( v, n ) - .012 * z * .2 - .012 ) / sqrt( d + .0004 );
    }
    float ao = 1. - 1.9 * shade / float( uSamples );
    gl_FragColor.r = mix( clamp( ao, 0., 1. ), 1., smoothstep( 45., 95., z ) );
  }
`;

const SOFTEN = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tSource;
  uniform vec2 uStep;
  void main() {
    vec2 mid = texture2D( tSource, vUv ).rg;
    float sum = mid.r, weight = 1.;
    for ( int i = -3; i <= 3; i ++ ) {
      if ( i == 0 ) continue;
      vec2 s = texture2D( tSource, vUv + uStep * float( i ) ).rg;
      float w = max( 0., 1. - abs( s.g - mid.g ) / ( .004 + mid.g * .05 ) );
      sum += s.r * w;
      weight += w;
    }
    gl_FragColor = vec4( sum / weight, mid.g, 0., 1. );
  }
`;

/** First step keeps only light brighter than white paint in the sun. */
const SHRINK = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tSource;
  uniform vec2 uTexel;
  uniform float uKnee;
  vec3 pick( vec2 o ) {
    vec3 c = texture2D( tSource, vUv + o * uTexel ).rgb;
    if ( ! ( c.r + c.g + c.b < 1e4 ) ) return vec3( 0. );
    if ( uKnee <= 0. ) return c;
    float l = max( c.r, max( c.g, c.b ) );
    c *= max( 0., l - uKnee ) / max( l, .001 );
    return c / ( 1. + max( c.r, max( c.g, c.b ) ) * .22 );
  }
  void main() {
    vec3 c = pick( vec2( 0. ) ) * .25;
    c += ( pick( vec2( -1., -1. ) ) + pick( vec2( 1., -1. ) ) + pick( vec2( -1., 1. ) ) + pick( vec2( 1., 1. ) ) ) * .125;
    c += ( pick( vec2( -2., 0. ) ) + pick( vec2( 2., 0. ) ) + pick( vec2( 0., -2. ) ) + pick( vec2( 0., 2. ) ) ) * .0625;
    gl_FragColor = vec4( c, 1. );
  }
`;

const GROW = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tSource;
  uniform vec2 uTexel;
  uniform float uGain;
  void main() {
    vec3 c = texture2D( tSource, vUv ).rgb * .25;
    for ( int i = -1; i <= 1; i += 2 ) {
      c += texture2D( tSource, vUv + vec2( float( i ), 0. ) * uTexel ).rgb * .125;
      c += texture2D( tSource, vUv + vec2( 0., float( i ) ) * uTexel ).rgb * .125;
      c += texture2D( tSource, vUv + vec2( float( i ), 1. ) * uTexel ).rgb * .0625;
      c += texture2D( tSource, vUv + vec2( float( i ), -1. ) * uTexel ).rgb * .0625;
    }
    gl_FragColor = vec4( c * uGain, 1. );
  }
`;

/** Open sky near the sun, smeared away from it in two passes. */
const SHAFT = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tSource;
  uniform sampler2D tDepth;
  uniform vec2 uSun;
  uniform float uAspect;
  uniform float uStride;
  uniform bool uSeed;
  void main() {
    if ( uSeed ) {
      float open = step( .99999, texture2D( tDepth, vUv ).r );
      vec2 d = ( vUv - uSun ) * vec2( uAspect, 1. );
      gl_FragColor = vec4( vec3( open * exp( - dot( d, d ) * 7. ) ), 1. );
      return;
    }
    float light = 0.;
    for ( int i = 0; i < 8; i ++ )
      light += texture2D( tSource, mix( vUv, uSun, float( i ) * uStride ) ).r;
    gl_FragColor = vec4( vec3( light * .125 ), 1. );
  }
`;

/** Cold terrain and hot active hulls. Works even when cinematic effects are disabled. */
const THERMAL = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tScene;
  void main() {
    vec4 sampleColor = texture2D(tScene, vUv);
    float luma = max(0., dot(sampleColor.rgb, vec3(.2126, .7152, .0722)));
    float level = sqrt(luma / (.38 + luma));
    vec3 cold = mix(vec3(.003, .008, .019), vec3(.19, .28, .36), level);
    // Keep hot rocket streaks and flashes visible against the cold landscape.
    float flare = smoothstep(.85, 2.5, sampleColor.r - sampleColor.b);
    float heat = max(clamp(-sampleColor.a, 0., 1.), flare);
    vec3 hot = mix(vec3(.85, .045, .005), vec3(1., .47, .035), smoothstep(.2, .72, heat));
    hot = mix(hot, vec3(1., .98, .82), smoothstep(.62, .95, heat));
    gl_FragColor = linearToOutputTexel(vec4(mix(cold, hot, smoothstep(.01, .24, heat)), 1.));
  }
`;

const FINISH = /* glsl */ `
  #include <tonemapping_pars_fragment>
  varying vec2 vUv;
  uniform sampler2D tScene;
  uniform sampler2D tShade;
  uniform sampler2D tGlow;
  uniform sampler2D tShaft;
  uniform float uGlow;
  uniform float uShaft;
  uniform float uShade;
  uniform float uTick;
  uniform float uAspect;
  uniform float uRush;
  uniform vec2 uRushAt;
  uniform vec4 uShock[ ${MAX_LENSES} ];
  // Dense air in a pressure wave bends light, so the view ripples as it passes.
  vec2 bent( vec2 uv ) {
    vec2 shift = vec2( 0. );
    for ( int i = 0; i < ${MAX_LENSES}; i ++ ) {
      vec4 wave = uShock[ i ];
      if ( wave.w <= 0. ) continue;
      vec2 d = ( uv - wave.xy ) * vec2( uAspect, 1. );
      float r = length( d );
      float edge = ( r - wave.z ) / ( .014 + wave.z * .15 );
      shift -= d / max( r, .001 ) * exp( - edge * edge ) * wave.w;
    }
    return uv + shift / vec2( uAspect, 1. );
  }
  void main() {
    vec2 at = bent( vUv );
    vec3 c = texture2D( tScene, at ).rgb;
    if ( uRush > .001 ) {
      // Flung along a cable, the view streaks away from where it is heading,
      // more toward the edges; the point ahead stays sharp.
      vec2 away = at - uRushAt;
      float edge = smoothstep( .08, .6, length( away * vec2( uAspect, 1. ) ) );
      vec2 pull = away * ( uRush * edge * .022 );
      // Each pixel starts its taps at its own offset, so the copies blend into a smear.
      float jitter = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( .06711056, .00583715 ) ) ) );
      for ( int i = 1; i <= 4; i ++ ) c += texture2D( tScene, at - pull * ( float( i ) - jitter ) ).rgb;
      c *= .2;
    }
    float luma = dot( c, vec3( .2126, .7152, .0722 ) );
    float ao = mix( texture2D( tShade, at ).r, 1., smoothstep( .7, 1.8, luma ) );
    c *= mix( vec3( 1. ), mix( vec3( .05, .07, .1 ), vec3( 1. ), ao ), uShade );
    c += texture2D( tGlow, vUv ).rgb * uGlow;
    c += vec3( 1., .74, .46 ) * texture2D( tShaft, vUv ).r * uShaft;
    c = ACESFilmicToneMapping( c );
    // Cool shadows against warm light, with a gentle shoulder of contrast.
    float tone = dot( c, vec3( .2126, .7152, .0722 ) );
    c = mix( vec3( tone ), c, 1.06 );
    c *= mix( vec3( .94, .99, 1.07 ), vec3( 1.03, 1., .955 ), smoothstep( .02, .6, tone ) );
    c = mix( c, c * c * ( 3. - 2. * c ), .16 );
    vec2 off = vUv - .5;
    c *= 1. - .42 * smoothstep( .18, .62, dot( off, off ) * 1.15 );
    gl_FragColor = linearToOutputTexel( vec4( max( c, 0. ), 1. ) );
    float grain = fract( sin( dot( gl_FragCoord.xy + uTick, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );
    gl_FragColor.rgb += ( grain - .5 ) * .011;
  }
`;

const GLOW_LEVELS = 6;

function quad(fragmentShader: string, uniforms: Record<string, THREE.IUniform>) {
  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader,
    uniforms,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  return { material, quad: new FullScreenQuad(material), uniforms };
}
type Stage = ReturnType<typeof quad>;

const pair = (uniform: THREE.IUniform | undefined) => uniform!.value as THREE.Vector2;

/**
 * Draws the scene once into a multisampled HDR target, then derives contact
 * shade, glow and sun shafts from it before tone mapping and grading.
 */
export class PostProcessing {
  private readonly renderer: Renderer;
  private readonly scene: THREE.WebGLRenderTarget;
  private readonly shade: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  private readonly shafts: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  private readonly glow: THREE.WebGLRenderTarget[];
  private readonly blank: THREE.DataTexture;
  private readonly occlusion: Stage;
  private readonly soften: Stage;
  private readonly shrink: Stage;
  private readonly grow: Stage;
  private readonly shaft: Stage;
  private readonly finish: Stage;
  private readonly thermal: Stage;
  private readonly sunPoint = new THREE.Vector3();
  private readonly gaze = new THREE.Vector3();

  private shocks: ShockFronts | null = null;
  private rush = 0;
  private readonly rushDirection = new THREE.Vector3(0, 0, -1);
  private sampleCap = 4;
  private enabled = false;
  private bloomEnabled = false;
  private disposed = false;

  constructor(
    renderer: Renderer,
    private readonly weather: Weather,
  ) {
    this.renderer = renderer;
    const half = () =>
      new THREE.WebGLRenderTarget(1, 1, {
        type: THREE.HalfFloatType,
        depthBuffer: false,
        generateMipmaps: false,
      });
    this.scene = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      samples: 4,
      depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType),
    });
    this.shade = [half(), half()];
    this.shafts = [half(), half()];
    this.glow = Array.from({ length: GLOW_LEVELS }, half);
    this.blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    this.blank.needsUpdate = true;

    const depth = { value: this.scene.depthTexture };
    this.occlusion = quad(OCCLUSION, {
      tDepth: depth,
      uTexel: { value: new THREE.Vector2() },
      uLens: { value: new THREE.Vector4() },
      uSamples: { value: 8 },
    });
    this.soften = quad(SOFTEN, {
      tSource: { value: null },
      uStep: { value: new THREE.Vector2() },
    });
    this.shrink = quad(SHRINK, {
      tSource: { value: null },
      uTexel: { value: new THREE.Vector2() },
      uKnee: { value: 0 },
    });
    this.grow = quad(GROW, {
      tSource: { value: null },
      uTexel: { value: new THREE.Vector2() },
      uGain: { value: 1 },
    });
    this.grow.material.blending = THREE.AdditiveBlending;
    this.shaft = quad(SHAFT, {
      tSource: { value: null },
      tDepth: depth,
      uSun: { value: new THREE.Vector2() },
      uAspect: { value: 1 },
      uStride: { value: 0 },
      uSeed: { value: false },
    });
    this.thermal = quad(THERMAL, { tScene: { value: this.scene.texture } });
    this.finish = quad(FINISH, {
      tScene: { value: this.scene.texture },
      tShade: { value: this.shade[0].texture },
      tGlow: { value: this.blank },
      tShaft: { value: this.blank },
      toneMappingExposure: { value: 1 },
      uGlow: { value: 0.27 },
      uShaft: { value: 0 },
      uShade: { value: 1 },
      uTick: { value: 0 },
      uAspect: { value: 1 },
      uRush: { value: 0 },
      uRushAt: { value: new THREE.Vector2(0.5, 0.5) },
      uShock: { value: Array.from({ length: MAX_LENSES }, () => new THREE.Vector4()) },
    });
    this.setSize(renderer.width, renderer.height, renderer.effectivePixelRatio);
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  get isBloomEnabled(): boolean {
    return this.bloomEnabled;
  }

  /** Speed streaks for a machine flung along its cables: `amount` 0..1, heading `direction`. */
  setRush(amount: number, direction: THREE.Vector3): void {
    this.rush = amount;
    this.rushDirection.copy(direction);
  }

  /** Pressure waves that should ripple the picture. */
  setShockFronts(shocks: ShockFronts | null): void {
    this.shocks = shocks;
  }

  applyQualityConfig(preset: QualityPresetConfig, postProcessingOverride?: boolean): void {
    this.enabled = postProcessingOverride ?? preset.postProcessingEnabled;
    this.bloomEnabled = this.enabled && preset.bloomEnabled;
    this.occlusion.uniforms.uSamples!.value = preset.id === 'ultra' ? 14 : 8;
  }

  /** At most this many samples per pixel for edge smoothing, from the next `setSize`.
   * Multisampling is costly on laptop graphics, so a busy card gives some up
   * before the picture loses resolution. */
  limitSamples(cap: number): void {
    this.sampleCap = cap;
  }

  setSize(width: number, height: number, pixelRatio: number): void {
    if (this.disposed) return;
    const w = Math.max(1, Math.round(width * pixelRatio)),
      h = Math.max(1, Math.round(height * pixelRatio));
    // Dense screens hide stairsteps, so they need fewer samples per pixel.
    const samples = Math.min(this.sampleCap, w * h > 2.4e6 ? 2 : 4);
    if (this.scene.samples !== samples) {
      this.scene.samples = samples;
      this.scene.dispose();
    }
    this.scene.setSize(w, h);
    const scaled = (n: number) => [Math.max(1, w >> n), Math.max(1, h >> n)] as const;
    for (const target of this.shade) target.setSize(...scaled(1));
    for (const target of this.shafts) target.setSize(...scaled(2));
    this.glow.forEach((target, i) => target.setSize(...scaled(i + 1)));
  }

  render(scene: THREE.Scene, camera: THREE.Camera, thermal = false): void {
    if (this.disposed) return;
    const gl = this.renderer.instance;
    gl.info.reset();
    if ((!this.enabled && !thermal) || !(camera instanceof THREE.PerspectiveCamera)) {
      this.renderer.render(scene, camera);
      return;
    }
    gl.setRenderTarget(this.scene);
    gl.render(scene, camera);
    if (thermal) {
      this.draw(gl, this.thermal, null);
      return;
    }
    const autoClear = gl.autoClear;
    gl.autoClear = false;
    this.drawShade(gl, camera);
    if (this.bloomEnabled) {
      this.drawGlow(gl);
      this.drawShafts(gl, camera);
    }
    const u = this.finish.uniforms;
    u.tGlow!.value = this.bloomEnabled ? this.glow[0]!.texture : this.blank;
    u.tShaft!.value = this.bloomEnabled ? this.shafts[0].texture : this.blank;
    u.toneMappingExposure!.value = gl.toneMappingExposure;
    u.uTick!.value = ((u.uTick!.value as number) + 7.13) % 977;
    this.placeShocks(camera);
    this.placeRush(camera);
    this.draw(gl, this.finish, null);
    gl.autoClear = autoClear;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.scene.depthTexture?.dispose();
    for (const target of [this.scene, ...this.shade, ...this.shafts, ...this.glow])
      target.dispose();
    for (const stage of [
      ...[this.occlusion, this.soften, this.shrink],
      ...[this.grow, this.shaft, this.finish, this.thermal],
    ]) {
      stage.material.dispose();
      stage.quad.dispose();
    }
    this.blank.dispose();
  }

  /** The point on screen the rush heads for; behind the camera, the streaks fade out. */
  private placeRush(camera: THREE.PerspectiveCamera) {
    const { uRush, uRushAt } = this.finish.uniforms;
    const ahead = camera.getWorldDirection(this.gaze).dot(this.rushDirection);
    const amount = this.rush * THREE.MathUtils.smoothstep(ahead, -0.2, 0.4);
    uRush!.value = amount;
    if (amount <= 0.001) return;
    camera.getWorldPosition(this.sunPoint).addScaledVector(this.rushDirection, 60).project(camera);
    pair(uRushAt).set(
      THREE.MathUtils.clamp(this.sunPoint.x * 0.5 + 0.5, -0.2, 1.2),
      THREE.MathUtils.clamp(this.sunPoint.y * 0.5 + 0.5, -0.2, 1.2),
    );
  }

  private placeShocks(camera: THREE.PerspectiveCamera) {
    const { uShock, uAspect } = this.finish.uniforms;
    uAspect!.value = camera.aspect;
    const slots = uShock!.value as THREE.Vector4[];
    const reach = 0.5 * camera.projectionMatrix.elements[5];
    slots.forEach((slot, i) => {
      const lens = this.shocks?.lenses[i];
      const progress = lens ? this.shocks!.progress(lens) : 1;
      slot.w = 0;
      if (!lens || progress <= 0 || progress >= 1) return;
      const depth = -this.sunPoint.copy(lens.at).applyMatrix4(camera.matrixWorldInverse).z;
      if (depth < 0.6) return;
      const radius = (lens.radius * (1 - (1 - progress) ** 2.6) * reach) / depth;
      this.sunPoint.applyMatrix4(camera.projectionMatrix);
      slot.set(
        this.sunPoint.x * 0.5 + 0.5,
        this.sunPoint.y * 0.5 + 0.5,
        radius,
        lens.strength * (1 - progress) ** 1.4 * Math.min(0.034, radius * 0.12),
      );
    });
  }

  private draw(gl: THREE.WebGLRenderer, stage: Stage, target: THREE.WebGLRenderTarget | null) {
    gl.setRenderTarget(target);
    stage.quad.render(gl);
  }

  private drawShade(gl: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera) {
    const [first, second] = this.shade;
    const e = camera.projectionMatrix.elements;
    const { uTexel, uLens } = this.occlusion.uniforms;
    pair(uTexel).set(1 / this.scene.width, 1 / this.scene.height);
    (uLens!.value as THREE.Vector4).set(camera.near, camera.far, 1 / e[0], 1 / e[5]);
    this.draw(gl, this.occlusion, first);
    const { tSource, uStep } = this.soften.uniforms;
    tSource!.value = first.texture;
    pair(uStep).set(1 / first.width, 0);
    this.draw(gl, this.soften, second);
    tSource!.value = second.texture;
    pair(uStep).set(0, 1 / first.height);
    this.draw(gl, this.soften, first);
  }

  private drawGlow(gl: THREE.WebGLRenderer) {
    const down = this.shrink.uniforms,
      up = this.grow.uniforms;
    let source: THREE.WebGLRenderTarget = this.scene;
    this.glow.forEach((target, i) => {
      down.tSource!.value = source.texture;
      pair(down.uTexel).set(1 / source.width, 1 / source.height);
      down.uKnee!.value = i ? 0 : 1.05;
      this.draw(gl, this.shrink, target);
      source = target;
    });
    for (let i = GLOW_LEVELS - 1; i > 0; i--) {
      const from = this.glow[i]!;
      up.tSource!.value = from.texture;
      pair(up.uTexel).set(1 / from.width, 1 / from.height);
      up.uGain!.value = 0.82;
      this.draw(gl, this.grow, this.glow[i - 1]!);
    }
  }

  private drawShafts(gl: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera) {
    const sun = this.weather.uniforms.uSunDirection.value;
    const facing = camera.getWorldDirection(this.gaze).dot(sun);
    const strength = THREE.MathUtils.smoothstep(facing, 0.35, 0.9) * this.weather.sunlight;
    this.finish.uniforms.uShaft!.value = strength * 0.17;
    if (strength <= 0) return;
    camera.getWorldPosition(this.sunPoint).addScaledVector(sun, 100).project(camera);
    const u = this.shaft.uniforms;
    pair(u.uSun).set(this.sunPoint.x * 0.5 + 0.5, this.sunPoint.y * 0.5 + 0.5);
    u.uAspect!.value = camera.aspect;
    const [first, second] = this.shafts;
    u.uSeed!.value = true;
    u.tSource!.value = this.blank;
    this.draw(gl, this.shaft, first);
    u.uSeed!.value = false;
    for (const [from, to, stride] of [
      [first, second, 0.016],
      [second, first, 0.095],
    ] as const) {
      u.tSource!.value = from.texture;
      u.uStride!.value = stride;
      this.draw(gl, this.shaft, to);
    }
  }
}
