import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { MIN_ADAPTIVE_SCALE, QualityManager } from '@/game/rendering/QualityManager';

describe('QualityManager', () => {
  it('applies preset settings to rendering subsystems and clamps adaptive resolution hook', () => {
    const manager = new QualityManager();
    const renderer = {
      width: 1920,
      height: 1080,
      effectivePixelRatio: 1,
      applyQualityConfig: vi.fn(),
      setExposure: vi.fn(),
    } as any;
    const lighting = {
      applyQualityConfig: vi.fn(),
    } as any;
    const postProcessing = {
      applyQualityConfig: vi.fn(),
      limitSamples: vi.fn(),
      setSize: vi.fn(),
    } as any;
    const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.15, 500);

    const preset = manager.applySettings(
      'ultra',
      { exposure: 1.2 },
      { renderer, lighting, postProcessing, camera },
    );

    expect(preset.id).toBe('ultra');
    expect(renderer.applyQualityConfig).toHaveBeenCalledTimes(1);
    expect(renderer.setExposure).toHaveBeenCalledWith(1.2);
    expect(lighting.applyQualityConfig).toHaveBeenCalledWith(preset, undefined);
    expect(postProcessing.applyQualityConfig).toHaveBeenCalledWith(preset, undefined);
    expect(camera.far).toBeGreaterThan(500);

    // Adaptive resolution scale lowers under heavy frame times and stays clamped >= the minimum
    let scale = 1.0;
    for (let i = 0; i < 12; i += 1) {
      scale = manager.evaluateAdaptiveResolutionHook(30, 16.67);
    }
    expect(scale).toBeGreaterThanOrEqual(MIN_ADAPTIVE_SCALE);
    expect(scale).toBeLessThan(1.0);
  });

  it('sharpens the picture again only when there is room, and ignores stalls', () => {
    const manager = new QualityManager();
    const renderer = {
      width: 1600,
      height: 900,
      effectivePixelRatio: 1,
      applyQualityConfig: vi.fn(),
      setSize: vi.fn(),
    };
    const postProcessing = { setSize: vi.fn(), limitSamples: vi.fn() };
    const play = (frameMs: number, seconds: number) => {
      for (let t = 0; t < seconds * 1000; t += frameMs)
        manager.trackFrame(frameMs, renderer as never, postProcessing as never);
      return renderer.applyQualityConfig.mock.lastCall?.[1] as number | undefined;
    };

    expect(play(1000, 60)).toBeUndefined();
    expect(play(40, 20)).toBeCloseTo(MIN_ADAPTIVE_SCALE);
    expect(play(16.7, 2)).toBeCloseTo(MIN_ADAPTIVE_SCALE);
    expect(play(16.7, 90)).toBeCloseTo(1);
    expect(postProcessing.setSize).toHaveBeenLastCalledWith(1600, 900, 1);
  });

  it('with graphics card timings, lowers resolution only when the card is the limit', () => {
    const manager = new QualityManager();
    const renderer = {
      width: 1600,
      height: 900,
      effectivePixelRatio: 1,
      applyQualityConfig: vi.fn(),
      setSize: vi.fn(),
    };
    const postProcessing = { setSize: vi.fn(), limitSamples: vi.fn() };
    const play = (frameMs: number, gpuMs: number, seconds: number) => {
      for (let t = 0; t < seconds * 1000; t += frameMs)
        manager.trackFrame(frameMs, renderer as never, postProcessing as never, gpuMs);
      return renderer.applyQualityConfig.mock.lastCall?.[1] as number | undefined;
    };

    // Slow frames with an idle card: the processor is the limit, so keep every pixel.
    expect(play(33, 8, 10)).toBeUndefined();
    // A busy card: drop in proportion to the overrun, never below the minimum.
    const first = play(33, 27, 2);
    expect(first).toBeLessThan(1);
    expect(first).toBeGreaterThanOrEqual(0.8);
    expect(play(33, 40, 30)).toBeCloseTo(MIN_ADAPTIVE_SCALE);
    // Room on the card again: sharpen in small steps.
    expect(play(16.7, 6, 120)).toBeCloseTo(1);
  });
});
