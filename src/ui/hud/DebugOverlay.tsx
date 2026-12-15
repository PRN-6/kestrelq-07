import { useGameStore } from '@/stores/useGameStore';

export function DebugOverlay() {
  const debugVisible = useGameStore((s) => s.debugVisible);
  const stats = useGameStore((s) => s.stats);

  if (!debugVisible || !stats) {
    return null;
  }

  return (
    <div
      data-testid="debug-overlay"
      className="pointer-events-none fixed top-20 left-4 z-30 w-80 border border-[#556348] bg-[#0a0c0b]/90 p-3 font-mono text-[11px] text-[#e6e4dc]"
    >
      <div className="mb-2 flex items-center justify-between border-b border-[#252b27] pb-1.5">
        <span className="tracking-[0.15em] text-[#879974] uppercase">SYSTEM TELEMETRY</span>
        <span className="text-[#d4942a]">{stats.qualityPreset.toUpperCase()}</span>
      </div>

      <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[10px]">
        <span className="text-[#7f8078]">FPS / FRAME</span>
        <span className="text-right text-[#e6e4dc]">
          {stats.fps} FPS ({stats.frameTimeMs.toFixed(1)} ms)
        </span>

        <span className="text-[#7f8078]">FIXED PHYSICS</span>
        <span className="text-right text-[#b8b6ad]">{stats.fixedStepMs.toFixed(2)} ms</span>

        <span className="text-[#7f8078]">DRAW CALLS</span>
        <span className="text-right text-[#e6e4dc]">{stats.drawCalls}</span>

        <span className="text-[#7f8078]">TRIANGLES</span>
        <span className="text-right text-[#e6e4dc]">{stats.triangles.toLocaleString()}</span>

        <span className="text-[#7f8078]">GEOM / TEX</span>
        <span className="text-right text-[#b8b6ad]">
          {stats.geometries} / {stats.textures}
        </span>

        <span className="text-[#7f8078]">PHYSICS BODIES</span>
        <span className="text-right text-[#d4942a]">{stats.physicsBodies}</span>

        <span className="text-[#7f8078]">LOADED ASSETS</span>
        <span className="text-right text-[#b8b6ad]">{stats.loadedAssets}</span>

        <span className="text-[#7f8078]">RES SCALE / DPR</span>
        <span className="text-right text-[#b8b6ad]">
          {Math.round(stats.effectiveResolutionScale * 100)}% / {stats.rendererInfo.pixelRatio}x
        </span>

        <span className="text-[#7f8078]">MECH POS (M)</span>
        <span className="text-right text-[#879974]">
          {stats.playerPosition.x.toFixed(1)}, {stats.playerPosition.y.toFixed(1)},{' '}
          {stats.playerPosition.z.toFixed(1)}
        </span>

        <span className="text-[#7f8078]">SPEED</span>
        <span className="text-right text-[#e6e4dc]">{stats.playerSpeedMps.toFixed(1)} m/s</span>
      </div>

      <div className="mt-2 border-t border-[#252b27] pt-1.5 text-[9px] text-[#7f8078]">
        <div className="truncate">
          API: {stats.rendererInfo.api} ({stats.rendererInfo.viewportWidth}x
          {stats.rendererInfo.viewportHeight})
        </div>
        <div className="break-words" title={stats.rendererInfo.renderer}>
          GPU · {stats.rendererInfo.gpuName ?? 'Name hidden by browser'}
          {stats.rendererInfo.graphicsMode === 'software' && ' · Software rendering'}
          {stats.rendererInfo.graphicsMode === 'compatibility' && ' · Compatibility mode'}
        </div>
      </div>
    </div>
  );
}
