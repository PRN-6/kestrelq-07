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
  | 'ability'
  | 'toggleThermal'
  | 'swapWeapon'
  | 'selectCannon'
  | 'selectMinigun'
  | 'pause'
  | 'toggleDebug'
  | 'toggleCameraMode'
  | 'toggleCockpit'
  | 'toggleMap'
  | 'toggleTime'
  | 'toggleRain'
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
  ability: ['KeyR'],
  toggleThermal: ['KeyT'],
  swapWeapon: ['KeyF'],
  selectCannon: ['Digit1'],
  selectMinigun: ['Digit2'],
  pause: ['Escape'],
  toggleDebug: ['F3'],
  toggleCameraMode: ['KeyC'],
  toggleCockpit: ['KeyV'],
  toggleMap: ['KeyM'],
  toggleTime: ['KeyN'],
  toggleRain: ['KeyP'],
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
  primaryFire: 'Fire Selected Weapon',
  aim: 'Precision Sight Zoom',
  ability: 'Activate Mech Ability',
  toggleThermal: 'Longbow Scope · Thermal / Optical',
  swapWeapon: 'Swap Cannon / Minigun',
  selectCannon: 'Select Main Cannon',
  selectMinigun: 'Select Nose Minigun',
  pause: 'Pause / Menu',
  toggleDebug: 'Telemetry Overlay',
  toggleCameraMode: 'Toggle Camera Mode',
  toggleCockpit: 'Cockpit / Third-Person View',
  toggleMap: 'Valley Map',
  toggleTime: 'Day / Night',
  toggleRain: 'Clear / Rain',
  togglePhysicsDebug: 'Physics Collider Wireframe',
};
