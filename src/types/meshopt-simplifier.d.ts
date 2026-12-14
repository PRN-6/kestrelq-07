/** three ships this module without type declarations. */
declare module 'three/examples/jsm/libs/meshopt_simplifier.module.js' {
  export const MeshoptSimplifier: {
    readonly supported: boolean;
    readonly ready: Promise<void>;
    /** Returns the new index and its error relative to the largest mesh extent. */
    simplifyWithAttributes(
      indices: Uint32Array,
      positions: Float32Array,
      positionStride: number,
      attributes: Float32Array,
      attributeStride: number,
      attributeWeights: readonly number[],
      vertexLock: Uint8Array | null,
      targetIndexCount: number,
      targetError: number,
      flags?: readonly ('LockBorder' | 'Sparse' | 'ErrorAbsolute' | 'Prune')[],
    ): [Uint32Array, number];
  };
}
