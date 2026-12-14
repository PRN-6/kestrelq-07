import { describe, expect, it } from 'vitest';
import { ENGINE_CONFIG } from '@/config/engineConfig';
import { Time } from '@/game/core/Time';

describe('Time', () => {
  it('clamps huge frame deltas and scales simulation delta', () => {
    const time = new Time(1 / 60);
    time.timeScale = 0.5;
    time.advance(2.5, true);

    expect(time.deltaSeconds).toBeCloseTo(ENGINE_CONFIG.maxFrameDeltaSeconds * 0.5, 6);
    expect(time.elapsedSeconds).toBeCloseTo(ENGINE_CONFIG.maxFrameDeltaSeconds * 0.5, 6);
    expect(time.frameCount).toBe(1);
  });

  it('freezes simulation elapsed time when paused while still counting unscaled time', () => {
    const time = new Time(1 / 60);
    time.advance(0.016, true);
    const elapsedBeforePause = time.elapsedSeconds;

    time.advance(0.05, false);
    expect(time.deltaSeconds).toBe(0);
    expect(time.elapsedSeconds).toBe(elapsedBeforePause);
    expect(time.unscaledElapsedSeconds).toBeGreaterThan(elapsedBeforePause);
  });

  it('resets counters cleanly', () => {
    const time = new Time();
    time.advance(0.02, true);
    time.interpolationAlpha = 0.4;
    time.reset();

    expect(time.elapsedSeconds).toBe(0);
    expect(time.frameCount).toBe(0);
    expect(time.interpolationAlpha).toBe(1);
  });
});
