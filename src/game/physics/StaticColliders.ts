import RAPIER from '@dimforge/rapier3d-compat';

// Rapier spends time on every collider in the world on every step, whether it
// moves or not: about 0.17 ms per thousand. The valley has over 18,000 fixed
// boxes and drums, which cost ~3 ms a step. Gathered into one compound per
// ground cell they keep their solid shapes for contacts, rays and shape casts,
// but the broad phase only sees a few hundred entries.
const CELL = 128;
const IDENTITY: RAPIER.Rotation = { x: 0, y: 0, z: 0, w: 1 };

interface Group {
  readonly friction: number;
  readonly groups: number;
  readonly x: number;
  readonly z: number;
  readonly shapes: RAPIER.Shape[];
  readonly positions: RAPIER.Vector[];
  readonly rotations: RAPIER.Rotation[];
}

/** Collects fixed pieces until `build`, then turns each cell into one compound collider. */
export class StaticColliders {
  private readonly cells = new Map<string, Group>();
  private target: { world: RAPIER.World; body: RAPIER.RigidBody } | null = null;

  add(
    shape: RAPIER.Shape,
    x: number,
    y: number,
    z: number,
    rotation: RAPIER.Rotation = IDENTITY,
    friction: number,
    groups: number,
  ): void {
    const r = { x: rotation.x, y: rotation.y, z: rotation.z, w: rotation.w };
    // Anything added after the build goes straight into the world.
    if (this.target) {
      const desc = new RAPIER.ColliderDesc(shape)
        .setTranslation(x, y, z)
        .setRotation(r)
        .setFriction(friction)
        .setCollisionGroups(groups);
      this.target.world.createCollider(desc, this.target.body);
      return;
    }
    const i = Math.floor(x / CELL);
    const j = Math.floor(z / CELL);
    const key = `${i},${j},${friction},${groups}`;
    let group = this.cells.get(key);
    if (!group) {
      group = {
        friction,
        groups,
        x: (i + 0.5) * CELL,
        z: (j + 0.5) * CELL,
        shapes: [],
        positions: [],
        rotations: [],
      };
      this.cells.set(key, group);
    }
    // Positions are kept relative to the cell centre for float precision.
    group.shapes.push(shape);
    group.positions.push({ x: x - group.x, y, z: z - group.z });
    group.rotations.push(r);
  }

  get pending(): number {
    let count = 0;
    for (const group of this.cells.values()) count += group.shapes.length;
    return count;
  }

  /** Creates the compounds on `body` (which must sit at the origin). Returns how many. */
  build(world: RAPIER.World, body: RAPIER.RigidBody): number {
    let built = 0;
    for (const group of this.cells.values()) {
      const desc = RAPIER.ColliderDesc.compound(group.shapes, group.positions, group.rotations)
        .setTranslation(group.x, 0, group.z)
        .setFriction(group.friction)
        .setCollisionGroups(group.groups);
      world.createCollider(desc, body);
      built++;
    }
    this.cells.clear();
    this.target = { world, body };
    return built;
  }
}
