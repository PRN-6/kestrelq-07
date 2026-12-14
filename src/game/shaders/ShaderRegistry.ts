import commonChunk from '@/game/shaders/chunks/common.glsl?raw';

export interface CompiledShaderSource {
  readonly vertexShader: string;
  readonly fragmentShader: string;
}

const INCLUDE_PATTERN = /^\s*#include\s+<([a-zA-Z0-9_/-]+)>\s*$/gm;

export class ShaderRegistry {
  private readonly chunks = new Map<string, string>();
  private readonly programs = new Map<string, CompiledShaderSource>();

  constructor() {
    this.registerChunk('common', commonChunk);
  }

  registerChunk(name: string, glslSource: string): void {
    this.chunks.set(name, glslSource);
  }

  registerProgram(
    name: string,
    vertexSource: string,
    fragmentSource: string,
  ): CompiledShaderSource {
    const compiled: CompiledShaderSource = {
      vertexShader: this.preprocess(vertexSource),
      fragmentShader: this.preprocess(fragmentSource),
    };
    this.programs.set(name, compiled);
    return compiled;
  }

  getProgram(name: string): CompiledShaderSource | undefined {
    return this.programs.get(name);
  }

  preprocess(source: string): string {
    return source.replace(INCLUDE_PATTERN, (_match, chunkName: string) => {
      const chunk = this.chunks.get(chunkName);
      if (chunk === undefined) {
        throw new Error(`Unknown GLSL shader chunk: "${chunkName}"`);
      }
      return chunk;
    });
  }

  clear(): void {
    this.programs.clear();
  }
}
