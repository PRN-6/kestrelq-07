export type InputAction =
  | 'moveForward'
  | 'moveBackward'
  | 'moveLeft'
  | 'moveRight'
  | 'boost'
  | 'jump'
  | 'grappleLeft'
  | 'grappleRight'
  | 'primaryFire'
  | 'aim'
  | 'reload'
  | 'interact'
  | 'pause'
  | 'toggleDebug'
  | 'toggleCameraMode'
  | 'toggleCockpit'
  | 'togglePhysicsDebug';

export type InputBindingMap = Record<InputAction, readonly string[]>;

export const DEFAULT_KEY_BINDINGS: InputBindingMap = {
  moveForward: ['KeyW', 'ArrowUp'],
  moveBackward: ['KeyS', 'ArrowDown'],
  moveLeft: ['KeyA', 'ArrowLeft'],
  moveRight: ['KeyD', 'ArrowRight'],
  boost: ['ShiftLeft', 'ShiftRight'],
  jump: ['Space'],
  grappleLeft: ['KeyQ'],
  grappleRight: ['KeyE'],
  primaryFire: ['Mouse0'],
  aim: ['Mouse2'],
  reload: ['KeyR'],
  interact: ['KeyF'],
  pause: ['Escape'],
  toggleDebug: ['F3'],
  toggleCameraMode: ['KeyC'],
  toggleCockpit: ['KeyV'],
  togglePhysicsDebug: ['F4'],
};

export const ACTION_LABELS: Record<InputAction, string> = {
  moveForward: 'Move Forward',
  moveBackward: 'Move Backward',
  moveLeft: 'Strafe / Turn Left',
  moveRight: 'Strafe / Turn Right',
  boost: 'Boost / Sprint',
  jump: 'Jump / Evasive Thrust',
  grappleLeft: 'Left grapple / Release',
  grappleRight: 'Right grapple / Release',
  primaryFire: 'Fire Main Artillery',
  aim: 'Precision Sight Zoom',
  reload: 'Reload (Reserved)',
  interact: 'Interact (Reserved)',
  pause: 'Pause / Menu',
  toggleDebug: 'Telemetry Overlay',
  toggleCameraMode: 'Toggle Camera Mode',
  toggleCockpit: 'Cockpit / Third-Person View',
  togglePhysicsDebug: 'Physics Collider Wireframe',
};
