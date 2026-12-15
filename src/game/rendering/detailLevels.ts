import * as THREE from 'three';
import { MeshoptSimplifier } from 'three/examples/jsm/libs/meshopt_simplifier.module.js';

/**
 * Render layer for ground cover that only the player's own view needs. Puddle
 * reflections look up from the water and never see it.
 */
export const GROUND_COVER_LAYER = 1;

/**
 * Render layer for things too far away to show in a puddle: the player's view
 * and the sun's shadows draw them, the small mirrors in the road do not.
 */
export const DISTANT_LAYER = 2;

export interface DetailLevel {
  readonly geometry: THREE.BufferGeometry;
  /** Largest visible deviation from the full model, in its own units. */
  readonly error: number;
}

/** Deviation that stays under about a pixel and a half at normal fields of view. */
const VISIBLE_ANGLE = 0.0016;

/** Resolves once the simplifier is ready to run. */
export const detailReady = (): Promise<void> => MeshoptSimplifier.ready;

function compact(source: THREE.BufferGeometry, index: Uint32Array): THREE.BufferGeometry {
  const slots = new Map<number, number>();
  const order: number[] = [];
  const packed = index.map((vertex) => {
    let slot = slots.get(vertex);
    if (slot === undefined) {
      slot = order.length;
      slots.set(vertex, slot);
      order.push(vertex);
    }
    return slot;
  });
  const geometry = new THREE.BufferGeometry();
  for (const [name, attribute] of Object.entries(source.attributes)) {
    const { itemSize, normalized } = attribute;
    // Interleaved files store one shared array with a stride.
    const interleaved = attribute instanceof THREE.InterleavedBufferAttribute;
    const array = interleaved ? attribute.data.array : attribute.array;
    const stride = interleaved ? attribute.data.stride : itemSize;
    const offset = interleaved ? attribute.offset : 0;
    const out = new (array.constructor as new (n: number) => THREE.TypedArray)(
      order.length * itemSize,
    );
    order.forEach((vertex, i) => {
      for (let k = 0; k < itemSize; k++)
        out[i * itemSize + k] = array[vertex * stride + offset + k]!;
    });
    geometry.setAttribute(name, new THREE.BufferAttribute(out, itemSize, normalized));
  }
  geometry.setIndex(
    new THREE.BufferAttribute(order.length > 65535 ? packed : new Uint16Array(packed), 1),
  );
  return geometry;
}

/**
 * Cheaper versions of a model, finest first, starting with the model itself.
 * Each level only keeps the vertices it uses, in the order they are drawn.
 */
export function detailLevels(
  source: THREE.BufferGeometry,
  ratios: readonly number[],
): DetailLevel[] {
  const levels: DetailLevel[] = [{ geometry: source, error: 0 }];
  const position = source.getAttribute('position');
  const normal = source.getAttribute('normal');
  if (!source.index || !position || !normal || !MeshoptSimplifier.supported) return levels;
  const read = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute) => {
    const out = new Float32Array(a.count * 3);
    for (let i = 0; i < a.count; i++) out.set([a.getX(i), a.getY(i), a.getZ(i)], i * 3);
    return out;
  };
  const points = read(position),
    normals = read(normal);
  const extent = new THREE.Box3()
    .setFromArray(points)
    .getSize(new THREE.Vector3())
    .toArray()
    .reduce((a, b) => Math.max(a, b), 0);
  const full = new Uint32Array(source.index.array);
  let last = full.length;
  for (const ratio of ratios) {
    const [index, error] = MeshoptSimplifier.simplifyWithAttributes(
      ...([full, points, 3, normals, 3, [0.25, 0.25, 0.25], null] as const),
      Math.max(3, Math.floor((full.length * ratio) / 3) * 3),
      0.12,
      ['Prune'],
    );
    if (index.length < 12 || index.length > last * 0.85) continue;
    last = index.length;
    const geometry = compact(source, index);
    geometry.boundingBox = source.boundingBox;
    geometry.boundingSphere = source.boundingSphere;
    levels.push({ geometry, error: error * extent });
  }
  return levels;
}

/** Coarsest level whose deviation cannot be seen from this distance. */
export function pickLevel(levels: readonly DetailLevel[], distance: number, scale: number): number {
  for (let i = levels.length - 1; i > 0; i--)
    if (levels[i]!.error * scale <= distance * VISIBLE_ANGLE) return i;
  return 0;
}
