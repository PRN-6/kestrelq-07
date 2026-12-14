import {
  DEFAULT_KEY_BINDINGS,
  type InputAction,
  type InputBindingMap,
} from '@/game/input/KeyBindings';

export interface MoveAxis {
  readonly x: number;
  readonly y: number;
}

export interface MouseDelta {
  readonly x: number;
  readonly y: number;
}

export interface GamepadSnapshot {
  readonly connected: boolean;
  readonly moveX: number;
  readonly moveY: number;
  readonly lookX: number;
  readonly lookY: number;
}

export class InputManager {
  private readonly targetElement: HTMLElement;
  private bindings: InputBindingMap;
  private readonly onPointerLockChange?: (locked: boolean) => void;

  private readonly heldCodes = new Set<string>();
  private readonly pressedCodes = new Set<string>();
  private readonly releasedCodes = new Set<string>();
  private readonly fixedPresses = new Set<string>();

  private mouseDeltaX = 0;
  private mouseDeltaY = 0;
  private wheelDeltaY = 0;

  private gameplayEnabled = false;
  private pointerLocked = false;
  private dragOrbitActive = false;
  private autoPointerLockOnClick = true;
  private disposed = false;

  private readonly handleKeyDownBound: (e: KeyboardEvent) => void;
  private readonly handleKeyUpBound: (e: KeyboardEvent) => void;
  private readonly handleMouseDownBound: (e: MouseEvent) => void;
  private readonly handleMouseUpBound: (e: MouseEvent) => void;
  private readonly handleMouseMoveBound: (e: MouseEvent) => void;
  private readonly handleWheelBound: (e: WheelEvent) => void;
  private readonly handlePointerLockChangeBound: () => void;
  private readonly handleWindowBlurBound: () => void;
  private readonly handleVisibilityChangeBound: () => void;
  private readonly handleContextMenuBound: (e: MouseEvent) => void;

  constructor(
    targetElement: HTMLElement,
    bindings: Partial<InputBindingMap> = {},
    onPointerLockChange?: (locked: boolean) => void,
  ) {
    this.targetElement = targetElement;
    this.bindings = { ...DEFAULT_KEY_BINDINGS, ...bindings };
    this.onPointerLockChange = onPointerLockChange;

    this.handleKeyDownBound = this.onKeyDown.bind(this);
    this.handleKeyUpBound = this.onKeyUp.bind(this);
    this.handleMouseDownBound = this.onMouseDown.bind(this);
    this.handleMouseUpBound = this.onMouseUp.bind(this);
    this.handleMouseMoveBound = this.onMouseMove.bind(this);
    this.handleWheelBound = this.onWheel.bind(this);
    this.handlePointerLockChangeBound = this.onDocumentPointerLockChange.bind(this);
    this.handleWindowBlurBound = this.resetAllInputs.bind(this);
    this.handleVisibilityChangeBound = this.onVisibilityChange.bind(this);
    this.handleContextMenuBound = (event: MouseEvent) => {
      if (this.gameplayEnabled) {
        event.preventDefault();
      }
    };

    window.addEventListener('keydown', this.handleKeyDownBound);
    window.addEventListener('keyup', this.handleKeyUpBound);
    window.addEventListener('mouseup', this.handleMouseUpBound);
    window.addEventListener('mousemove', this.handleMouseMoveBound);
    window.addEventListener('blur', this.handleWindowBlurBound);
    window.addEventListener('contextmenu', this.handleContextMenuBound);
    document.addEventListener('pointerlockchange', this.handlePointerLockChangeBound);
    document.addEventListener('visibilitychange', this.handleVisibilityChangeBound);

    this.targetElement.addEventListener('mousedown', this.handleMouseDownBound);
    this.targetElement.addEventListener('wheel', this.handleWheelBound, { passive: true });
    this.targetElement.addEventListener('contextmenu', this.handleContextMenuBound);
  }

  get isGameplayEnabled(): boolean {
    return this.gameplayEnabled;
  }

  get isPointerLocked(): boolean {
    return this.pointerLocked;
  }

  setGameplayEnabled(enabled: boolean): void {
    if (this.gameplayEnabled === enabled) {
      return;
    }
    this.gameplayEnabled = enabled;
    if (!enabled) {
      this.resetAllInputs();
      this.exitPointerLock();
    }
  }

  setAutoPointerLockOnClick(enabled: boolean): void {
    this.autoPointerLockOnClick = enabled;
  }

  setBinding(action: InputAction, codes: readonly string[]): void {
    this.bindings = {
      ...this.bindings,
      [action]: [...codes],
    };
  }

  getBindings(): InputBindingMap {
    return this.bindings;
  }

  requestPointerLock(): void {
    if (this.disposed || !this.gameplayEnabled) {
      return;
    }
    if (document.pointerLockElement === this.targetElement) {
      return;
    }
    const maybePromise = this.targetElement.requestPointerLock?.() as unknown;
    if (maybePromise && typeof (maybePromise as Promise<void>).catch === 'function') {
      (maybePromise as Promise<void>).catch(() => {
        // Pointer lock may be rejected by browser gesture rules or headless mode; drag fallback remains active.
      });
    }
  }

  exitPointerLock(): void {
    if (typeof document !== 'undefined' && document.pointerLockElement === this.targetElement) {
      document.exitPointerLock?.();
    }
  }

  isKeyHeld(code: string): boolean {
    return this.heldCodes.has(code);
  }

  isKeyPressed(code: string): boolean {
    return this.pressedCodes.has(code);
  }

  isKeyReleased(code: string): boolean {
    return this.releasedCodes.has(code);
  }

  isActionHeld(action: InputAction, allowWhenMenuOpen = false): boolean {
    if (!this.gameplayEnabled && !allowWhenMenuOpen) {
      return false;
    }
    return this.bindings[action].some((code) => this.heldCodes.has(code));
  }

  isActionPressed(action: InputAction, allowWhenMenuOpen = false): boolean {
    if (!this.gameplayEnabled && !allowWhenMenuOpen) {
      return false;
    }
    return this.bindings[action].some((code) => this.pressedCodes.has(code));
  }

  isActionReleased(action: InputAction, allowWhenMenuOpen = false): boolean {
    if (!this.gameplayEnabled && !allowWhenMenuOpen) {
      return false;
    }
    return this.bindings[action].some((code) => this.releasedCodes.has(code));
  }

  // A render frame can contain zero or several physics ticks. Keep each tap
  // until the simulation consumes it once, even if keyup already happened.
  consumeFixedPress(action: InputAction): boolean {
    if (!this.gameplayEnabled) return false;
    let pressed = false;
    for (const code of this.bindings[action]) {
      if (this.fixedPresses.delete(code)) pressed = true;
    }
    return pressed;
  }

  getMoveAxis(): MoveAxis {
    if (!this.gameplayEnabled) {
      return { x: 0, y: 0 };
    }
    const right = this.isActionHeld('moveRight') ? 1 : 0;
    const left = this.isActionHeld('moveLeft') ? 1 : 0;
    const forward = this.isActionHeld('moveForward') ? 1 : 0;
    const backward = this.isActionHeld('moveBackward') ? 1 : 0;

    let x = right - left;
    let y = forward - backward;

    const length = Math.hypot(x, y);
    if (length > 1) {
      x /= length;
      y /= length;
    }

    return { x, y };
  }

  consumeLookDelta(): MouseDelta {
    const delta = { x: this.mouseDeltaX, y: this.mouseDeltaY };
    this.mouseDeltaX = 0;
    this.mouseDeltaY = 0;
    return delta;
  }

  consumeWheelDelta(): number {
    const delta = this.wheelDeltaY;
    this.wheelDeltaY = 0;
    return delta;
  }

  /**
   * Future gamepad integration point; returns neutral snapshot if no gamepad is active.
   */
  pollGamepad(): GamepadSnapshot {
    if (!this.gameplayEnabled || typeof navigator === 'undefined' || !navigator.getGamepads) {
      return { connected: false, moveX: 0, moveY: 0, lookX: 0, lookY: 0 };
    }
    const pads = navigator.getGamepads();
    const pad = pads.find((item): item is Gamepad => item !== null && item.connected);
    if (!pad) {
      return { connected: false, moveX: 0, moveY: 0, lookX: 0, lookY: 0 };
    }
    const deadzone = (value: number): number => (Math.abs(value) < 0.15 ? 0 : value);
    return {
      connected: true,
      moveX: deadzone(pad.axes[0] ?? 0),
      moveY: -deadzone(pad.axes[1] ?? 0),
      lookX: deadzone(pad.axes[2] ?? 0),
      lookY: deadzone(pad.axes[3] ?? 0),
    };
  }

  endFrame(): void {
    this.pressedCodes.clear();
    this.releasedCodes.clear();
  }

  resetAllInputs(): void {
    this.fixedPresses.clear();
    this.heldCodes.clear();
    this.pressedCodes.clear();
    this.releasedCodes.clear();
    this.mouseDeltaX = 0;
    this.mouseDeltaY = 0;
    this.wheelDeltaY = 0;
    this.dragOrbitActive = false;
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.resetAllInputs();
    this.exitPointerLock();

    window.removeEventListener('keydown', this.handleKeyDownBound);
    window.removeEventListener('keyup', this.handleKeyUpBound);
    window.removeEventListener('mouseup', this.handleMouseUpBound);
    window.removeEventListener('mousemove', this.handleMouseMoveBound);
    window.removeEventListener('blur', this.handleWindowBlurBound);
    window.removeEventListener('contextmenu', this.handleContextMenuBound);
    document.removeEventListener('pointerlockchange', this.handlePointerLockChangeBound);
    document.removeEventListener('visibilitychange', this.handleVisibilityChangeBound);

    this.targetElement.removeEventListener('mousedown', this.handleMouseDownBound);
    this.targetElement.removeEventListener('wheel', this.handleWheelBound);
    this.targetElement.removeEventListener('contextmenu', this.handleContextMenuBound);
  }

  private onKeyDown(event: KeyboardEvent): void {
    if (event.repeat) {
      return;
    }
    // Prevent browser F3 find shortcut during gameplay/debug toggling.
    if (event.code === 'F3' || event.code === 'F4') {
      event.preventDefault();
    }
    if (!this.heldCodes.has(event.code)) {
      this.pressedCodes.add(event.code);
      if (this.gameplayEnabled) this.fixedPresses.add(event.code);
    }
    this.heldCodes.add(event.code);
  }

  private onKeyUp(event: KeyboardEvent): void {
    if (this.heldCodes.has(event.code)) {
      this.heldCodes.delete(event.code);
      this.releasedCodes.add(event.code);
    }
  }

  private onMouseDown(event: MouseEvent): void {
    if (!this.gameplayEnabled) {
      return;
    }
    const code = `Mouse${event.button}`;
    if (!this.heldCodes.has(code)) {
      this.pressedCodes.add(code);
      this.fixedPresses.add(code);
    }
    this.heldCodes.add(code);

    if (event.button === 0 || event.button === 2) {
      this.dragOrbitActive = true;
      if (this.autoPointerLockOnClick && !this.pointerLocked) {
        this.requestPointerLock();
      }
    }
  }

  private onMouseUp(event: MouseEvent): void {
    const code = `Mouse${event.button}`;
    if (this.heldCodes.has(code)) {
      this.heldCodes.delete(code);
      this.releasedCodes.add(code);
    }
    if (!this.heldCodes.has('Mouse0') && !this.heldCodes.has('Mouse2')) {
      this.dragOrbitActive = false;
    }
  }

  private onMouseMove(event: MouseEvent): void {
    if (!this.gameplayEnabled) {
      return;
    }
    if (this.pointerLocked || this.dragOrbitActive) {
      this.mouseDeltaX += event.movementX;
      this.mouseDeltaY += event.movementY;
    }
  }

  private onWheel(event: WheelEvent): void {
    if (!this.gameplayEnabled) {
      return;
    }
    this.wheelDeltaY += event.deltaY;
  }

  private onDocumentPointerLockChange(): void {
    const locked = document.pointerLockElement === this.targetElement;
    this.pointerLocked = locked;
    this.onPointerLockChange?.(locked);
  }

  private onVisibilityChange(): void {
    if (document.hidden) {
      this.resetAllInputs();
    }
  }
}
