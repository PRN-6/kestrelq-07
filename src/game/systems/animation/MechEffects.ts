import * as THREE from 'three';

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

export class MechEffects {
  private readonly smoke = new Layer(160, false);
  private readonly shine = new Layer(96, true);
  private readonly flash = new THREE.PointLight(0xffcc82, 0, 14);
  private readonly fire = new THREE.PointLight(0xff9339, 0, 21);
  private readonly tip = new THREE.Vector3();
  private seed = 73;
  constructor(group: THREE.Group) {
    group.add(this.smoke.mesh, this.shine.mesh, this.flash, this.fire);
  }
  private rand() {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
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
  burst(p: THREE.Vector3, dir: THREE.Vector3) {
    const q = this.tip.copy(p).addScaledVector(dir, 0.39);
    this.flash.position.copy(q);
    this.flash.intensity = 84;
    this.shine.emit(q, 0, 0, 0, 0.14, 3.2, 3.2, 0xff9423, 1);
    this.shine.emit(q, 0, 0, 0, 0.105, 2.1, 2.1, 0xfffac7, 1);
    this.shine.emit(q, 0, 0, 0, 0.15, 6.8, 0.14, 0xffbf55, 0.96);
    for (let j = 0; j < 7; j++) {
      const a = j * 2.4 + 0.18;
      this.shine.emit(
        q,
        0,
        0,
        0,
        0.072 + 0.042 * this.rand(),
        1.9 + this.rand() * 2.8,
        0.2 + 0.33 * this.rand(),
        0xffce61,
        0.96,
        a,
      );
    }
    for (let j = 0; j < 14; j++) {
      const a = (tau * j) / 14;
      this.smoke.emit(
        q,
        dir.x * 0.85 + Math.sin(a) * 1.14,
        dir.y * 0.85 + 0.55 + Math.cos(a) * 0.79,
        dir.z * 0.85 + Math.cos(a) * 0.84,
        0.52 + this.rand() * 0.36,
        1.39 + this.rand(),
        1.28 + this.rand(),
        j % 2 ? 0xad9f8f : 0x867868,
        0.38,
        a,
        0.72,
        0.026 * this.rand(),
      );
    }
  }
  pulseFlash(p: Point, impact: boolean) {
    const size = impact ? 1.55 : 0.85;
    this.shine.emit(p, 0, 0, 0, 0.14, size, size, 0xff4924, 1);
    this.shine.emit(p, 0, 0, 0, 0.1, size * 1.8, size * 0.15, 0xffdeaa, 1);
  }

  impact(p: THREE.Vector3, normal: THREE.Vector3) {
    this.fire.position.copy(p).addScaledVector(normal, 0.86);
    this.fire.intensity = 182;
    this.shine.emit(p, 0, 0.3, 0, 0.235, 7, 7, 0xffbd61, 1);
    this.shine.emit(p, 0, 0.29, 0, 0.195, 14, 0.45, 0xffdec0, 1);
    for (let i = 0; i < 32; i++) {
      const a = i * 2.4,
        d = 0.6 + 2.5 * this.rand(),
        h = 0.6 + this.rand() * 3.8;
      const x = Math.sin(a) * d + normal.x * 0.94,
        z = Math.cos(a) * d + normal.z * 0.94;
      const delay = this.rand() * 0.09;
      this.smoke.emit(
        p,
        x,
        h,
        z,
        1.03 + this.rand() * 0.72,
        3.2 + this.rand() * 1.9,
        3 + this.rand() * 1.9,
        i % 2 ? 0x514a47 : 0x826e61,
        0.73,
        a,
        0.48,
        delay,
      );
      this.shine.emit(
        p,
        x * 0.67,
        h * 0.56,
        z * 0.67,
        0.27 + this.rand() * 0.31,
        2.76,
        2.24,
        i % 2 ? 0xff4206 : 0xff9014,
        0.76,
        a,
        2.13,
        delay,
      );
      this.shine.emit(
        p,
        x * 1.72,
        h * 1.38,
        z * 1.72,
        0.24 + this.rand() * 0.23,
        1.84,
        0.116,
        0xffdf83,
        1,
        0,
        -3,
      );
    }
  }
  update(dt: number) {
    this.smoke.advance(dt);
    this.shine.advance(dt);
    this.flash.intensity *= Math.exp(-25 * dt);
    this.fire.intensity *= Math.exp(-10 * dt);
  }
  reset() {
    this.smoke.reset();
    this.shine.reset();
    this.fire.intensity = this.flash.intensity = 0;
  }
  dispose() {
    this.reset();
    this.smoke.dispose();
    this.shine.dispose();
    this.flash.removeFromParent();
    this.fire.removeFromParent();
    this.flash.dispose();
    this.fire.dispose();
  }
}
