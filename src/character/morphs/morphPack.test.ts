import { describe, expect, it } from 'vitest';
import { denseMorphBytes, MORPH_BLOCK, packMorphs, readPacked } from './morphPack.ts';
import { patchThreeMorphs } from '../../../tools/viteThreeMorphHook.ts';

/** Seeded data: target t moves only vertices in its own window; kind 1 (normals) is all zero for odd targets. */
function fixture(n: number, targets: number, stride: number): Float32Array[][] {
  let seed = 7;
  const rand = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  return Array.from({ length: targets }, (_, t) => Array.from({ length: stride }, (_, kind) => {
    const out = new Float32Array(n * 4);
    if (kind === 1 && t % 2 === 1) return out;
    const from = (t * 97) % n;
    for (let v = from; v < Math.min(n, from + 150); v++) {
      for (let c = 0; c < 3; c++) out[v * 4 + c] = Math.fround(rand() * 0.05);
    }
    return out;
  }));
}

describe('packed morph targets (PERF11)', () => {
  const n = 1000;
  const targets = 9;
  const stride = 2;
  const data = fixture(n, targets, stride);
  const packed = packMorphs({
    vertexCount: n, stride, targets, maxTextureSize: 16384,
    channel: (t, kind) => (v, out, o) => out.set(data[t]![kind]!.subarray(v * 4, v * 4 + 4), o),
  });

  it('reads back exactly what the dense layout holds, zeros included', () => {
    for (let t = 0; t < targets; t++) {
      for (let kind = 0; kind < stride; kind++) {
        for (let v = 0; v < n; v++) {
          const want = Array.from(data[t]![kind]!.subarray(v * 4, v * 4 + 4));
          expect(readPacked(packed, stride, v, t, kind)).toEqual(want);
        }
      }
    }
  });

  it('stores only the blocks that move and is much smaller than three\'s layout', () => {
    const blocks = Math.ceil(n / MORPH_BLOCK);
    expect(packed.blocks).toBe(blocks);
    expect(packed.stored).toBeLessThan(targets * stride * blocks * 0.25);
    expect(packed.width * packed.height * packed.depth * 16).toBeLessThan(denseMorphBytes(n, stride, targets, 16384) / 2);
  });

  it('wraps rows and layers at small texture limits', () => {
    const small = packMorphs({
      vertexCount: n, stride, targets, maxTextureSize: 16,
      channel: (t, kind) => (v, out, o) => out.set(data[t]![kind]!.subarray(v * 4, v * 4 + 4), o),
    });
    expect(small.width).toBe(16);
    expect(small.height).toBe(16);
    expect(small.depth).toBeGreaterThan(1);
    expect(small.width * small.height * small.depth).toBeGreaterThanOrEqual(small.texels);
    expect(readPacked(small, stride, 120, 1, 0)).toEqual(readPacked(packed, stride, 120, 1, 0));
  });

  it('patches three\'s WebGLMorphtargets once, or not at all', () => {
    const code = 'x\nfunction WebGLMorphtargets( gl, capabilities, textures ) {\n\t\tlet entry = morphTextures.get( geometry );\n';
    const patched = patchThreeMorphs(code);
    expect(patched).toContain('globalThis.__ssMorphHookPatched = true;');
    expect(patched).toContain('ssHook.build( geometry, morphTargetsCount, capabilities.maxTextureSize )');
    expect(patchThreeMorphs('nothing here')).toBeNull();
  });
});
