/**
 * Measures how long the graphics card spends on each frame, where the browser
 * allows it (EXT_disjoint_timer_query_webgl2). Results arrive a few frames
 * late, so `collect` returns the newest finished frame, or null.
 */
export class GpuTimer {
  private readonly gl: WebGL2RenderingContext | null = null;
  private readonly ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null = null;
  private readonly spare: WebGLQuery[] = [];
  private readonly pending: WebGLQuery[] = [];
  private active: WebGLQuery | null = null;

  constructor(context: WebGLRenderingContext | WebGL2RenderingContext) {
    if (
      typeof WebGL2RenderingContext === 'undefined' ||
      !(context instanceof WebGL2RenderingContext)
    )
      return;
    this.gl = context;
    this.ext = context.getExtension('EXT_disjoint_timer_query_webgl2') as GpuTimer['ext'];
  }

  get supported(): boolean {
    return !!this.ext;
  }

  begin(): void {
    const { gl, ext } = this;
    // A slow card can fall several frames behind; skip rather than queue up.
    if (!gl || !ext || this.active || this.pending.length > 5 || gl.isContextLost()) return;
    const query = this.spare.pop() ?? gl.createQuery();
    if (!query) return;
    gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
    this.active = query;
  }

  end(): void {
    const { gl, ext, active } = this;
    if (!gl || !ext || !active) return;
    gl.endQuery(ext.TIME_ELAPSED_EXT);
    this.pending.push(active);
    this.active = null;
  }

  /** Milliseconds of the newest frame that has finished on the GPU, if any. */
  collect(): number | null {
    const { gl, ext } = this;
    if (!gl || !ext || gl.isContextLost()) return null;
    // A disjoint event (clock change, power state) spoils every open result.
    const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT) as boolean;
    let newest: number | null = null;
    while (this.pending.length) {
      const query = this.pending[0]!;
      if (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) break;
      const ns = gl.getQueryParameter(query, gl.QUERY_RESULT) as number;
      this.pending.shift();
      this.spare.push(query);
      if (!disjoint) newest = ns / 1e6;
    }
    return newest;
  }

  /** Queries die with the context. */
  reset(): void {
    this.active = null;
    this.pending.length = 0;
    this.spare.length = 0;
  }

  dispose(): void {
    const { gl } = this;
    if (gl && !gl.isContextLost()) {
      if (this.active) gl.endQuery(this.ext!.TIME_ELAPSED_EXT);
      for (const query of [...this.pending, ...this.spare]) gl.deleteQuery(query);
      if (this.active) gl.deleteQuery(this.active);
    }
    this.reset();
  }
}
