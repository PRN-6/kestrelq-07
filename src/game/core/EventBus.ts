import type { EngineEventMap } from '@/types/engine';
import { createLogger } from '@/utils/logger';

export type EventHandler<T> = (payload: T) => void;

export class EventBus<TEvents extends object = EngineEventMap> {
  private readonly listeners = new Map<keyof TEvents, Set<EventHandler<never>>>();
  private readonly logger = createLogger('EventBus');

  on<K extends keyof TEvents>(event: K, handler: EventHandler<TEvents[K]>): () => void {
    let bucket = this.listeners.get(event);
    if (!bucket) {
      bucket = new Set<EventHandler<never>>();
      this.listeners.set(event, bucket);
    }
    bucket.add(handler);
    return () => {
      this.off(event, handler);
    };
  }

  once<K extends keyof TEvents>(event: K, handler: EventHandler<TEvents[K]>): () => void {
    const wrapped: EventHandler<TEvents[K]> = (payload) => {
      this.off(event, wrapped);
      handler(payload);
    };
    return this.on(event, wrapped);
  }

  off<K extends keyof TEvents>(event: K, handler: EventHandler<TEvents[K]>): void {
    const bucket = this.listeners.get(event);
    if (!bucket) {
      return;
    }
    bucket.delete(handler);
    if (bucket.size === 0) {
      this.listeners.delete(event);
    }
  }

  emit<K extends keyof TEvents>(event: K, payload: TEvents[K]): void {
    const bucket = this.listeners.get(event);
    if (!bucket || bucket.size === 0) {
      return;
    }
    const snapshot = Array.from(bucket) as Array<EventHandler<TEvents[K]>>;
    for (const handler of snapshot) {
      try {
        handler(payload);
      } catch (err) {
        this.logger.error(`Unhandled listener error on "${String(event)}"`, err);
      }
    }
  }

  listenerCount<K extends keyof TEvents>(event?: K): number {
    if (event !== undefined) {
      return this.listeners.get(event)?.size ?? 0;
    }
    let total = 0;
    for (const bucket of this.listeners.values()) {
      total += bucket.size;
    }
    return total;
  }

  clear(): void {
    this.listeners.clear();
  }
}
