import { HALF } from '@/game/world/terrain/Valley';
const playable = HALF - 3;
export interface WorldPlayableBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

export const SANDBOX_WORLD_BOUNDS: WorldPlayableBounds = {
  minX: -playable,
  maxX: playable,
  minZ: -playable,
  maxZ: playable,
};

export function isWithinPlayableBounds(
  x: number,
  z: number,
  bounds: WorldPlayableBounds = SANDBOX_WORLD_BOUNDS,
): boolean {
  return x >= bounds.minX && x <= bounds.maxX && z >= bounds.minZ && z <= bounds.maxZ;
}
