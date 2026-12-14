import { describe, expect, it, vi } from 'vitest';
import { GameLoop } from '@/game/core/GameLoop';

describe('GameLoop', () => {
  it('accumulates fixed steps and computes interpolation alpha', () => {
    const fixedSteps: number[] = [];
    const updates = vi.fn();
    const renders = vi.fn();

    const loop = new GameLoop(
      {
        onFixedUpdate: (dt) => fixedSteps.push(dt),
        onUpdate: updates,
        onRender: renders,
      },
      1 / 60,
      5,
    );

    // Prevent real rAF loop side effects by ticking manually after marking running.
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1);
    const cancelSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});

    loop.start();
    // Duplicate start is ignored
    loop.start();
    expect(rafSpy).toHaveBeenCalledTimes(1);

    loop.tick(1000);
    expect(fixedSteps).toHaveLength(0);

    // Advance 25ms -> 1 fixed step (16.67ms) with ~8.33ms remaining (~0.5 alpha)
    loop.tick(1025);
    expect(fixedSteps).toHaveLength(1);
    expect(loop.time.interpolationAlpha).toBeGreaterThan(0.4);
    expect(loop.time.interpolationAlpha).toBeLessThan(0.6);
    expect(updates).toHaveBeenCalledTimes(2);
    expect(renders).toHaveBeenCalledTimes(2);

    loop.stop();
    expect(cancelSpy).toHaveBeenCalledTimes(1);
    rafSpy.mockRestore();
    cancelSpy.mockRestore();
  });

  it('skips fixed and variable updates while paused', () => {
    const fixed = vi.fn();
    const update = vi.fn();
    const render = vi.fn();

    const loop = new GameLoop(
      { onFixedUpdate: fixed, onUpdate: update, onRender: render },
      1 / 60,
      5,
    );
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1);

    loop.start();
    loop.setPaused(true);
    loop.tick(1000);
    loop.tick(1050);

    expect(fixed).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    expect(render).toHaveBeenCalledTimes(2);

    loop.stop();
    rafSpy.mockRestore();
  });
});
