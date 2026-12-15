import type { PlayerMechId } from '@/types/mech';
import type { Vector3Snapshot } from '@/types/engine';

export const MECH_ABILITIES = {
  q07: {
    name: 'Cold feed',
    hint: 'Vent heat and keep the minigun cold for 5 s.',
    duration: 5,
    cooldown: 18,
  },
  brawler: {
    name: 'Flak rush',
    hint: 'Double flak reload speed for 4 s.',
    duration: 4,
    cooldown: 14,
  },
  sniper: {
    name: 'Thermal scope',
    hint: 'Scroll to zoom · T switches thermal vision.',
    duration: 0,
    cooldown: 0,
  },
  juggernaut: {
    name: 'Bulwark',
    hint: 'Block 75% of incoming damage for 6 s.',
    duration: 6,
    cooldown: 22,
  },
  scout: {
    name: 'Radar sweep',
    hint: 'Track hostiles within 400 m for 8 s.',
    duration: 8,
    cooldown: 18,
  },
  striker: {
    name: 'Vector dash',
    hint: 'Dash forward or steer with WASD.',
    duration: 0.38,
    cooldown: 6,
  },
  missile: {
    name: 'Saturation',
    hint: 'Arm an eight-rocket salvo for your next shot.',
    duration: 0,
    cooldown: 16,
  },
  skirmisher: {
    name: 'Field repair',
    hint: 'Restore up to 25% hull over 5 s.',
    duration: 5,
    cooldown: 24,
  },
} as const;

export interface AbilityStatus {
  activeSeconds: number;
  cooldownSeconds: number;
  armed: boolean;
}

/** Each player owns one clock. Only simulation ticks advance it. */
export class MechAbility implements AbilityStatus {
  activeSeconds = 0;
  cooldownSeconds = 0;
  armed = false;

  constructor(readonly id: PlayerMechId) {}

  reset() {
    this.activeSeconds = this.cooldownSeconds = 0;
    this.armed = false;
  }

  active(id: PlayerMechId): boolean {
    return this.id === id && this.activeSeconds > 1e-6;
  }

  step(dt: number, pressed: boolean): boolean {
    this.activeSeconds = Math.max(0, this.activeSeconds - dt);
    this.cooldownSeconds = Math.max(0, this.cooldownSeconds - dt);
    if (!pressed || this.id === 'sniper' || this.armed || this.cooldownSeconds > 1e-6) return false;
    const ability = MECH_ABILITIES[this.id];
    this.activeSeconds = ability.duration;
    if (this.id === 'missile') this.armed = true;
    else this.cooldownSeconds = ability.cooldown;
    return true;
  }

  /** A volley spends its charge only once the first rocket has actually left. */
  burstCount(normal: number): number {
    if (!this.armed) return normal;
    this.armed = false;
    this.cooldownSeconds = MECH_ABILITIES.missile.cooldown;
    return 8;
  }

  snapshot(): AbilityStatus {
    return {
      activeSeconds: this.activeSeconds,
      cooldownSeconds: this.cooldownSeconds,
      armed: this.armed,
    };
  }
}

export interface RadarContact {
  x: number;
  y: number;
  artillery: boolean;
}

/** Camera-relative radar coordinates, with the top of the dial pointing ahead. */
export function radarContacts(
  units: readonly { active: boolean; position: Vector3Snapshot; spec: { id: string } }[],
  origin: Vector3Snapshot,
  yaw: number,
  range: number,
): RadarContact[] {
  const contacts: RadarContact[] = [];
  const cos = Math.cos(yaw),
    sin = Math.sin(yaw);
  for (const unit of units) {
    if (!unit.active) continue;
    const at = unit.position;
    const x = (at.x - origin.x) / range,
      z = (at.z - origin.z) / range;
    if (x * x + z * z > 1) continue;
    contacts.push({
      x: x * cos - z * sin,
      y: x * sin + z * cos,
      artillery: unit.spec.id === 'squall',
    });
  }
  return contacts;
}
