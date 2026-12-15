import * as THREE from 'three';
import type { WreckSmoke } from '@/game/systems/animation/WreckSmoke';

const GRAVITY = 9.81;
const CAPACITY = 16;
export const ROCKET_INTERVAL = 0.2;
export const SIEGE_SALVO = 4;
/** Everything within this distance of the impact gets hurt. */
export const SHELL_BLAST_METRES = 7.5;

export interface FallingShell {
  readonly from: THREE.Vector3;
  readonly to: THREE.Vector3;
  readonly seconds: number;
  age: number;
}

interface Slot extends FallingShell {
  readonly body: THREE.Mesh;
  readonly exhaust: THREE.Mesh;
  readonly warning: THREE.Mesh<THREE.CircleGeometry, THREE.ShaderMaterial>;
  seconds: number;
  live: boolean;
  sinceTrail: number;
}

export interface BarrageHooks {
  onLand(point: THREE.Vector3): void;
  onApproach?(destination: THREE.Vector3, position: THREE.Vector3, secondsLeft: number): void;
  onStow?(destination: THREE.Vector3): void;
}

/** How long a lobbed shell is in the air. Longer shots climb higher. */
export const flightSeconds = (distance: number): number => 2.7 + distance / 58;

/**
 * Indirect fire. Shells climb over the valley and come down on a point that
 * was chosen when they were fired, with a ring on the ground and a whistle to
 * warn whoever stands there.
 */
export class TideBarrage {
  private readonly slots: Slot[] = [];
  private readonly shellGeometry = new THREE.CylinderGeometry(0.045, 0.105, 1.05, 10).rotateX(
    Math.PI / 2,
  );
  private readonly shellMaterial = new THREE.MeshBasicMaterial({
    color: new THREE.Color(2.6, 0.48, 0.06),
    toneMapped: false,
  });
  private readonly exhaustGeometry = new THREE.ConeGeometry(0.14, 1, 10)
    .rotateX(-Math.PI / 2)
    .translate(0, 0, -0.5);
  private readonly exhaustMaterial = new THREE.MeshBasicMaterial({
    color: new THREE.Color(6, 2.8, 0.65),
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  });
  private readonly ringGeometry = new THREE.CircleGeometry(SHELL_BLAST_METRES, 48).rotateX(
    -Math.PI / 2,
  );
  private readonly velocity = new THREE.Vector3();
  private readonly ahead = new THREE.Vector3(0, 0, 1);

  constructor(
    private readonly parent: THREE.Object3D,
    private readonly hooks: BarrageHooks,
    private readonly smoke?: WreckSmoke,
  ) {}

  get inFlight(): number {
    return this.slots.reduce((sum, slot) => sum + (slot.live ? 1 : 0), 0);
  }

  get shells(): readonly FallingShell[] {
    return this.slots.filter((slot) => slot.live);
  }

  /** Launches one shell. Returns the seconds until it lands, 0 if it can't. */
  launch(from: THREE.Vector3, to: THREE.Vector3, seconds?: number): number {
    const slot = this.slots.find((candidate) => !candidate.live) ?? this.addSlot();
    if (!slot) return 0;
    slot.from.copy(from);
    slot.to.copy(to);
    slot.seconds = seconds ?? flightSeconds(Math.hypot(to.x - from.x, to.z - from.z));
    slot.age = slot.sinceTrail = 0;
    slot.live = true;
    slot.body.visible = slot.warning.visible = true;
    slot.body.position.copy(from);
    slot.warning.position.copy(to).setY(to.y + 0.16);
    slot.warning.material.uniforms.uProgress!.value = 0;
    return slot.seconds;
  }

  fixedUpdate(dt: number): void {
    for (const slot of this.slots) {
      if (!slot.live) continue;
      slot.age += dt;
      if (slot.age < slot.seconds) continue;
      this.stow(slot);
      this.hooks.onLand(slot.to.clone());
    }
  }

  update(dt: number): void {
    for (const slot of this.slots) {
      if (!slot.live) continue;
      const { from, to, seconds, body } = slot;
      const t = Math.min(slot.age, seconds);
      const climb = (to.y - from.y) / seconds + (GRAVITY * seconds) / 2;
      body.position.lerpVectors(from, to, t / seconds);
      body.position.y = from.y + climb * t - (GRAVITY * t * t) / 2;
      this.velocity
        .subVectors(to, from)
        .divideScalar(seconds)
        .setY(climb - GRAVITY * t)
        .normalize();
      body.quaternion.setFromUnitVectors(this.ahead, this.velocity);
      const remaining = seconds - t;
      // Long bright launch streak, coasting arc, then a short flare on descent.
      slot.exhaust.scale.z =
        (0.38 + 2.3 * Math.exp(-t * 2.4) + Math.max(0, 1 - remaining)) *
        (1 + 0.12 * Math.sin(t * 87));
      this.hooks.onApproach?.(to, body.position, remaining);
      slot.warning.material.uniforms.uProgress!.value = t / seconds;
      slot.sinceTrail += dt;
      // Smoke on the way up shows the pilot where the battery stands.
      if (this.smoke && slot.sinceTrail > 0.045 && t < 1.9) {
        slot.sinceTrail = 0;
        const { x, y, z } = body.position;
        this.smoke.emit({
          ...{ x, y, z, rise: 0.25, spread: 0.12, life: 3.4 },
          ...{ size: 0.42, heat: t < 0.25 ? 0.7 : 0, opacity: 0.42 * (1 - t / 2.1) },
        });
      } else if (this.smoke && remaining < 1.25 && slot.sinceTrail > 0.032) {
        // Brief glowing wake on descent, distinct from the long launch plume.
        slot.sinceTrail = 0;
        const { x, y, z } = body.position;
        this.smoke.emit({
          x,
          y,
          z,
          rise: 0.1,
          spread: 0.04,
          life: 0.36,
          size: 0.36 + 0.2 * (1 - remaining / 1.25),
          heat: 0.88,
          opacity: 0.34,
        });
      }
    }
  }

  reset(): void {
    for (const slot of this.slots) this.stow(slot);
  }

  dispose(): void {
    this.reset();
    for (const { body, warning } of this.slots) {
      body.removeFromParent();
      warning.removeFromParent();
      warning.material.dispose();
    }
    this.slots.length = 0;
    this.shellGeometry.dispose();
    this.shellMaterial.dispose();
    this.exhaustGeometry.dispose();
    this.exhaustMaterial.dispose();
    this.ringGeometry.dispose();
  }

  private stow(slot: Slot): void {
    if (slot.live) this.hooks.onStow?.(slot.to);
    slot.live = false;
    slot.body.visible = slot.warning.visible = false;
  }

  private addSlot(): Slot | undefined {
    if (this.slots.length >= CAPACITY) return undefined;
    const body = new THREE.Mesh(this.shellGeometry, this.shellMaterial);
    body.name = 'Squall rocket';
    const exhaust = new THREE.Mesh(this.exhaustGeometry, this.exhaustMaterial);
    exhaust.position.z = -0.49;
    body.add(exhaust);
    const warning = new THREE.Mesh(this.ringGeometry, warningMaterial());
    warning.name = 'Barrage warning';
    warning.renderOrder = 3;
    this.parent.add(body, warning);
    const slot: Slot = {
      ...{ body, exhaust, warning, seconds: 1, age: 0, live: false, sinceTrail: 0 },
      from: new THREE.Vector3(),
      to: new THREE.Vector3(),
    };
    this.slots.push(slot);
    return slot;
  }
}

/** A red circle that closes in on its centre as the shell comes down. */
function warningMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uProgress: { value: 0 } },
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    vertexShader: /* glsl */ `
      varying vec2 vAt;
      void main() {
        vAt = uv * 2.0 - 1.0;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uProgress;
      varying vec2 vAt;
      float line(float r, float at, float width) {
        float soft = fwidth(r) * 1.2;
        return 1.0 - smoothstep(width, width + soft, abs(r - at));
      }
      void main() {
        float r = length(vAt);
        float angle = atan(vAt.y, vAt.x) + uProgress * 2.2;
        float dashes = step(0.32, fract(angle * 12.0 / 6.2831853));
        float rim = line(r, 0.965, 0.016) * dashes;
        float closing = line(r, mix(0.96, 0.05, uProgress), 0.011);
        float dotted = line(r, 0.0, 0.035);
        float glow = smoothstep(1.0, 0.1, r) * 0.1 * uProgress;
        float alarm = 0.65 + 0.35 * step(0.5, fract(uProgress * uProgress * 22.0));
        float shown = smoothstep(0.0, 0.06, uProgress);
        float a = (rim * 0.75 + closing + dotted + glow) * alarm * shown;
        if (a < 0.004) discard;
        gl_FragColor = vec4(vec3(1.5, 0.2, 0.08) * a, a);
      }`,
  });
}
