import type * as THREE from 'three';
import { QUALITY_PRESETS } from '@/config/qualityPresets';
import type { Lighting } from '@/game/rendering/Lighting';
import type { PostProcessing } from '@/game/rendering/PostProcessing';
import type { Renderer } from '@/game/rendering/Renderer';
import type { QualityPresetConfig, QualityPresetName } from '@/types/engine';
import { clamp } from '@/utils/math';

/** 60 frames per second, with a little tolerance for timer jitter. */
const TARGET_FRAME_MS = 17.5;
/** Graphics card time per frame that still leaves room for 60 frames per second. */
const GPU_BUDGET_MS = 13.5;
/** To hold the frame rate the picture may drop to half resolution, then sharpen again. */
export const MIN_ADAPTIVE_SCALE = 0.5;

/** Whole twentieths within the adaptive range, so float drift never adds a resize. */
function steps(scale: number): number {
  return clamp(Math.round(scale * 20) / 20, MIN_ADAPTIVE_SCALE, 1);
}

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
  private gpuCount = 0;
  private gpuTotalMs = 0;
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
    targets.postProcessing.limitSamples(this.adaptiveScaleFactor < 1 ? 2 : 4);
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
   * a lower resolution, and sharpened again once there is room. With `gpuMs`
   * (the graphics card's time for a recent frame) only a busy card lowers the
   * resolution: when the processor is the limit, fewer pixels would not help.
   */
  trackFrame(
    frameMs: number,
    renderer: Renderer,
    postProcessing: PostProcessing,
    gpuMs: number | null = null,
  ): void {
    // Tab switches and loading stalls say nothing about the graphics load.
    if (frameMs > 220) return;
    this.frameTotalMs += frameMs;
    this.sinceRaiseMs += frameMs;
    if (gpuMs !== null && gpuMs < 220) {
      this.gpuTotalMs += gpuMs;
      this.gpuCount += 1;
    }
    if (++this.frameCount < 50) return;
    const average = this.frameTotalMs / this.frameCount;
    const gpu = this.gpuCount >= 10 ? this.gpuTotalMs / this.gpuCount : null;
    this.frameCount = this.frameTotalMs = this.gpuTotalMs = this.gpuCount = 0;
    const before = this.adaptiveScaleFactor;
    const after =
      gpu === null
        ? this.evaluateAdaptiveResolutionHook(average, TARGET_FRAME_MS)
        : this.evaluateGpuLoad(gpu);
    if (after === before) return;
    const base = clamp(this.baseResolutionScale * after, 0.5, 1.25);
    renderer.applyQualityConfig(this.preset, base);
    renderer.setSize(renderer.width, renderer.height);
    postProcessing.limitSamples(after < 1 ? 2 : 4);
    postProcessing.setSize(renderer.width, renderer.height, renderer.effectivePixelRatio);
  }

  /** Moves the resolution factor one step toward the frame-time budget. */
  evaluateAdaptiveResolutionHook(avgFrameTimeMs: number, targetFrameMs = 16.67): number {
    if (avgFrameTimeMs > targetFrameMs * 1.25) {
      // A raise that did not hold is retried later and later, so the picture stays steady.
      if (this.sinceRaiseMs < 4000) this.raiseAfterMs = Math.min(120_000, this.raiseAfterMs * 2);
      this.sinceRaiseMs = 4000;
      this.adaptiveScaleFactor = steps(this.adaptiveScaleFactor - 0.1);
    } else if (
      avgFrameTimeMs < targetFrameMs * 1.06 &&
      this.adaptiveScaleFactor < 1.0 &&
      this.sinceRaiseMs > 4000 + this.raiseAfterMs
    ) {
      this.sinceRaiseMs = 0;
      this.adaptiveScaleFactor = steps(this.adaptiveScaleFactor + 0.1);
    }
    return this.adaptiveScaleFactor;
  }

  /**
   * Moves the resolution factor toward the graphics card's budget. Pixel work
   * grows with the square of the factor, so a large overrun takes a larger step.
   */
  evaluateGpuLoad(avgGpuMs: number, budgetMs = GPU_BUDGET_MS): number {
    const scale = this.adaptiveScaleFactor;
    if (avgGpuMs > budgetMs * 1.08) {
      if (this.sinceRaiseMs < 4000) this.raiseAfterMs = Math.min(120_000, this.raiseAfterMs * 2);
      this.sinceRaiseMs = 4000;
      const fit = scale * Math.sqrt(budgetMs / avgGpuMs);
      this.adaptiveScaleFactor = steps(clamp(fit, scale - 0.2, scale - 0.05));
    } else if (
      avgGpuMs < budgetMs * 0.72 &&
      scale < 1.0 &&
      // The card's time is measured directly, so it may climb back sooner.
      this.sinceRaiseMs > 4000 + this.raiseAfterMs / 4
    ) {
      this.sinceRaiseMs = 0;
      const fit = scale * Math.sqrt((budgetMs * 0.8) / Math.max(1, avgGpuMs));
      this.adaptiveScaleFactor = steps(clamp(fit, scale + 0.05, scale + 0.15));
    }
    return this.adaptiveScaleFactor;
  }

  resetAdaptiveScale(): void {
    this.adaptiveScaleFactor = 1.0;
    this.raiseAfterMs = 8000;
    this.frameCount = this.frameTotalMs = this.gpuCount = this.gpuTotalMs = 0;
  }
}
