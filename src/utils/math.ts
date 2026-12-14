export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function damp(current: number, target: number, lambda: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

export function smoothstep(from: number, to: number, value: number): number {
  const t = clamp((value - from) / (to - from), 0, 1);
  return t * t * (3 - 2 * t);
}

export function lerp(from: number, to: number, t: number): number {
  return from + (to - from) * t;
}

export function wrapAngleRadians(angle: number): number {
  let result = (angle + Math.PI) % (Math.PI * 2);
  if (result < 0) {
    result += Math.PI * 2;
  }
  return result - Math.PI;
}

export function dampAngleRadians(
  current: number,
  target: number,
  lambda: number,
  dt: number,
): number {
  const delta = wrapAngleRadians(target - current);
  return wrapAngleRadians(current + delta * (1 - Math.exp(-lambda * dt)));
}

export function degToRad(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

export function radToDeg(radians: number): number {
  return (radians * 180) / Math.PI;
}
