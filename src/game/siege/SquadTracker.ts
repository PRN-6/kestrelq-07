import * as THREE from 'three';
import type { Vector3Snapshot } from '@/types/engine';
import type { PilotView } from './LegionCommand';

export interface Sighting {
  readonly seat: number;
  readonly at: Vector3Snapshot;
  readonly aim: THREE.Vector3 | null;
}

/** Faster than this is a respawn, not movement. */
const JUMP_MPS = 70;

/** Keeps one lasting view of every living Juggernaut, with its velocity. */
export class SquadTracker {
  private readonly views = new Map<number, PilotView>();
  private readonly step = new THREE.Vector3();

  update(dt: number, sightings: readonly Sighting[]): PilotView[] {
    for (const seat of this.views.keys())
      if (!sightings.some((sighting) => sighting.seat === seat)) this.views.delete(seat);
    return sightings.map(({ seat, at, aim }) => {
      let view = this.views.get(seat);
      if (!view || view.aim !== aim) {
        view = {
          ...{ seat, aim, position: new THREE.Vector3(at.x, at.y, at.z) },
          velocity: new THREE.Vector3(),
        };
        this.views.set(seat, view);
        return view;
      }
      this.step.subVectors(at, view.position).divideScalar(dt);
      if (this.step.lengthSq() > JUMP_MPS ** 2) view.velocity.set(0, 0, 0);
      else view.velocity.lerp(this.step, 1 - Math.exp(-6 * dt));
      view.position.set(at.x, at.y, at.z);
      return view;
    });
  }

  reset(): void {
    this.views.clear();
  }
}
