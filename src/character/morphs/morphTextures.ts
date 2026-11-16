// Packed morph textures in three.js (PERF11, SPEC §45.11). A build-time patch (tools/viteThreeMorphHook.ts) makes
// three's WebGLMorphtargets ask `globalThis.__ssMorphTextures` for the texture of a geometry instead of building its
// dense RGBA32F one; `installMorphPacking()` registers the builder and replaces `getMorph()` in the
// `morphtarget_pars_vertex` chunk with the block-sparse lookup of morphPack.ts, both or neither (the shader and the
// texture layout must agree, so without the patch, e.g. in tests, three's own path stays). The staged swaps pack a
// garment's targets ahead in small steps (`prepareMorphs`, morphState.ts), so its first draw only uploads. The
// Float32 copy is released after the upload (context loss rebuilds from the morph attributes, which CPU consumers
// keep). No React.
import { type BufferGeometry, DataArrayTexture, FloatType, NearestFilter, ShaderChunk } from 'three';
import { setMorphBytesSource } from '../../assets/gpuBytes.ts';
import type { PackedMorphs } from './morphPack.ts';
import { bytesOf, morphTextureBytes, morphTextureStats, packing, prepared, steps } from './morphState.ts';

export { morphPackingActive, morphTextureBytes, morphTextureStats, prepareMorphs } from './morphState.ts';

interface BuiltMorphs {
  texture: DataArrayTexture;
  width: number;
  height: number;
}

interface MorphHook {
  build(geometry: BufferGeometry, count: number, maxTextureSize: number): BuiltMorphs;
}

declare global {
  var __ssMorphTextures: MorphHook | undefined;
  var __ssMorphHookPatched: boolean | undefined;
}

const PACKED_GET_MORPH = /* glsl */ `
	// PERF11 (SPEC §45.11): block-sparse morph targets, see src/character/morphs/morphPack.ts.
	vec4 ssMorphTexel( const in int index ) {
		int plane = morphTargetsTextureSize.x * morphTargetsTextureSize.y;
		int layer = index / plane;
		int rest = index - layer * plane;
		int y = rest / morphTargetsTextureSize.x;
		return texelFetch( morphTargetsTexture, ivec3( rest - y * morphTargetsTextureSize.x, y, layer ), 0 );
	}

	vec4 getMorph( const in int vertexIndex, const in int morphTargetIndex, const in int offset ) {
		int blocks = int( ssMorphTexel( 0 ).x );
		int entry = ( morphTargetIndex * MORPHTARGETS_TEXTURE_STRIDE + offset ) * blocks + ( vertexIndex >> 5 );
		vec4 slot = ssMorphTexel( 1 + ( entry >> 2 ) );
		int lane = entry & 3;
		float start = lane == 0 ? slot.x : ( lane == 1 ? slot.y : ( lane == 2 ? slot.z : slot.w ) );
		if ( start < 0.0 ) return vec4( 0.0 );
		return ssMorphTexel( int( start ) + ( vertexIndex & 31 ) );
	}
`;

function patchChunk(): boolean {
  const chunk = ShaderChunk.morphtarget_pars_vertex;
  const start = chunk.indexOf('vec4 getMorph(');
  const end = start < 0 ? -1 : chunk.indexOf('\n\t}\n', start);
  if (start < 0 || end < 0) return false;
  ShaderChunk.morphtarget_pars_vertex = `${chunk.slice(0, start)}${PACKED_GET_MORPH.trim()}${chunk.slice(end + 3)}`;
  return true;
}

function textureFrom(geometry: BufferGeometry, packed: PackedMorphs): BuiltMorphs {
  const texture = new DataArrayTexture(packed.data, packed.width, packed.height, packed.depth);
  texture.type = FloatType;
  texture.minFilter = NearestFilter;
  texture.magFilter = NearestFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  const bytes = packed.width * packed.height * packed.depth * 16;
  // The GPU copy is the only one needed from here on (the shader never reads the CPU data).
  texture.onUpdate = () => {
    (texture.image as { data: Float32Array | null }).data = null;
  };
  morphTextureStats.textures++;
  morphTextureStats.bytes += bytes;
  morphTextureStats.denseBytes += packed.denseBytes;
  bytesOf.set(geometry, bytes);
  texture.addEventListener('dispose', () => {
    morphTextureStats.textures--;
    morphTextureStats.bytes -= bytes;
    morphTextureStats.denseBytes -= packed.denseBytes;
    if (bytesOf.get(geometry) === bytes) bytesOf.delete(geometry);
  });
  return { texture, width: packed.width, height: packed.height };
}

const hook: MorphHook = {
  build(geometry, count, maxTextureSize) {
    packing.maxTextureSize = maxTextureSize;
    const ready = prepared.get(geometry);
    prepared.delete(geometry);
    const vertices = geometry.getAttribute('position').count;
    if (ready && ready.count === count && ready.vertices === vertices && ready.packed.width <= maxTextureSize) {
      morphTextureStats.builtStaged++;
      return textureFrom(geometry, ready.packed);
    }
    morphTextureStats.builtSync++;
    const run = steps(geometry, count, maxTextureSize);
    for (;;) {
      const step = run.next();
      if (step.done) return textureFrom(geometry, step.value);
    }
  },
};

/**
 * Turns the packed layout on (call once, before anything compiles). Without the three.js patch it does nothing and
 * returns false: three keeps its dense layout and its own getMorph().
 */
export function installMorphPacking(): boolean {
  if (packing.installed) return true;
  if (globalThis.__ssMorphHookPatched !== true) return false;
  if (!patchChunk()) {
    console.warn('PERF11: morphtarget_pars_vertex changed shape; packed morph targets stay off');
    return false;
  }
  globalThis.__ssMorphTextures = hook;
  setMorphBytesSource(morphTextureBytes);
  packing.installed = true;
  return true;
}

// Importing this module is enough (the viewport, the thumbnail renderer and the mapping preview import it before
// they create a renderer), like stableShadows.ts.
installMorphPacking();
