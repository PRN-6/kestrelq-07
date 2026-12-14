import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { ENGINE_CONFIG } from '@/config/engineConfig';
import type { AssetManifestEntry, AssetProgress, ModelConventionSpec } from '@/types/assets';
import { disposeObject3D } from '@/utils/dispose';
import { createLogger } from '@/utils/logger';

export const MODEL_CONVENTIONS: ModelConventionSpec = {
  unitsPerMeter: 1,
  upAxis: '+Y',
  forwardAxis: '-Z',
  rightAxis: '+X',
  requiredRootNodes: [
    'Chassis',
    'TurretPivot',
    'BarrelElevationPivot',
    'MuzzleAnchor',
    'CameraAnchor',
    'Leg_FL_Root',
    'Leg_FL_Hip',
    'Leg_FL_Knee',
    'Leg_FL_Foot',
    'Leg_FR_Root',
    'Leg_FR_Hip',
    'Leg_FR_Knee',
    'Leg_FR_Foot',
    'Leg_RL_Root',
    'Leg_RL_Hip',
    'Leg_RL_Knee',
    'Leg_RL_Foot',
    'Leg_RR_Root',
    'Leg_RR_Hip',
    'Leg_RR_Knee',
    'Leg_RR_Foot',
  ],
  maxTextureResolutionPx: 2048,
  lodSuffixPattern: '_LOD0 | _LOD1 | _LOD2',
};

export interface TextureLoadOptions {
  readonly colorSpace?: THREE.ColorSpace;
  readonly anisotropy?: number;
  readonly wrapS?: THREE.Wrapping;
  readonly wrapT?: THREE.Wrapping;
}

export class AssetManager {
  private readonly logger = createLogger('AssetManager');
  private readonly loadingManager = new THREE.LoadingManager();
  private readonly gltfLoader: GLTFLoader;
  private readonly dracoLoader: DRACOLoader;
  private readonly ktx2Loader: KTX2Loader;
  private readonly textureLoader: THREE.TextureLoader;

  private readonly gltfCache = new Map<string, GLTF>();
  private readonly textureCache = new Map<string, THREE.Texture>();
  private readonly inFlightGltf = new Map<string, Promise<GLTF>>();
  private readonly inFlightTextures = new Map<string, Promise<THREE.Texture>>();

  private ktx2Initialized = false;
  private disposed = false;

  constructor() {
    this.dracoLoader = new DRACOLoader(this.loadingManager);
    this.dracoLoader.setDecoderPath(ENGINE_CONFIG.decoderPaths.draco);

    this.ktx2Loader = new KTX2Loader(this.loadingManager);
    this.ktx2Loader.setTranscoderPath(ENGINE_CONFIG.decoderPaths.basis);

    this.gltfLoader = new GLTFLoader(this.loadingManager);
    this.gltfLoader.setDRACOLoader(this.dracoLoader);
    this.gltfLoader.setKTX2Loader(this.ktx2Loader);
    this.gltfLoader.setMeshoptDecoder(MeshoptDecoder);

    this.textureLoader = new THREE.TextureLoader(this.loadingManager);
  }

  attachRenderer(renderer: THREE.WebGLRenderer): void {
    if (this.disposed || this.ktx2Initialized) {
      return;
    }
    if (!renderer || typeof (renderer as Partial<THREE.WebGLRenderer>).extensions === 'undefined') {
      return;
    }
    try {
      this.ktx2Loader.detectSupport(renderer);
      this.ktx2Initialized = true;
    } catch (err) {
      this.logger.warn('KTX2 hardware support detection skipped or unavailable', err);
    }
  }

  preloadDracoDecoder(): void {
    if (!this.disposed) {
      this.dracoLoader.preload();
    }
  }

  get loadedCount(): number {
    return this.gltfCache.size + this.textureCache.size;
  }

  hasCached(url: string): boolean {
    return this.gltfCache.has(url) || this.textureCache.has(url);
  }

  async loadGLTF(url: string): Promise<GLTF> {
    this.assertNotDisposed();

    const cached = this.gltfCache.get(url);
    if (cached) {
      return cached;
    }

    const pending = this.inFlightGltf.get(url);
    if (pending) {
      return pending;
    }

    const promise = new Promise<GLTF>((resolve, reject) => {
      this.gltfLoader.load(
        url,
        (gltf) => {
          this.inFlightGltf.delete(url);
          if (this.disposed) {
            disposeObject3D(gltf.scene);
            reject(new Error(`AssetManager disposed while loading GLTF: ${url}`));
            return;
          }
          this.gltfCache.set(url, gltf);
          resolve(gltf);
        },
        undefined,
        (error) => {
          this.inFlightGltf.delete(url);
          const message = error instanceof Error ? error.message : String(error);
          reject(new Error(`Failed to load GLTF asset "${url}": ${message}`));
        },
      );
    });

    this.inFlightGltf.set(url, promise);
    return promise;
  }

  async loadTexture(url: string, options: TextureLoadOptions = {}): Promise<THREE.Texture> {
    this.assertNotDisposed();

    const cached = this.textureCache.get(url);
    if (cached) {
      return cached;
    }

    const pending = this.inFlightTextures.get(url);
    if (pending) {
      return pending;
    }

    const isKtx2 = url.toLowerCase().endsWith('.ktx2');
    const promise = new Promise<THREE.Texture>((resolve, reject) => {
      const onLoad = (texture: THREE.Texture): void => {
        this.inFlightTextures.delete(url);
        if (this.disposed) {
          texture.dispose();
          reject(new Error(`AssetManager disposed while loading texture: ${url}`));
          return;
        }
        texture.colorSpace = options.colorSpace ?? THREE.SRGBColorSpace;
        if (options.anisotropy !== undefined) {
          texture.anisotropy = options.anisotropy;
        }
        if (options.wrapS !== undefined) {
          texture.wrapS = options.wrapS;
        }
        if (options.wrapT !== undefined) {
          texture.wrapT = options.wrapT;
        }
        texture.needsUpdate = true;
        this.textureCache.set(url, texture);
        resolve(texture);
      };

      const onError = (error: unknown): void => {
        this.inFlightTextures.delete(url);
        const message = error instanceof Error ? error.message : String(error);
        reject(new Error(`Failed to load texture asset "${url}": ${message}`));
      };

      if (isKtx2) {
        this.ktx2Loader.load(url, onLoad, undefined, onError);
      } else {
        this.textureLoader.load(url, onLoad, undefined, onError);
      }
    });

    this.inFlightTextures.set(url, promise);
    return promise;
  }

  async preloadManifest(
    entries: readonly AssetManifestEntry[],
    onProgress?: (progress: AssetProgress) => void,
  ): Promise<void> {
    this.assertNotDisposed();
    const total = entries.length;
    if (total === 0) {
      onProgress?.({ loaded: 0, total: 0, ratio: 1, currentUrl: null });
      return;
    }

    let loaded = 0;
    for (const entry of entries) {
      onProgress?.({ loaded, total, ratio: loaded / total, currentUrl: entry.url });
      if (entry.kind === 'gltf') {
        await this.loadGLTF(entry.url);
      } else if (entry.kind === 'texture') {
        await this.loadTexture(entry.url);
      }
      loaded += 1;
      onProgress?.({ loaded, total, ratio: loaded / total, currentUrl: entry.url });
    }
  }

  releaseAsset(url: string): boolean {
    const gltf = this.gltfCache.get(url);
    if (gltf) {
      disposeObject3D(gltf.scene);
      this.gltfCache.delete(url);
      return true;
    }

    const texture = this.textureCache.get(url);
    if (texture) {
      texture.dispose();
      this.textureCache.delete(url);
      return true;
    }

    return false;
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;

    for (const gltf of this.gltfCache.values()) {
      disposeObject3D(gltf.scene);
    }
    this.gltfCache.clear();

    for (const texture of this.textureCache.values()) {
      texture.dispose();
    }
    this.textureCache.clear();

    this.inFlightGltf.clear();
    this.inFlightTextures.clear();

    this.dracoLoader.dispose();
    this.ktx2Loader.dispose();
  }

  private assertNotDisposed(): void {
    if (this.disposed) {
      throw new Error('AssetManager has been disposed.');
    }
  }
}
