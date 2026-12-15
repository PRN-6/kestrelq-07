import type { GraphicsPowerPreference, RendererHardwareInfo } from '@/types/engine';

export const GRAPHICS_PREFERENCE_ORDER: readonly GraphicsPowerPreference[] = [
  'high-performance',
  'default',
  'low-power',
];

export const GRAPHICS_PREFERENCE_LABELS: Record<GraphicsPowerPreference, string> = {
  'high-performance': 'High Performance',
  default: 'System Default',
  'low-power': 'Power Saving',
};

export interface GraphicsAdapterOption {
  readonly preference: GraphicsPowerPreference;
  readonly label: string;
  readonly gpuName: string | null;
  readonly renderer: string | null;
  readonly graphicsMode: 'standard' | 'compatibility' | 'software' | 'unavailable';
  readonly available: boolean;
}

export interface GraphicsDiscoveryResult {
  readonly options: readonly GraphicsAdapterOption[];
  readonly distinctWebglGpus: readonly string[];
  readonly webgpuAdapters: readonly string[];
}

interface NavigatorGpuLike {
  requestAdapter(options?: { powerPreference?: 'high-performance' | 'low-power' }): Promise<{
    info?: {
      vendor?: string;
      architecture?: string;
      device?: string;
      description?: string;
    };
    requestAdapterInfo?: () => Promise<{
      vendor?: string;
      architecture?: string;
      device?: string;
      description?: string;
    }>;
  } | null>;
}

/** Request the selected WebGL power preference on the game's own context.
 * The browser and operating system make the final adapter selection. */
export function createGameContext(
  canvas: HTMLCanvasElement,
  powerPreference: GraphicsPowerPreference = 'high-performance',
) {
  const settings: WebGLContextAttributes = {
    powerPreference,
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

/** Render the driver's own name without ANGLE's backend and shader versions. */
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

function readRendererString(gl: WebGL2RenderingContext): string {
  const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
  if (debugInfo) {
    const unmasked: unknown = gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL);
    if (typeof unmasked === 'string' && unmasked) return unmasked;
  }
  const renderer: unknown = gl.getParameter(gl.RENDERER);
  return typeof renderer === 'string' && renderer ? renderer : 'Unknown';
}

function probeWebGLPreference(
  preference: GraphicsPowerPreference,
  activeInfo?: RendererHardwareInfo,
): GraphicsAdapterOption {
  if (activeInfo && activeInfo.powerPreference === preference) {
    return {
      preference,
      label: GRAPHICS_PREFERENCE_LABELS[preference],
      gpuName: activeInfo.gpuName,
      renderer: activeInfo.renderer,
      graphicsMode: activeInfo.graphicsMode,
      available: true,
    };
  }
  if (typeof document === 'undefined') {
    return {
      preference,
      label: GRAPHICS_PREFERENCE_LABELS[preference],
      gpuName: null,
      renderer: null,
      graphicsMode: 'unavailable',
      available: false,
    };
  }
  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  try {
    const { context, fallback } = createGameContext(canvas, preference);
    const renderer = readRendererString(context);
    const described = describeGraphicsDevice(renderer, fallback);
    context.getExtension('WEBGL_lose_context')?.loseContext();
    return {
      preference,
      label: GRAPHICS_PREFERENCE_LABELS[preference],
      gpuName: described.gpuName,
      renderer,
      graphicsMode: described.graphicsMode,
      available: true,
    };
  } catch {
    return {
      preference,
      label: GRAPHICS_PREFERENCE_LABELS[preference],
      gpuName: null,
      renderer: null,
      graphicsMode: 'unavailable',
      available: false,
    };
  }
}

function formatWebGPUAdapterName(
  info: NonNullable<Awaited<ReturnType<NavigatorGpuLike['requestAdapter']>>>['info'],
): string | null {
  if (!info) return null;
  const description = info.description?.trim();
  if (description) return description;
  const parts = [info.vendor, info.device || info.architecture]
    .map((part) => part?.trim())
    .filter((part): part is string => Boolean(part));
  return parts.length > 0 ? parts.join(' ') : null;
}

/** Synchronously probes WebGL2 adapter bindings for each power preference. */
export function discoverWebGLAdapters(activeInfo?: RendererHardwareInfo): {
  readonly options: readonly GraphicsAdapterOption[];
  readonly distinctWebglGpus: readonly string[];
} {
  const options = GRAPHICS_PREFERENCE_ORDER.map((preference) =>
    probeWebGLPreference(preference, activeInfo),
  );
  const distinctWebglGpus = [
    ...new Set(options.map((opt) => opt.gpuName).filter((name): name is string => Boolean(name))),
  ];
  return { options, distinctWebglGpus };
}

/** Probes WebGPU hardware adapters when supported by the browser. */
export async function probeWebGPUAdapters(): Promise<readonly string[]> {
  const webgpuAdapters: string[] = [];
  const gpu =
    typeof navigator !== 'undefined'
      ? (navigator as Navigator & { gpu?: NavigatorGpuLike }).gpu
      : undefined;
  if (!gpu || typeof gpu.requestAdapter !== 'function') return webgpuAdapters;

  for (const pref of ['high-performance', 'low-power'] as const) {
    try {
      const adapter = await gpu.requestAdapter({ powerPreference: pref });
      const info = adapter?.info ?? (await adapter?.requestAdapterInfo?.());
      const label = formatWebGPUAdapterName(info);
      if (label && !webgpuAdapters.includes(label)) {
        webgpuAdapters.push(label);
      }
    } catch {
      // Ignore blocked or unavailable WebGPU adapter probes.
    }
  }
  return webgpuAdapters;
}

/** Probes WebGL2 adapter preferences and (when supported) WebGPU hardware adapters. */
export async function discoverGraphicsAdapters(
  activeInfo?: RendererHardwareInfo,
): Promise<GraphicsDiscoveryResult> {
  const { options, distinctWebglGpus } = discoverWebGLAdapters(activeInfo);
  const webgpuAdapters = await probeWebGPUAdapters();
  return { options, distinctWebglGpus, webgpuAdapters };
}
