import type { EngineEntity } from '@/game/entities/Entity';

export interface EnemyUnitEntity extends EngineEntity {
  readonly faction: 'legion' | 'autonomous' | 'sandbox-target';
  readonly active: boolean;
}

/**
 * Placeholder registry reserved for Phase 03+ autonomous enemy combat units.
 */
export class EnemyRegistry {
  private readonly units = new Map<string, EnemyUnitEntity>();

  register(unit: EnemyUnitEntity): void {
    this.units.set(unit.id, unit);
  }

  unregister(id: string): void {
    const unit = this.units.get(id);
    if (unit) {
      unit.dispose();
      this.units.delete(id);
    }
  }

  getAll(): readonly EnemyUnitEntity[] {
    return Array.from(this.units.values());
  }

  clear(): void {
    for (const unit of this.units.values()) {
      unit.dispose();
    }
    this.units.clear();
  }
}
