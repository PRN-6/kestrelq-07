import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import type { AssetManager } from '@/game/core/AssetManager';
import { ENGINE_CONFIG } from '@/config/engineConfig';
import { KestrelModels } from '@/game/entities/mech/KestrelRig';
import { PLAYER_MECH_CATALOG } from '@/game/entities/mech/PlayerMechCatalog';
import { CollisionLayer, packInteractionGroups } from '@/game/physics/CollisionGroups';
import type { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import {
  QuadrupedLocomotionSystem,
  type FootTouchdownEvent,
} from '@/game/systems/locomotion/QuadrupedLocomotionSystem';
import type { MinigunAim } from '@/game/entities/mech/MinigunRig';
import { ROUNDS_PER_SECOND } from '@/game/systems/combat/Minigun';
import { GrappleSystem } from '@/game/systems/movement/GrappleSystem';
import type { Vector3Snapshot } from '@/types/engine';
import type { MechState, RoomPlayer } from './messages';
import { StateTrack } from './StateTrack';

function nameplate() {
  if (typeof CanvasRenderingContext2D === 'undefined') return;
  const canvas = document.createElement('canvas');
  canvas.width = 384;
  canvas.height = 70;
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = canvas.getContext('2d');
  } catch {
    ctx = null;
  }
  if (!ctx) return;
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false, toneMapped: false }),
  );
  sprite.position.y = 3.7;
  let last = -1;
  return {
    sprite,
    draw(name: string, hull: number, distance: number) {
      const width = THREE.MathUtils.clamp(distance * 0.18, 3.6, 32);
      sprite.scale.set(width, (width * 70) / 384, 1);
      if (hull === last) return;
      last = hull;
      ctx.clearRect(0, 0, 384, 70);
      ctx.fillStyle = 'rgba(7,18,20,.88)';
      ctx.fillRect(0, 0, 384, 70);
      ctx.font = 'bold 31px monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = hull ? '#b7f5ed' : '#ffa884';
      ctx.fillText(hull ? name : name + ' • DOWN', 192, 42, 360);
      ctx.fillStyle = 'rgba(255,255,255,0.14)';
      ctx.fillRect(0, 63, 384, 7);
      ctx.fillStyle = hull ? '#60dfc3' : '#ffa884';
      ctx.fillRect(0, 63, (384 * hull) / 100, 7);
      map.needsUpdate = true;
    },
    dispose() {
      sprite.material.dispose();
      map.dispose();
    },
  };
}

export interface RemotePilotHooks {
  onPlant?: QuadrupedLocomotionSystem['onPlant'];
  onFootTouchdown?: (position: THREE.Vector3, event: FootTouchdownEvent) => void;
  onFootSlide?: (point: THREE.Vector3, vx: number, vz: number, strength: number) => void;
  /** One minigun round left the barrels. */
  onRound?: (aim: MinigunAim, beat: number, heat: number) => void;
}

export class RemotePilot {
  private track = new StateTrack();
  private readonly root = new THREE.Group();
  private readonly legs: QuadrupedLocomotionSystem;
  private readonly grapples: GrappleSystem;
  private readonly label;
  private model?: KestrelModels;
  private disposed = false;
  private lastAt = -1;
  private lastHeard = -Infinity;
  private recoil = 0;
  private hull = 100;
  private heat = 0;
  private roundsDue = 0;
  private beat = 0;
  private readonly velocity = new THREE.Vector2();
  private readonly gunAim = new THREE.Vector3();
  private readonly gunTurn = new THREE.Quaternion();
  readonly body: RAPIER.RigidBody;
  lastShot = -Infinity;

  constructor(
    readonly pilot: RoomPlayer,
    scene: THREE.Scene,
    private readonly physics: PhysicsWorld,
    assets: AssetManager,
    fallback: KestrelModels,
    private readonly hooks?: RemotePilotHooks,
    opponent = false,
  ) {
    this.root.name = (opponent ? 'Rival • ' : 'Ally • ') + pilot.name;
    // A floating label would give away a rival crouched behind low cover.
    this.label = opponent ? undefined : nameplate();
    this.root.visible = false;
    scene.add(this.root);
    if (this.label) this.root.add(this.label.sprite);
    // A sensor-only hull lets enemies see and hit a teammate. It never pushes
    // a local player or intercepts a friendly shell or cable.
    this.body = physics.world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased().setEnabled(false),
    );
    const groups = packInteractionGroups(CollisionLayer.MECH_BODY, CollisionLayer.SENSOR);
    physics.world.createCollider(
      RAPIER.ColliderDesc.cylinder(0.42, 1.36)
        .setTranslation(0, -0.22, 0)
        .setCollisionGroups(groups),
      this.body,
    );
    physics.world.createCollider(
      RAPIER.ColliderDesc.roundCuboid(0.84, 0.44, 1.32, 0.12)
        .setTranslation(0, 0.56, 0)
        .setCollisionGroups(groups),
      this.body,
    );
    this.legs = new QuadrupedLocomotionSystem(physics, this.body);
    this.legs.onPlant = hooks?.onPlant;
    this.legs.onFootTouchdown = hooks?.onFootTouchdown
      ? (ev) => {
          if (this.root.visible) hooks.onFootTouchdown?.(this.root.position, ev);
        }
      : undefined;
    this.legs.onFootSlide = (point, strength) =>
      hooks?.onFootSlide?.(point, this.velocity.x, this.velocity.y, strength);
    this.grapples = new GrappleSystem(scene, physics);
    const spec = PLAYER_MECH_CATALOG[pilot.mech] ?? PLAYER_MECH_CATALOG.q07;
    void KestrelModels.load(assets, [spec.urls[1]], spec.name)
      .catch(() => (this.disposed ? null : fallback.duplicate()))
      .then((model) => {
        if (!model || this.disposed) return;
        this.model = model;
        this.root.add(model.object);
      });
  }

  get loaded(): boolean {
    return !!this.model;
  }

  get currentHull(): number {
    return this.hull;
  }

  get artilleryRig() {
    return this.root.visible ? this.model?.rig : undefined;
  }

  get isTargetable(): boolean {
    return !this.disposed && this.body.isEnabled();
  }

  ownsBody(handle: number): boolean {
    return this.body.handle === handle;
  }

  getPosition(): Vector3Snapshot {
    const pos = this.body.translation();
    return { x: pos.x, y: pos.y, z: pos.z };
  }

  /** Where its main gun points, as drawn on this screen. */
  get gunDirection(): THREE.Vector3 | null {
    if (!this.model || !this.root.visible) return null;
    const { muzzleAnchor } = this.model.rig.handles;
    return this.gunAim.set(0, 0, -1).applyQuaternion(muzzleAnchor.getWorldQuaternion(this.gunTurn));
  }

  receive(state: MechState, at: number, now: number) {
    if (at <= this.lastAt) return;
    this.lastAt = at;
    this.lastHeard = now;
    this.hull = state.hull;
    this.track.push(state, at, now);
    const [x, y, z] = state.position;
    const pos = { x, y: y + ENGINE_CONFIG.playerProxy.chassisHoverHeight + state.suspension, z };
    this.body.setEnabled(!state.down);
    this.body.setTranslation(pos, true);
    this.body.setNextKinematicTranslation(pos);
  }
  fired() {
    this.recoil = 0.18;
    this.lastShot = performance.now();
  }
  update(dt: number, now: number, eye: THREE.Vector3) {
    if (now - this.lastHeard > 4000) {
      if (this.root.visible || this.body.isEnabled()) this.hide();
      return;
    }
    const sample = this.track.sample(now);
    if (!sample || !this.model) return;
    const { state: s, jumped } = sample;
    this.root.visible = true;
    this.root.position.fromArray(s.position);
    this.root.rotation.y = s.yaw;
    this.velocity.set(s.velocityX, s.velocityZ);
    this.root.updateMatrixWorld(true);
    const rig = this.model.rig;
    const distance = this.root.position.distanceTo(eye);
    this.label?.draw(this.pilot.name, s.hull, distance);
    if (jumped) this.legs.reset(rig, this.root.position, s.yaw);
    this.legs.update(rig, {
      dt,
      rootPosition: this.root.position,
      chassisYawRad: s.yaw,
      velocityX: s.velocityX,
      velocityZ: s.velocityZ,
      yawRateRadPerSec: s.yawRate,
      grounded: s.grounded,
      brace: s.bracing || s.down,
      boosting: s.boosting,
      suspensionCompressionMeters: s.down ? -0.26 : s.suspension,
      terrainPitchDeg: s.terrainPitch,
      terrainRollDeg: s.terrainRoll,
      forwardAccel: s.forwardAccel,
      lateralTurnAccel: s.turnAccel,
      skid: s.down ? 0 : s.skid,
      landingImpactIntensity: 0,
      jumpPhase: s.jumpPhase,
      jumpWindupProgress: s.windup,
      verticalSpeedMps: s.verticalSpeed,
      groundClearanceMeters: s.clearance,
      gaitPhaseRad: s.gaitPhase,
      recoilPitchDeg: this.recoil * 10,
      recoilRollDeg: 0,
      recoilDropMeters: this.recoil * 0.4,
    });
    rig.setTurret(s.traverse, s.elevation, this.recoil);
    this.updateMinigun(s, dt);
    this.recoil = Math.max(0, this.recoil - dt);
    const cables = [this.grapples.left, this.grapples.right];
    s.cables.forEach(({ state, anchor }, i) => {
      const line = cables[i]!;
      if (s.down || state === 'ready') line.release();
      else line.state = state;
      // Drawn every frame, so the hook reels home and the pod stays on the hull.
      line.render(rig, dt, line.state === 'ready' ? undefined : anchor);
    });
  }
  private updateMinigun(s: MechState, dt: number) {
    const gun = this.model!.minigun;
    const firing = s.minigun.firing && !s.down;
    this.heat = THREE.MathUtils.clamp(this.heat + (firing ? dt / 5 : -dt / 3), 0, 1);
    gun.traverse = s.minigun.traverse;
    gun.elevation = s.minigun.elevation;
    gun.pose(this.model!.lod, s.minigun.spin, this.heat, dt);
    // Rebuild the burst here: sending every round would swamp the connection.
    this.roundsDue = firing ? Math.min(6, this.roundsDue + dt * ROUNDS_PER_SECOND) : 0;
    for (; this.roundsDue >= 1; this.roundsDue -= 1)
      this.hooks?.onRound?.(gun.aim, this.beat++, this.heat);
  }
  private hide() {
    this.root.visible = false;
    this.body.setEnabled(false);
    this.grapples.reset();
    this.track = new StateTrack();
  }
  reset() {
    this.hide();
    this.lastAt = -1;
    this.lastShot = this.lastHeard = -Infinity;
    this.recoil = 0;
    this.hull = 100;
    this.roundsDue = this.heat = 0;
  }
  dispose() {
    this.disposed = true;
    this.root.removeFromParent();
    this.model?.minigun.dispose();
    this.grapples.dispose();
    this.label?.dispose();
    this.physics.removeRigidBody(this.body);
  }
}
