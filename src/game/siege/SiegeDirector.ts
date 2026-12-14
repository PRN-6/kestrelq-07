import type { EnemyUnit } from '@/game/entities/enemies/EnemyUnit';
import type { LegionUnitId } from '@/game/entities/enemies/LegionCatalog';
import type { SiegeInfo, SiegeNotice, SiegePhase } from '@/types/engine';
import type { Fortress } from './Fortress';
import {
  facingFortress,
  gapToPart,
  type Lane,
  type LegionCommand,
  type PilotView,
} from './LegionCommand';
import type { NavGrid, Spot } from './NavGrid';
import { LULL_SECONDS, MAX_FIELDED, PREPARE_SECONDS, staging, WAVES } from './SiegePlan';

const OUTRO_SECONDS = 5;
/** Skorpions without an army in front of them give up after this long. */
const BATTERY_PATIENCE = 50;
const WRECKS_KEPT = 8;
const REPAIR_SHARE = 0.3;

/** What every player needs to know about the battle, in plain numbers. */
export interface SiegeSnapshot {
  phase: SiegePhase;
  wave: number;
  seconds: number;
  hostiles: number;
  kills: number;
  elapsed: number;
  parts: number[];
}

export interface DirectorHooks {
  onNotice(notice: SiegeNotice): void;
  onWave(wave: number): void;
  /** The battle is decided and its last moments have played out. */
  onOver(won: boolean): void;
}

interface Arrival {
  readonly unit: LegionUnitId;
  readonly lane: Lane;
  readonly at: number;
  readonly place: Spot;
}

/** Runs the siege: the countdown, six waves, the lulls between and the end. */
export class SiegeDirector {
  phase: SiegePhase = 'prepare';
  wave = 1;
  seconds = PREPARE_SECONDS;
  kills = 0;
  elapsed = 0;
  private queue: Arrival[] = [];
  private clock = 0;
  private batteryAlone = 0;
  private over = false;
  private briefed = false;
  /** The host's count, on a guest's machine. */
  private reported: number | null = null;
  private readonly fielded = new Map<EnemyUnit, number>();

  constructor(
    private readonly units: readonly EnemyUnit[],
    private readonly fortress: Fortress,
    private readonly nav: NavGrid,
    private readonly command: LegionCommand,
    private readonly hooks: DirectorHooks,
  ) {}

  get hostiles(): number {
    return this.reported ?? this.command.strength + this.queue.length;
  }

  get decided(): boolean {
    return this.phase === 'won' || this.phase === 'lost';
  }

  start(): void {
    for (const unit of this.units) unit.withdraw();
    this.command.reset();
    this.fielded.clear();
    this.queue = [];
    this.kills = this.elapsed = this.clock = this.batteryAlone = 0;
    this.reported = null;
    this.over = false;
    this.wave = 1;
    this.phase = 'prepare';
    this.seconds = PREPARE_SECONDS;
    this.briefed = false;
  }

  /** The order of the day, once the pilot has had a moment to look around. */
  private brief(): void {
    if (this.briefed || this.elapsed < 0.8) return;
    this.briefed = true;
    this.hooks.onNotice({
      title: 'Hold Strongpoint Vesper',
      text: 'The Legion is massing in the north. Keep the command bunker standing.',
      tone: 'info',
    });
  }

  fixedUpdate(dt: number, pilots: readonly PilotView[], squadSize = pilots.length): void {
    this.countKills();
    if (!this.decided) this.elapsed += dt;
    this.brief();
    if (this.phase === 'assault') {
      this.clock += dt;
      this.bringUp();
      this.command.fixedUpdate(dt, pilots);
      this.sendBatteryHome(dt, pilots);
      if (!this.fortress.core.standing) this.finish(false);
      else if (!this.queue.length && this.command.strength === 0) this.repelled(pilots);
      return;
    }
    this.seconds = Math.max(0, this.seconds - dt);
    if (this.decided) this.command.fixedUpdate(dt, pilots);
    if (this.seconds > 0) return;
    if (this.decided) this.conclude();
    else this.launch(squadSize);
  }

  /** Follows the host's battle on another player's machine. */
  apply(state: SiegeSnapshot): void {
    const { phase, wave } = this;
    this.phase = state.phase;
    this.wave = state.wave;
    this.seconds = state.seconds;
    this.kills = state.kills;
    this.elapsed = state.elapsed;
    this.reported = state.hostiles;
    this.fortress.applySnapshot(state.parts);
    if (phase !== state.phase || wave !== state.wave) this.announce();
  }

  /** Keeps the clock running between two reports from the host. */
  coast(dt: number): void {
    if (this.phase !== 'assault') this.seconds = Math.max(0, this.seconds - dt);
    if (!this.decided) this.elapsed += dt;
    else if (this.seconds === 0) this.conclude();
    this.brief();
  }

  snapshot(): SiegeSnapshot {
    const { phase, wave, seconds, hostiles, kills, elapsed } = this;
    return { phase, wave, seconds, hostiles, kills, elapsed, parts: this.fortress.snapshot() };
  }

  info(shells: number, repairing: boolean): SiegeInfo {
    const { phase, wave, hostiles, kills, fortress } = this;
    return {
      ...{ phase, wave, hostiles, kills, shells, repairing },
      waves: WAVES.length,
      waveName: WAVES[wave - 1]!.name,
      seconds: Math.ceil(this.seconds),
      elapsed: Math.floor(this.elapsed),
      core: fortress.core.ratio,
      parts: fortress.parts.map((part) => Math.round(part.ratio * 100) / 100),
    };
  }

  private launch(squadSize: number): void {
    const extra = Math.max(0, squadSize - 1);
    this.command.skill = (this.wave - 1) / (WAVES.length - 1);
    this.phase = 'assault';
    this.clock = this.batteryAlone = 0;
    this.seconds = 0;
    this.queue = WAVES[this.wave - 1]!.squads.flatMap((squad) => {
      const origin = staging(squad.lane, squad.unit);
      return Array.from({ length: squad.count + (squad.perPilot ?? 0) * extra }, (_, i) => ({
        ...{ unit: squad.unit, lane: squad.lane, at: squad.delay + i * 1.4 },
        // Fan out behind each other, so nobody appears inside someone else.
        place: {
          x: origin.x + ((i % 3) - 1) * 9,
          z: origin.z - Math.floor(i / 3) * 9 - (i % 3) * 2,
        },
      }));
    }).sort((a, b) => a.at - b.at);
    this.announce();
  }

  private repelled(pilots: readonly PilotView[]): void {
    if (this.wave === WAVES.length) {
      this.finish(true);
      return;
    }
    this.fortress.repair(REPAIR_SHARE, (part) =>
      pilots.some(({ position }) => gapToPart(position, part) < 2),
    );
    this.wave += 1;
    this.phase = 'lull';
    this.seconds = LULL_SECONDS;
    this.clearWrecks();
    this.announce();
  }

  private finish(won: boolean): void {
    this.phase = won ? 'won' : 'lost';
    this.seconds = OUTRO_SECONDS;
    this.queue = [];
    this.announce();
  }

  private conclude(): void {
    if (this.over) return;
    this.over = true;
    this.hooks.onOver(this.phase === 'won');
  }

  private announce(): void {
    const plan = WAVES[this.wave - 1]!;
    if (this.phase === 'assault') this.hooks.onWave(this.wave);
    const notices: Record<SiegePhase, SiegeNotice | null> = {
      prepare: null,
      assault: { title: `Wave ${this.wave}: ${plan.name}`, text: plan.brief, tone: 'warning' },
      lull: {
        title: `Wave ${this.wave - 1} repelled`,
        text: 'Engineers are patching the walls. Use the repair pad while it is quiet.',
        tone: 'success',
      },
      won: {
        title: 'The line held',
        text: 'The Legion is pulling back from the valley.',
        tone: 'success',
      },
      lost: {
        title: 'Command bunker lost',
        text: 'Strongpoint Vesper has fallen.',
        tone: 'danger',
      },
    };
    const notice = notices[this.phase];
    if (notice) this.hooks.onNotice(notice);
  }

  /** Sends in whoever is due, as long as the field has room for them. */
  private bringUp(): void {
    while (this.queue.length && this.queue[0]!.at <= this.clock) {
      if (this.command.strength >= MAX_FIELDED) return;
      const { unit: kind, lane, place } = this.queue.shift()!;
      const unit = this.pick(kind);
      if (!unit) continue;
      const at = this.nav.nearest(place.x, place.z);
      unit.deploy(at, facingFortress(at));
      this.command.lead(unit, lane);
      this.fielded.set(unit, unit.tour);
    }
  }

  /** Reserves first, then the oldest wreck. Elite machines come in late waves. */
  private pick(kind: LegionUnitId): EnemyUnit | undefined {
    const wanted = this.wave >= WAVES.length - 1 ? 'hard' : 'standard';
    const rank = (unit: EnemyUnit) =>
      (unit.stationed ? 1000 - unit.wreckAgeSec : 0) + (unit.threat === wanted ? 0 : 1);
    return this.units
      .filter((unit) => unit.spec.id === kind && !unit.active)
      .sort((a, b) => rank(a) - rank(b))[0];
  }

  private countKills(): void {
    for (const [unit, tour] of this.fielded) {
      if (unit.active && unit.tour === tour) continue;
      this.fielded.delete(unit);
      if (unit.isDestroyed) this.kills += 1;
    }
  }

  private sendBatteryHome(dt: number, pilots: readonly PilotView[]): void {
    const left = [...this.fielded.keys()].filter((unit) => unit.active);
    const alone = !this.queue.length && left.every((unit) => unit.spec.id === 'skorpion');
    this.batteryAlone = alone && left.length ? this.batteryAlone + dt : 0;
    if (this.batteryAlone < BATTERY_PATIENCE) return;
    for (const unit of left) {
      const { x, z } = unit.position;
      const watched = pilots.some(
        ({ position }) => Math.hypot(position.x - x, position.z - z) < 75,
      );
      if (!watched) unit.withdraw();
    }
  }

  /** Burnt-out hulls are hauled away, the oldest first. */
  private clearWrecks(): void {
    this.units
      .filter((unit) => unit.stationed && unit.isDestroyed)
      .sort((a, b) => a.wreckAgeSec - b.wreckAgeSec)
      .slice(WRECKS_KEPT)
      .forEach((unit) => unit.withdraw());
  }
}
