import type { PlayerMechId } from './mech';
import type { HuntInfo } from '@/game/hunt/HuntMission';
import type { AbilityStatus, RadarContact } from '@/game/systems/combat/MechAbilities';

export type GamePhase =
  'booting' | 'loading' | 'menu' | 'playing' | 'paused' | 'settings' | 'debrief' | 'error';

export type CameraMode = 'third-person' | 'cockpit' | 'debug-orbit';

export type FutureCameraMode = CameraMode | 'over-the-shoulder' | 'weapon-aim' | 'cinematic';

export type QualityPresetName = 'low' | 'medium' | 'high' | 'ultra';

export type GraphicsPowerPreference = 'high-performance' | 'default' | 'low-power';

export interface WorldSettings {
  readonly timeOfDay: 'day' | 'night' | 'cycle';
  readonly weather: 'clear' | 'rain' | 'dynamic';
}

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
  readonly gpuName: string | null;
  readonly graphicsMode: 'standard' | 'compatibility' | 'software';
  readonly powerPreference?: GraphicsPowerPreference;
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

export type WeaponId = 'cannon' | 'minigun';

export interface ReticleTelemetry {
  readonly scopeZoom: number;
  readonly thermal: boolean;
  readonly ability: AbilityStatus;
  readonly weapon: WeaponId;
  readonly minigunBurstRemaining: number;
  /** Minigun barrels: 0 is cold, 1 has seized. */
  readonly heat: number;
  readonly overheated: boolean;
  /** Minigun barrel speed, 1 when it can fire. */
  readonly spin: number;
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
  /** Part of a minigun burst, so the marker should stay subtle. */
  readonly rapid?: boolean;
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

export type BattleMode = 'patrol' | 'siege' | 'hunt' | 'arena';

/** Both pairs are ordered by seat, host first. */
export interface ArenaInfo {
  readonly phase: 'countdown' | 'live' | 'break' | 'finished';
  readonly seconds: number;
  readonly score: readonly [number, number];
  readonly hull: readonly [number, number];
}

export interface PatrolMapInfo {
  hunt?: HuntInfo;
  readonly position: Vector3Snapshot;
  readonly heading: number;
  readonly allies: readonly Vector3Snapshot[];
  readonly occupied: ReadonlySet<string>;
  readonly sector: CombatSectorInfo | null;
  readonly repairing: boolean;
}

export type SiegePhase = 'prepare' | 'assault' | 'lull' | 'won' | 'lost';

export interface SiegeInfo {
  readonly phase: SiegePhase;
  /** The wave on the field, or the one that comes next. Counts from 1. */
  readonly wave: number;
  readonly waves: number;
  readonly waveName: string;
  /** Seconds until the next wave, while nobody is attacking. */
  readonly seconds: number;
  readonly hostiles: number;
  readonly kills: number;
  readonly elapsed: number;
  /** What is left of the command bunker, 0 to 1. */
  readonly core: number;
  /** The same for every part, in the order of the fortress plan. */
  readonly parts: readonly number[];
  readonly shells: number;
  readonly repairing: boolean;
}

export interface SiegeNotice {
  readonly title: string;
  readonly text: string;
  readonly tone: 'info' | 'warning' | 'danger' | 'success';
}

export interface SiegeBlip {
  readonly x: number;
  readonly z: number;
  readonly kind: 'self' | 'ally' | 'light' | 'heavy' | 'artillery' | 'shell';
  readonly yaw?: number;
}

export interface RoomPlayerStatus {
  readonly id: number;
  readonly name: string;
  readonly mech: PlayerMechId;
  readonly hull: number;
  readonly down: boolean;
}

export interface CoopRoomState {
  readonly active: boolean;
  readonly arena?: boolean;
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
  'combat:radar': RadarContact[];
  'camera:modeChanged': { mode: CameraMode };
  'pointerLock:changed': { locked: boolean };
  'physicsDebug:changed': { enabled: boolean };
  'world:changed': Partial<WorldSettings>;
  'sandbox:reset': { timestamp: number };
  'combat:hit': CombatHitInfo;
  'combat:status': CombatStatusInfo;
  'combat:defense': PlayerDefenseInfo;
  'combat:target': { target: CombatTargetInfo | null };
  'combat:sector': { sector: CombatSectorInfo | null };
  'battle:mode': { mode: BattleMode };
  'arena:changed': ArenaInfo;
  'hunt:changed': HuntInfo | null;
  'patrol:map': PatrolMapInfo;
  'patrol:toggleMap': undefined;
  'siege:changed': SiegeInfo | null;
  'siege:notice': SiegeNotice;
  'siege:map': { blips: readonly SiegeBlip[] };
  'room:changed': CoopRoomState;
  'room:notice': { text: string };
  'mech:changed': { mechId: PlayerMechId };
  'engine:error': EngineErrorInfo;
}
