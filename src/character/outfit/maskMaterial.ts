// Vertex-shader body masking (strategy B). One byte per cell in a tiny per-character texture; hidden cells move
// their vertices outside the clip volume, so whole triangles disappear (also from shadow maps via the depth patch).
// Cells are laid out in rows of MASK_WIDTH texels, so any cell count fits the texture size limits.
import {
  DataTexture, MeshDepthMaterial, MeshDistanceMaterial, RGBADepthPacking, RedFormat, UnsignedByteType, type Material,
} from 'three';
import { addShaderPatch, replaceOnce } from '../materials/shaderPatch.ts';

export interface BodyMask {
  texture: DataTexture;
  setHidden(cells: Iterable<number>): void;
  dispose(): void;
}

export const MASK_WIDTH = 1024;

export function createBodyMask(cellCount: number): BodyMask {
  const width = Math.min(MASK_WIDTH, Math.max(1, cellCount));
  const height = Math.max(1, Math.ceil(cellCount / MASK_WIDTH));
  const data = new Uint8Array(width * height);
  const texture = new DataTexture(data, width, height, RedFormat, UnsignedByteType);
  texture.needsUpdate = true;
  return {
    texture,
    setHidden(cells) {
      data.fill(0);
      for (const cell of cells) if (cell > 0 && cell < data.length) data[cell] = 255; // cell 0 = border, never hidden
      texture.needsUpdate = true;
    },
    dispose: () => texture.dispose(),
  };
}

export function patchMaskedMaterial(material: Material, mask: BodyMask): void {
  addShaderPatch(material, 'ss-mask', (shader) => {
    shader.uniforms.ssMaskTex = { value: mask.texture };
    shader.vertexShader = `attribute float maskCell;\nuniform sampler2D ssMaskTex;\n${replaceOnce(
      shader.vertexShader,
      '#include <project_vertex>',
      `#include <project_vertex>
	int ssCell = int( maskCell + 0.5 );
	if ( texelFetch( ssMaskTex, ivec2( ssCell % ${MASK_WIDTH}, ssCell / ${MASK_WIDTH} ), 0 ).r > 0.5 ) {
		gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 ); // outside the clip volume: the whole triangle is culled
	}`,
      'body mask',
    )}`;
  }, { hidesCell: (cell) => ((mask.texture.image.data as Uint8Array | null)?.[cell] ?? 0) > 127 });
}

/** Depth material for shadow maps with the same masking, so hidden skin casts no shadow. */
export function maskedDepthMaterial(mask: BodyMask): MeshDepthMaterial {
  const material = new MeshDepthMaterial({ depthPacking: RGBADepthPacking });
  patchMaskedMaterial(material, mask);
  return material;
}

/** Distance material (point-light shadows, e.g. lamps) with the same masking. */
export function maskedDistanceMaterial(mask: BodyMask): MeshDistanceMaterial {
  const material = new MeshDistanceMaterial();
  patchMaskedMaterial(material, mask);
  return material;
}
