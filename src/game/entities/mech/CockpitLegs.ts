import * as THREE from 'three';
import type { KestrelRig } from '@/game/entities/mech/KestrelRig';
import { LEG_IDS, type LegPivotHandles } from '@/types/mech';
import { clamp, wrapAngleRadians } from '@/utils/math';

/** A leg closer to the line of sight than this (radians) is taken out of the way. */
const SIDE_ANGLE = 0.6;
/** A leg whose top stays this far below the line of sight never blocks it. */
const LOW_ANGLE = -0.27;
/** Extra angle before a hidden leg returns, so it cannot flicker at the limit. */
const MARGIN = 0.09;
const DISSOLVE_SECONDS = 0.16;
/** Armour reaches about this far above the knee joint, in metres. */
const KNEE_ARMOUR = 0.3;

interface OwnLeg {
  readonly handles: LegPivotHandles;
  readonly parts: {
    readonly mesh: THREE.Mesh;
    readonly original: THREE.Material;
    readonly fading: THREE.Material;
  }[];
  readonly materials: THREE.Material[];
  hidden: boolean;
  opacity: number;
}

/**
 * Keeps the machine's own legs from blocking the gun sight. They stay visible
 * through the side windows and dissolve only while one would cover the target.
 * Shadows and reflections always show the complete machine.
 */
export class OwnLegs {
  private readonly legs: OwnLeg[];
  private readonly hip = new THREE.Vector3();
  private readonly knee = new THREE.Vector3();
  private active = false;

  constructor(rig: KestrelRig, pilot: THREE.Camera) {
    this.legs = LEG_IDS.map((id) => {
      const handles = rig.handles.legs[id];
      const copies = new Map<THREE.Material, THREE.Material>();
      const parts: OwnLeg['parts'] = [];
      handles.root.traverse((node) => {
        if (!(node instanceof THREE.Mesh) || Array.isArray(node.material)) return;
        const original = node.material as THREE.Material;
        let fading = copies.get(original);
        if (!fading) {
          fading = original.clone();
          fading.alphaHash = true;
          copies.set(original, fading);
        }
        parts.push({ mesh: node as THREE.Mesh, original, fading });
      });
      const materials = [...copies.values()];
      const leg: OwnLeg = { handles, parts, materials, hidden: false, opacity: 1 };
      for (const { mesh, fading } of parts)
        mesh.onBeforeRender = (_renderer, _scene, camera) => {
          fading.opacity = camera === pilot ? leg.opacity : 1;
        };
      return leg;
    });
  }

  setActive(active: boolean): void {
    if (active === this.active) return;
    this.active = active;
    for (const leg of this.legs) {
      leg.hidden = false;
      leg.opacity = 1;
      for (const part of leg.parts) part.mesh.material = active ? part.fading : part.original;
    }
  }

  /** `yaw` and `pitch` describe the line of sight; positive pitch looks down. */
  update(dt: number, eye: THREE.Vector3, yaw: number, pitch: number, snap: boolean): void {
    for (const leg of this.legs) {
      leg.handles.hip.getWorldPosition(this.hip);
      leg.handles.knee.getWorldPosition(this.knee);
      const height = this.knee.y + KNEE_ARMOUR - eye.y;
      const reach = Math.max(0.2, Math.hypot(this.knee.x - eye.x, this.knee.z - eye.z));
      const middle = this.hip.add(this.knee).multiplyScalar(0.5);
      const bearing = Math.atan2(-(middle.x - eye.x), -(middle.z - eye.z));
      const aside = Math.abs(wrapAngleRadians(bearing - yaw));
      const top = Math.atan2(height, reach) + pitch;
      const extra = leg.hidden ? MARGIN : 0;
      // Looking down still shows your own feet.
      leg.hidden = aside < SIDE_ANGLE + extra && top > LOW_ANGLE - extra;
      const step = snap ? 1 : dt / DISSOLVE_SECONDS;
      leg.opacity = clamp(leg.opacity + (leg.hidden ? -step : step), 0, 1);
    }
  }

  dispose(): void {
    this.setActive(false);
    for (const leg of this.legs) for (const material of leg.materials) material.dispose();
  }
}
