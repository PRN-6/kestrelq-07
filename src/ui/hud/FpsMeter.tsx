import { useEffect, useState } from 'react';

/** Frames per second, counted from the browser's own frames, refreshed twice a second. */
export function FpsMeter() {
  const [fps, setFps] = useState(0);
  useEffect(() => {
    let frames = 0;
    let since = performance.now();
    let id = requestAnimationFrame(function tick(now) {
      frames++;
      if (now - since >= 500) {
        setFps(Math.round((frames * 1000) / (now - since)));
        frames = 0;
        since = now;
      }
      id = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(id);
  }, []);
  const color = fps >= 50 ? '#7ee8c4' : fps >= 30 ? '#f2c14e' : '#ff6b5e';
  return (
    <div
      className="hud-fps"
      style={{
        position: 'absolute',
        top: 96,
        right: 22,
        padding: '3px 8px',
        borderRadius: 4,
        background: 'rgba(0, 0, 0, 0.45)',
        color,
        font: '600 13px/1.2 ui-monospace, monospace',
        letterSpacing: '0.08em',
        pointerEvents: 'none',
        zIndex: 5,
      }}
    >
      {fps} FPS
    </div>
  );
}
