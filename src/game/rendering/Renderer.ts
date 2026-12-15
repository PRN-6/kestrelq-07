import * as THREE from 'three';
import type {
  GraphicsPowerPreference,
  QualityPresetConfig,
  RendererHardwareInfo,
} from '@/types/engine';
import { clamp } from '@/utils/math';
import { createGameContext, describeGraphicsDevice } from './GraphicsDevice';
import { GpuTimer } from './GpuTimer';

export interface RendererDrawStats {
  readonly drawCalls: number;
  readonly triangles: number;
  readonly geometries: number;
  readonly textures: number;
}

export class Renderer {
  readonly instance: THREE.WebGLRenderer;
  readonly canvas: HTMLCanvasElement;
  /** Graphics card time per frame, for the adaptive resolution. */
  readonly gpuTimer: GpuTimer;

  private container: HTMLElement;
  private viewportWidth = 1;
  private viewportHeight = 1;
  private resolutionScale = 1;
  private maxPixelRatio = 2;
  private contextLostHandler: ((event: Event) => void) | null = null;
  private contextRestoredHandler: (() => void) | null = null;
  private disposed = false;
  private readonly fallback: boolean;
  private readonly powerPreference: GraphicsPowerPreference;

  constructor(
    container: HTMLElement,
    onContextLost?: () => void,
    onContextRestored?: () => void,
    powerPreference: GraphicsPowerPreference = 'high-performance',
  ) {
    this.container = container;
    this.powerPreference = powerPreference;

    this.canvas = document.createElement('canvas');
    const { context, fallback } = createGameContext(this.canvas, powerPreference);
    this.fallback = fallback;
    this.instance = new THREE.WebGLRenderer({ canvas: this.canvas, context, antialias: true });
    this.canvas.style.width = '100%';
    this.canvas.style.height = '100%';
    this.canvas.style.display = 'block';
    this.canvas.setAttribute('data-testid', 'game-canvas');

    this.gpuTimer = new GpuTimer(this.instance.getContext());
    // Count all passes (including shadows), even with EffectComposer.
    this.instance.info.autoReset = false;
    this.instance.outputColorSpace = THREE.SRGBColorSpace;
    this.instance.toneMapping = THREE.ACESFilmicToneMapping;
    this.instance.toneMappingExposure = 1.0;
    this.instance.shadowMap.enabled = true;
    this.instance.shadowMap.type = THREE.PCFShadowMap;

    this.container.appendChild(this.canvas);

    this.contextLostHandler = (event: Event) => {
      event.preventDefault();
      this.gpuTimer.reset();
      onContextLost?.();
    };
    this.contextRestoredHandler = () => {
      onContextRestored?.();
    };
    this.canvas.addEventListener('webglcontextlost', this.contextLostHandler);
    this.canvas.addEventListener('webglcontextrestored', this.contextRestoredHandler);

    const rect = this.container.getBoundingClientRect();
    this.setSize(
      Math.max(1, rect.width || window.innerWidth),
      Math.max(1, rect.height || window.innerHeight),
    );
  }

  get effectivePixelRatio(): number {
    return this.instance.getPixelRatio();
  }

  get width(): number {
    return this.viewportWidth;
  }

  get height(): number {
    return this.viewportHeight;
  }

  setExposure(exposure: number): void {
    this.instance.toneMappingExposure = clamp(exposure, 0.4, 2.5);
  }

  applyQualityConfig(preset: QualityPresetConfig, userResolutionScale?: number): void {
    this.maxPixelRatio = preset.maxPixelRatio;
    this.resolutionScale = clamp(userResolutionScale ?? preset.resolutionScale, 0.5, 1.25);

    this.instance.shadowMap.enabled = preset.shadowsEnabled;
    this.instance.shadowMap.type = THREE.PCFShadowMap;
    this.instance.shadowMap.needsUpdate = true;

    this.updatePixelRatio();
  }

  setSize(width: number, height: number): void {
    this.viewportWidth = Math.max(1, Math.floor(width));
    this.viewportHeight = Math.max(1, Math.floor(height));
    this.updatePixelRatio();
    this.instance.setSize(this.viewportWidth, this.viewportHeight, false);
  }

  render(scene: THREE.Scene, camera: THREE.Camera): void {
    if (this.disposed) {
      return;
    }
    this.instance.render(scene, camera);
  }

  getDrawStats(): RendererDrawStats {
    const { render, memory } = this.instance.info;
    return {
      drawCalls: render.calls,
      triangles: render.triangles,
      geometries: memory.geometries,
      textures: memory.textures,
    };
  }

  getHardwareInfo(): RendererHardwareInfo {
    const gl = this.instance.getContext();
    const isWebGL2 =
      typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
    let vendor = 'Unknown';
    let renderer = 'Unknown';

    const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
    if (debugInfo) {
      vendor = String(gl.getParameter(debugInfo.UNMASKED_VENDOR_WEBGL) ?? vendor);
      renderer = String(gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) ?? renderer);
    } else {
      vendor = String(gl.getParameter(gl.VENDOR) ?? vendor);
      renderer = String(gl.getParameter(gl.RENDERER) ?? renderer);
    }

    return {
      api: isWebGL2 ? 'WebGL 2.0' : 'WebGL 1.0',
      vendor,
      renderer,
      ...describeGraphicsDevice(renderer, this.fallback),
      powerPreference: this.powerPreference,
      pixelRatio: this.instance.getPixelRatio(),
      viewportWidth: this.viewportWidth,
      viewportHeight: this.viewportHeight,
    };
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;

    if (this.contextLostHandler) {
      this.canvas.removeEventListener('webglcontextlost', this.contextLostHandler);
      this.contextLostHandler = null;
    }
    if (this.contextRestoredHandler) {
      this.canvas.removeEventListener('webglcontextrestored', this.contextRestoredHandler);
      this.contextRestoredHandler = null;
    }

    this.gpuTimer.dispose();
    this.instance.dispose();
    if (this.canvas.parentElement === this.container) {
      this.container.removeChild(this.canvas);
    }
  }

  private updatePixelRatio(): void {
    const deviceDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    const clampedDpr = Math.min(deviceDpr, this.maxPixelRatio) * this.resolutionScale;
    this.instance.setPixelRatio(Math.max(0.5, clampedDpr));
  }
}
