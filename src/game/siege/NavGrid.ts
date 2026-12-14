import RAPIER from '@dimforge/rapier3d-compat';
import { CollisionLayer, packInteractionGroups } from '@/game/physics/CollisionGroups';
import type { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import { heightAt } from '@/game/world/terrain/Valley';

export interface Spot {
  x: number;
  z: number;
}

const CELL = 3;
const MIN_X = -135;
const MIN_Z = -126;
const COLUMNS = 90;
const ROWS = 90;
/** Half the width of the widest machine that has to fit through a gap. */
const BODY_HALF = 1.85;
const UPRIGHT = { x: 0, y: 0, z: 0, w: 1 };
const SOLID = packInteractionGroups(CollisionLayer.SENSOR, CollisionLayer.ENVIRONMENT);
const DIAGONAL = Math.SQRT2;

/**
 * A walkability map of the ground around the fortress. It is measured once
 * from the solid scenery, and again around a wall when that wall falls.
 */
export class NavGrid {
  /** 0 is open ground, 1 is right beside an obstacle, 255 is solid. */
  private readonly cells = new Uint8Array(COLUMNS * ROWS);
  private readonly cost = new Float32Array(COLUMNS * ROWS);
  private readonly from = new Int32Array(COLUMNS * ROWS);
  private readonly closed = new Uint8Array(COLUMNS * ROWS);
  private readonly heap: number[] = [];
  private readonly rank = new Float32Array(COLUMNS * ROWS);

  constructor(private readonly physics: PhysicsWorld) {
    this.measure(0, 0, COLUMNS - 1, ROWS - 1);
  }

  /** Looks again at everything within `radius` of a point. */
  refresh(x: number, z: number, radius: number): void {
    const [c0, r0] = this.cell(x - radius, z - radius);
    const [c1, r1] = this.cell(x + radius, z + radius);
    this.measure(c0, r0, c1, r1);
  }

  isOpen(x: number, z: number): boolean {
    if (x < MIN_X || z < MIN_Z || x >= MIN_X + COLUMNS * CELL || z >= MIN_Z + ROWS * CELL)
      return false;
    const [c, r] = this.cell(x, z);
    return this.cells[r * COLUMNS + c] !== 255;
  }

  /** The closest open ground to a point. */
  nearest(x: number, z: number): Spot {
    const [c, r] = this.cell(x, z);
    for (let ring = 0; ring < 14; ring++) {
      let best: Spot | null = null;
      let gap = Infinity;
      for (let dr = -ring; dr <= ring; dr++)
        for (let dc = -ring; dc <= ring; dc++) {
          if (Math.max(Math.abs(dr), Math.abs(dc)) !== ring) continue;
          const col = c + dc,
            row = r + dr;
          if (col < 0 || row < 0 || col >= COLUMNS || row >= ROWS) continue;
          if (this.cells[row * COLUMNS + col] === 255) continue;
          const spot = this.centre(col, row);
          const d = Math.hypot(spot.x - x, spot.z - z);
          if (d < gap) {
            gap = d;
            best = spot;
          }
        }
      if (best) return best;
    }
    return { x, z };
  }

  /** Whether a machine can walk straight from one point to the other. */
  isClear(a: Spot, b: Spot): boolean {
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    const steps = Math.ceil(length / (CELL * 0.4));
    for (let i = 0; i <= steps; i++) {
      const t = steps ? i / steps : 0;
      if (!this.isOpen(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t)) return false;
    }
    return true;
  }

  /** Corners to walk around on the way to the goal, ending at the goal. */
  path(start: Spot, goal: Spot): Spot[] {
    const open = this.nearest(goal.x, goal.z);
    const begin = this.nearest(start.x, start.z);
    if (this.isClear(begin, open)) return [open];
    const [sc, sr] = this.cell(begin.x, begin.z);
    const [gc, gr] = this.cell(open.x, open.z);
    const source = sr * COLUMNS + sc;
    const target = gr * COLUMNS + gc;
    const { cost, from, closed, heap, cells } = this;
    cost.fill(Infinity);
    closed.fill(0);
    heap.length = 0;
    cost[source] = 0;
    from[source] = -1;
    const guess = (i: number) => {
      const dx = Math.abs((i % COLUMNS) - gc),
        dz = Math.abs(Math.floor(i / COLUMNS) - gr);
      return Math.max(dx, dz) + (DIAGONAL - 1) * Math.min(dx, dz);
    };
    this.push(source, guess(source));
    let closest = source;
    while (heap.length) {
      const at = this.pop();
      if (closed[at]) continue;
      closed[at] = 1;
      if (guess(at) < guess(closest)) closest = at;
      if (at === target) break;
      const c = at % COLUMNS,
        r = (at - c) / COLUMNS;
      for (let dr = -1; dr <= 1; dr++)
        for (let dc = -1; dc <= 1; dc++) {
          if (!dr && !dc) continue;
          const col = c + dc,
            row = r + dr;
          if (col < 0 || row < 0 || col >= COLUMNS || row >= ROWS) continue;
          const next = row * COLUMNS + col;
          if (cells[next] === 255 || closed[next]) continue;
          // Never cut the corner of a solid block.
          if (dr && dc && (cells[r * COLUMNS + col] === 255 || cells[row * COLUMNS + c] === 255))
            continue;
          const total = cost[at]! + (dr && dc ? DIAGONAL : 1) * (1 + cells[next]! * 0.9);
          if (total >= cost[next]!) continue;
          cost[next] = total;
          from[next] = at;
          this.push(next, total + guess(next));
        }
    }
    const trail: Spot[] = [];
    for (let at = closed[target] ? target : closest; at >= 0; at = from[at]!)
      trail.push(this.centre(at % COLUMNS, Math.floor(at / COLUMNS)));
    trail.reverse();
    return this.straighten(trail);
  }

  /** Drops every corner that the machine can see past. */
  private straighten(trail: readonly Spot[]): Spot[] {
    const out: Spot[] = [];
    let at = 0;
    while (at < trail.length - 1) {
      let next = at + 1;
      for (let i = Math.min(trail.length - 1, at + 16); i > next; i--)
        if (this.isClear(trail[at]!, trail[i]!)) {
          next = i;
          break;
        }
      out.push(trail[next]!);
      at = next;
    }
    return out.length ? out : [...trail];
  }

  private cell(x: number, z: number): [number, number] {
    return [
      Math.max(0, Math.min(COLUMNS - 1, Math.floor((x - MIN_X) / CELL))),
      Math.max(0, Math.min(ROWS - 1, Math.floor((z - MIN_Z) / CELL))),
    ];
  }

  private centre(column: number, row: number): Spot {
    return { x: MIN_X + (column + 0.5) * CELL, z: MIN_Z + (row + 0.5) * CELL };
  }

  private measure(c0: number, r0: number, c1: number, r1: number): void {
    const hull = new RAPIER.Cuboid(BODY_HALF, 0.75, BODY_HALF);
    for (let r = r0; r <= r1; r++)
      for (let c = c0; c <= c1; c++) {
        const { x, z } = this.centre(c, r);
        const at = { x, y: heightAt(x, z) + 1.35, z };
        const blocked = this.physics.world.intersectionWithShape(
          ...([at, UPRIGHT, hull, undefined, SOLID] as const),
        );
        this.cells[r * COLUMNS + c] = blocked ? 255 : 0;
      }
    // Walking hard against a wall costs extra, so paths keep to open ground.
    for (let r = Math.max(1, r0 - 1); r <= Math.min(ROWS - 2, r1 + 1); r++)
      for (let c = Math.max(1, c0 - 1); c <= Math.min(COLUMNS - 2, c1 + 1); c++) {
        const i = r * COLUMNS + c;
        if (this.cells[i] === 255) continue;
        const beside =
          this.cells[i - 1] === 255 ||
          this.cells[i + 1] === 255 ||
          this.cells[i - COLUMNS] === 255 ||
          this.cells[i + COLUMNS] === 255;
        this.cells[i] = beside ? 1 : 0;
      }
  }

  private push(cell: number, rank: number): void {
    const { heap } = this;
    this.rank[cell] = rank;
    let i = heap.push(cell) - 1;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (this.rank[heap[up]!]! <= this.rank[heap[i]!]!) break;
      [heap[up], heap[i]] = [heap[i]!, heap[up]!];
      i = up;
    }
  }

  private pop(): number {
    const { heap } = this;
    const top = heap[0]!;
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      for (let i = 0; ;) {
        let low = i;
        for (const child of [i * 2 + 1, i * 2 + 2])
          if (child < heap.length && this.rank[heap[child]!]! < this.rank[heap[low]!]!) low = child;
        if (low === i) break;
        [heap[low], heap[i]] = [heap[i]!, heap[low]!];
        i = low;
      }
    }
    return top;
  }
}
