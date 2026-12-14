import { describe, expect, it, vi } from 'vitest';
import { EventBus } from '@/game/core/EventBus';

interface TestEvents {
  ping: { seq: number };
  done: void;
}

describe('EventBus', () => {
  it('subscribes, emits, and unsubscribes safely', () => {
    const bus = new EventBus<TestEvents>();
    const received: number[] = [];

    const unsub = bus.on('ping', ({ seq }) => received.push(seq));
    bus.emit('ping', { seq: 1 });
    unsub();
    bus.emit('ping', { seq: 2 });

    expect(received).toEqual([1]);
    expect(bus.listenerCount('ping')).toBe(0);
  });

  it('supports once() and isolates throwing listeners', () => {
    const bus = new EventBus<TestEvents>();
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const secondHandler = vi.fn();

    bus.once('ping', () => {
      throw new Error('bad handler');
    });
    bus.on('ping', secondHandler);

    bus.emit('ping', { seq: 42 });
    bus.emit('ping', { seq: 43 });

    expect(secondHandler).toHaveBeenCalledTimes(2);
    expect(errSpy).toHaveBeenCalledTimes(1);
    errSpy.mockRestore();
  });
});
