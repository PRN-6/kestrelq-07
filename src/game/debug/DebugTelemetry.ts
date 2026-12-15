import { ENGINE_CONFIG } from '@/config/engineConfig';
import type { AssetManager } from '@/game/core/AssetManager';
import type { Time } from '@/game/core/Time';
import type { PhysicsWorld } from '@/game/physics/PhysicsWorld';
import type { Renderer } from '@/game/rendering/Renderer';
import type {
  CameraMode,
  EngineStats,
  QualityPresetName,
  RendererHardwareInfo,
  Vector3Snapshot,
} from '@/types/engine';

export interface TelemetrySources {
  readonly time: Time;
  readonly renderer: Renderer;
  readonly physicsWorld: PhysicsWorld;
  readonly assetManager: AssetManager;
  readonly getPlayerPosition: () => Vector3Snapshot;
  readonly getPlayerSpeed: () => number;
  readonly getQualityPreset: () => QualityPresetName;
  readonly getResolutionScale: () => number;
  readonly getCameraMode: () => CameraMode;
  readonly isPointerLocked: () => boolean;
  readonly getCannonReadyRatio?: () => number;
}

export class DebugTelemetry {
  private accumulatorSeconds = 0;
  private cachedHardwareInfo: RendererHardwareInfo | null = null;
  private lastFixedStepMs = 0;

  invalidateHardwareInfo(): void {
    this.cachedHardwareInfo = null;
  }

  recordFixedStepDuration(durationMs: number): void {
    this.lastFixedStepMs = this.lastFixedStepMs * 0.85 + durationMs * 0.15;
  }

  shouldPublish(rawDtSeconds: number): boolean {
    this.accumulatorSeconds += rawDtSeconds;
    if (this.accumulatorSeconds >= ENGINE_CONFIG.telemetryPublishIntervalSeconds) {
      this.accumulatorSeconds = 0;
      return true;
    }
    return false;
  }

  collectSnapshot(sources: TelemetrySources): EngineStats {
    const drawStats = sources.renderer.getDrawStats();
    if (!this.cachedHardwareInfo) {
      this.cachedHardwareInfo = sources.renderer.getHardwareInfo();
    }
    const hardware = this.cachedHardwareInfo;

    return {
      fps: Math.round(sources.time.fps),
      frameTimeMs: Number(sources.time.frameTimeMs.toFixed(2)),
      drawCalls: drawStats.drawCalls,
      triangles: drawStats.triangles,
      geometries: drawStats.geometries,
      textures: drawStats.textures,
      physicsBodies: sources.physicsWorld.bodyCount,
      loadedAssets: sources.assetManager.loadedCount,
      playerPosition: sources.getPlayerPosition(),
      playerSpeedMps: Number(sources.getPlayerSpeed().toFixed(2)),
      rendererInfo: {
        ...hardware,
        pixelRatio: Number(sources.renderer.effectivePixelRatio.toFixed(2)),
        viewportWidth: sources.renderer.width,
        viewportHeight: sources.renderer.height,
      },
      qualityPreset: sources.getQualityPreset(),
      effectiveResolutionScale: Number(sources.getResolutionScale().toFixed(2)),
      cameraMode: sources.getCameraMode(),
      pointerLocked: sources.isPointerLocked(),
      fixedStepMs: Number(this.lastFixedStepMs.toFixed(3)),
      cannonReadyRatio: Number((sources.getCannonReadyRatio?.() ?? 1).toFixed(2)),
    };
  }
}
