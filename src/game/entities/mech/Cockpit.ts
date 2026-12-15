import * as THREE from 'three';
import type { CockpitCameraMode } from '@/game/camera/CockpitCameraMode';
import type { AssetManager } from '@/game/core/AssetManager';
import type { EventBus } from '@/game/core/EventBus';
import type { EnemyRegistry } from '@/game/entities/enemies/EnemyRegistry';
import { EnemyUnit } from '@/game/entities/enemies/EnemyUnit';
import {
  CABIN_DEPTH,
  createCabinMaterial,
  createCockpitUniforms,
  createGlass,
  type CockpitUniforms,
  type Pane,
} from '@/game/entities/mech/CockpitFinish';
import {
  CockpitInstruments,
  createPlacards,
  type PlacardSpec,
  type ScreenSpec,
} from '@/game/entities/mech/CockpitInstruments';
import { OwnLegs } from '@/game/entities/mech/CockpitLegs';
import type { PlayerMechProxy } from '@/game/entities/player/PlayerMechProxy';
import type { InputManager } from '@/game/input/InputManager';
import { COLLISION_GROUPS } from '@/game/physics/CollisionGroups';
import type { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import { SUN_DIRECTION } from '@/game/rendering/atmosphereChunks';
import type { Weather } from '@/game/rendering/Weather';
import { GROUND_COVER_LAYER } from '@/game/rendering/detailLevels';
import { LEG_IDS } from '@/types/mech';
import { clamp, damp, wrapAngleRadians } from '@/utils/math';

export const COCKPIT_URL = '/assets/models/mech/cockpit.glb';

const FULL_SPEED = 17.5;
const GAUGE_SWEEP = 4.4;
const LAMP_COLORS = {
  off: new THREE.Color('#1a1712'),
  green: new THREE.Color('#8fe06a').multiplyScalar(1.5),
  amber: new THREE.Color('#ffab2e').multiplyScalar(1.8),
  red: new THREE.Color('#ff4526').multiplyScalar(2),
};

/** What the model builder stores next to the geometry. */
interface CabinExtras {
  readonly panes: readonly (readonly (readonly number[])[])[];
  readonly screens: readonly ScreenSpec[];
  readonly lamps: readonly (readonly number[])[];
  readonly labels: readonly PlacardSpec[];
  readonly gauge: readonly number[];
}

export interface CockpitContext {
  readonly weather?: Weather;
  readonly scene: THREE.Scene;
  readonly camera: THREE.Camera;
  readonly view: CockpitCameraMode;
  readonly mech: PlayerMechProxy;
  readonly enemies: EnemyRegistry;
  readonly input: InputManager;
  readonly physics: PhysicsWorld;
  readonly events: EventBus;
  readonly chassisCode?: string;
  readonly topSpeedMps?: number;
}

/**
 * The pilot's cabin around the first-person camera: canopy, controls and live
 * displays. While the pilot sits inside, the outer hull is left out of their
 * own view but keeps casting its shadow and showing up in puddles.
 */
export class Cockpit {
  readonly object = new THREE.Group();
  readonly instruments: CockpitInstruments;

  private readonly uniforms: CockpitUniforms;
  private readonly cabin: THREE.MeshStandardMaterial;
  private readonly glass: THREE.Mesh;
  private readonly lamps: THREE.InstancedMesh;
  private readonly placards: THREE.Mesh;
  private readonly sticks: readonly [THREE.Object3D, THREE.Object3D];
  private readonly needle: THREE.Object3D;
  private readonly tags: THREE.Object3D;
  private readonly legs: OwnLegs;
  private readonly dialAxis = new THREE.Vector3();
  private readonly unsubscribe: (() => void)[];

  private active = false;
  /** Frames left in which the hidden cabin is drawn once to prepare its shaders. */
  private warmup = 3;
  private sunCheck = 0;
  private sunVisible = 1;
  private flash = 0;
  private cannon = 1;
  private needleAngle = 0;
  private lastYaw = 0;
  private lastPitch = 0;
  private readonly stick = { moveX: 0, moveY: 0, aimX: 0, aimY: 0, kick: 0 };
  private readonly swing = { x: 0, z: 0, vx: 0, vz: 0 };
  private readonly feet = LEG_IDS.map(() => ({ at: new THREE.Vector3(), speed: 0 }));
  private readonly previousPosition = new THREE.Vector3();
  private readonly velocity = new THREE.Vector3();

  private readonly at = new THREE.Vector3();
  private readonly push = new THREE.Vector3();
  private readonly turn = new THREE.Quaternion();

  constructor(
    model: THREE.Group,
    private readonly context: CockpitContext,
  ) {
    const extras = findExtras(model);
    const panes = extras.panes.map(
      (pane) => pane.map((p) => new THREE.Vector3().fromArray(p)) as unknown as Pane,
    );
    this.uniforms = createCockpitUniforms(panes);
    this.cabin = createCabinMaterial(this.uniforms);
    this.object.name = 'Cockpit';

    const cabin = model.clone();
    this.object.add(cabin);
    const part = (name: string): THREE.Object3D => {
      const node = cabin.getObjectByName(name);
      if (!node) throw new Error('Cockpit model is missing ' + name);
      return node;
    };
    this.sticks = [part('Stick_L'), part('Stick_R')];
    this.needle = part('Needle');
    this.tags = part('Tags');
    this.dialAxis.set(0, 0, 1).transformDirection(new THREE.Matrix4().fromArray(extras.gauge));
    cabin.traverse((node) => {
      if (node instanceof THREE.Mesh) (node as THREE.Mesh).material = this.cabin;
    });

    this.instruments = new CockpitInstruments(
      extras.screens,
      context.chassisCode ?? 'Q-07',
      this.uniforms.uTime,
      context.mech.spec.weapon.shortName.toUpperCase(),
    );
    this.object.add(this.instruments.group);
    this.lamps = createLamps(extras.lamps);
    this.object.add(this.lamps);
    this.placards = createPlacards(extras.labels);
    this.object.add(this.placards);
    this.glass = createGlass(panes, this.uniforms);
    this.object.add(this.glass);

    this.object.traverse((node) => {
      // Only the pilot's own eyes see the cabin, never a puddle.
      node.layers.set(GROUND_COVER_LAYER);
      node.frustumCulled = false;
      // Walls first: they cover most of the picture and save drawing behind them.
      node.renderOrder = node === this.glass ? 60 : node === this.placards ? -10 : -20;
    });
    this.object.visible = false;
    context.scene.add(this.object);

    context.view.attach(() => context.mech.rig.cameraAnchor);
    this.hideHull();
    this.legs = new OwnLegs(context.mech.models.levels[0]!, context.camera);
    const { readings } = this.instruments;
    this.unsubscribe = [
      context.events.on('combat:target', ({ target }) => (readings.target = target)),
      context.events.on('combat:status', (status) => {
        readings.hostiles = status.hostilesRemaining;
        readings.hostilesTotal = status.hostilesTotal;
      }),
      context.events.on('reticle:updated', (r) => {
        readings.range = r.rangeMeters;
        readings.aligned = r.aligned;
        readings.elevationLimit = r.outOfElevationLimits;
        readings.gunX = r.gunOffsetPxX;
        readings.gunY = r.gunOffsetPxY;
        readings.grappleLeft = r.grappleLeft;
        readings.grappleRight = r.grappleRight;
        if (r.cannonReadyRatio < this.cannon - 0.5) this.fired();
        this.cannon = readings.cannon = r.cannonReadyRatio;
      }),
    ];
  }

  static async load(assets: AssetManager): Promise<THREE.Group> {
    return (await assets.loadGLTF(COCKPIT_URL)).scene;
  }

  /** Call after the camera and the gun have moved. */
  update(dt: number, active: boolean): void {
    const entered = active && !this.active;
    this.active = active;
    this.object.visible = active || this.warmup > 0;
    if (!active) {
      this.legs.setActive(this.warmup > 0);
      if (this.warmup > 0) this.warmup--;
      this.object.scale.setScalar(0);
      return;
    }
    const { view, camera, mech } = this.context;
    this.object.scale.setScalar(1);
    this.object.position.copy(view.cabinPosition);
    this.object.quaternion.copy(view.cabinQuaternion);
    this.object.updateMatrixWorld(true);
    this.uniforms.uToCabin.value
      .copy(this.object.matrixWorld)
      .invert()
      .multiply(camera.matrixWorld);
    this.turn.copy(view.cabinQuaternion).invert();
    this.uniforms.uSun.value
      .copy(this.context.weather?.uniforms.uSunDirection.value ?? SUN_DIRECTION)
      .applyQuaternion(this.turn);
    this.uniforms.uTime.value += dt;
    this.uniforms.uRain.value = this.context.weather?.uniforms.uRain.value ?? 0;
    this.uniforms.uNight.value = this.context.weather?.uniforms.uNight.value ?? 0;

    if (entered) {
      this.previousPosition.copy(mech.object3D.position);
      this.velocity.set(0, 0, 0);
      this.lastYaw = view.yaw;
      this.lastPitch = view.pitch;
      this.sunCheck = 0;
    }
    this.legs.setActive(true);
    this.legs.update(dt, view.cabinPosition, view.yaw, view.pitch, entered);
    this.updateSun(dt, entered);
    this.flash *= Math.exp(-16 * dt);
    this.uniforms.uFlash.value = this.flash;
    this.updateReadings(dt, entered);
    this.moveControls(dt);
    this.swingTags(dt);
    this.updateLamps();
    this.instruments.refresh(entered);
  }

  dispose(): void {
    for (const off of this.unsubscribe) off();
    this.legs.dispose();
    this.instruments.dispose();
    this.cabin.dispose();
    this.glass.geometry.dispose();
    (this.glass.material as THREE.Material).dispose();
    this.lamps.geometry.dispose();
    (this.lamps.material as THREE.Material).dispose();
    this.lamps.dispose();
    this.placards.geometry.dispose();
    const print = this.placards.material as THREE.MeshBasicMaterial;
    print.map?.dispose();
    print.dispose();
    this.uniforms.uField.value.dispose();
    this.object.removeFromParent();
  }

  private fired(): void {
    this.flash = 0.55;
    this.stick.kick = 1;
    this.swing.vz += 2.4;
    this.swing.vx += (Math.sin(this.uniforms.uTime.value * 91) || 0.4) * 1.2;
  }

  /** Leaves the hull out of the pilot's view only, without touching its shadow. */
  private hideHull(): void {
    for (const rig of this.context.mech.models.levels) {
      const { chassis, turretPivot, legs } = rig.handles;
      const outside = new Set<THREE.Object3D>([turretPivot, ...LEG_IDS.map((id) => legs[id].root)]);
      // The Longbow's overhead rail crosses the pilot's sight line at low elevation.
      if (this.context.mech.spec.id === 'sniper') outside.delete(turretPivot);
      const visit = (node: THREE.Object3D): void => {
        if (outside.has(node)) return;
        if (node instanceof THREE.Mesh) {
          const range = { start: 0, count: Infinity };
          node.onBeforeRender = (_renderer, _scene, camera, geometry: THREE.BufferGeometry) => {
            range.start = geometry.drawRange.start;
            range.count = geometry.drawRange.count;
            if (this.active && camera === this.context.camera) geometry.setDrawRange(0, 0);
          };
          node.onAfterRender = (_renderer, _scene, _camera, geometry: THREE.BufferGeometry) =>
            geometry.setDrawRange(range.start, range.count);
        }
        for (const child of node.children) visit(child);
      };
      visit(chassis);
    }
  }

  private updateSun(dt: number, snap: boolean): void {
    this.sunCheck -= dt;
    if (this.sunCheck <= 0) {
      this.sunCheck = 0.12;
      const sun = this.context.weather?.uniforms.uSunDirection.value ?? SUN_DIRECTION;
      const blocked = this.context.physics.castRay(this.object.position, sun, 160, {
        solid: true,
        filterGroups: COLLISION_GROUPS.CAMERA_RAY_FILTER,
        excludeRigidBody: this.context.mech.getExcludeRigidBody(),
      });
      this.sunVisible = blocked ? 0 : 1;
    }
    const { uSunlight } = this.uniforms;
    const sunlight = this.sunVisible * (this.context.weather?.sunlight ?? 1);
    uSunlight.value = snap ? sunlight : damp(uSunlight.value, sunlight, 9, dt);
  }

  private updateReadings(dt: number, entered: boolean): void {
    const { view, mech, enemies, input } = this.context;
    const { readings } = this.instruments;
    const origin = mech.object3D.position;
    readings.time = this.uniforms.uTime.value;
    readings.viewYaw = view.yaw;
    readings.hullYaw = mech.object3D.rotation.y;
    readings.speed = mech.speedMps;
    readings.grounded = mech.isGrounded;
    readings.boosting = input.isActionHeld('boost') && mech.speedMps > 10;

    LEG_IDS.forEach((id, i) => {
      const foot = this.feet[i]!;
      mech.rig.legs[id].foot.getWorldPosition(this.at);
      if (dt > 0 && !entered)
        foot.speed = damp(foot.speed, this.at.distanceTo(foot.at) / dt, 24, dt);
      foot.at.copy(this.at);
      readings.feet[i as 0 | 1 | 2 | 3] = mech.isGrounded && foot.speed < 1.1;
    });

    const sin = Math.sin(view.yaw);
    const cos = Math.cos(view.yaw);
    readings.contacts.length = 0;
    let alive = 0;
    let total = 0;
    for (const unit of enemies.getAll()) {
      if (!(unit instanceof EnemyUnit) || !unit.stationed) continue;
      total++;
      if (!unit.isDestroyed) alive++;
      unit.getCorePosition(this.at).sub(origin);
      readings.contacts.push({
        right: this.at.x * cos - this.at.z * sin,
        ahead: -this.at.x * sin - this.at.z * cos,
        alive: !unit.isDestroyed,
        marked: unit.id === readings.target?.unitId,
      });
    }
    readings.hostiles = alive;
    readings.hostilesTotal = total;

    const topSpeed = this.context.topSpeedMps ?? FULL_SPEED;
    const wanted = clamp(readings.speed / topSpeed, 0, 1.04) * GAUGE_SWEEP - GAUGE_SWEEP / 2;
    const tremble = readings.speed > 1 ? Math.sin(readings.time * 37) * 0.012 : 0;
    this.needleAngle = entered ? wanted : damp(this.needleAngle, wanted, 7, dt);
    this.needle.quaternion.setFromAxisAngle(this.dialAxis, -this.needleAngle - tremble);
  }

  /** The pilot's hands follow the player's: left one walks, right one aims. */
  private moveControls(dt: number): void {
    const { view, input } = this.context;
    const { stick } = this;
    const move = input.getMoveAxis();
    stick.moveX = damp(stick.moveX, move.x, 13, dt);
    stick.moveY = damp(stick.moveY, move.y, 13, dt);
    const rate = dt > 0 ? 1 / dt : 0;
    const yawRate = wrapAngleRadians(view.yaw - this.lastYaw) * rate;
    const pitchRate = (view.pitch - this.lastPitch) * rate;
    this.lastYaw = view.yaw;
    this.lastPitch = view.pitch;
    stick.aimX = damp(stick.aimX, clamp(-yawRate * 0.4, -1, 1), 11, dt);
    stick.aimY = damp(stick.aimY, clamp(-pitchRate * 0.6, -1, 1), 11, dt);
    stick.kick *= Math.exp(-11 * dt);
    this.sticks[0].rotation.set(-stick.moveY * 0.2 + stick.kick * 0.05, 0, -stick.moveX * 0.2);
    this.sticks[1].rotation.set(-stick.aimY * 0.16 + stick.kick * 0.12, 0, -stick.aimX * 0.2);
  }

  /** Name tags on a chain: a pendulum driven by the way the cabin is thrown about. */
  private swingTags(dt: number): void {
    if (dt <= 0) return;
    const step = Math.min(dt, 1 / 30);
    const position = this.object.position;
    this.push.subVectors(position, this.previousPosition).divideScalar(dt);
    this.previousPosition.copy(position);
    this.at.subVectors(this.push, this.velocity).divideScalar(dt).clampLength(0, 45);
    this.velocity.copy(this.push);
    this.at.y += 9.81;
    this.at.applyQuaternion(this.turn);
    const { swing } = this;
    const length = 0.07;
    // Gravity and acceleration pull together; each axis swings on its own.
    const pull = Math.max(4, this.at.y);
    const limit = (v: number): number => clamp(v, -60, 60);
    swing.vx += (limit(this.at.x * 0.5) / length - (pull / length) * swing.x * 0.5) * step;
    swing.vz += (limit(this.at.z * 0.5) / length - (pull / length) * swing.z * 0.5) * step;
    const drag = Math.exp(-1.7 * step);
    swing.vx *= drag;
    swing.vz *= drag;
    swing.x = clamp(swing.x + swing.vx * step, -0.9, 0.9);
    swing.z = clamp(swing.z + swing.vz * step, -0.9, 0.9);
    this.tags.rotation.set(swing.z, 0, -swing.x);
  }

  private updateLamps(): void {
    const { readings } = this.instruments;
    const blink = Math.sin(readings.time * 14) > 0;
    const cable = (state: string): keyof typeof LAMP_COLORS =>
      state === 'attached' || state === 'pulling' ? 'amber' : state === 'miss' ? 'red' : 'off';
    const states: (keyof typeof LAMP_COLORS)[] = [
      cable(readings.grappleLeft),
      cable(readings.grappleRight),
      readings.grounded ? 'off' : 'amber',
      readings.cannon >= 0.99 ? 'green' : blink ? 'amber' : 'off',
      readings.target ? 'red' : 'off',
      readings.elevationLimit && blink ? 'amber' : 'off',
    ];
    states.forEach((state, i) => {
      if (i < this.lamps.count) this.lamps.setColorAt(i, LAMP_COLORS[state]);
    });
    if (this.lamps.instanceColor) this.lamps.instanceColor.needsUpdate = true;
  }
}

function findExtras(model: THREE.Object3D): CabinExtras {
  let found: CabinExtras | undefined;
  model.traverse((node) => {
    if (node.userData.panes) found = node.userData as CabinExtras;
  });
  if (!found) throw new Error('Cockpit model carries no layout data');
  return found;
}

function createLamps(matrices: readonly (readonly number[])[]): THREE.InstancedMesh {
  const geometry = new THREE.SphereGeometry(0.0092, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2);
  geometry.rotateX(Math.PI / 2).scale(1, 1, 0.5);
  const material = new THREE.MeshBasicMaterial({ name: 'Cockpit_Lamps', fog: false });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vDome;')
      .replace(
        '#include <project_vertex>',
        '#include <project_vertex>\nvDome = normal.z;' + CABIN_DEPTH,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vDome;')
      .replace(
        '#include <color_fragment>',
        '#include <color_fragment>\ndiffuseColor.rgb *= 0.35 + 0.85 * vDome * vDome;',
      );
  };
  material.customProgramCacheKey = () => 'cockpit-lamps';
  const lamps = new THREE.InstancedMesh(geometry, material, matrices.length);
  lamps.name = 'Cockpit_Lamps';
  matrices.forEach((matrix, i) => {
    lamps.setMatrixAt(i, new THREE.Matrix4().fromArray(matrix));
    lamps.setColorAt(i, LAMP_COLORS.off);
  });
  return lamps;
}
