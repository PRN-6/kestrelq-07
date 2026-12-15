import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { TideUnitId } from '@/game/entities/enemies/TideCatalog';
import {
  DISTRICT_NAMES,
  emptyRecord,
  sanitizeRecord,
  type PilotRecord,
} from '@/game/profile/pilotRecord';
import type { PlayerMechId } from '@/types/mech';

export const PILOT_STORAGE_KEY = 'kestrel-pilot-v1';

interface PilotActions {
  selectMech: (id: PlayerMechId) => void;
  fieldMech: (id: PlayerMechId) => void;
  addKill: (unit: TideUnitId | undefined) => void;
  /** Waves repelled so far in the current defence. Only ever raises the best. */
  reachWave: (repelled: number) => void;
  finishSiege: (won: boolean) => void;
  clearDistrict: (name: string) => void;
  /** Replaces the whole record, e.g. from a backup code. */
  restore: (record: PilotRecord) => void;
  reset: () => void;
}

export type PilotStoreState = PilotRecord & PilotActions;

function recordOf(state: PilotStoreState): PilotRecord {
  return {
    version: 1,
    selectedMech: state.selectedMech,
    fieldedMechs: state.fieldedMechs,
    careerKills: state.careerKills,
    killsByClass: state.killsByClass,
    siegeWins: state.siegeWins,
    siegeLosses: state.siegeLosses,
    bestWave: state.bestWave,
    clearedDistricts: state.clearedDistricts,
    startedAt: state.startedAt,
  };
}

export const usePilotStore = create<PilotStoreState>()(
  persist(
    (set, get) => ({
      ...emptyRecord(),
      selectMech: (selectedMech) => {
        if (get().selectedMech !== selectedMech) set({ selectedMech });
      },
      fieldMech: (id) => {
        const { fieldedMechs } = get();
        if (!fieldedMechs.includes(id)) set({ fieldedMechs: [...fieldedMechs, id] });
      },
      addKill: (unit) =>
        set((s) => ({
          careerKills: s.careerKills + 1,
          killsByClass: unit
            ? { ...s.killsByClass, [unit]: (s.killsByClass[unit] ?? 0) + 1 }
            : s.killsByClass,
        })),
      reachWave: (repelled) => {
        if (repelled > get().bestWave) set({ bestWave: Math.floor(repelled) });
      },
      finishSiege: (won) =>
        set((s) => (won ? { siegeWins: s.siegeWins + 1 } : { siegeLosses: s.siegeLosses + 1 })),
      clearDistrict: (name) => {
        const { clearedDistricts } = get();
        if (DISTRICT_NAMES.includes(name) && !clearedDistricts.includes(name))
          set({ clearedDistricts: [...clearedDistricts, name] });
      },
      restore: (record) => set({ ...sanitizeRecord(record) }),
      reset: () => set({ ...emptyRecord() }),
    }),
    {
      name: PILOT_STORAGE_KEY,
      version: 1,
      partialize: recordOf,
      merge: (persisted, current) => ({ ...current, ...sanitizeRecord(persisted) }),
    },
  ),
);

export function currentPilotRecord(): PilotRecord {
  return recordOf(usePilotStore.getState());
}
