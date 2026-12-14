import type * as THREE from 'three';
import { QUALITY_PRESETS } from '@/config/qualityPresets';
import type { Lighting } from '@/game/rendering/Lighting';
import type { PostProcessing } from '@/game/rendering/PostProcessing';
import type { Renderer } from '@/game/rendering/Renderer';
import type { QualityPresetConfig, QualityPresetName } from '@/types/engine';
import { clamp } from '@/utils/math';

/** 60 frames per second, with a little tolerance for timer jitter. */
const TARGET_FRAME_MS = 17.5;

export interface QualityRuntimeOverrides {
  readonly resolutionScale?: number;
  readonly shadowsEnabled?: boolean;
  readonly postProcessingEnabled?: boolean;
  readonly exposure?: number;
}

export class QualityManager {
  private currentPresetName: QualityPresetName = 'high';
  private adaptiveScaleFactor = 1.0;
  private baseResolutionScale = 1.0;
  private frameCount = 0;
  private frameTotalMs = 0;
  private sinceRaiseMs = 4000;
  private raiseAfterMs = 8000;

  get presetName(): QualityPresetName {
    return this.currentPresetName;
  }

  get preset(): QualityPresetConfig {
    return QUALITY_PRESETS[this.currentPresetName];
  }

  applySettings(
    presetName: QualityPresetName,
    overrides: QualityRuntimeOverrides,
    targets: {
      renderer: Renderer;
      lighting: Lighting;
      postProcessing: PostProcessing;
      camera?: THREE.PerspectiveCamera;
    },
  ): QualityPresetConfig {
    this.currentPresetName = presetName;
    const preset = QUALITY_PRESETS[presetName];

    this.baseResolutionScale = overrides.resolutionScale ?? preset.resolutionScale;
    const effectiveResScale = clamp(this.baseResolutionScale * this.adaptiveScaleFactor, 0.5, 1.25);

    targets.renderer.applyQualityConfig(preset, effectiveResScale);
    if (overrides.exposure !== undefined) {
      targets.renderer.setExposure(overrides.exposure);
    }

    targets.lighting.applyQualityConfig(preset, overrides.shadowsEnabled);
    targets.postProcessing.applyQualityConfig(preset, overrides.postProcessingEnabled);
    targets.postProcessing.setSize(
      targets.renderer.width,
      targets.renderer.height,
      targets.renderer.effectivePixelRatio,
    );

    if (targets.camera) {
      targets.camera.far = Math.max(200, preset.drawDistance * 1.4);
      targets.camera.updateProjectionMatrix();
    }

    return preset;
  }

  /**
   * Call once per rendered frame. When frames stay slow the picture is drawn at
   * a lower resolution, and sharpened again once there is room.
   */
  trackFrame(frameMs: number, renderer: Renderer, postProcessing: PostProcessing): void {
    // Tab switches and loading stalls say nothing about the graphics load.
    if (frameMs > 220) return;
    this.frameTotalMs += frameMs;
    this.sinceRaiseMs += frameMs;
    if (++this.frameCount < 50) return;
    const average = this.frameTotalMs / this.frameCount;
    this.frameCount = this.frameTotalMs = 0;
    const before = this.adaptiveScaleFactor;
    const after = this.evaluateAdaptiveResolutionHook(average, TARGET_FRAME_MS);
    if (after === before) return;
    const base = clamp(this.baseResolutionScale * after, 0.5, 1.25);
    renderer.applyQualityConfig(this.preset, base);
    renderer.setSize(renderer.width, renderer.height);
    postProcessing.setSize(renderer.width, renderer.height, renderer.effectivePixelRatio);
  }

  /** Moves the resolution factor one step toward the frame-time budget. */
  evaluateAdaptiveResolutionHook(avgFrameTimeMs: number, targetFrameMs = 16.67): number {
    if (avgFrameTimeMs > targetFrameMs * 1.25) {
      // A raise that did not hold is retried later and later, so the picture stays steady.
      if (this.sinceRaiseMs < 4000) this.raiseAfterMs = Math.min(120_000, this.raiseAfterMs * 2);
      this.sinceRaiseMs = 4000;
      this.adaptiveScaleFactor = clamp(this.adaptiveScaleFactor - 0.1, 0.7, 1.0);
    } else if (
      avgFrameTimeMs < targetFrameMs * 1.06 &&
      this.adaptiveScaleFactor < 1.0 &&
      this.sinceRaiseMs > 4000 + this.raiseAfterMs
    ) {
      this.sinceRaiseMs = 0;
      this.adaptiveScaleFactor = clamp(this.adaptiveScaleFactor + 0.1, 0.7, 1.0);
    }
    return this.adaptiveScaleFactor;
  }

  resetAdaptiveScale(): void {
    this.adaptiveScaleFactor = 1.0;
    this.raiseAfterMs = 8000;
    this.frameCount = this.frameTotalMs = 0;
  }
}
