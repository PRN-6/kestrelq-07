export const CollisionLayer = {
  NONE: 0,
  TERRAIN: 1 << 0,
  ENVIRONMENT: 1 << 1,
  MECH_BODY: 1 << 2,
  DYNAMIC_PROP: 1 << 3,
  PROJECTILE: 1 << 4,
  SENSOR: 1 << 5,
  ENEMY_BODY: 1 << 6,
  ALL: 0xffff,
} as const;

/**
 * Encodes Rapier's 32-bit InteractionGroups value:
 * upper 16 bits = membership mask, lower 16 bits = interaction filter mask.
 */
export function packInteractionGroups(membership: number, filter: number): number {
  return (((membership & 0xffff) << 16) | (filter & 0xffff)) >>> 0;
}

export const COLLISION_GROUPS = {
  TERRAIN: packInteractionGroups(
    CollisionLayer.TERRAIN,
    CollisionLayer.MECH_BODY |
      CollisionLayer.ENEMY_BODY |
      CollisionLayer.DYNAMIC_PROP |
      CollisionLayer.PROJECTILE |
      CollisionLayer.SENSOR,
  ),
  ENVIRONMENT: packInteractionGroups(
    CollisionLayer.ENVIRONMENT,
    CollisionLayer.MECH_BODY |
      CollisionLayer.ENEMY_BODY |
      CollisionLayer.DYNAMIC_PROP |
      CollisionLayer.PROJECTILE |
      CollisionLayer.SENSOR,
  ),
  MECH_BODY: packInteractionGroups(
    CollisionLayer.MECH_BODY,
    CollisionLayer.TERRAIN |
      CollisionLayer.ENVIRONMENT |
      CollisionLayer.ENEMY_BODY |
      CollisionLayer.DYNAMIC_PROP |
      CollisionLayer.PROJECTILE |
      CollisionLayer.SENSOR,
  ),
  ENEMY_BODY: packInteractionGroups(
    CollisionLayer.ENEMY_BODY,
    CollisionLayer.TERRAIN |
      CollisionLayer.ENVIRONMENT |
      CollisionLayer.MECH_BODY |
      CollisionLayer.ENEMY_BODY |
      CollisionLayer.DYNAMIC_PROP |
      CollisionLayer.PROJECTILE |
      CollisionLayer.SENSOR,
  ),
  DYNAMIC_PROP: packInteractionGroups(
    CollisionLayer.DYNAMIC_PROP,
    CollisionLayer.TERRAIN |
      CollisionLayer.ENVIRONMENT |
      CollisionLayer.MECH_BODY |
      CollisionLayer.ENEMY_BODY |
      CollisionLayer.DYNAMIC_PROP |
      CollisionLayer.PROJECTILE |
      CollisionLayer.SENSOR,
  ),
  CAMERA_RAY_FILTER: packInteractionGroups(
    CollisionLayer.SENSOR,
    CollisionLayer.TERRAIN | CollisionLayer.ENVIRONMENT,
  ),
  GROUND_RAY_FILTER: packInteractionGroups(
    CollisionLayer.SENSOR,
    CollisionLayer.TERRAIN | CollisionLayer.ENVIRONMENT | CollisionLayer.DYNAMIC_PROP,
  ),
  // Enemy vision and incoming pulses both stop at the first solid object.
  HOSTILE_RAY_FILTER: packInteractionGroups(
    CollisionLayer.SENSOR,
    CollisionLayer.TERRAIN |
      CollisionLayer.ENVIRONMENT |
      CollisionLayer.DYNAMIC_PROP |
      CollisionLayer.ENEMY_BODY |
      CollisionLayer.MECH_BODY,
  ),
  PROJECTILE_RAY_FILTER: packInteractionGroups(
    CollisionLayer.PROJECTILE,
    CollisionLayer.TERRAIN |
      CollisionLayer.ENVIRONMENT |
      CollisionLayer.DYNAMIC_PROP |
      CollisionLayer.ENEMY_BODY,
  ),
} as const;

/** What a shot struck, for choosing dust, concrete chips or sparks. */
export type HitSurface = 'earth' | 'concrete' | 'steel';

export function hitSurface(collider: { collisionGroups(): number }): HitSurface {
  const membership = collider.collisionGroups() >>> 16;
  if (membership & CollisionLayer.TERRAIN) return 'earth';
  if (membership & CollisionLayer.ENVIRONMENT) return 'concrete';
  return 'steel';
}
