import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

// Load the exact GLB geometry and transforms in jsdom. Only the WebGL material
// path requires a browser, where KTX2Loader selects the GPU compression format.
export async function parseKestrel(url: string) {
  const bytes = new Uint8Array(readFileSync('public' + url));
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  loader.register(() => ({
    name: 'CPU_MATERIALS',
    loadMaterial: () => Promise.resolve(new THREE.MeshStandardMaterial()),
  }));
  return loader.parseAsync(bytes.buffer, '');
}
