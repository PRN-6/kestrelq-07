import { create } from 'zustand';
import type { GameEngine } from '@/game/core/GameEngine';
import type {
  CameraMode,
  CoopRoomState,
  EngineErrorInfo,
  EngineStats,
  GamePhase,
  LoadingProgressInfo,
} from '@/types/engine';
import type { PlayerMechId } from '@/types/mech';

const INITIAL_ROOM: CoopRoomState = {
  active: false,
  code: null,
  isHost: false,
  selfId: -1,
  inBattle: false,
  players: [],
  closedReason: null,
};

interface GameStoreState {
  phase: GamePhase;
  loading: LoadingProgressInfo;
  error: EngineErrorInfo | null;
  pointerLocked: boolean;
  cameraMode: CameraMode;
  debugVisible: boolean;
  stats: EngineStats | null;
  room: CoopRoomState;
  coopPanelOpen: boolean;
  mechId: PlayerMechId;
  engineInstance: GameEngine | null;
  rebootToken: number;

  setEngineInstance: (engine: GameEngine | null) => void;
  setMechId: (mechId: PlayerMechId) => void;
  requestEngineReboot: () => void;
  setPhase: (phase: GamePhase) => void;
  setLoading: (loading: LoadingProgressInfo) => void;
  setError: (error: EngineErrorInfo | null) => void;
  setPointerLocked: (locked: boolean) => void;
  setCameraMode: (mode: CameraMode) => void;
  setDebugVisible: (visible: boolean) => void;
  toggleDebugVisible: () => void;
  setStats: (stats: EngineStats) => void;
  setRoom: (room: CoopRoomState) => void;
  setCoopPanelOpen: (open: boolean) => void;
  resetStoreForNewEngine: () => void;
}

const INITIAL_LOADING: LoadingProgressInfo = {
  progress: 0,
  stage: 'BOOT',
  detail: 'Standby for subsystem initialization',
};

export const useGameStore = create<GameStoreState>((set) => ({
  phase: 'booting',
  loading: INITIAL_LOADING,
  error: null,
  pointerLocked: false,
  cameraMode: 'third-person',
  debugVisible: false,
  stats: null,
  room: INITIAL_ROOM,
  coopPanelOpen: false,
  mechId: 'q07',
  engineInstance: null,
  rebootToken: 0,

  setEngineInstance: (engineInstance) => set({ engineInstance }),
  setMechId: (mechId) => set({ mechId }),
  requestEngineReboot: () => set((s) => ({ rebootToken: s.rebootToken + 1 })),
  setPhase: (phase) => set({ phase }),
  setLoading: (loading) => set({ loading }),
  setError: (error) => set({ error }),
  setPointerLocked: (pointerLocked) => set({ pointerLocked }),
  setCameraMode: (cameraMode) => set({ cameraMode }),
  setDebugVisible: (debugVisible) => set({ debugVisible }),
  toggleDebugVisible: () => set((s) => ({ debugVisible: !s.debugVisible })),
  setStats: (stats) => set({ stats }),
  setRoom: (room) => set({ room }),
  setCoopPanelOpen: (coopPanelOpen) => set({ coopPanelOpen }),
  resetStoreForNewEngine: () =>
    set({
      phase: 'booting',
      loading: INITIAL_LOADING,
      error: null,
      pointerLocked: false,
      cameraMode: 'third-person',
      stats: null,
      room: INITIAL_ROOM,
      mechId: 'q07',
    }),
}));
