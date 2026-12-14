import * as THREE from 'three';

interface DisposableRenderable {
  geometry?: THREE.BufferGeometry;
  material?: THREE.Material | THREE.Material[];
}

export function disposeObject3D(root: THREE.Object3D): void {
  // A GLB can reference a linked mesh multiple times. Packed maps also appear
  // in more than one material slot. Release each owned resource exactly once.
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  root.traverse((object) => {
    if (
      object instanceof THREE.Mesh ||
      object instanceof THREE.Line ||
      object instanceof THREE.Points
    ) {
      const renderable = object as unknown as DisposableRenderable;
      if (renderable.geometry) geometries.add(renderable.geometry);
      const mat = renderable.material;
      if (Array.isArray(mat)) {
        for (const item of mat) {
          materials.add(item);
        }
      } else if (mat) {
        materials.add(mat);
      }
    }
  });
  for (const item of geometries) item.dispose();
  for (const item of materials) {
    for (const value of Object.values(item as unknown as Record<string, unknown>)) {
      if (value instanceof THREE.Texture) textures.add(value as THREE.Texture);
    }
    item.dispose();
  }
  for (const item of textures) item.dispose();
}
