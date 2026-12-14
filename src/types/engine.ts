export type GamePhase =
  'booting' | 'loading' | 'menu' | 'playing' | 'paused' | 'settings' | 'error';

export type CameraMode = 'third-person' | 'cockpit' | 'debug-orbit';

export type FutureCameraMode = CameraMode | 'over-the-shoulder' | 'weapon-aim' | 'cinematic';

export type QualityPresetName = 'low' | 'medium' | 'high' | 'ultra';

export type ShadowFilterMode = 'pcf' | 'pcf-soft';

export interface QualityPresetConfig {
  readonly id: QualityPresetName;
  readonly label: string;
  readonly resolutionScale: number;
  readonly maxPixelRatio: number;
  readonly shadowsEnabled: boolean;
  readonly shadowMapSize: number;
  readonly shadowFilter: ShadowFilterMode;
  readonly postProcessingEnabled: boolean;
  readonly bloomEnabled: boolean;
  readonly maxAnisotropy: number;
  readonly drawDistance: number;
}

export interface Vector3Snapshot {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface RendererHardwareInfo {
  readonly api: string;
  readonly vendor: string;
  readonly renderer: string;
  readonly pixelRatio: number;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
}

export interface EngineStats {
  readonly fps: number;
  readonly frameTimeMs: number;
  readonly drawCalls: number;
  readonly triangles: number;
  readonly geometries: number;
  readonly textures: number;
  readonly physicsBodies: number;
  readonly loadedAssets: number;
  readonly playerPosition: Vector3Snapshot;
  readonly playerSpeedMps: number;
  readonly rendererInfo: RendererHardwareInfo;
  readonly qualityPreset: QualityPresetName;
  readonly effectiveResolutionScale: number;
  readonly cameraMode: CameraMode;
  readonly pointerLocked: boolean;
  readonly fixedStepMs: number;
  readonly cannonReadyRatio?: number;
}

export interface EngineErrorInfo {
  readonly code: string;
  readonly message: string;
  readonly details?: string;
}

export interface LoadingProgressInfo {
  readonly progress: number;
  readonly stage: string;
  readonly detail: string;
}

export type GrappleState = 'ready' | 'flying' | 'attached' | 'pulling' | 'miss';

export interface ReticleTelemetry {
  readonly grappleLeft: GrappleState;
  readonly grappleRight: GrappleState;
  readonly visible: boolean;
  readonly aiming: boolean;
  readonly aligned: boolean;
  readonly outOfElevationLimits: boolean;
  readonly rangeMeters: number | null;
  readonly gunOffsetPxX: number;
  readonly gunOffsetPxY: number;
  readonly cannonReadyRatio: number;
}

export type EnemyThreatLevel = 'standard' | 'hard';

/** One shell's effect on the machine it hurt most. */
export interface CombatHitInfo {
  readonly unitId: string;
  readonly name: string;
  readonly damage: number;
  readonly integrityRatio: number;
  readonly direct: boolean;
  readonly destroyed: boolean;
  readonly threat?: EnemyThreatLevel;
  readonly area?: string;
}

export interface CombatStatusInfo {
  readonly hostilesRemaining: number;
  readonly hostilesTotal: number;
}

export interface PlayerDefenseInfo {
  readonly hull: number;
  readonly alerted: number;
  readonly charging: number;
  readonly incoming: number;
  readonly shieldSeconds: number;
  readonly respawnSeconds: number;
}

export interface CombatTargetInfo {
  readonly unitId: string;
  readonly name: string;
  readonly integrityRatio: number;
  readonly threat?: EnemyThreatLevel;
  readonly area?: string;
}

export interface CombatSectorInfo {
  readonly area: string;
  readonly threat: EnemyThreatLevel;
  readonly remaining: number;
  readonly total: number;
}

export interface RoomPlayerStatus {
  readonly id: number;
  readonly name: string;
  readonly mech: 'm1a4' | 'q07';
  readonly hull: number;
  readonly down: boolean;
}

export interface CoopRoomState {
  readonly active: boolean;
  readonly code: string | null;
  readonly isHost: boolean;
  readonly selfId: number;
  readonly inBattle: boolean;
  readonly players: readonly RoomPlayerStatus[];
  readonly closedReason: string | null;
}

export interface EngineEventMap {
  'phase:changed': { previous: GamePhase; current: GamePhase };
  'loading:progress': LoadingProgressInfo;
  'stats:updated': EngineStats;
  'reticle:updated': ReticleTelemetry;
  'camera:modeChanged': { mode: CameraMode };
  'pointerLock:changed': { locked: boolean };
  'physicsDebug:changed': { enabled: boolean };
  'sandbox:reset': { timestamp: number };
  'combat:hit': CombatHitInfo;
  'combat:status': CombatStatusInfo;
  'combat:defense': PlayerDefenseInfo;
  'combat:target': { target: CombatTargetInfo | null };
  'combat:sector': { sector: CombatSectorInfo | null };
  'room:changed': CoopRoomState;
  'room:notice': { text: string };
  'engine:error': EngineErrorInfo;
}
