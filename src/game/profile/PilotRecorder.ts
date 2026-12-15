import type { EventBus } from '@/game/core/EventBus';
import { DISTRICT_NAMES, unitFromName } from '@/game/profile/pilotRecord';
import { usePilotStore } from '@/stores/usePilotStore';
import type { EngineEventMap, SiegePhase } from '@/types/engine';
import type { PlayerMechId } from '@/types/mech';

/**
 * Writes battle results into the pilot record as they happen, so quitting
 * mid-fight still keeps every kill and every wave already held.
 */
export function attachPilotRecorder(
  events: EventBus<EngineEventMap>,
  currentMech: () => PlayerMechId,
  store = usePilotStore,
): () => void {
  const pilot = () => store.getState();
  let siegePhase: SiegePhase | null = null;
  let patrolling = false;
  let arena = false;
  /** Districts seen with machines on them since the patrol began. */
  const held = new Set<string>();

  pilot().selectMech(currentMech());
  const stops = [
    events.on('mech:changed', ({ mechId }) => pilot().selectMech(mechId)),
    events.on('battle:mode', ({ mode }) => {
      patrolling = mode === 'patrol';
      arena = mode === 'arena';
      held.clear();
      siegePhase = null;
    }),
    events.on('phase:changed', ({ current }) => {
      if (current === 'playing') pilot().fieldMech(currentMech());
    }),
    events.on('combat:hit', (hit) => {
      if (!arena && hit.destroyed) pilot().addKill(unitFromName(hit.name));
    }),
    events.on('siege:changed', (info) => {
      if (!info) {
        siegePhase = null;
        return;
      }
      pilot().reachWave(info.phase === 'won' ? info.waves : info.wave - 1);
      const over = info.phase === 'won' || info.phase === 'lost';
      if (over && info.phase !== siegePhase) pilot().finishSiege(info.phase === 'won');
      siegePhase = info.phase;
    }),
    events.on('patrol:map', ({ occupied }) => {
      if (!patrolling) return;
      for (const name of occupied) if (DISTRICT_NAMES.includes(name)) held.add(name);
      for (const name of held) {
        if (occupied.has(name)) continue;
        held.delete(name);
        pilot().clearDistrict(name);
      }
    }),
  ];
  return () => {
    for (const stop of stops) stop();
  };
}
