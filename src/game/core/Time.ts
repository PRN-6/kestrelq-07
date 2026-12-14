import { ENGINE_CONFIG } from '@/config/engineConfig';
import { clamp } from '@/utils/math';

export class Time {
  private _rawDeltaSeconds = 0;
  private _deltaSeconds = 0;
  private _elapsedSeconds = 0;
  private _unscaledElapsedSeconds = 0;
  private _timeScale = 1;
  private _fixedDeltaSeconds = ENGINE_CONFIG.fixedTimeStepSeconds;
  private _interpolationAlpha = 1;
  private _frameCount = 0;

  private _fps = 60;
  private _frameTimeMs = 16.67;
  private _fpsAccumSeconds = 0;
  private _fpsAccumFrames = 0;

  constructor(fixedDeltaSeconds: number = ENGINE_CONFIG.fixedTimeStepSeconds) {
    this._fixedDeltaSeconds = fixedDeltaSeconds;
  }

  get rawDeltaSeconds(): number {
    return this._rawDeltaSeconds;
  }

  get deltaSeconds(): number {
    return this._deltaSeconds;
  }

  get elapsedSeconds(): number {
    return this._elapsedSeconds;
  }

  get unscaledElapsedSeconds(): number {
    return this._unscaledElapsedSeconds;
  }

  get timeScale(): number {
    return this._timeScale;
  }

  set timeScale(value: number) {
    this._timeScale = Math.max(0, value);
  }

  get fixedDeltaSeconds(): number {
    return this._fixedDeltaSeconds;
  }

  get interpolationAlpha(): number {
    return this._interpolationAlpha;
  }

  set interpolationAlpha(value: number) {
    this._interpolationAlpha = clamp(value, 0, 1);
  }

  get frameCount(): number {
    return this._frameCount;
  }

  get fps(): number {
    return this._fps;
  }

  get frameTimeMs(): number {
    return this._frameTimeMs;
  }

  advance(rawDtSeconds: number, advanceSimulation: boolean): void {
    const safeRawDt = Number.isFinite(rawDtSeconds) && rawDtSeconds >= 0 ? rawDtSeconds : 0;
    const clampedDt = Math.min(safeRawDt, ENGINE_CONFIG.maxFrameDeltaSeconds);

    this._rawDeltaSeconds = safeRawDt;
    this._unscaledElapsedSeconds += clampedDt;
    this._frameCount += 1;

    if (advanceSimulation) {
      this._deltaSeconds = clampedDt * this._timeScale;
      this._elapsedSeconds += this._deltaSeconds;
    } else {
      this._deltaSeconds = 0;
    }

    // Smooth FPS over 0.25s buckets and frame time via EMA to keep debug telemetry readable.
    const instantFrameMs = clampedDt * 1000;
    this._frameTimeMs = this._frameTimeMs * 0.9 + instantFrameMs * 0.1;

    this._fpsAccumSeconds += safeRawDt;
    this._fpsAccumFrames += 1;
    if (this._fpsAccumSeconds >= 0.25) {
      this._fps = this._fpsAccumFrames / this._fpsAccumSeconds;
      this._fpsAccumSeconds = 0;
      this._fpsAccumFrames = 0;
    }
  }

  reset(): void {
    this._rawDeltaSeconds = 0;
    this._deltaSeconds = 0;
    this._elapsedSeconds = 0;
    this._unscaledElapsedSeconds = 0;
    this._interpolationAlpha = 1;
    this._frameCount = 0;
    this._fps = 60;
    this._frameTimeMs = 16.67;
    this._fpsAccumSeconds = 0;
    this._fpsAccumFrames = 0;
  }
}
