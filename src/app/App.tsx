import { EngineHost } from '@/app/EngineHost';
import { ErrorBoundary } from '@/app/ErrorBoundary';
import { useGameStore } from '@/stores/useGameStore';
import { TacticalButton } from '@/ui/components/TacticalButton';
import { TacticalPanel } from '@/ui/components/TacticalPanel';
import { DebugOverlay } from '@/ui/hud/DebugOverlay';
import { SandboxHud } from '@/ui/hud/SandboxHud';
import { LoadingScreen } from '@/ui/loading/LoadingScreen';
import { DebriefScreen } from '@/ui/menus/DebriefScreen';
import { KestrelBay } from '@/ui/menus/KestrelBay';
import { PauseMenu } from '@/ui/menus/PauseMenu';
import { SettingsPanel } from '@/ui/menus/SettingsPanel';

function GameOverlayRouter({ onRebootEngine }: { onRebootEngine: () => void }) {
  const phase = useGameStore((s) => s.phase);
  const error = useGameStore((s) => s.error);

  if (phase === 'booting' || phase === 'loading') {
    return <LoadingScreen />;
  }

  if (phase === 'error') {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0a0c0b]/95 p-6">
        <div className="w-full max-w-lg">
          <TacticalPanel
            title="ENGINE SUBSYSTEM FAILURE"
            subtitle={error?.code ?? 'UNKNOWN_FAILURE'}
            badge="ERROR"
          >
            <p className="mb-3 font-mono text-xs text-[#e6b3ab]">
              {error?.message ?? 'Unable to initialize 3D combat foundation.'}
            </p>
            {error?.details && (
              <pre className="mb-4 max-h-36 overflow-auto border border-[#353d37] bg-[#0a0c0b] p-2 font-mono text-[10px] text-[#7f8078]">
                {error.details}
              </pre>
            )}
            <TacticalButton variant="danger" onClick={onRebootEngine}>
              Reinitialize Engine
            </TacticalButton>
          </TacticalPanel>
        </div>
      </div>
    );
  }

  return (
    <>
      {phase === 'menu' && <KestrelBay />}
      {phase === 'playing' && <SandboxHud />}
      {phase === 'paused' && <PauseMenu />}
      {phase === 'debrief' && <DebriefScreen />}
      {phase === 'settings' && <SettingsPanel />}
      {(phase === 'playing' || phase === 'paused') && <DebugOverlay />}
    </>
  );
}

export function App() {
  const rebootToken = useGameStore((s) => s.rebootToken);
  const requestEngineReboot = useGameStore((s) => s.requestEngineReboot);

  return (
    <ErrorBoundary onReset={requestEngineReboot}>
      <main className="relative h-screen w-screen overflow-hidden bg-[#0a0c0b] select-none">
        <EngineHost rebootToken={rebootToken} />
        <GameOverlayRouter onRebootEngine={requestEngineReboot} />
      </main>
    </ErrorBoundary>
  );
}
