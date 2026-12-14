export type AssetKind = 'gltf' | 'texture' | 'audio';

export interface AssetProgress {
  readonly loaded: number;
  readonly total: number;
  readonly ratio: number;
  readonly currentUrl: string | null;
}

export interface AssetManifestEntry {
  readonly id: string;
  readonly kind: AssetKind;
  readonly url: string;
}

export interface ModelConventionSpec {
  readonly unitsPerMeter: 1;
  readonly upAxis: '+Y';
  readonly forwardAxis: '-Z';
  readonly rightAxis: '+X';
  readonly requiredRootNodes: readonly string[];
  readonly maxTextureResolutionPx: number;
  readonly lodSuffixPattern: string;
}
