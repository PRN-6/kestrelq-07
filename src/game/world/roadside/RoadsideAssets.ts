import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';

export type RoadsidePropKind =
  | 'tree_stump_01'
  | 'dead_tree_trunk'
  | 'rock_moss_set_01'
  | 'fern_02'
  | 'periwinkle_plant'
  | 'weed_plant_02';

export interface RoadsideMeshPrototype {
  readonly kind: RoadsidePropKind;
  readonly geometry: THREE.BufferGeometry;
  readonly material: THREE.MeshStandardMaterial;
  readonly center: THREE.Vector3;
  readonly minY: number;
  readonly footprintSpan: number;
  readonly plant: boolean;
  readonly vertexCount: number;
}

/** Loads the packaged roadside nature GLB cleanly per world instance. */
export function loadRoadsideBank(url = '/assets/roadside/bank.glb'): Promise<GLTF> {
  return new GLTFLoader().loadAsync(url);
}

export function applyFoliageWindAndCrushShader(
  sourceMat: THREE.MeshStandardMaterial,
  windUniform: { value: number },
  tracks?: { map: THREE.Texture; center: THREE.Vector2; span?: number },
): THREE.MeshStandardMaterial {
  const mat = sourceMat.clone();
  if (mat.map) mat.map.anisotropy = 8;
  if (mat.normalMap) mat.normalMap.anisotropy = 4;
  mat.alphaTest = mat.map ? 0.44 : 0;
  mat.transparent = false;
  mat.side = THREE.DoubleSide;
  mat.customProgramCacheKey = () => (tracks ? 'bank-pressed' : 'bank-wind');
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.clock = windUniform;
    shader.uniforms.soil = { value: tracks?.map ?? null };
    shader.uniforms.centre = { value: tracks?.center ?? new THREE.Vector2() };
    shader.uniforms.span = { value: tracks?.span ?? 32 };
    shader.vertexShader =
      'uniform float clock,span; uniform sampler2D soil; uniform vec2 centre;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
            #include <begin_vertex>
            vec4 w=modelMatrix*instanceMatrix*vec4(position,1.);
            vec2 q=(w.xz-centre)/span;
            float flex=smoothstep(.01,.42,position.y);
            float press=${tracks ? 'texture2D(soil,q+.5).a*(1.-smoothstep(.44,.5,max(abs(q.x),abs(q.y))))' : '0.'};
            transformed.y*=1.-press*.93;
            transformed.x+=flex*(.016*sin(w.z*2.6+w.x+clock*1.84)+.007*sin(clock*3.+w.x*3.));
           `,
      );
  };
  return mat;
}

/** Thin leaves fall apart sooner than logs and boulders, so plants keep more. */
export const detailRatios = (plant: boolean): readonly number[] =>
  plant ? [0.5, 0.25, 0.1] : [0.25, 0.06, 0.018];

export function extractRoadsidePrototypes(
  scene: THREE.Group,
): Record<RoadsidePropKind, RoadsideMeshPrototype[]> {
  const result: Record<RoadsidePropKind, RoadsideMeshPrototype[]> = {
    tree_stump_01: [],
    dead_tree_trunk: [],
    rock_moss_set_01: [],
    fern_02: [],
    periwinkle_plant: [],
    weed_plant_02: [],
  };

  for (const group of scene.children) {
    if (!(group.name in result)) continue;
    const kind = group.name as RoadsidePropKind;
    const seen = new Set<THREE.BufferGeometry>();

    for (const child of group.children) {
      if (!(child instanceof THREE.Mesh)) continue;
      const mesh = child as THREE.Mesh;
      if (seen.has(mesh.geometry)) continue;
      seen.add(mesh.geometry);

      if (!mesh.geometry.boundingBox) {
        mesh.geometry.computeBoundingBox();
      }
      const box = mesh.geometry.boundingBox!;
      const center = box.getCenter(new THREE.Vector3());
      const dims = box.getSize(new THREE.Vector3());
      const span = Math.max(0.05, dims.x, dims.z);
      const posAttr = mesh.geometry.getAttribute('position');
      const vertexCount = posAttr ? posAttr.count : 0;

      result[kind].push({
        kind,
        geometry: mesh.geometry,
        material: mesh.material as THREE.MeshStandardMaterial,
        center,
        minY: box.min.y,
        footprintSpan: span,
        plant: kind === 'fern_02' || kind === 'periwinkle_plant' || kind === 'weed_plant_02',
        vertexCount,
      });
    }

    // Order deterministically from lightest variant to heaviest so broad map scatter favors fast LOD meshes.
    result[kind].sort((a, b) => a.vertexCount - b.vertexCount);
  }

  return result;
}
