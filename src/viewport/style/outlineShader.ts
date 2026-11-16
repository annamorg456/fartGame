// The ink outline (ANIME4, SPEC §46.5): the `ss-outline` patch of an outline variant, drawn by a hull mesh (hulls.ts)
// with back faces only. After three's projection each vertex moves in clip space along its projected outline normal:
//   gl_Position.xy += dir_px / |dir_px| · thickness · 2 / 1080 · (1 / aspect, 1) · w · distance factor
// (dir_px = the clip-space normal in pixel proportions), which is `px · 2 / resolution` with px = thickness × the
// output height ÷ 1080: the line has the same proportion at every output size (style/outline.ts mirrors it). The
// aspect comes from the projection matrix, so no resolution uniform is needed. "Scale with distance" multiplies by
// clamp(reference ÷ view depth, 0.5, 1.5). The normal is `ssOutlineNormal` (outline normals averaged over coincident
// positions, style/outlineNormals.ts) at level 0 and the stencil pass's normal at the SMOOTH1 levels (the subdivision
// read, kept with the vertex patches, writes objectNormal after it); the cull patches run after the extrusion, so
// hidden skin stays hidden. The fragment draws the flat ink colour or, with coloured lines, albedo × 0.35, with the
// source's alpha test; three's light loop is left out (the line is unlit).
import { Color, Vector2, Vector4 } from 'three';
import { replaceOnce, type ShaderPatch } from '../../character/materials/shaderPatch.ts';
import { COLORED_LINE_FACTOR } from '../../style/outline.ts';

/** Shared by every outline variant: x = 2/1080 (NDC per px at 1080p), y = the distance reference (0 = constant). */
export const outlineUniforms = {
  ssOutlineView: { value: new Vector2(2 / 1080, 0) },
};

/** Writes the project's "Scale with distance" setting (reference distance, or 0 when off). */
export function setOutlineView(scaleWithDistance: boolean, refDistance: number): void {
  outlineUniforms.ssOutlineView.value.y = scaleWithDistance ? Math.max(0.01, refDistance) : 0;
}

/** One hull material's own values: thickness (px at 1080p) and coloured lines (1) or flat ink (0); the ink colour. */
export interface OutlineMaterialUniforms {
  ssOutlineMat: { value: Vector4 };
  ssOutlineInk: { value: Color };
}

export function createOutlineMaterialUniforms(): OutlineMaterialUniforms {
  return { ssOutlineMat: { value: new Vector4(2, 0, 0, 0) }, ssOutlineInk: { value: new Color(0, 0, 0) } };
}

/** The define that makes the vertex read `ssOutlineNormal` (set when the geometry has the attribute). */
export const OUTLINE_ATTRIBUTE_DEFINE = 'SS_OUTLINE_ATTR';

const VERTEX_PARS = /* glsl */ `
uniform vec2 ssOutlineView;
uniform vec4 ssOutlineMat;
#ifdef ${OUTLINE_ATTRIBUTE_DEFINE}
attribute vec3 ssOutlineNormal;
#endif
`;

const VERTEX_NORMAL = /* glsl */ `#include <beginnormal_vertex>
#ifdef ${OUTLINE_ATTRIBUTE_DEFINE}
	objectNormal = ssOutlineNormal;
#endif`;

const VERTEX_EXTRUDE = /* glsl */ `#include <project_vertex>
	{
		vec3 ssOn = transformedNormal;
		#ifdef FLIP_SIDED
			ssOn = - ssOn;
		#endif
		vec4 ssOc = projectionMatrix * vec4( ssOn, 0.0 );
		float ssAspect = projectionMatrix[ 1 ][ 1 ] / projectionMatrix[ 0 ][ 0 ];
		vec2 ssDir = vec2( ssOc.x * ssAspect, ssOc.y );
		float ssLen = length( ssDir );
		if ( ssLen > 1e-6 ) {
			float ssDepth = - mvPosition.z;
			float ssF = ( ! isOrthographic && ssOutlineView.y > 0.0 && ssDepth > 1e-4 ) ? clamp( ssOutlineView.y / ssDepth, 0.5, 1.5 ) : 1.0;
			vec2 ssOff = ( ssDir / ssLen ) * ( ssOutlineMat.x * ssOutlineView.x * ssF );
			ssOff.x /= ssAspect;
			gl_Position.xy += ssOff * gl_Position.w;
		}
	}`;

const FRAGMENT_PARS = /* glsl */ `
uniform vec4 ssOutlineMat;
uniform vec3 ssOutlineInk;
`;

/** The head of three's light loop (what later chunks read), without any light. */
const NO_LIGHTS = /* glsl */ `
vec3 geometryPosition = - vViewPosition;
vec3 geometryNormal = normal;
vec3 geometryViewDir = ( isOrthographic ) ? vec3( 0, 0, 1 ) : normalize( vViewPosition );
vec3 geometryClearcoatNormal = vec3( 0.0 );
// ANIME4 outline: unlit`;

const INK = /* glsl */ `outgoingLight = mix( ssOutlineInk, diffuseColor.rgb * ${COLORED_LINE_FACTOR.toFixed(3)}, ssOutlineMat.y );
#include <opaque_fragment>`;

/** Pure: the outline vertex shader made from a (patched) three.js vertex shader. */
export function outlineVertex(vertexShader: string): string {
  let vs = replaceOnce(vertexShader, 'void main() {', `${VERTEX_PARS}\nvoid main() {`, 'outline uniforms');
  vs = replaceOnce(vs, '#include <beginnormal_vertex>', VERTEX_NORMAL, 'outline normal');
  return replaceOnce(vs, '#include <project_vertex>', VERTEX_EXTRUDE, 'outline extrusion');
}

/** Pure: the outline fragment shader (unlit ink) made from a (patched) three.js fragment shader. */
export function outlineFragment(fragmentShader: string): string {
  let fs = replaceOnce(fragmentShader, 'void main() {', `${FRAGMENT_PARS}\nvoid main() {`, 'outline fragment uniforms');
  fs = replaceOnce(fs, '#include <lights_fragment_begin>', NO_LIGHTS, 'outline no lights');
  fs = fs.replace('#include <lights_fragment_maps>', '').replace('#include <lights_fragment_end>', '');
  return replaceOnce(fs, '#include <opaque_fragment>', INK, 'outline ink');
}

/**
 * The `ss-outline` patch of one hull material (the text depends only on the source's shader and defines, so hulls of
 * the same source class and patch keys share a program; each binds its own values).
 */
export function outlinePatchFor(own: OutlineMaterialUniforms): ShaderPatch {
  return (shader) => {
    Object.assign(shader.uniforms, outlineUniforms, own);
    shader.vertexShader = outlineVertex(shader.vertexShader);
    shader.fragmentShader = outlineFragment(shader.fragmentShader);
  };
}
