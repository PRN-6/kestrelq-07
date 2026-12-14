import { ENGINE_CONFIG } from '@/config/engineConfig';
import { Time } from '@/game/core/Time';

export interface GameLoopCallbacks {
  onFixedUpdate: (fixedDeltaSeconds: number) => void;
  onUpdate: (time: Time) => void;
  onRender: (time: Time) => void;
}

export class GameLoop {
  readonly time: Time;
  private readonly callbacks: GameLoopCallbacks;
  private readonly maxSubSteps: number;

  private running = false;
  private paused = false;
  private rafId: number | null = null;
  private lastTimestampMs: number | null = null;
  private accumulatorSeconds = 0;

  constructor(
    callbacks: GameLoopCallbacks,
    fixedDeltaSeconds: number = ENGINE_CONFIG.fixedTimeStepSeconds,
    maxSubSteps: number = ENGINE_CONFIG.maxFixedSubSteps,
  ) {
    this.time = new Time(fixedDeltaSeconds);
    this.callbacks = callbacks;
    this.maxSubSteps = maxSubSteps;
  }

  get isRunning(): boolean {
    return this.running;
  }

  get isPaused(): boolean {
    return this.paused;
  }

  start(): void {
    if (this.running) {
      return;
    }
    this.running = true;
    this.lastTimestampMs = null;
    this.scheduleNextFrame();
  }

  stop(): void {
    this.running = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.lastTimestampMs = null;
    this.accumulatorSeconds = 0;
  }

  setPaused(paused: boolean): void {
    if (this.paused === paused) {
      return;
    }
    this.paused = paused;
    if (!paused) {
      // Discard accumulated pause gap so the first resumed frame does not jump.
      this.lastTimestampMs = null;
      this.accumulatorSeconds = 0;
    }
  }

  /**
   * Advances one frame deterministically; used both by rAF and unit tests.
   */
  tick(timestampMs: number): void {
    if (!this.running) {
      return;
    }

    if (this.lastTimestampMs === null) {
      this.lastTimestampMs = timestampMs;
    }

    const rawDtSeconds = Math.max(0, (timestampMs - this.lastTimestampMs) / 1000);
    this.lastTimestampMs = timestampMs;

    this.time.advance(rawDtSeconds, !this.paused);

    if (!this.paused) {
      const fixedDt = this.time.fixedDeltaSeconds;
      this.accumulatorSeconds += this.time.deltaSeconds;

      let steps = 0;
      while (this.accumulatorSeconds >= fixedDt && steps < this.maxSubSteps) {
        this.callbacks.onFixedUpdate(fixedDt);
        this.accumulatorSeconds -= fixedDt;
        steps += 1;
      }

      if (steps >= this.maxSubSteps && this.accumulatorSeconds > fixedDt) {
        // Drop excess backlog to prevent spiral of death under severe frame stalls.
        this.accumulatorSeconds = this.accumulatorSeconds % fixedDt;
      }

      this.time.interpolationAlpha = fixedDt > 0 ? this.accumulatorSeconds / fixedDt : 1;
      this.callbacks.onUpdate(this.time);
    } else {
      this.time.interpolationAlpha = 1;
    }

    this.callbacks.onRender(this.time);
  }

  private scheduleNextFrame(): void {
    if (!this.running) {
      return;
    }
    this.rafId = requestAnimationFrame((timestampMs) => {
      this.rafId = null;
      this.tick(timestampMs);
      if (this.running) {
        this.scheduleNextFrame();
      }
    });
  }
}
