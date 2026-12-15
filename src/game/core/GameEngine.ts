import * as THREE from 'three';
import { ENGINE_CONFIG } from '@/config/engineConfig';
import { ArenaMatch, FIRST_ROUND, roundNumber } from '@/game/arena/ArenaMatch';
import { arenaSpawn, Switchyard } from '@/game/arena/Switchyard';
import { AudioManager } from '@/game/audio/AudioManager';
import { BattleAudio } from '@/game/audio/BattleAudio';
import { MechMovementAudio } from '@/game/audio/MechMovementAudio';
import { CameraController } from '@/game/camera/CameraController';
import { AssetManager } from '@/game/core/AssetManager';
import { EventBus } from '@/game/core/EventBus';
import { GameLoop } from '@/game/core/GameLoop';
import type { Time } from '@/game/core/Time';
import { DebugTelemetry } from '@/game/debug/DebugTelemetry';
import { EnemyRegistry } from '@/game/entities/enemies/EnemyRegistry';
import { EnemyUnit } from '@/game/entities/enemies/EnemyUnit';
import { TIDE_CATALOG, TIDE_UNIT_IDS, type TideUnitId } from '@/game/entities/enemies/TideCatalog';
import { GUN_WEIGHT } from '@/game/entities/enemies/TideAwareness';
import { TIDE_DEPLOYMENTS, resolveCombatSector } from '@/game/entities/enemies/TideDeployment';
import { TideFinish } from '@/game/entities/enemies/TideFinish';
import { simplifyWaitingParts } from '@/game/entities/enemies/TideDetail';
import { TideRig } from '@/game/entities/enemies/TideRig';
import { Cockpit } from '@/game/entities/mech/Cockpit';
import { KestrelModels } from '@/game/entities/mech/KestrelRig';
import { PLAYER_MECH_CATALOG, type PlayerMechSpec } from '@/game/entities/mech/PlayerMechCatalog';
import { resolvePlayerMechId, type PlayerMechId } from '@/types/mech';
import { InspectionStage } from '@/game/rendering/InspectionStage';
import { PlayerMechProxy } from '@/game/entities/player/PlayerMechProxy';
import { InputManager } from '@/game/input/InputManager';
import { HuntScene } from '@/game/hunt/HuntScene';
import {
  HuntMission,
  BASE,
  waveRadius,
  cinematic,
  FLIGHT_SECONDS,
  type HuntInfo,
  type HuntAction,
  type HuntPhase,
  type HuntPilot,
} from '@/game/hunt/HuntMission';
import { RemotePilot } from '@/game/net/RemotePilot';
import type { Room, RoomEnd } from '@/game/net/Room';
import { enterRoom, openRoom } from '@/game/net/roomService';
import type { GameMessage, MechId, UnitState } from '@/game/net/messages';
import { PhysicsDebugRenderer } from '@/game/physics/PhysicsDebugRenderer';
import { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import { Lighting } from '@/game/rendering/Lighting';
import { updateWorldRoots } from '@/game/rendering/WorldView';
import { Weather } from '@/game/rendering/Weather';
import { DISTANT_LAYER, GROUND_COVER_LAYER } from '@/game/rendering/detailLevels';
import { PostProcessing } from '@/game/rendering/PostProcessing';
import { QualityManager } from '@/game/rendering/QualityManager';
import { Renderer } from '@/game/rendering/Renderer';
import { ShaderRegistry } from '@/game/shaders/ShaderRegistry';
import { GSAPTimelineRegistry } from '@/game/systems/animation/GSAPTimelineRegistry';
import { ArtillerySystem } from '@/game/systems/combat/ArtillerySystem';
import { radarContacts } from '@/game/systems/combat/MechAbilities';
import { spreadFor } from '@/game/systems/combat/Minigun';
import { EngagementSystem } from '@/game/systems/combat/EngagementSystem';
import { INITIAL_DEFENSE } from '@/game/systems/combat/EnemyAttacks';
import { FieldBattery } from '@/game/siege/FieldBattery';
import { FieldSquads } from '@/game/siege/FieldSquads';
import { PILOT_SPAWNS } from '@/game/siege/FortressPlan';
import { SiegeBattle, type Squad } from '@/game/siege/SiegeBattle';
import { SIEGE_RESERVES } from '@/game/siege/SiegePlan';
import { SquadTracker, type Sighting } from '@/game/siege/SquadTracker';
import { GODOWN_SPAWNS } from '@/game/world/environments/Godown';
import { onServicePad } from '@/game/world/Frontier';
import { SandboxEnvironment } from '@/game/world/environments/SandboxEnvironment';
import { SandboxTerrain } from '@/game/world/terrain/SandboxTerrain';
import { heightAt } from '@/game/world/terrain/Valley';
import type {
  ArenaInfo,
  BattleMode,
  CameraMode,
  CombatSectorInfo,
  CombatStatusInfo,
  CombatTargetInfo,
  CoopRoomState,
  EngineErrorInfo,
  EngineEventMap,
  GamePhase,
  GraphicsPowerPreference,
  QualityPresetName,
  RendererHardwareInfo,
  RoomPlayerStatus,
  SiegeInfo,
  Vector3Snapshot,
  WorldSettings,
  WeaponId,
} from '@/types/engine';
import { createLogger } from '@/utils/logger';

export interface EngineSettingsPayload extends WorldSettings {
  readonly mechId?: PlayerMechId;
  readonly gpuPreference?: GraphicsPowerPreference;
  readonly qualityPreset: QualityPresetName;
  readonly resolutionScale: number;
  readonly exposure: number;
  readonly shadowsEnabled: boolean;
  readonly postProcessingEnabled: boolean;
  readonly physicsDebug: boolean;
  readonly mouseSensitivity: number;
  readonly invertY: boolean;
  readonly fov: number;
  readonly masterVolume: number;
  readonly sfxVolume: number;
  readonly ambienceVolume: number;
  readonly uiVolume: number;
  readonly muted: boolean;
}

/** Frames still drawn after the world stops, so its final state reaches the canvas. */
const FROZEN_REDRAWS = 2;

export class GameEngine {
  readonly events = new EventBus<EngineEventMap>();
  private readonly logger = createLogger('GameEngine');

  private container: HTMLElement;
  private phase: GamePhase = 'booting';
  private previousPhaseBeforeSettings: GamePhase = 'menu';

  private scene: THREE.Scene | null = null;
  private renderer: Renderer | null = null;
  private lighting: Lighting | null = null;
  private readonly weather = new Weather();
  private postProcessing: PostProcessing | null = null;
  private qualityManager: QualityManager | null = null;
  private shaderRegistry: ShaderRegistry | null = null;
  private assetManager: AssetManager | null = null;
  private physicsWorld: PhysicsWorld | null = null;
  private physicsDebugRenderer: PhysicsDebugRenderer | null = null;
  private inputManager: InputManager | null = null;
  private cameraController: CameraController | null = null;
  private audioManager: AudioManager | null = null;
  private movementAudio: MechMovementAudio | null = null;
  private battleAudio: BattleAudio | null = null;
  private gsapRegistry: GSAPTimelineRegistry | null = null;
  private telemetry: DebugTelemetry | null = null;

  private terrain: SandboxTerrain | null = null;
  private environment: SandboxEnvironment | null = null;
  inspection: InspectionStage | null = null;
  private artillerySystem: ArtillerySystem | null = null;
  private engagement: EngagementSystem | null = null;
  private targetScanTimer = 0;
  private lastTargetKey = '';
  private lastSectorKey = '';
  private currentSector: CombatSectorInfo | null = null;
  private readonly hangarFinishes: TideFinish[] = [];
  private playerMech: PlayerMechProxy | null = null;
  private playerModels: KestrelModels | null = null;
  private readonly loadedMechModels = new Map<MechId, KestrelModels>();
  private cabinScene: THREE.Group | null = null;
  private activeMechId: MechId = 'q07';
  private mechSwitchSeq = 0;
  private cockpit: Cockpit | null = null;
  private enemyRegistry: EnemyRegistry | null = null;
  private readonly enemyUnits: EnemyUnit[] = [];
  private gameLoop: GameLoop | null = null;
  /** While paused, how many more frames to draw before keeping the last one. */
  private frozenRedraws = FROZEN_REDRAWS;

  private mode: BattleMode = 'patrol';
  private yard: Switchyard | null = null;
  private arena: ArenaInfo | null = null;
  private match: ArenaMatch | null = null;
  private hunt: HuntMission | null = null;
  private huntScene: HuntScene | null = null;
  private huntPilots: HuntPilot[] = [];
  private huntSend = 0;
  private huntConsole = false;
  private huntPhase: HuntPhase = 'search';
  private huntAlarm = 0;
  private huntFlight = 0;
  private siege: SiegeBattle | null = null;
  private readonly tracker = new SquadTracker();
  private readonly fieldBattery = new FieldBattery();
  /** The free-roam garrison, grouped into squads that fight together. */
  private fieldSquads: FieldSquads | null = null;
  private siegeSendAccum = 0;

  private room: Room | null = null;
  private roomCode: string | null = null;
  private roomClosedReason: string | null = null;
  private roomUnsubscribers: (() => void)[] = [];
  private readonly remotePilots = new Map<number, RemotePilot>();
  private inCoopBattle = false;
  private battle = 0;
  private tideTick = 0;
  private lastRemoteTideTick = -1;
  private stateSendAccum = 0;
  private tideSendAccum = 0;
  private hullSyncAccum = 0;
  private fieldRepair = false;
  private beforeUnloadHandler: (() => void) | null = null;

  private resizeObserver: ResizeObserver | null = null;
  private windowResizeHandler: (() => void) | null = null;

  private settings: EngineSettingsPayload;
  private bootGpuPreference: GraphicsPowerPreference | null = null;
  private initialized = false;
  private disposed = false;

  constructor(container: HTMLElement, initialSettings: EngineSettingsPayload) {
    this.container = container;
    this.settings = { ...initialSettings };
    const urlMech =
      typeof globalThis.location?.search === 'string'
        ? new URLSearchParams(globalThis.location.search).get('mech')
        : null;
    this.activeMechId = urlMech
      ? resolvePlayerMechId(urlMech)
      : resolvePlayerMechId(initialSettings.mechId);
  }

  get currentMechId(): MechId {
    return this.activeMechId;
  }

  get currentMechSpec(): PlayerMechSpec {
    return PLAYER_MECH_CATALOG[this.activeMechId];
  }

  get currentPhase(): GamePhase {
    return this.phase;
  }

  get arenaInfo() {
    return this.arena;
  }

  get playerDefense() {
    if (this.arena)
      return {
        ...INITIAL_DEFENSE,
        shieldSeconds: 0,
        hull: this.arena.hull[this.room?.isHost ? 0 : 1],
      };
    return this.engagement?.incoming.status ?? INITIAL_DEFENSE;
  }

  get combatStatus(): CombatStatusInfo {
    return this.engagement?.status ?? { hostilesRemaining: 0, hostilesTotal: 0 };
  }

  get combatSector(): CombatSectorInfo | null {
    return this.currentSector;
  }

  get battleMode(): BattleMode {
    return this.mode;
  }

  get settingsOpenedFromBattle(): boolean {
    return (
      this.previousPhaseBeforeSettings === 'playing' ||
      this.previousPhaseBeforeSettings === 'paused' ||
      this.previousPhaseBeforeSettings === 'debrief'
    );
  }

  get siegeInfo(): SiegeInfo | null {
    return this.siege?.info ?? null;
  }

  get huntInfo(): HuntInfo | null {
    if (!this.hunt || !this.playerMech) return null;
    return this.hunt.info(
      this.playerMech.getPositionSnapshot(),
      this.room?.selfId ?? 0,
      !this.engagement?.incoming.disabled,
      this.huntConsole,
    );
  }

  private get inCutscene(): boolean {
    return !!this.hunt && cinematic(this.hunt.state.phase);
  }

  /** Whether the battle goes on while the local pilot is knocked out. */
  private get persistent(): boolean {
    return this.inCoopBattle || this.mode !== 'patrol';
  }

  get roomState(): CoopRoomState {
    const players: RoomPlayerStatus[] = (this.room?.players ?? []).map((p) => {
      if (this.arena || p.id === this.room?.selfId) {
        const hull = this.arena?.hull[p.id] ?? this.playerDefense.hull;
        return { ...p, hull, down: hull <= 0 };
      }
      const remote = this.remotePilots.get(p.id);
      const hull = remote ? remote.currentHull : 100;
      return { ...p, hull, down: hull <= 0 };
    });
    return {
      active: this.room !== null && this.room.isOpen,
      arena: this.room?.isArena ?? false,
      code: this.roomCode,
      isHost: this.room?.isHost ?? false,
      selfId: this.room?.selfId ?? -1,
      inBattle: this.inCoopBattle,
      players,
      closedReason: this.roomClosedReason,
    };
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  get activeGpuPreference(): GraphicsPowerPreference | null {
    return this.bootGpuPreference;
  }

  get graphicsHardwareInfo(): RendererHardwareInfo | null {
    return this.renderer?.getHardwareInfo() ?? null;
  }

  async initialize(): Promise<void> {
    if (this.initialized || this.disposed) {
      return;
    }

    try {
      this.transitionPhase('loading');
      this.emitLoadingProgress(0.08, 'CORE', 'Allocating WebGL2 rendering pipeline');

      this.shaderRegistry = new ShaderRegistry();
      this.scene = new THREE.Scene();
      this.scene.matrixAutoUpdate = false;
      this.scene.matrixWorldAutoUpdate = false;

      const requestedGpu = this.settings.gpuPreference ?? 'high-performance';
      this.renderer = new Renderer(
        this.container,
        () => this.handleContextLost(),
        () => this.handleContextRestored(),
        requestedGpu,
      );
      this.bootGpuPreference = requestedGpu;

      this.emitLoadingProgress(0.24, 'ASSETS', 'Configuring GLTF / Draco / Meshopt / KTX2 loaders');
      this.assetManager = new AssetManager();
      this.assetManager.attachRenderer(this.renderer.instance);

      this.emitLoadingProgress(0.42, 'PHYSICS', 'Initializing Rapier3D deterministic physics WASM');
      const physics = await PhysicsWorld.create(ENGINE_CONFIG.gravity);

      // Guard against unmount during async WASM initialization (React StrictMode / HMR).
      if (this.disposed) {
        physics.dispose();
        return;
      }
      this.physicsWorld = physics;

      this.emitLoadingProgress(
        0.6,
        'LIGHTING',
        'Building atmospheric lighting and post-processing',
      );
      this.lighting = new Lighting(this.scene, this.shaderRegistry, this.weather);
      this.cameraController = new CameraController(
        Math.max(1, this.renderer.width) / Math.max(1, this.renderer.height),
        this.renderer.canvas,
      );
      this.cameraController.camera.layers.enable(GROUND_COVER_LAYER);
      this.cameraController.camera.layers.enable(DISTANT_LAYER);
      this.postProcessing = new PostProcessing(this.renderer, this.weather);
      this.qualityManager = new QualityManager();

      this.emitLoadingProgress(0.76, 'INPUT', 'Registering input, audio, and debug telemetry');
      this.inputManager = new InputManager(this.renderer.canvas, undefined, (locked) => {
        this.events.emit('pointerLock:changed', { locked });
      });
      this.audioManager = new AudioManager();
      this.movementAudio = new MechMovementAudio(this.audioManager);
      this.battleAudio = new BattleAudio(this.audioManager);
      this.gsapRegistry = new GSAPTimelineRegistry();
      this.physicsDebugRenderer = new PhysicsDebugRenderer(this.scene);
      this.telemetry = new DebugTelemetry();
      this.enemyRegistry = new EnemyRegistry();

      const initialSpec = PLAYER_MECH_CATALOG[this.activeMechId];
      this.emitLoadingProgress(
        0.84,
        'HANGAR',
        `Loading ${initialSpec.code} ${initialSpec.name} and Tide combat assets`,
      );
      const [models, cabin, ...tideGltfs] = await Promise.all([
        this.loadMechModels(this.activeMechId),
        Cockpit.load(this.assetManager),
        ...TIDE_UNIT_IDS.map((id) => this.assetManager!.loadGLTF(TIDE_CATALOG[id].url)),
      ]);
      if (this.disposed) return;
      this.cabinScene = cabin;

      const tideScenes = {} as Record<TideUnitId, THREE.Group>;
      const inspectionTideRigs: Partial<Record<TideUnitId, TideRig>> = {};
      TIDE_UNIT_IDS.forEach((id, idx) => {
        const loadedScene = tideGltfs[idx]!.scene;
        tideScenes[id] = loadedScene;
        const rig = new TideRig(loadedScene.clone());
        this.hangarFinishes.push(new TideFinish(rig.meshes));
        inspectionTideRigs[id] = rig;
      });

      this.emitLoadingProgress(0.94, 'SANDBOX', 'Preparing inspection stage and Tide squad');
      this.inspection = new InspectionStage(this.renderer, models.duplicate(), inspectionTideRigs);
      this.scene.environment = this.inspection.environment;
      this.terrain = new SandboxTerrain(this.scene, this.physicsWorld, this.weather);
      this.environment = new SandboxEnvironment(this.scene, this.physicsWorld, this.terrain);
      this.environment.godown.onOpen = (at) => {
        this.battleAudio?.door(at);
        this.events.emit('siege:notice', {
          ...{ title: 'Godown 07', tone: 'info' },
          text: 'Follow the road north into town or press M to plan a route.',
        });
      };
      this.artillerySystem = new ArtillerySystem(
        this.scene,
        this.physicsWorld,
        undefined,
        (x, z) => this.yard?.floorAt(x, z) ?? heightAt(x, z),
      );
      this.artillerySystem.effects.onCrater = (point, size) => this.terrain?.crater(point, size);
      this.engagement = new EngagementSystem(
        this.scene,
        this.physicsWorld,
        this.artillerySystem.effects,
        this.weather.uniforms.uSunDirection.value,
        {
          onHit: (hit) => this.events.emit('combat:hit', hit),
          onStatus: (status) => this.events.emit('combat:status', status),
          onUnitDamaged: ({ unitIndex, by, amount, remaining, push, direct }) => {
            if (this.inCoopBattle && this.room?.isHost) {
              this.room.send({
                t: 'hit',
                battle: this.battle,
                unit: unitIndex,
                by,
                amount: Math.min(100, amount),
                remaining,
                push: [push.x, push.y, push.z],
                direct,
              });
            }
          },
          onDefense: (status) => {
            if (this.arena) return;
            if (status.hull === 0) this.movementAudio?.stopContinuous();
            this.events.emit('combat:defense', status);
            if (this.inCoopBattle) this.publishRoomState();
          },
          onEnemyShot: (muzzle, weight) => {
            if (weight === GUN_WEIGHT.squall) this.battleAudio?.squallLaunch(muzzle);
            else this.battleAudio?.tideShot(muzzle, weight);
          },
          onNearMiss: (at) => this.battleAudio?.flyby(at),
          onIncomingImpact: (at, damage, weight) => {
            if (damage > 0) {
              this.cameraController?.addShake(0.045 + damage * 0.006);
              this.battleAudio?.hullHit(Math.min(1, damage / 24));
            }
            this.battleAudio?.blast(at, 0.45 + weight * 0.6);
          },
          onPulseLaunched: (origin, direction, reach, source) => {
            if (!this.inCoopBattle || !this.room?.isHost) return;
            const unitIndex = this.engagement?.indexOfBody(source) ?? -1;
            if (unitIndex < 0) return;
            this.room.send({
              t: 'pulse',
              battle: this.battle,
              unit: unitIndex,
              p: origin.toArray(),
              d: direction.toArray(),
              reach,
            });
          },
          onRemoteHurt: (seatId, damage, point) => {
            if (this.inCoopBattle && this.room?.isHost) {
              this.room.sendTo(seatId, {
                t: 'hurt',
                battle: this.battle,
                amount: Math.min(100, Math.round(damage)),
              });
            }
            this.battleAudio?.blast(point, 0.6);
          },
          onStructureHit: (handle, damage, at) => this.siege?.structureHit(handle, damage, at),
          onRespawn: () => {
            // Only the player returns. Destroyed enemies stay down.
            this.inputManager?.resetAllInputs();
            this.placePlayer(this.inCoopBattle ? (this.room?.selfId ?? 0) : 0);
            this.cameraController?.resetView();
            this.publishTarget(null);
          },
          onDestroyed: (at) => this.blastAt(at, 1.5),
          onCrash: (at, massKg) => {
            this.terrain?.plantPoolRipple(at.x, at.z, 1.4);
            this.battleAudio?.crash(at, massKg);
          },
        },
      );
      this.artillerySystem.onShot = (origin, direction) => {
        if (!this.arena && (!this.inCoopBattle || this.room?.isHost))
          this.engagement?.reactToShot(origin, direction);
      };
      this.artillerySystem.onLocalShot = (origin, direction, velocity) => {
        if (this.inCoopBattle && this.room) {
          this.room.send({
            t: 'fire',
            battle: this.battle,
            p: origin.toArray(),
            d: direction.toArray(),
            v: [velocity.x, velocity.y, velocity.z],
          });
        }
      };
      this.artillerySystem.onImpact = (impact) => {
        const { point } = impact;
        if (this.arena) {
          this.arenaImpact(impact);
          this.blastAt(point, 1);
          return;
        }
        if (!this.inCoopBattle || this.room?.isHost) {
          this.engagement?.resolveImpact(impact);
        }
        this.terrain?.plantPoolRipple(point.x, point.z, 1.4);
        this.blastAt(point, 1);
      };
      this.artillerySystem.bullets.onImpact = (impact) => {
        if (this.arena) this.arenaImpact(impact);
        const authoritative = !this.arena && (!this.inCoopBattle || this.room?.isHost);
        const struck = authoritative ? this.engagement?.resolveBullet(impact) : null;
        this.battleAudio?.bullet(
          impact.point,
          struck ?? (impact.surface === 'steel' ? 'metal' : 'dirt'),
        );
      };
      this.mountPlayerMech(initialSpec, models);
      this.spawnTideSquadron(tideScenes);
      this.siege = this.createSiege();

      this.applySettings(this.settings);

      this.setupResizeListeners();

      this.gameLoop = new GameLoop(
        {
          onFixedUpdate: (fixedDt) => this.fixedUpdate(fixedDt),
          onUpdate: (time) => this.update(time),
          onRender: (time) => this.render(time),
        },
        ENGINE_CONFIG.fixedTimeStepSeconds,
        ENGINE_CONFIG.maxFixedSubSteps,
      );

      this.initialized = true;
      this.gameLoop.start();
      this.gameLoop.setPaused(true);

      this.emitLoadingProgress(1.0, 'READY', 'All combat foundation subsystems nominal');
      this.events.emit('mech:changed', { mechId: this.activeMechId });
      this.transitionPhase('menu');
      this.logger.info('GameEngine initialized cleanly.');
    } catch (err) {
      if (this.disposed) return;
      const errorInfo: EngineErrorInfo = {
        code: 'ENGINE_INIT_FAILED',
        message: 'Failed to initialize 3D game engine subsystems.',
        details: err instanceof Error ? (err.stack ?? err.message) : String(err),
      };
      this.logger.error(errorInfo.message, err);
      this.transitionPhase('error');
      this.events.emit('engine:error', errorInfo);
    }
  }

  async createRoom(name: string, arena = false): Promise<string> {
    if (!this.initialized || this.disposed) {
      throw new Error('Engine not ready');
    }
    this.leaveRoom();
    this.roomClosedReason = null;
    const mech = this.activeMechId;
    const { room, code } = await openRoom(name, mech, () => this.inCoopBattle, arena);
    if (this.disposed) {
      room.leave();
      throw new Error('Engine disposed');
    }
    this.attachRoom(room, code);
    return code;
  }

  async joinRoom(code: string, name: string, signal?: AbortSignal): Promise<void> {
    if (!this.initialized || this.disposed) {
      throw new Error('Engine not ready');
    }
    this.leaveRoom();
    this.roomClosedReason = null;
    const normalized = code.trim().toUpperCase();
    const mech = this.activeMechId;
    const fallbackController = signal ? null : new AbortController();
    const room = await enterRoom(normalized, name, mech, signal ?? fallbackController!.signal);
    if (this.disposed) {
      room.leave();
      throw new Error('Engine disposed');
    }
    this.attachRoom(room, normalized);
  }

  deployRoom(mode: BattleMode = 'patrol'): void {
    if (!this.initialized || this.disposed || !this.room?.isHost || this.inCoopBattle) {
      return;
    }
    if (this.room.isArena !== (mode === 'arena') || (mode === 'arena' && !this.room.isFull)) return;
    this.battle += 1;
    this.mode = mode;
    this.enterCoopBattle(this.battle, false);
    this.room.send({ t: 'start', battle: this.battle, mode });
  }

  leaveRoom(): void {
    if (!this.room && !this.inCoopBattle) {
      if (this.roomClosedReason !== null) {
        this.roomClosedReason = null;
        this.publishRoomState();
      }
      return;
    }
    const hadRoom = this.room !== null;
    const wasInBattle = this.inCoopBattle;
    this.teardownRoom(true);
    this.roomClosedReason = null;
    this.publishRoomState();
    if ((hadRoom || wasInBattle) && this.phase !== 'menu' && this.phase !== 'booting') {
      this.returnToMainMenu();
    }
  }

  clearRoomNotice(): void {
    if (this.roomClosedReason !== null) {
      this.roomClosedReason = null;
      this.publishRoomState();
    }
  }

  /** Free roam: the whole valley, with the Tide garrison at its posts. */
  enterSandbox(): void {
    this.enterBattle('patrol');
  }

  startHunt(): void {
    this.enterBattle('hunt');
  }

  /** Hold the fortress against an army that comes in waves. */
  startSiege(): void {
    this.enterBattle('siege');
  }

  private enterBattle(mode: BattleMode): void {
    if (!this.initialized || this.disposed) {
      return;
    }
    if (this.room && !this.inCoopBattle) {
      if (this.room.isHost) {
        this.deployRoom(mode);
      }
      return;
    }
    if (!this.inCoopBattle) this.mode = mode;
    this.applyWorldReset(this.inCoopBattle ? (this.room?.selfId ?? 0) : 0);
    this.resume();
  }

  pause(): void {
    if (!this.initialized || this.disposed || this.phase !== 'playing') {
      return;
    }
    this.suspendGameplay();
    this.transitionPhase('paused');
  }

  private suspendGameplay(): void {
    this.huntConsole = false;
    if (!this.inCoopBattle) {
      this.gameLoop?.setPaused(true);
      this.gsapRegistry?.pauseAll();
    }
    this.inputManager?.setGameplayEnabled(false);
    this.cameraController?.setOrbitInteractionEnabled(false);
    this.silence();
  }

  resume(): void {
    if (!this.initialized || this.disposed) {
      return;
    }
    this.gameLoop?.setPaused(false);
    this.inputManager?.setGameplayEnabled(!this.inCutscene);
    if (this.cameraController?.activeMode === 'debug-orbit') {
      this.cameraController.setOrbitInteractionEnabled(true);
    }
    this.gsapRegistry?.resumeAll();
    this.transitionPhase('playing');
  }

  openSettings(): void {
    if (!this.initialized || this.disposed) {
      return;
    }
    if (this.phase === 'settings') return;
    this.previousPhaseBeforeSettings = this.phase;
    if (this.phase === 'playing') {
      this.suspendGameplay();
    } else {
      if (!this.inCoopBattle) this.gameLoop?.setPaused(true);
      this.inputManager?.setGameplayEnabled(false);
      this.silence();
    }
    this.transitionPhase('settings');
  }

  closeSettings(): void {
    if (!this.initialized || this.disposed || this.phase !== 'settings') {
      return;
    }
    const target = this.previousPhaseBeforeSettings;
    if (target === 'playing') {
      this.resume();
    } else if (target === 'paused') {
      this.transitionPhase('paused');
    } else {
      this.transitionPhase('menu');
    }
  }

  returnToMainMenu(): void {
    if (!this.initialized || this.disposed) {
      return;
    }
    if (this.room) {
      this.teardownRoom(true);
      this.roomClosedReason = null;
      this.publishRoomState();
    } else if (this.inCoopBattle) {
      this.teardownCoopBattle();
      this.publishRoomState();
    }
    this.resetToHangar();
  }

  resetSandbox(): void {
    if (!this.initialized || this.disposed) {
      return;
    }
    if (this.inCoopBattle && this.room && !this.room.isHost) {
      return;
    }
    this.applyWorldReset(this.inCoopBattle ? (this.room?.selfId ?? 0) : 0);
    if (this.inCoopBattle && this.room?.isHost) {
      this.battle += 1;
      this.tideTick = 0;
      this.room.send({ t: 'reset', battle: this.battle, mode: this.mode });
    }
  }

  private applyWorldReset(seat: number): void {
    if (this.lighting) this.lighting.sunLight.shadow.needsUpdate = true;
    this.fieldRepair = false;
    this.events.emit('battle:mode', { mode: this.mode });
    this.engagement?.incoming.setCoop(this.persistent);
    this.configureArena();
    this.placePlayer(seat);
    this.artillerySystem?.reset();
    this.environment?.resetDynamicProps();
    this.environment?.godown.muster(this.mode !== 'siege');
    this.terrain?.reset();
    this.enemyUnits.forEach((enemy, index) => {
      enemy.resetToSpawn();
      if (this.arena || index >= TIDE_DEPLOYMENTS.length) enemy.withdraw();
    });
    this.tracker.reset();
    this.fieldBattery.reset();
    this.fieldSquads?.reset();
    this.huntScene?.dispose();
    this.huntScene = null;
    this.hunt = null;
    this.huntPilots = [];
    this.huntPhase = 'search';
    this.huntConsole = false;
    this.huntAlarm = this.huntFlight = this.huntSend = 0;
    if (this.mode === 'hunt' && (!this.inCoopBattle || this.room?.isHost)) this.createHunt();
    if (this.phase === 'playing') this.inputManager?.setGameplayEnabled(true);
    this.events.emit('hunt:changed', this.huntInfo);
    this.siegeSendAccum = 0;
    if (this.mode === 'siege') this.siege?.start(this.inCoopBattle && !this.room?.isHost);
    else {
      this.siege?.stop();
      this.events.emit('siege:changed', null);
    }
    this.battleAudio?.setFrontLine(0);
    for (const remote of this.remotePilots.values()) {
      remote.reset();
    }
    this.engagement?.reset();
    this.publishTarget(null);
    this.refreshSector();
    if (!this.arena) this.cameraController?.resetView();
    else {
      this.events.emit('combat:defense', this.playerDefense);
      this.events.emit('arena:changed', this.arena);
    }
    this.gameLoop?.time.reset();
    this.events.emit('sandbox:reset', { timestamp: Date.now() });
    if (this.inCoopBattle) this.publishRoomState();
  }

  private placePlayer(seat: number): void {
    if (this.arena) {
      const spawn = arenaSpawn(seat, roundNumber(this.arena));
      this.playerMech?.resetToSpawn(seat, spawn, spawn.yaw);
      this.cameraController?.resetView(spawn.yaw);
      this.inputManager?.resetAllInputs();
      // Populate Rapier's query pipeline before the stationary countdown.
      this.physicsWorld?.step(ENGINE_CONFIG.fixedTimeStepSeconds);
      return;
    }
    const spawns = this.mode === 'siege' ? PILOT_SPAWNS : GODOWN_SPAWNS;
    this.playerMech?.resetToSpawn(seat, spawns[seat % spawns.length]);
  }

  requestPointerLock(): void {
    if (this.phase === 'playing' && this.cameraController?.activeMode !== 'debug-orbit') {
      this.inputManager?.requestPointerLock();
    }
  }

  selectWeapon(weapon: WeaponId): void {
    if (this.phase === 'playing') this.playerMech?.selectWeapon(weapon);
  }

  setCameraMode(mode: CameraMode): void {
    if (!this.cameraController || (this.arena && mode === 'debug-orbit')) {
      return;
    }
    this.cameraController.setMode(mode, this.inputManager ?? undefined);
    this.inputManager?.setAutoPointerLockOnClick(mode !== 'debug-orbit');
    this.frozenRedraws = FROZEN_REDRAWS;
    this.events.emit('camera:modeChanged', { mode });
  }

  toggleCameraMode(): void {
    if (!this.cameraController) {
      return;
    }
    const next: CameraMode =
      this.cameraController.activeMode === 'third-person' ? 'debug-orbit' : 'third-person';
    this.setCameraMode(next);
  }

  /** Climbs into the pilot's seat, or back out to the follow camera. */
  toggleCockpit(): void {
    const inside = this.cameraController?.activeMode === 'cockpit';
    this.setCameraMode(inside ? 'third-person' : 'cockpit');
  }

  applySettings(next: EngineSettingsPayload): void {
    this.settings = { ...next };
    this.frozenRedraws = FROZEN_REDRAWS;
    if (!this.arena) this.weather.setModes(next, this.phase !== 'playing');
    this.terrain?.grass.setQuality(next.qualityPreset);
    this.terrain?.surface.setQuality(next.qualityPreset);
    this.terrain?.rain.setQuality(next.qualityPreset);
    this.terrain?.rain.update();

    if (
      this.qualityManager &&
      this.renderer &&
      this.lighting &&
      this.postProcessing &&
      this.cameraController
    ) {
      this.qualityManager.applySettings(
        next.qualityPreset,
        {
          resolutionScale: next.resolutionScale,
          shadowsEnabled: next.shadowsEnabled,
          postProcessingEnabled: next.postProcessingEnabled,
          exposure: next.exposure,
        },
        {
          renderer: this.renderer,
          lighting: this.lighting,
          postProcessing: this.postProcessing,
          camera: this.cameraController.camera,
        },
      );
      this.cameraController.setBaseFov(next.fov);
    }

    this.physicsDebugRenderer?.setEnabled(!this.arena && next.physicsDebug);
    this.audioManager?.setVolumes({
      masterVolume: next.masterVolume,
      sfxVolume: next.sfxVolume,
      ambienceVolume: next.ambienceVolume,
      uiVolume: next.uiVolume,
      muted: next.muted,
    });
  }

  resize(width: number, height: number): void {
    if (this.disposed || !this.renderer || !this.cameraController || !this.postProcessing) {
      return;
    }
    const safeW = Math.max(1, Math.floor(width));
    const safeH = Math.max(1, Math.floor(height));
    this.renderer.setSize(safeW, safeH);
    this.cameraController.setAspect(safeW, safeH);
    this.postProcessing.setSize(safeW, safeH, this.renderer.effectivePixelRatio);
    // Resizing clears the canvas, so a paused world must be drawn again.
    this.frozenRedraws = FROZEN_REDRAWS;
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.teardownRoom(true);
    this.disposed = true;
    this.initialized = false;

    this.gameLoop?.stop();
    this.gameLoop = null;

    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    if (this.windowResizeHandler) {
      window.removeEventListener('resize', this.windowResizeHandler);
      this.windowResizeHandler = null;
    }

    this.gsapRegistry?.dispose();
    this.gsapRegistry = null;

    this.inputManager?.dispose();
    this.inputManager = null;

    this.cameraController?.dispose();
    this.cameraController = null;

    this.inspection?.dispose();
    this.inspection = null;
    for (const finish of this.hangarFinishes) finish.dispose();
    this.hangarFinishes.length = 0;
    this.huntScene?.dispose();
    this.huntScene = null;
    this.yard?.dispose();
    this.yard = null;
    this.siege?.dispose();
    this.siege = null;
    this.fieldSquads = null;
    this.engagement?.dispose();
    this.engagement = null;
    this.artillerySystem?.dispose();
    this.artillerySystem = null;
    this.cockpit?.dispose();
    this.cockpit = null;
    this.playerMech?.dispose();
    this.playerMech = null;

    this.enemyRegistry?.clear();
    this.enemyRegistry = null;
    this.enemyUnits.length = 0;
    this.playerModels = null;
    this.loadedMechModels.clear();
    this.cabinScene = null;

    this.environment?.dispose();
    this.environment = null;

    this.terrain?.dispose();
    this.terrain = null;

    this.physicsDebugRenderer?.dispose();
    this.physicsDebugRenderer = null;

    this.physicsWorld?.dispose();
    this.physicsWorld = null;

    this.postProcessing?.dispose();
    this.postProcessing = null;

    this.lighting?.dispose();
    this.lighting = null;

    this.assetManager?.dispose();
    this.assetManager = null;

    this.movementAudio?.dispose();
    this.movementAudio = null;
    this.battleAudio?.dispose();
    this.battleAudio = null;
    this.audioManager?.dispose();
    this.audioManager = null;

    this.shaderRegistry?.clear();
    this.shaderRegistry = null;

    this.renderer?.dispose();
    this.renderer = null;

    this.scene?.clear();
    this.scene = null;

    this.events.clear();
    this.logger.info('GameEngine disposed cleanly.');
  }

  private fixedUpdate(fixedDt: number): void {
    if (!this.physicsWorld || !this.playerMech || !this.environment) {
      return;
    }
    const startMs = performance.now();
    if (this.inCutscene) return;
    if (this.arena) {
      this.stepArena(fixedDt);
      this.telemetry?.recordFixedStepDuration(performance.now() - startMs);
      return;
    }

    const downed = Boolean(this.engagement?.incoming.disabled);
    this.playerMech.setDowned(downed);
    if (!this.persistent && downed) {
      this.engagement?.fixedUpdate(fixedDt);
      return;
    }
    this.playerMech.fixedUpdate(fixedDt);
    const { ability } = this.playerMech;
    this.engagement?.incoming.applyAbility(ability, fixedDt);
    this.artillerySystem?.fixedUpdate(fixedDt, ability.active('brawler') ? 2 : 1);
    for (const enemy of this.enemyRegistry?.getAll() ?? []) {
      enemy.fixedUpdate?.(fixedDt);
    }
    this.engagement?.fixedUpdate(fixedDt);
    this.stepSiege(fixedDt);
    this.physicsWorld.step(fixedDt);
    this.environment.fixedUpdate();

    this.telemetry?.recordFixedStepDuration(performance.now() - startMs);
  }

  private update(time: Time): void {
    if (!this.inputManager || !this.cameraController || !this.physicsWorld) {
      return;
    }

    if (this.phase === 'playing') {
      this.handleSystemHotkeys();
    } else if (this.phase === 'paused' || this.phase === 'settings') {
      this.handlePausedHotkeys();
    }

    const dt = time.deltaSeconds;
    this.weather.update(dt);
    this.lighting?.updateLighting();
    if (!this.arena)
      this.environment?.update(
        time.interpolationAlpha,
        this.playerMech?.object3D.position ?? this.cameraController.camera.position,
      );
    if (this.persistent || !this.engagement?.incoming.disabled) {
      this.playerMech?.updatePose(dt, time.interpolationAlpha);
    }
    this.artillerySystem?.update(dt, time.interpolationAlpha);
    for (const enemy of this.enemyRegistry?.getAll() ?? []) {
      enemy.update?.(dt, time.interpolationAlpha);
    }
    if (this.inCoopBattle && this.room) {
      this.stepCoopSync(dt);
    }
    this.engagement?.update(dt);
    this.siege?.update(dt);
    if (!this.arena && this.playerMech) this.terrain?.update(this.playerMech.object3D.position, dt);

    this.cameraController.update(
      dt,
      this.inputManager,
      this.physicsWorld,
      this.settings.mouseSensitivity,
      this.settings.invertY,
    );

    if (this.playerMech) {
      const reticle = this.playerMech.syncTurretAndReticle(
        dt,
        this.renderer?.width ?? 1280,
        this.renderer?.height ?? 720,
      );
      this.events.emit('reticle:updated', reticle);
    }
    if (this.hunt) {
      this.updateHunt(dt);
      const { gunner } = this.hunt.state;
      const rig =
        gunner === (this.room?.selfId ?? 0)
          ? this.playerMech?.models.rig
          : this.remotePilots.get(gunner)?.artilleryRig;
      this.huntScene?.update(this.hunt.state, dt, this.cameraController.camera, rig);
    }
    this.listen(dt);
    const zoom = this.cameraController.scopeZoom;
    this.cockpit?.update(
      dt,
      this.cameraController.activeMode === 'cockpit' && !zoom && !this.inCutscene,
    );
    simplifyWaitingParts();
    this.targetScanTimer -= dt;
    if (this.engagement && this.targetScanTimer <= 0) {
      this.targetScanTimer = 0.1;
      if (!this.arena)
        this.publishTarget(
          this.engagement.findTarget(
            this.cameraController.camera,
            this.currentMechSpec.optics.sensorRangeMeters,
          ),
        );
      this.refreshSector();
      if (this.playerMech?.ability.active('scout')) {
        this.events.emit(
          'combat:radar',
          radarContacts(
            this.arena
              ? [...this.remotePilots.values()].map((p) => ({
                  active: p.isTargetable,
                  position: p.getPosition(),
                  spec: { id: p.pilot.mech },
                }))
              : this.enemyUnits,
            this.playerMech.object3D.position,
            this.cameraController.yawRadians,
            this.playerMech.spec.optics.sensorRangeMeters,
          ),
        );
      }
      if (!this.arena && this.mode !== 'siege' && this.playerMech) {
        const hunt = this.huntInfo;
        if (hunt) this.events.emit('hunt:changed', hunt);
        this.events.emit('patrol:map', {
          hunt: hunt ?? undefined,
          position: this.playerMech.getPositionSnapshot(),
          heading: -THREE.MathUtils.radToDeg(this.cameraController.yawRadians),
          allies: [...this.remotePilots.values()]
            .filter((p) => p.isTargetable)
            .map((p) => p.getPosition()),
          occupied: new Set(this.enemyUnits.filter((u) => u.active).map((u) => u.area)),
          sector: this.currentSector,
          repairing: this.fieldRepair,
        });
      }
      const eye = this.cameraController.camera.position;
      for (const enemy of this.enemyUnits) enemy.viewFrom(eye, zoom || 1);
    }

    if (this.lighting && this.playerMech) {
      const { position, rotation } = this.playerMech.object3D;
      this.lighting.updateShadowTarget(position, this.cameraController.camera.position, rotation.y);
    }

    this.physicsDebugRenderer?.update(this.physicsWorld);
    this.inputManager.endFrame();
  }

  private render(time: Time): void {
    if (!this.scene || !this.cameraController || !this.postProcessing) {
      return;
    }

    // Also allow global F3 / Escape hotkeys when paused or in menu.
    if (this.gameLoop?.isPaused && this.inputManager) {
      this.handlePausedHotkeys();
      this.inputManager.endFrame();
    }

    // Opening configuration in the hangar should not compile the entire battlefield.
    const hangar =
      this.phase === 'menu' ||
      (this.phase === 'settings' && this.previousPhaseBeforeSettings === 'menu');
    if (this.inspection && hangar) {
      for (const finish of this.hangarFinishes) finish.uniforms.uTime.value += time.rawDeltaSeconds;
      this.inspection.render(time.rawDeltaSeconds);
    } else if (this.gameLoop?.isPaused && this.frozenRedraws <= 0) {
      // Paused, nothing in the world moves. The canvas keeps its last picture,
      // so the menus on top stay smooth and the GPU rests until something changes.
    } else {
      if (this.gameLoop?.isPaused) this.frozenRedraws--;
      else this.frozenRedraws = FROZEN_REDRAWS;
      const camera = this.cameraController.camera;
      const thermal = !this.inCutscene && this.cameraController.thermalActive;
      const fog = this.lighting?.fog;
      const density = fog?.density ?? 0;
      // Extend both the visible scenery and the culling range for this pass only.
      if (fog && this.cameraController.scopeZoom)
        fog.density = Math.min(density, thermal ? 0.001 : 0.0017);
      if (fog && this.inCutscene) fog.density = 0.00085;
      if (this.environment && this.lighting && this.playerMech && this.renderer) {
        const { view } = this.environment;
        view.update(
          camera,
          this.playerMech.object3D.position,
          this.lighting.fog.density,
          this.renderer.height * this.renderer.effectivePixelRatio,
        );
        for (const enemy of this.enemyUnits) enemy.prepareRender(view, thermal);
        this.lighting.prepareShadows(this.gameLoop?.isPaused ? 0 : time.rawDeltaSeconds);
      }
      updateWorldRoots(this.scene);
      const hull = this.playerMech?.object3D;
      const showHull = hull?.visible ?? true;
      if (hull && this.cameraController.scopeZoom && !this.inCutscene) hull.visible = false;
      const view = this.cameraController;
      if (view) this.postProcessing.setRush(view.rushAmount, view.rushDirection);
      const gpuTimer = this.renderer?.gpuTimer;
      gpuTimer?.begin();
      try {
        this.postProcessing.render(this.scene, camera, thermal);
      } finally {
        gpuTimer?.end();
        if (fog) fog.density = density;
        if (hull) hull.visible = showHull;
      }
      const gpuMs = gpuTimer?.collect() ?? null;
      if (this.renderer && !this.gameLoop?.isPaused)
        this.qualityManager?.trackFrame(
          time.rawDeltaSeconds * 1000,
          this.renderer,
          this.postProcessing,
          gpuMs,
        );
    }
    this.publishTelemetryIfDue(time);
  }

  /** Stops everything that loops or is still on its way to the listener. */
  private silence(): void {
    this.movementAudio?.stopContinuous();
    this.battleAudio?.hush();
    this.audioManager?.stopLooping();
  }

  /** Keeps sounds on the side of the screen where they happen. */
  private listen(dt: number): void {
    const camera = this.cameraController?.camera;
    if (!camera || !this.battleAudio) return;
    const { elements } = camera.matrixWorld;
    this.battleAudio.listen(camera.position, elements[0], elements[2]);
    const active = this.phase === 'playing';
    const sheltered =
      this.cameraController?.activeMode === 'cockpit' ||
      Boolean(
        this.terrain?.cover.roofAbove(camera.position.x, camera.position.y, camera.position.z),
      );
    this.battleAudio.setWeather(active ? this.weather.uniforms.uRain.value : 0, sheltered);
    this.battleAudio.update(dt);
  }

  private distanceToPlayer(at: { x: number; y: number; z: number }): number {
    const p = this.playerMech?.getPositionSnapshot();
    return p ? Math.hypot(at.x - p.x, at.y - p.y, at.z - p.z) : Infinity;
  }

  /** The sound of an explosion and the jolt it sends through the ground. */
  private blastAt(at: THREE.Vector3, size: number, source?: 'artillery'): void {
    this.battleAudio?.blast(at, size, source);
    const closeness = 1 - this.distanceToPlayer(at) / (34 * size);
    if (closeness > 0) this.cameraController?.addShake(closeness ** 2 * 0.12 * size);
  }

  private publishTarget(target: CombatTargetInfo | null): void {
    const key = target ? `${target.unitId}:${target.integrityRatio.toFixed(2)}` : '';
    if (key === this.lastTargetKey) return;
    this.lastTargetKey = key;
    this.events.emit('combat:target', { target });
  }

  private refreshSector(): void {
    const pos = this.playerMech?.getPositionSnapshot();
    const sector =
      pos && !this.arena && this.mode !== 'siege'
        ? resolveCombatSector(pos, this.enemyUnits)
        : null;
    const key = sector ? `${sector.area}:${sector.threat}:${sector.remaining}/${sector.total}` : '';
    if (key === this.lastSectorKey) return;
    this.lastSectorKey = key;
    this.currentSector = sector;
    this.events.emit('combat:sector', { sector });
  }

  private handleSystemHotkeys(): void {
    if (!this.inputManager) {
      return;
    }

    if (this.huntConsole || this.inCutscene) return;
    if (this.hunt && !this.engagement?.incoming.disabled) {
      if (this.inputManager.isKeyPressed('KeyG')) this.huntOrder({ kind: 'scan' });
      if (this.inputManager.isKeyPressed('KeyB') && this.huntInfo?.canFire) {
        this.setHuntConsole(true);
        return;
      }
    }
    if (this.inputManager.isActionPressed('pause', true)) {
      this.pause();
      return;
    }
    if (this.inputManager.isActionPressed('toggleDebug', true)) {
      window.dispatchEvent(new CustomEvent('p86:toggle-debug'));
    }
    if (this.inputManager.isActionPressed('toggleCameraMode')) {
      this.toggleCameraMode();
    }
    if (this.inputManager.isActionPressed('toggleCockpit')) {
      this.toggleCockpit();
    }
    if (this.arena) return;
    if (this.mode !== 'siege' && this.inputManager.isActionPressed('toggleMap')) {
      this.events.emit('patrol:toggleMap', undefined);
    }
    if (this.inputManager.isActionPressed('toggleTime')) {
      this.events.emit('world:changed', {
        timeOfDay: this.weather.oppositeTime,
      });
    }
    if (this.inputManager.isActionPressed('toggleRain')) {
      this.events.emit('world:changed', {
        weather: this.weather.oppositeWeather,
      });
    }
    if (this.inputManager.isActionPressed('togglePhysicsDebug')) {
      const next = !this.settings.physicsDebug;
      this.settings = { ...this.settings, physicsDebug: next };
      this.physicsDebugRenderer?.setEnabled(next);
      this.events.emit('physicsDebug:changed', { enabled: next });
    }
  }

  private handlePausedHotkeys(): void {
    if (!this.inputManager) {
      return;
    }
    if (this.inputManager.isActionPressed('toggleDebug', true)) {
      window.dispatchEvent(new CustomEvent('p86:toggle-debug'));
    }
    if (this.phase === 'paused' && this.inputManager.isActionPressed('pause', true)) {
      this.resume();
    } else if (this.phase === 'settings' && this.inputManager.isActionPressed('pause', true)) {
      this.closeSettings();
    }
  }

  private publishTelemetryIfDue(time: Time): void {
    if (
      !this.telemetry ||
      !this.renderer ||
      !this.physicsWorld ||
      !this.assetManager ||
      !this.cameraController ||
      !this.playerMech ||
      !this.inputManager ||
      !this.qualityManager
    ) {
      return;
    }

    if (!this.telemetry.shouldPublish(time.rawDeltaSeconds)) {
      return;
    }

    const stats = this.telemetry.collectSnapshot({
      time,
      renderer: this.renderer,
      physicsWorld: this.physicsWorld,
      assetManager: this.assetManager,
      getPlayerPosition: () => this.playerMech!.getPositionSnapshot(),
      getPlayerSpeed: () => this.playerMech!.speedMps,
      getQualityPreset: () => this.qualityManager!.presetName,
      getResolutionScale: () => this.settings.resolutionScale,
      getCameraMode: () => this.cameraController!.activeMode,
      isPointerLocked: () => this.inputManager!.isPointerLocked,
      getCannonReadyRatio: () => this.artillerySystem?.cooldownRatio ?? 1,
    });

    this.events.emit('stats:updated', stats);
  }

  private setupResizeListeners(): void {
    const syncSize = (): void => {
      const rect = this.container.getBoundingClientRect();
      this.resize(rect.width || window.innerWidth, rect.height || window.innerHeight);
    };

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(syncSize);
      this.resizeObserver.observe(this.container);
    }

    this.windowResizeHandler = syncSize;
    window.addEventListener('resize', this.windowResizeHandler);
  }

  private transitionPhase(next: GamePhase): void {
    const previous = this.phase;
    if (previous === next) {
      return;
    }
    this.phase = next;
    this.frozenRedraws = FROZEN_REDRAWS;
    this.inspection?.setActive(next === 'menu');
    this.events.emit('phase:changed', { previous, current: next });
  }

  private emitLoadingProgress(progress: number, stage: string, detail: string): void {
    this.events.emit('loading:progress', { progress, stage, detail });
  }

  private handleContextLost(): void {
    this.logger.warn('WebGL context lost.');
    this.gameLoop?.setPaused(true);
    this.events.emit('engine:error', {
      code: 'WEBGL_CONTEXT_LOST',
      message: 'WebGL rendering context was lost by the browser or GPU driver.',
    });
  }

  private handleContextRestored(): void {
    this.logger.info('WebGL context restored.');
    this.telemetry?.invalidateHardwareInfo();
    if (this.lighting) this.lighting.sunLight.shadow.needsUpdate = true;
    this.frozenRedraws = FROZEN_REDRAWS;
    if (this.phase === 'playing') {
      this.gameLoop?.setPaused(false);
    }
  }

  private spawnTideSquadron(scenes: Record<TideUnitId, THREE.Group>): void {
    if (!this.scene || !this.physicsWorld || !this.enemyRegistry || !this.playerMech) {
      return;
    }

    // The garrison comes first: everyone in a room refers to units by index.
    const reserves = SIEGE_RESERVES.map((unit, i) => ({
      ...{ unit, threat: 'standard' as const, area: 'Vesper Crossing' },
      cfg: { instanceId: `reserve-${unit}-${i}`, spawn: { x: 8, y: 0, z: -60 - i * 6 } },
    }));
    for (const item of [...TIDE_DEPLOYMENTS, ...reserves]) {
      const entity = new EnemyUnit(
        this.scene,
        this.physicsWorld,
        scenes[item.unit].clone(),
        { ...item.cfg, spec: TIDE_CATALOG[item.unit], threat: item.threat, area: item.area },
        (from) => this.getNearestLivingPlayer(from),
        (worldPos, massKg) => {
          this.battleAudio?.footstep(worldPos, massKg);
          this.terrain?.plantPoolRipple(worldPos.x, worldPos.z, Math.min(1.15, massKg / 2600));
        },
      );
      this.enemyUnits.push(entity);
      this.enemyRegistry.register(entity);
      this.engagement?.register(entity);
      if (this.enemyUnits.length > TIDE_DEPLOYMENTS.length) entity.withdraw();
    }
    this.fieldSquads = new FieldSquads(
      this.enemyUnits
        .slice(0, TIDE_DEPLOYMENTS.length)
        .map((unit, i) => ({ unit, post: TIDE_DEPLOYMENTS[i]!.cfg.spawn })),
      this.physicsWorld,
    );
  }

  private createSiege(): SiegeBattle | null {
    const { scene, physicsWorld, environment, artillerySystem, engagement } = this;
    if (!scene || !physicsWorld || !environment || !artillerySystem || !engagement) return null;
    return new SiegeBattle(
      {
        ...{ scene, physics: physicsWorld, fortress: environment.fortress },
        ...{ units: this.enemyUnits, effects: artillerySystem.effects },
        ...{ bullets: artillerySystem.bullets, smoke: engagement.smoke, audio: this.battleAudio },
      },
      {
        onInfo: (info) => {
          const front = { prepare: 0.3, assault: 0.6, lull: 0.25, won: 0, lost: 0.4 };
          this.battleAudio?.setFrontLine(front[info.phase]);
          this.events.emit('siege:changed', info);
        },
        onNotice: (notice) => this.events.emit('siege:notice', notice),
        onMap: (blips) => this.events.emit('siege:map', { blips }),
        onOver: () => this.debrief(),
        onBlast: (at, size, source) => {
          this.terrain?.plantPoolRipple(at.x, at.z, 1.4);
          this.blastAt(at, size, source);
        },
        onShell: (from, to, seconds) => {
          if (!this.inCoopBattle || !this.room?.isHost) return;
          this.room.send({
            ...{ t: 'shell', battle: this.battle, seconds },
            ...{ from: from.toArray(), to: to.toArray() },
          });
        },
        hurtPilot: ({ seat }, damage, at) => {
          if (seat === (this.inCoopBattle ? (this.room?.selfId ?? 0) : 0))
            engagement.incoming.hurt(damage, at);
          else if (this.room?.isHost)
            this.room.sendTo(seat, {
              ...{ t: 'hurt', battle: this.battle },
              amount: Math.min(100, Math.round(damage)),
            });
        },
        wreck: (unit) => engagement.wreck(unit, new THREE.Vector3(0, 0, 1)),
        repairSelf: (amount) => engagement.incoming.repair(amount),
      },
    );
  }

  /** The living Juggernauts, for everyone who hunts or shells them. */
  private musterSquad(dt: number): Squad {
    const selfSeat = this.inCoopBattle ? (this.room?.selfId ?? 0) : 0;
    const sightings: Sighting[] = [];
    if (this.playerMech && !this.engagement?.incoming.disabled) {
      const body = this.playerMech.getExcludeRigidBody();
      sightings.push({
        seat: selfSeat,
        at: body?.translation() ?? this.playerMech.getPositionSnapshot(),
        aim: this.playerMech.gunDirection,
      });
    }
    if (this.inCoopBattle)
      for (const [seat, remote] of this.remotePilots)
        if (remote.isTargetable)
          sightings.push({ seat, at: remote.getPosition(), aim: remote.gunDirection });
    const pilots = this.tracker.update(dt, sightings);
    return {
      pilots,
      self: pilots.find((pilot) => pilot.seat === selfSeat) ?? null,
      size: 1 + (this.inCoopBattle ? this.remotePilots.size : 0),
    };
  }

  private stepSiege(dt: number): void {
    const { siege } = this;
    if (!siege) return;
    const squad = this.musterSquad(dt);
    if (this.hunt && (!this.room || this.room.isHost)) {
      this.huntPilots = squad.pilots.map(({ seat, position }) => ({
        seat,
        position,
        heavy:
          (seat === 0 ? this.activeMechId : this.remotePilots.get(seat)?.pilot.mech) ===
          'juggernaut',
      }));
    }
    // In co-op each pilot owns their hull, including repairs away from the fortress.
    this.fieldRepair =
      this.mode !== 'siege' &&
      !!squad.self &&
      onServicePad(squad.self.position) &&
      !!this.engagement?.incoming.repair(14 * dt);
    if (this.mode !== 'siege' && (!this.inCoopBattle || this.room?.isHost)) {
      this.fieldBattery.step(dt, this.enemyUnits, squad.pilots, (gun, at) =>
        siege.bombard(gun, at),
      );
      this.fieldSquads?.step(dt, squad.pilots);
    }
    siege.fixedUpdate(dt, squad);
  }

  private configureArena() {
    const { scene, physicsWorld, playerMech, room } = this;
    if (!scene || !physicsWorld || !playerMech) return;
    const arena = this.mode === 'arena';
    this.physicsDebugRenderer?.setEnabled(!arena && this.settings.physicsDebug);
    if (this.environment) this.environment.group.visible = !arena;
    if (this.terrain) this.terrain.group.visible = !arena;
    if (!arena) {
      if (this.yard) this.weather.setModes(this.settings, true);
      this.yard?.dispose();
      this.yard = this.arena = this.match = null;
      physicsWorld.duelBodies = undefined;
      return;
    }
    const rival = this.remotePilots.get(room?.isHost ? 1 : 0);
    const local = playerMech.getExcludeRigidBody();
    if (!rival || !local) return;
    this.weather.setModes({ timeOfDay: 'day', weather: 'clear' }, true);
    this.yard ??= new Switchyard(scene, physicsWorld, this.weather);
    physicsWorld.duelBodies = { local, opponent: rival.body };
    this.match = room?.isHost ? new ArenaMatch(playerMech.ability, rival.pilot.mech) : null;
    this.arena = FIRST_ROUND;
  }

  private arenaImpact(hit: Parameters<ArenaMatch['impact']>[0]) {
    const physics = this.physicsWorld;
    if (!this.match || !physics?.duelBodies) return;
    const { local, opponent } = physics.duelBodies;
    this.match.impact(hit, hit.pilot === undefined ? opponent : local, physics);
  }

  private stepArena(dt: number) {
    const { room, match, playerMech, physicsWorld } = this;
    if (!room || !playerMech || !physicsWorld) return;
    if (this.arena?.phase === 'live') {
      playerMech.fixedUpdate(dt);
      this.artillerySystem?.fixedUpdate(dt, playerMech.ability.active('brawler') ? 2 : 1);
      physicsWorld.step(dt);
    }
    if (match) {
      const rival = this.remotePilots.get(1);
      match.step(dt, !!rival?.loaded && rival.isTargetable);
      if (match.info !== this.arena) {
        this.applyArenaInfo(match.info);
        room.send({ t: 'arena', battle: this.battle, s: match.info });
      }
    }
  }

  private applyArenaInfo(next: ArenaInfo) {
    const previous = this.arena;
    if (!previous || !this.room) return;
    this.arena = next;
    const self = this.room.isHost ? 0 : 1;
    const other = self === 0 ? 1 : 0;
    if (next.phase === 'countdown' && previous.phase !== 'countdown') {
      this.artillerySystem?.reset();
      this.remotePilots.get(other)?.reset();
      this.placePlayer(self);
      this.events.emit('sandbox:reset', { timestamp: Date.now() });
    }
    if (previous.phase === 'live' && next.phase !== 'live') {
      this.movementAudio?.stopContinuous();
      this.playerMech?.setDowned(next.hull[self] === 0);
    }
    const taken = previous.hull[self] - next.hull[self];
    if (taken > 0) {
      this.cameraController?.addShake(Math.min(0.2, taken * 0.006));
      this.battleAudio?.hullHit(Math.min(1, taken / 24));
    }
    const dealt = previous.hull[other] - next.hull[other];
    if (dealt > 0) {
      this.events.emit('combat:hit', {
        unitId: 'rival',
        name: this.remotePilots.get(other)?.pilot.name ?? 'Rival',
        damage: dealt,
        integrityRatio: next.hull[other] / 100,
        direct: true,
        rapid: dealt <= 3,
        destroyed: next.hull[other] === 0,
      });
    }
    this.events.emit('arena:changed', next);
    this.events.emit('combat:defense', this.playerDefense);
    this.publishRoomState();
    if (next.phase === 'finished') this.debrief();
  }

  private createHunt(site?: number) {
    this.hunt = new HuntMission(site);
    if (this.scene && this.physicsWorld && this.assetManager)
      this.huntScene = new HuntScene(
        this.scene,
        this.hunt.state.site,
        this.physicsWorld,
        this.assetManager,
      );
  }

  setHuntConsole(open: boolean) {
    if (open && (this.phase !== 'playing' || !this.huntInfo?.canFire)) return;
    this.huntConsole = open;
    this.inputManager?.resetAllInputs();
    this.inputManager?.setGameplayEnabled(!open && this.phase === 'playing' && !this.inCutscene);
    this.events.emit('hunt:changed', this.huntInfo);
  }

  fireBastion(east: number, north: number) {
    const info = this.huntInfo;
    if (
      !this.huntConsole ||
      !info?.canFire ||
      info.grid?.east !== east ||
      info.grid.north !== north
    )
      return false;
    this.huntOrder({ kind: 'fire', east, north });
    this.setHuntConsole(false);
    return true;
  }

  private huntOrder(action: HuntAction) {
    if (!this.hunt) return;
    if (this.room && !this.room.isHost) this.room.send({ t: 'order', battle: this.battle, action });
    else this.hunt.order(0, action, this.huntPilots);
  }

  private updateHunt(dt: number) {
    if (!this.hunt || !this.cameraController) return;
    const s = this.hunt.state;
    const host = !this.room || this.room.isHost;
    if (host) this.hunt.step(dt, this.huntPilots);
    else if (s.phase === 'strike' || s.phase === 'nuke') s.flight += dt;
    const changed = s.phase !== this.huntPhase;
    this.huntPhase = s.phase;
    this.huntSend -= dt;
    if (this.room?.isHost && (changed || (this.huntSend <= 0 && this.phase !== 'debrief'))) {
      this.huntSend = 0.25;
      this.room.send({ t: 'hunt', battle: this.battle, s });
    }
    if (this.huntConsole && !this.huntInfo?.canFire) this.setHuntConsole(false);
    const alarm =
      s.remaining <= 10
        ? 3
        : s.remaining <= 60
          ? 2
          : s.phase === 'charging' || s.phase === 'linked'
            ? 1
            : 0;
    if (alarm > this.huntAlarm || (changed && s.phase === 'nuke')) this.battleAudio?.siren();
    this.huntAlarm = alarm;
    if (changed) {
      if (this.inCutscene) {
        this.inputManager?.setGameplayEnabled(false);
        this.setCameraMode('third-person');
        this.movementAudio?.stopContinuous();
      }
      this.events.emit('hunt:changed', this.huntInfo);
      if (s.phase === 'won' || s.phase === 'lost') this.debrief();
    }
    if (this.huntFlight < 0.85 && s.flight >= 0.85) this.battleAudio?.missionBlast(2);
    if (this.huntFlight < FLIGHT_SECONDS && s.flight >= FLIGHT_SECONDS)
      this.battleAudio?.missionBlast(s.phase === 'nuke' ? 6 : 3);
    if (
      (s.phase === 'nuke' || s.phase === 'lost') &&
      waveRadius(s.flight) > waveRadius(this.huntFlight)
    ) {
      const radius = waveRadius(s.flight);
      const previous = this.huntFlight < FLIGHT_SECONDS ? -1 : waveRadius(this.huntFlight);
      const reached = (p: Vector3Snapshot) => {
        const distance = Math.hypot(p.x - BASE.x, p.z - BASE.z);
        return distance > previous && distance <= radius;
      };
      const player = this.playerMech?.object3D.position;
      if (player && reached(player)) this.engagement?.incoming.hurt(10000, player, 3);
      if (host)
        for (const unit of this.enemyUnits) {
          if (unit.active && reached(unit.position))
            unit.takeDamage(
              unit.currentIntegrity,
              new THREE.Vector3(unit.position.x - BASE.x, 3, unit.position.z - BASE.z).normalize(),
            );
        }
    }
    this.huntFlight = s.flight;
  }

  /** The battle is decided: the pilot lets go of the controls, the valley lives on. */
  private debrief(): void {
    if (this.phase === 'menu' || this.phase === 'debrief') return;
    this.inputManager?.setGameplayEnabled(false);
    this.movementAudio?.stopContinuous();
    this.setCameraMode('third-person');
    this.gameLoop?.setPaused(false);
    this.transitionPhase('debrief');
  }

  private getNearestLivingPlayer(from?: Vector3Snapshot): Vector3Snapshot | null {
    const candidates: Vector3Snapshot[] = [];
    if (this.playerMech && !this.engagement?.incoming.disabled) {
      const body = this.playerMech.getExcludeRigidBody();
      candidates.push(body?.translation() ?? this.playerMech.getPositionSnapshot());
    }
    if (this.inCoopBattle) {
      for (const remote of this.remotePilots.values()) {
        if (remote.isTargetable) {
          candidates.push(remote.getPosition());
        }
      }
    }
    if (candidates.length === 0) return null;
    if (!from || candidates.length === 1) return candidates[0]!;
    let best = candidates[0]!;
    let bestDistSq = Infinity;
    for (const candidate of candidates) {
      const dx = candidate.x - from.x;
      const dy = candidate.y - from.y;
      const dz = candidate.z - from.z;
      const dSq = dx * dx + dy * dy + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        best = candidate;
      }
    }
    return best;
  }

  private attachRoom(room: Room, code: string): void {
    this.room = room;
    this.roomCode = code;
    const onPageHide = () => {
      this.room?.leave();
    };
    this.beforeUnloadHandler = onPageHide;
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('beforeunload', onPageHide);

    this.roomUnsubscribers = [
      room.events.on('players', ({ joined, left }) => {
        if (this.arena && left.length) {
          this.teardownCoopBattle();
          this.roomClosedReason = 'opponent-left';
          this.resetToHangar();
          this.publishRoomState();
          return;
        }
        if (room.isArena && joined.length) this.roomClosedReason = null;
        if (this.inCoopBattle) {
          for (const p of left) {
            const remote = this.remotePilots.get(p.id);
            if (remote) {
              remote.dispose();
              this.remotePilots.delete(p.id);
            }
            this.events.emit('room:notice', { text: `${p.name} left the squad` });
          }
          for (const p of joined) {
            if (p.id !== room.selfId) {
              this.spawnRemotePilot(p.id, p.name, p.mech);
              this.events.emit('room:notice', { text: `${p.name} joined the squad` });
            }
          }
        }
        this.publishRoomState();
      }),
      room.events.on('message', ({ from, message }) => this.handleRoomMessage(from, message)),
      room.events.on('closed', ({ reason }) => this.handleRoomClosed(reason)),
    ];

    if (!room.isHost) {
      room.send({ t: 'ready' });
    }
    this.publishRoomState();
  }

  private handleRoomClosed(reason: RoomEnd): void {
    this.teardownRoom(false);
    this.roomClosedReason = reason;
    this.publishRoomState();
    this.resetToHangar();
  }

  private resetToHangar() {
    if (this.phase !== 'menu' && this.phase !== 'booting') {
      this.gameLoop?.setPaused(true);
      this.inputManager?.setGameplayEnabled(false);
      this.silence();
      this.setCameraMode('third-person');
      this.mode = 'patrol';
      this.applyWorldReset(0);
      this.transitionPhase('menu');
    }
  }

  private teardownRoom(sendBye: boolean): void {
    for (const off of this.roomUnsubscribers) off();
    this.roomUnsubscribers.length = 0;
    if (this.beforeUnloadHandler) {
      window.removeEventListener('pagehide', this.beforeUnloadHandler);
      window.removeEventListener('beforeunload', this.beforeUnloadHandler);
      this.beforeUnloadHandler = null;
    }
    const activeRoom = this.room;
    this.room = null;
    this.roomCode = null;
    if (sendBye && activeRoom?.isOpen) {
      activeRoom.leave();
    }
    this.teardownCoopBattle();
  }

  private teardownCoopBattle(): void {
    this.inCoopBattle = false;
    this.battle = 0;
    this.tideTick = 0;
    this.lastRemoteTideTick = -1;
    this.stateSendAccum = 0;
    this.tideSendAccum = 0;
    this.hullSyncAccum = 0;
    for (const remote of this.remotePilots.values()) {
      remote.dispose();
    }
    this.remotePilots.clear();
    this.engagement?.incoming.setCoop(false);
    for (const enemy of this.enemyUnits) {
      enemy.setRemoteControlled(false);
    }
  }

  private enterCoopBattle(battle: number, isGuest: boolean): void {
    this.inCoopBattle = true;
    this.battle = battle;
    this.tideTick = 0;
    this.lastRemoteTideTick = -1;
    this.stateSendAccum = 0;
    this.tideSendAccum = 0;
    this.hullSyncAccum = 0;
    this.engagement?.incoming.setCoop(true);
    for (const enemy of this.enemyUnits) {
      enemy.setRemoteControlled(isGuest);
    }
    for (const remote of this.remotePilots.values()) {
      remote.dispose();
    }
    this.remotePilots.clear();
    const selfId = this.room?.selfId ?? 0;
    for (const p of this.room?.players ?? []) {
      if (p.id !== selfId) {
        this.spawnRemotePilot(p.id, p.name, p.mech);
      }
    }
    this.applyWorldReset(selfId);
    this.resume();
    this.publishRoomState();
  }

  private spawnRemotePilot(id: number, name: string, mech: MechId): void {
    if (!this.scene || !this.physicsWorld || !this.assetManager || !this.playerModels) return;
    if (this.remotePilots.has(id)) return;
    const remote = new RemotePilot(
      { id, name, mech },
      this.scene,
      this.physicsWorld,
      this.assetManager,
      this.playerModels,
      {
        onPlant: (contact) => {
          if (!this.arena) this.terrain?.plant(contact);
          this.artillerySystem?.effects.footfall(contact, 0, 0, 0.25);
        },
        onFootTouchdown: (position, ev) => {
          this.battleAudio?.footstep(position, ev.mode === 'run' ? 2400 : 1400);
        },
        onFootSlide: (point, vx, vz, strength) =>
          this.artillerySystem?.effects.skid(point, vx, vz, strength),
        onRound: (aim, beat, heat) => {
          if (this.arena && this.arena.phase !== 'live') return;
          this.artillerySystem?.bullets.fire(aim, beat, spreadFor(heat, false), id);
          this.battleAudio?.allyMinigun(aim.muzzle);
        },
      },
      this.mode === 'arena',
    );
    this.remotePilots.set(id, remote);
  }

  private snapshotTideUnits(): UnitState[] {
    return this.enemyUnits.map((unit) => unit.networkState());
  }

  private stepCoopSync(dt: number): void {
    if (!this.room || !this.playerMech || !this.cameraController) return;
    const now = performance.now();
    const eye = this.cameraController.camera.position;
    for (const remote of this.remotePilots.values()) {
      remote.update(dt, now, eye);
    }

    this.stateSendAccum += dt;
    // The host starts the countdown on the first pose. Wait until both rigs can be seen.
    if (
      this.arena?.phase === 'countdown' &&
      !this.remotePilots.get(this.room.isHost ? 1 : 0)?.loaded
    )
      return;
    if (this.stateSendAccum >= 0.05) {
      this.stateSendAccum %= 0.05;
      const hull = this.playerDefense.hull;
      this.room.send(
        {
          t: 'state',
          battle: this.battle,
          at: now,
          s: this.playerMech.networkState(hull),
        },
        true,
      );
    }

    if (this.arena) return;
    if (this.room.isHost) {
      this.tideSendAccum += dt;
      if (this.tideSendAccum >= 0.08) {
        this.tideSendAccum %= 0.08;
        this.tideTick += 1;
        this.room.send(
          {
            t: 'tide',
            battle: this.battle,
            tick: this.tideTick,
            units: this.snapshotTideUnits(),
          },
          true,
        );
      }
    }

    if (this.room.isHost && this.mode === 'siege') {
      this.siegeSendAccum += dt;
      const s = this.siegeSendAccum >= 0.4 ? this.siege?.snapshot() : null;
      if (s) {
        this.siegeSendAccum = 0;
        this.room.send({ t: 'siege', battle: this.battle, s });
      }
    }

    this.hullSyncAccum += dt;
    if (this.hullSyncAccum >= 0.25) {
      this.hullSyncAccum = 0;
      if (this.remotePilots.size > 0) this.publishRoomState();
    }
  }

  private handleRoomMessage(from: number, msg: GameMessage): void {
    if (!this.room) return;
    if ((msg.t === 'start' || msg.t === 'reset') && this.room.isArena !== (msg.mode === 'arena'))
      return;
    switch (msg.t) {
      case 'ready':
        if (this.room.isHost && this.inCoopBattle) {
          this.room.sendTo(from, { t: 'start', battle: this.battle, mode: this.mode });
          if (this.arena) {
            this.room.sendTo(from, { t: 'arena', battle: this.battle, s: this.arena });
            return;
          }
          if (this.hunt)
            this.room.sendTo(from, { t: 'hunt', battle: this.battle, s: this.hunt.state });
          this.room.sendTo(from, {
            t: 'tide',
            battle: this.battle,
            tick: this.tideTick,
            units: this.snapshotTideUnits(),
          });
        }
        return;
      case 'start':
        if (this.room.isHost) return;
        if (this.inCoopBattle && this.battle === msg.battle) return;
        this.mode = msg.mode;
        this.enterCoopBattle(msg.battle, true);
        this.room.send({ t: 'ready' });
        return;
      case 'reset':
        if (this.room.isHost) return;
        this.mode = msg.mode;
        if (!this.inCoopBattle) {
          this.enterCoopBattle(msg.battle, true);
          this.room.send({ t: 'ready' });
          return;
        }
        this.battle = msg.battle;
        this.tideTick = 0;
        this.lastRemoteTideTick = -1;
        this.applyWorldReset(this.room.selfId);
        if (this.phase === 'debrief') this.resume();
        return;
      default:
        break;
    }

    if (!this.inCoopBattle || msg.battle !== this.battle) return;

    if (
      this.arena &&
      msg.t !== 'state' &&
      msg.t !== 'fire' &&
      msg.t !== 'ability' &&
      msg.t !== 'arena'
    )
      return;
    switch (msg.t) {
      case 'arena':
        if (this.arena && !this.room.isHost) this.applyArenaInfo(msg.s);
        return;
      case 'ability':
        this.match?.activateGuest();
        return;
      case 'hunt':
        if (this.room.isHost || this.mode !== 'hunt') return;
        if (!this.hunt) this.createHunt(msg.s.site);
        if (this.hunt && this.hunt.state.site === msg.s.site)
          Object.assign(this.hunt.state, msg.s, {
            flight: Math.max(this.huntFlight, msg.s.flight),
          });
        return;
      case 'order':
        if (this.room.isHost && this.hunt?.order(from, msg.action, this.huntPilots))
          this.huntSend = 0;
        return;
      case 'state': {
        if (this.arena) {
          msg.s.hull = this.arena.hull[from] ?? 0;
          msg.s.down = msg.s.hull === 0;
        }
        this.remotePilots.get(from)?.receive(msg.s, msg.at, performance.now());
        break;
      }
      case 'fire': {
        const remote = this.remotePilots.get(from);
        const origin = new THREE.Vector3(...msg.p);
        if (
          this.arena &&
          (this.arena.phase !== 'live' ||
            !remote?.isTargetable ||
            origin.distanceTo(remote.getPosition()) > 12)
        )
          return;
        remote?.fired();
        const dir = new THREE.Vector3(...msg.d);
        const remoteMech = this.remotePilots.get(from)?.pilot.mech ?? 'q07';
        this.artillerySystem?.fire(
          origin,
          dir,
          { x: msg.v[0], y: msg.v[1], z: msg.v[2] },
          from,
          PLAYER_MECH_CATALOG[remoteMech].weapon,
        );
        this.battleAudio?.allyCannon(origin);
        break;
      }
      case 'hit': {
        if (this.room.isHost) return;
        const byMe = msg.by === this.room.selfId;
        this.engagement?.applyNetworkHit(
          msg.unit,
          byMe,
          msg.amount,
          msg.remaining,
          new THREE.Vector3(...msg.push),
          msg.direct,
        );
        break;
      }
      case 'pulse': {
        if (this.room.isHost) return;
        const unit = this.enemyUnits[msg.unit];
        this.engagement?.incoming.spawnRemotePulse(
          { x: msg.p[0], y: msg.p[1], z: msg.p[2] },
          { x: msg.d[0], y: msg.d[1], z: msg.d[2] },
          msg.reach,
          unit?.rigidBody,
          unit?.awareness.pulseSpeed,
          unit?.awareness.weight,
          unit?.spec.id === 'squall'
            ? unit.rig.nextRocketOrigin(new THREE.Vector3())
            : unit?.getMuzzlePosition(new THREE.Vector3()),
        );
        unit?.recoil({ x: msg.d[0], y: msg.d[1], z: msg.d[2] });
        break;
      }
      case 'hurt': {
        if (this.room.isHost) return;
        const pos = this.playerMech?.getWorldPosition(new THREE.Vector3()) ?? new THREE.Vector3();
        this.engagement?.incoming.applyRemoteDamage(msg.amount, pos);
        break;
      }
      case 'siege': {
        if (!this.room.isHost) this.siege?.apply(msg.s);
        break;
      }
      case 'shell': {
        if (this.room.isHost) return;
        this.siege?.showShell(
          new THREE.Vector3(...msg.from),
          new THREE.Vector3(...msg.to),
          msg.seconds,
        );
        break;
      }
      case 'tide': {
        if (this.room.isHost || msg.tick <= this.lastRemoteTideTick) return;
        this.lastRemoteTideTick = msg.tick;
        let newlyDestroyed = false;
        msg.units.forEach((u, index) => {
          if (this.enemyUnits[index]?.applyNetworkState(u)) newlyDestroyed = true;
        });
        if (newlyDestroyed) this.engagement?.notifySnapshotDestroyed();
        break;
      }
    }
  }

  private publishRoomState(): void {
    this.events.emit('room:changed', this.roomState);
  }

  /** Switches the active playable chassis & class loadout while in the hangar. */
  async selectMech(nextId: MechId): Promise<void> {
    const targetId = resolvePlayerMechId(nextId);
    if (!this.initialized || this.disposed || this.phase !== 'menu' || this.room) {
      return;
    }
    if (targetId === this.activeMechId) {
      return;
    }
    const seq = ++this.mechSwitchSeq;
    const models = await this.loadMechModels(targetId);
    if (this.disposed || this.phase !== 'menu' || this.room || seq !== this.mechSwitchSeq) {
      return;
    }
    this.activeMechId = targetId;
    const spec = PLAYER_MECH_CATALOG[targetId];
    this.inspection?.setPlayerModels(models.duplicate());
    this.mountPlayerMech(spec, models);
    this.events.emit('mech:changed', { mechId: targetId });
  }

  private async loadMechModels(mechId: MechId): Promise<KestrelModels> {
    const cached = this.loadedMechModels.get(mechId);
    if (cached) return cached.duplicate();
    const spec = PLAYER_MECH_CATALOG[mechId];
    const loaded = await KestrelModels.load(
      this.assetManager!,
      spec.urls,
      `${spec.code} ${spec.name}`,
    );
    this.loadedMechModels.set(mechId, loaded);
    return loaded.duplicate();
  }

  private mountPlayerMech(spec: PlayerMechSpec, models: KestrelModels): void {
    if (
      !this.scene ||
      !this.physicsWorld ||
      !this.inputManager ||
      !this.cameraController ||
      !this.artillerySystem ||
      !this.engagement ||
      !this.enemyRegistry ||
      !this.cabinScene
    ) {
      return;
    }
    this.cockpit?.dispose();
    this.cockpit = null;
    this.playerMech?.dispose();
    this.playerMech = null;

    this.playerModels = models;
    this.playerMech = new PlayerMechProxy(
      this.scene,
      this.physicsWorld,
      this.inputManager,
      this.cameraController,
      models,
      (contact) => {
        if (!this.arena) this.terrain?.plant(contact);
      },
      this.movementAudio ?? undefined,
      this.artillerySystem,
      spec,
    );
    this.playerMech.onAbility = () => {
      if (this.arena && this.room && !this.room.isHost)
        this.room.send({ t: 'ability', battle: this.battle });
    };
    this.artillerySystem.setExcludeBody(this.playerMech.getExcludeRigidBody());
    this.engagement.incoming.setLocalBodyHandle(this.playerMech.getExcludeRigidBody()?.handle);
    this.engagement.incoming.setDefenseProfile(spec.defense);
    this.engagement.incoming.setRemoteHitResolver((handle) => {
      for (const [seatId, remote] of this.remotePilots) {
        if (remote.ownsBody(handle)) return seatId;
      }
      return null;
    });
    this.engagement.incoming.listener = this.playerMech.object3D.position;
    this.postProcessing?.setShockFronts(this.artillerySystem.effects.shocks);

    this.cameraController.setTarget(this.playerMech);
    this.cockpit = new Cockpit(this.cabinScene, {
      weather: this.weather,
      scene: this.scene,
      camera: this.cameraController.camera,
      view: this.cameraController.cockpitMode,
      mech: this.playerMech,
      enemies: this.enemyRegistry,
      input: this.inputManager,
      physics: this.physicsWorld,
      events: this.events,
      chassisCode: spec.code,
      topSpeedMps: spec.movement.boostSpeedMps,
    });
  }
}
