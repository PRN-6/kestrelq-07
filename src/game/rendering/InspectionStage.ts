import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { TIDE_CATALOG, type TideUnitId } from '@/game/entities/enemies/TideCatalog';
import type { TideRig } from '@/game/entities/enemies/TideRig';
import { poseFor, type KestrelModels, type RigPose } from '@/game/entities/mech/KestrelRig';
import { disposeObject3D } from '@/utils/dispose';
import type { Renderer } from './Renderer';

export const VIEWS = ['Perspective', 'Front', 'Side', 'Rear', 'Top'] as const;
export type View = (typeof VIEWS)[number];
export type InspectionSubject = 'player' | TideUnitId;

const angles: Record<View, [number, number]> = {
  Perspective: [0.433, 0.31],
  Front: [0, 0.082],
  Side: [Math.PI / 2, 0.092],
  Rear: [Math.PI, 0.125],
  Top: [0, Math.PI / 2 - 0.001],
};

function deckMaterial(feet: THREE.Vector3[]) {
  return new THREE.ShaderMaterial({
    uniforms: { feet: { value: feet } },
    vertexShader: `
    varying vec2 coord;
    void main(){
      vec4 point = modelMatrix*vec4(position,1.);
      coord=point.xz;
      gl_Position=projectionMatrix*viewMatrix*point;
    }`,
    fragmentShader: `
    varying vec2 coord;
    uniform vec3 feet[4];
    float line(float dist,float width){
      return 1.-smoothstep(width,width+fwidth(dist),abs(dist));
    }
    void main(){
      vec2 p=coord;
      float d=length(p);
      vec2 steps=abs(fract(p+.5)-.5)/max(fwidth(p),vec2(.0001));
      float grid=1.-min(min(steps.x,steps.y),1.);
      float fade=1.-smoothstep(4.,12.,d);
      float polar=atan(p.y,p.x);
      float ticks=abs(fract(atan(p.y,p.x)*28.6478898+.5)-.5);
      float seg=abs(fract(polar*1.9098593+.5)-.5);
      float markings=line(d-4.17,.005)*.6+line(d-4.38,.003)*.32+
        line(d-4.285,.046)*(1.-smoothstep(.038,.085,ticks))*.68;
      float dash=line(d-4.17,.017)*(1.-step(.065,seg));
      float hub=line(d-1.05,.004)*.35+line(d-1.14,.012)*.13;
      float ao=1.-.54*exp(-.33*d*d);
      for(int i=0;i<4;i++){
        vec2 q=p-feet[i].xz;
        ao*=1.-.8*exp(-dot(q,q)*9.-abs(feet[i].y)*5.);
      }
      vec3 color=mix(vec3(.010,.014,.017), vec3(.073,.087,.096),exp(-.024*d*d));
      color+=vec3(.022,.033,.038)*grid*fade;
      color+=vec3(.064,.081,.086)*(markings+hub)*fade;
      color+=vec3(.53,.283,.061)*dash;
      gl_FragColor=vec4(color*ao,1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
  });
}

export class InspectionStage {
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(35, 1, 0.035, 240);
  private readonly controls: OrbitControls;
  private readonly key = new THREE.DirectionalLight('#fff1d9', 3.1);
  private readonly guides = new THREE.Group();
  private readonly wire = new THREE.MeshBasicMaterial({ color: '#becfda', wireframe: true });
  private _models: KestrelModels;
  private readonly footPoints = Array.from({ length: 4 }, () => new THREE.Vector3());
  private readonly pmrem: THREE.WebGLRenderTarget;
  private readonly pad = new THREE.Group();
  private readonly materials = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
  private readonly tideRigs: Partial<Record<TideUnitId, TideRig>>;
  private subject: InspectionSubject = 'player';
  private view: View = 'Perspective';
  private bounds = { left: 0, top: 0, width: 1, height: 1 };
  private extent = 1;
  private readonly helpers: THREE.AxesHelper[] = [];
  private readonly box = new THREE.Box3();
  private readonly soleBox = new THREE.Box3();

  constructor(
    private readonly renderer: Renderer,
    initialModels: KestrelModels,
    tideRigs: Partial<Record<TideUnitId, TideRig>> = {},
  ) {
    this._models = initialModels;
    this.tideRigs = tideRigs;
    const room = new RoomEnvironment();
    const pmrem = new THREE.PMREMGenerator(renderer.instance);
    this.pmrem = pmrem.fromScene(room, 0.04);
    pmrem.dispose();
    room.dispose();
    this.scene.environment = this.environment;
    this.scene.environmentIntensity = 0.9;
    this.scene.background = new THREE.Color('#0b1013');
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(440, 440), deckMaterial(this.footPoints));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.004;
    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(22, 22),
      new THREE.ShadowMaterial({ opacity: 0.54 }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.receiveShadow = true;
    shadow.position.y = -0.002;
    this.pad.add(ground, shadow);
    this.key.position.set(-4, 8, -5);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(2048, 2048);
    Object.assign(this.key.shadow.camera, {
      top: 6.5,
      bottom: -6.5,
      left: -6.5,
      right: 6.5,
      near: 0.2,
      far: 26,
    });
    this.key.shadow.camera.updateProjectionMatrix();
    this.key.shadow.bias = -0.00018;
    this.key.shadow.normalBias = 0.009;
    this.key.shadow.radius = 3;
    const rim = new THREE.DirectionalLight('#c3e3ff', 3.35);
    rim.position.set(4, 4, 5);
    const fill = new THREE.HemisphereLight('#d4eaff', '#796d60', 0.87);
    this.scene.add(this.pad, initialModels.object, this.guides, this.key, rim, fill);

    for (const rig of Object.values(tideRigs)) {
      if (!rig) continue;
      rig.root.visible = false;
      this.scene.add(rig.root);
      for (const mesh of rig.meshes) {
        this.materials.set(mesh, mesh.material);
      }
    }

    this.guides.visible = false;
    this.controls = new OrbitControls(this.camera, renderer.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.11;
    this.controls.minDistance = 1.2;
    this.controls.maxDistance = 64;
    this.controls.maxPolarAngle = Math.PI * 0.498;
    this.controls.enabled = false;
    this.controls.autoRotateSpeed = 1.2;
    for (const level of initialModels.levels) {
      for (const mesh of level.meshes) this.materials.set(mesh, mesh.material);
    }
    for (let i = 0; i < 32; i++) {
      const axes = new THREE.AxesHelper(0.42);
      axes.renderOrder = 3;
      const material = axes.material as THREE.LineBasicMaterial;
      material.depthTest = false;
      material.transparent = true;
      this.guides.add(axes);
      this.helpers.push(axes);
    }
    this.configure(poseFor(), 0, false, false, 100);
  }

  get environment() {
    return this.pmrem.texture;
  }

  get models(): KestrelModels {
    return this._models;
  }

  get triangles() {
    if (this.subject === 'player') {
      return this._models.rig.triangles;
    }
    return this.tideRigs[this.subject]?.triangles ?? 0;
  }

  setPlayerModels(nextModels: KestrelModels): void {
    for (const level of this._models.levels) {
      for (const mesh of level.meshes) this.materials.delete(mesh);
    }
    this._models.object.removeFromParent();
    this._models = nextModels;
    nextModels.object.visible = this.subject === 'player';
    this.scene.add(nextModels.object);
    for (const level of nextModels.levels) {
      for (const mesh of level.meshes) this.materials.set(mesh, mesh.material);
    }
    if (this.subject === 'player') this.setView(this.view);
  }

  get activeSubject(): InspectionSubject {
    return this.subject;
  }

  setSubject(subject: InspectionSubject): void {
    this.subject = subject;
    this.models.object.visible = subject === 'player';
    for (const [id, rig] of Object.entries(this.tideRigs)) {
      if (rig) {
        rig.root.visible = id === subject;
      }
    }
    this.setView(this.view);
  }

  setActive(active: boolean) {
    this.controls.enabled = active;
  }

  rotate(auto: boolean) {
    this.controls.autoRotate = auto;
  }

  frame(rect: DOMRect) {
    this.bounds = rect;
    this.setView(this.view);
  }

  setView(view: View) {
    this.view = view;
    const { left, top, width, height } = this.bounds;
    const w = this.renderer.width;
    const h = this.renderer.height;
    const [azimuth, elevation] = angles[view];
    const iso = view === 'Perspective';
    const overhead = view === 'Top';

    if (this.subject === 'player') {
      this.extent = Math.min(
        width / (view === 'Side' ? 8.85 : 8.4),
        height / (overhead ? 8.5 : iso ? 6.05 : 4.65),
      );
      const distance = iso ? 15.3 : 30;
      this.camera.fov = (2 * Math.atan(h / (2 * distance * this.extent)) * 180) / Math.PI;
      this.camera.setViewOffset(w, h, w / 2 - left - width / 2, h / 2 - top - height / 2, w, h);
      this.controls.target.set(0, iso ? 1.04 : 1.55, view === 'Side' || overhead ? -0.46 : 0);
      this.camera.position
        .setFromSphericalCoords(distance, Math.PI / 2 - elevation, azimuth - Math.PI)
        .add(this.controls.target);
    } else {
      const spec = TIDE_CATALOG[this.subject];
      const scaleSpan = spec.inspectionCamDistance * 0.72;
      this.extent = Math.min(width / scaleSpan, height / (scaleSpan * 0.68));
      const distance = iso ? spec.inspectionCamDistance * 1.45 : spec.inspectionCamDistance * 2.4;
      this.camera.fov = (2 * Math.atan(h / (2 * distance * this.extent)) * 180) / Math.PI;
      this.camera.setViewOffset(w, h, w / 2 - left - width / 2, h / 2 - top - height / 2, w, h);
      this.controls.target.set(0, spec.inspectionTargetY, 0);
      this.camera.position
        .setFromSphericalCoords(distance, Math.PI / 2 - elevation, azimuth - Math.PI)
        .add(this.controls.target);
    }

    const rotating = this.controls.autoRotate;
    this.controls.autoRotate = false;
    this.controls.update();
    this.controls.autoRotate = rotating;
  }

  configure(pose: RigPose, lod: number, wire: boolean, pivots: boolean, intensity: number) {
    this.guides.visible = pivots;
    for (const helper of this.helpers) helper.visible = false;

    if (this.subject === 'player') {
      const rig = this.models.select(lod);
      const { turretPivot, barrelElevationPivot, chassis } = rig.handles;
      rig.apply(pose);
      this.models.object.position.y = 0;
      this.models.object.updateMatrixWorld(true);
      this.box.makeEmpty();
      for (const { sole } of rig.links) {
        this.box.union(this.soleBox.setFromObject(sole, true));
      }
      this.models.object.position.y = Math.max(0, -this.box.min.y);
      this.models.object.updateMatrixWorld(true);
      const joints = [chassis, turretPivot, barrelElevationPivot];
      rig.links.forEach(({ leg }, index) => {
        joints.push(leg.hip, leg.knee, leg.foot);
        const padPoint = this.footPoints[index]!;
        const contact = leg.foot.getObjectByName('Leg_' + leg.id + '_Contact');
        if (contact) contact.getWorldPosition(padPoint);
        else leg.foot.getWorldPosition(padPoint).y -= 0.22;
      });
      if (pivots) {
        joints.forEach((pivot, i) => {
          const helper = this.helpers[i];
          if (!helper) return;
          helper.visible = true;
          pivot.getWorldPosition(helper.position);
          pivot.getWorldQuaternion(helper.quaternion);
        });
      }
    } else {
      const tide = this.tideRigs[this.subject];
      if (tide) {
        tide.applyNeutral(pose.height, pose.pitch, pose.roll);
        tide.setTurret(pose.traverse, pose.elevation);
        const joints: THREE.Object3D[] = [tide.chassis];
        if (tide.turretYaw) joints.push(tide.turretYaw);
        if (tide.turretPitch) joints.push(tide.turretPitch);
        tide.links.forEach((link, idx) => {
          joints.push(link.hip, link.knee, link.foot);
          if (idx < 4) {
            link.foot.getWorldPosition(this.footPoints[idx]!);
            this.footPoints[idx]!.y -= link.soleOffset;
          }
        });
        if (pivots) {
          joints.forEach((pivot, i) => {
            const helper = this.helpers[i];
            if (!helper) return;
            helper.visible = true;
            pivot.getWorldPosition(helper.position);
            pivot.getWorldQuaternion(helper.quaternion);
          });
        }
      }
    }

    this.key.intensity = intensity * 0.026;
    this.scene.environmentIntensity = intensity * 0.0075;
    for (const [mesh, original] of this.materials) {
      mesh.material = wire ? this.wire : original;
    }
    this.key.shadow.needsUpdate = true;
  }

  render(dt: number) {
    const { width: w, height: h, instance } = this.renderer;
    if (this.camera.view?.fullWidth !== w || this.camera.view.fullHeight !== h)
      this.setView(this.view);
    this.controls.update(Math.min(0.1, dt));
    this.key.shadow.autoUpdate = false;
    instance.info.reset();
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.controls.dispose();
    this.key.dispose();
    this.pmrem.dispose();
    this.wire.dispose();
    disposeObject3D(this.pad);
    disposeObject3D(this.guides);
    this.materials.clear();
    this.scene.clear();
  }
}
