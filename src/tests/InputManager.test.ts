import { describe, expect, it } from 'vitest';
import { InputManager } from '@/game/input/InputManager';

describe('InputManager', () => {
  it('tracks pressed, held, and released states and clears on menu lock or blur', () => {
    const el = document.createElement('div');
    const input = new InputManager(el);
    input.setGameplayEnabled(true);

    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
    expect(input.isActionPressed('moveForward')).toBe(true);
    expect(input.isActionHeld('moveForward')).toBe(true);
    expect(input.getMoveAxis()).toEqual({ x: 0, y: 1 });

    input.endFrame();
    expect(input.isActionPressed('moveForward')).toBe(false);
    expect(input.isActionHeld('moveForward')).toBe(true);

    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW' }));
    expect(input.isActionReleased('moveForward')).toBe(true);
    expect(input.isActionHeld('moveForward')).toBe(false);

    // Disable when menu opens
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyA' }));
    expect(input.isActionHeld('moveLeft')).toBe(true);
    input.setGameplayEnabled(false);
    expect(input.isActionHeld('moveLeft')).toBe(false);
    expect(input.getMoveAxis()).toEqual({ x: 0, y: 0 });

    // Window blur clears held state
    input.setGameplayEnabled(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ShiftLeft' }));
    expect(input.isActionHeld('boost')).toBe(true);
    window.dispatchEvent(new Event('blur'));
    expect(input.isActionHeld('boost')).toBe(false);

    input.dispose();
  });

  it('normalizes diagonal movement axis', () => {
    const el = document.createElement('div');
    const input = new InputManager(el);
    input.setGameplayEnabled(true);

    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyD' }));
    const axis = input.getMoveAxis();

    expect(Math.hypot(axis.x, axis.y)).toBeCloseTo(1, 5);
    input.dispose();
  });
});
