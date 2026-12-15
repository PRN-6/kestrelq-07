/** Request high performance on the game's own WebGL context. The browser
 * and operating system make the final adapter selection. */
export function createGameContext(canvas: HTMLCanvasElement) {
  const settings: WebGLContextAttributes = {
    powerPreference: 'high-performance',
    alpha: false,
    antialias: true,
    depth: true,
    stencil: false,
  };
  const preferred = canvas.getContext('webgl2', {
    ...settings,
    failIfMajorPerformanceCaveat: true,
  });
  if (preferred) return { context: preferred, fallback: false };

  // Preserve playability on devices that reject the stricter request.
  const context = canvas.getContext('webgl2', {
    ...settings,
    failIfMajorPerformanceCaveat: false,
  });
  if (!context) {
    throw new Error(
      'WebGL 2 is unavailable. Enable graphics acceleration in the browser and restart it.',
    );
  }
  return { context, fallback: true };
}

/** Render the driver's own name without ANGLE's backend and shader versions.
 * A reported model does not tell us which other GPUs the laptop has. */
export function describeGraphicsDevice(renderer: string, fallback: boolean) {
  const software =
    /swiftshader|llvmpipe|softpipe|software (?:rasterizer|renderer)|microsoft basic render driver|\bwarp\b/i.test(
      renderer,
    );
  const angle = /^ANGLE\s*\([^,]+,\s*(.+),\s*[^,]+\)$/i.exec(renderer);
  const name = (angle?.[1] ?? renderer)
    .replace(/^ANGLE Metal Renderer:\s*/i, '')
    .replace(/\s+(?:Direct3D\d+|OpenGL(?: ES)? \d).*$/i, '')
    .replace(/\s*\(0x[\da-f]+\)$/i, '')
    .replace(/\((?:R|TM)\)/gi, '')
    .trim();
  const gpuName =
    !name || /^(?:unknown|mozilla|webkit|webgl|angle)(?: webgl)?(?: renderer)?$/i.test(name)
      ? null
      : name;
  return {
    gpuName,
    graphicsMode: software ? 'software' : fallback ? 'compatibility' : 'standard',
  } as const;
}
