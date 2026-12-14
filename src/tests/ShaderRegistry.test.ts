import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ShaderRegistry } from '@/game/shaders/ShaderRegistry';

describe('ShaderRegistry', () => {
  it('expands #include <common> chunks into registered GLSL shaders', () => {
    const registry = new ShaderRegistry();
    const compiled = registry.registerProgram(
      'test_shader',
      'void main() { gl_Position = vec4(0.0); }',
      '#include <common>\nvoid main() { float v = saturateFloat(1.5); gl_FragColor = vec4(v); }',
    );

    expect(compiled.fragmentShader).toContain('float saturateFloat(float v)');
    expect(compiled.fragmentShader).not.toContain('#include <common>');
  });

  it('throws on missing shader chunks', () => {
    const registry = new ShaderRegistry();
    expect(() => registry.preprocess('#include <nonexistent_chunk>')).toThrow(
      /Unknown GLSL shader chunk/i,
    );
  });

  it('guards procedural normal perturbations against zero-length NaN normalization', () => {
    const scenerySrc = readFileSync('src/game/world/environments/Scenery.ts', 'utf8');
    expect(scenerySrc).not.toContain('normalize(vec3(hx-h0');
    expect(scenerySrc).toContain('length(sumN)>0.0001?normalize(sumN):normal');
  });
});
