import * as THREE from 'three';
import type { TideFootTarget, TideRig } from '@/game/entities/enemies/TideRig';
import { clamp } from '@/utils/math';

export interface GroundSample {
  readonly point: THREE.Vector3;
  readonly normal: THREE.Vector3;
}

export interface TideCollapseSetup {
  readonly rig: TideRig;
  readonly hullRadius: number;
  /** Direction the killing shell was travelling, world space. */
  readonly push: THREE.Vector3;
  readonly yawRad: number;
  readonly terrainPitchRad: number;
  readonly turretYawRad: number;
  readonly turretPitchRad: number;
  readonly random: () => number;
  readonly sampleGround: (x: number, z: number) => GroundSample;
}

interface FallingLeg {
  readonly id: string;
  readonly from: THREE.Vector3;
  readonly to: THREE.Vector3;
  readonly sole: THREE.Vector3;
  readonly normal: THREE.Vector3;
  readonly delay: number;
  readonly duration: number;
  readonly toeDeg: number;
  readonly limpHip: number;
  readonly limpKnee: number;
}

const GRAVITY = 11.5;
const UP = new THREE.Vector3(0, 1, 0);

/**
 * How high the chassis origin ends up when the hull lies at this attitude,
 * measured on the model itself. The lowest sliver of geometry is allowed to dig
 * into the soil, which looks far heavier than resting on one sharp corner.
 * Simplified meshes keep few vertices along long flat edges, so that sliver
 * can reach deep on a big hull: `maxSink` caps how far the lowest point goes.
 */
export function measureRestHeight(
  rig: TideRig,
  pitch: number,
  roll: number,
  dig: number,
  ignoredShare: number,
  maxSink = Infinity,
): number {
  const hull = rig.chassis.getObjectByName('Hull_Main');
  const tilt = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(pitch, 0, roll)).elements;
  const heights: number[] = [];
  // Armour and lamps load as separate meshes below the hull node.
  hull?.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    const position = (node.geometry as THREE.BufferGeometry).getAttribute('position');
    const stride = Math.max(1, Math.floor(position.count / 2400));
    for (let i = 0; i < position.count; i += stride)
      heights.push(
        tilt[1] * position.getX(i) + tilt[5] * position.getY(i) + tilt[9] * position.getZ(i),
      );
  });
  if (!heights.length) throw new Error('Tide GLB missing required "Hull_Main" mesh');
  heights.sort((a, b) => a - b);
  const sliver = -heights[Math.floor(heights.length * ignoredShare)]! - dig;
  return Math.max(sliver, -heights[0]! - maxSink);
}

function ease(t: number): number {
  const v = clamp(t, 0, 1);
  return v * v * (3 - 2 * v);
}

/**
 * Plays a machine's last movement: the joints give way one after another, the
 * hull drops on its belly, rocks once and stays there. Walkers with four or
 * more legs sink between splayed legs; bipeds topple over onto their backs.
 */
export class TideCollapse {
  elapsed = 0;
  /** Set on the frame the hull reaches the ground. */
  landed = false;
  /** Nothing moves any more, so the owner can stop posing the rig. */
  settled = false;
  turretYawRad: number;
  turretPitchRad: number;

  private readonly setup: TideCollapseSetup;
  private readonly legs: FallingLeg[];
  private readonly feet = new Map<string, TideFootTarget>();
  private readonly biped: boolean;
  readonly restHeight: number;
  private readonly targetPitch: number;
  private readonly targetRoll: number;
  private readonly turretDrift: number;
  private height: number;
  private fallSpeed = 0;
  private pitch: number;
  private roll: number;
  private pitchSpeed = 0;
  private rollSpeed = 0;
  private turretPitchSpeed = 0;
  private readonly muzzle = new THREE.Vector3();

  constructor(setup: TideCollapseSetup) {
    this.setup = setup;
    const { rig, random, push, yawRad } = setup;
    this.biped = rig.links.length <= 2;
    this.height = rig.chassis.position.y;
    this.pitch = rig.chassis.rotation.x;
    this.roll = rig.chassis.rotation.z;
    this.turretYawRad = setup.turretYawRad;
    this.turretPitchRad = setup.turretPitchRad;
    this.turretDrift = (random() - 0.5) * 0.7;

    // Resolve the blow in the machine's own frame: it leans away from the hit.
    const flat = Math.hypot(push.x, push.z) || 1;
    const px = push.x / flat,
      pz = push.z / flat;
    const right = px * Math.cos(yawRad) - pz * Math.sin(yawRad);
    const back = px * Math.sin(yawRad) + pz * Math.cos(yawRad);
    const lean = 0.1 + random() * 0.11;
    if (this.biped) {
      this.targetPitch = 1.3 + setup.terrainPitchRad;
      this.targetRoll = clamp(-right * 0.3 + (random() - 0.5) * 0.2, -0.35, 0.35);
    } else {
      this.targetPitch = setup.terrainPitchRad + back * lean + (random() - 0.5) * 0.06;
      this.targetRoll = -right * lean * 1.25 + (random() - 0.5) * 0.12;
    }
    this.restHeight = measureRestHeight(
      rig,
      this.targetPitch,
      this.targetRoll,
      this.biped ? 0.02 : Math.min(0.08, 0.03 * setup.hullRadius),
      this.biped ? 0.05 : 0.006,
      this.biped ? 0.45 : 0.2,
    );

    rig.root.updateMatrixWorld(true);
    const centre = rig.root.position;
    const contact = new THREE.Vector3(),
      outward = new THREE.Vector3(),
      hip = new THREE.Vector3();
    this.legs = rig.links.map((link, index) => {
      link.foot.getWorldPosition(contact);
      const from = setup.sampleGround(contact.x, contact.z).point.clone();
      from.y = Math.max(from.y, contact.y - link.soleOffset);
      outward.set(contact.x - centre.x, 0, contact.z - centre.z).normalize();
      link.root.getWorldPosition(hip);
      // A leg may slide until it is almost straight, never further.
      const drop = this.restHeight + link.origin.y;
      const reach = (link.a + link.b) * (0.8 + random() * 0.15);
      const limit = Math.sqrt(Math.max(0.2, reach * reach - drop * drop));
      const now = Math.hypot(contact.x - hip.x, contact.z - hip.z);
      const slide = Math.max(
        0.1,
        Math.min(limit - now, (0.25 + random() * 1.1) * setup.hullRadius * 0.6),
      );
      outward
        .applyAxisAngle(UP, (random() - 0.5) * 0.5)
        .multiplyScalar(slide)
        .add(contact);
      const end = setup.sampleGround(outward.x, outward.z);
      return {
        id: link.id,
        from,
        to: end.point.clone(),
        sole: from.clone(),
        normal: end.normal.clone(),
        delay: 0.05 + random() * 0.26 + (index % 2) * 0.05,
        duration: 0.42 + random() * 0.3,
        toeDeg: random() * -30,
        limpHip: 0.3 + random() * 0.45,
        limpKnee: -0.75 - random() * 0.6,
      };
    });
    for (const leg of this.legs)
      this.feet.set(leg.id, { soleWorldPos: leg.sole, worldNormal: leg.normal });
  }

  /** Reactor output while it dies: stutters, then nothing. */
  get power(): number {
    const t = this.elapsed;
    if (t > 1.15) return 0;
    const stutter = Math.sin(t * 61) * Math.sin(t * 23.7 + 1.3);
    return stutter > -0.1 ? Math.max(0, 1.5 - t * 1.25) : 0.06;
  }

  update(dt: number): void {
    if (this.settled) return;
    const { rig } = this.setup;
    const step = Math.min(dt, 1 / 30);
    this.elapsed += dt;

    // The hull hangs on for a beat while the joints fail, then drops.
    if (this.elapsed > 0.16) {
      this.fallSpeed -= GRAVITY * step;
      this.height += this.fallSpeed * step;
      if (this.height <= this.restHeight) {
        this.height = this.restHeight;
        if (!this.landed) {
          this.landed = true;
          this.pitchSpeed += this.fallSpeed * 0.16;
          this.rollSpeed -= this.fallSpeed * 0.12 * Math.sign(this.targetRoll || 1);
        }
        this.fallSpeed = this.fallSpeed < -0.9 ? -this.fallSpeed * 0.2 : 0;
      }
      const stiffness = this.biped ? 26 : 70,
        damping = this.biped ? 6.2 : 8.4;
      this.pitchSpeed +=
        ((this.targetPitch - this.pitch) * stiffness - this.pitchSpeed * damping) * step;
      this.rollSpeed +=
        ((this.targetRoll - this.roll) * stiffness - this.rollSpeed * damping) * step;
      this.pitch += this.pitchSpeed * step;
      this.roll += this.rollSpeed * step;
      if (this.biped) this.pitch = Math.min(this.pitch, this.targetPitch + 0.05);
    }

    // Turret hydraulics bleed out and the barrel sinks to its stop.
    const sag = -0.15;
    this.turretPitchSpeed +=
      ((sag - this.turretPitchRad) * 30 - this.turretPitchSpeed * 5.5) * step;
    this.turretPitchRad += this.turretPitchSpeed * step;
    this.turretYawRad += this.turretDrift * Math.exp(-this.elapsed * 2.2) * step * 2.2;

    for (const leg of this.legs) {
      const t = ease((this.elapsed - leg.delay) / leg.duration);
      leg.sole.lerpVectors(leg.from, leg.to, t);
      this.feet.set(leg.id, {
        soleWorldPos: leg.sole,
        worldNormal: leg.normal,
        swingToePitchDeg: leg.toeDeg * t,
      });
    }
    const limp = this.biped ? ease((this.elapsed - 0.1) / 0.7) : 0;
    rig.applyWreck({
      height: this.height,
      pitch: this.pitch,
      roll: this.roll,
      feet: this.feet,
      turretYaw: this.turretYawRad,
      turretPitch: this.turretPitchRad,
      limp: this.biped
        ? new Map(this.legs.map((leg) => [leg.id, [leg.limpHip * limp, leg.limpKnee * limp]]))
        : undefined,
    });
    // A long barrel stops when it meets the ground instead of sinking in.
    if (rig.muzzleAnchor) {
      const muzzle = rig.muzzleAnchor.getWorldPosition(this.muzzle);
      const clearance = muzzle.y - rig.root.position.y - 0.14;
      if (clearance < 0) {
        this.turretPitchRad = Math.min(0.5, this.turretPitchRad + Math.min(0.05, -clearance * 0.3));
        this.turretPitchSpeed = Math.max(0, this.turretPitchSpeed);
      }
    }
    this.settled = this.elapsed > 4.5;
  }
}
