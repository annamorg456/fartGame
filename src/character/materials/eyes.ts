// QR5 (SPEC §43.5): eyes and mouth up close. The eyeball gets a glossy cornea, a soft catchlight (a key light reflected
// in the cornea, bounded), a wet line along the lids (the tear meniscus catching the ambient light) and occlusion under
// the lids and in the socket. The lids are not geometry the eye shader knows, so the face driver passes their lines
// per side (heights in eye radii in the head's rest frame, from the blink, wide, squint and look units); the vertex
// patch gives each fragment its position on the eyeball in that frame (after the QR4 gaze rotation). Teeth and tongue
// are shaded by how open the mouth is (a dark mouth interior: never brighter than the face). Shading only; nothing
// here touches the document. three.js only, no React.
import { Color, Matrix3, type MeshStandardMaterial, Vector3, Vector4 } from 'three';
import { addShaderPatch, replaceOnce } from './shaderPatch.ts';
import { IRIS_CENTERS, IRIS_RADIUS } from './tint.ts';

export interface EyeDetailUniforms {
  ssEdCL: { value: Vector3 };
  ssEdCR: { value: Vector3 };
  ssEdAxis: { value: Vector3 };
  ssEdSplit: { value: number };
  /** Geometry space → the head's rest frame (X the character's left, Y up, Z forward). */
  ssEdToBind: { value: Matrix3 };
  ssEdRadius: { value: number };
  /** Lid lines in eye radii: (upper L, lower L, upper R, lower R). */
  ssEdLids: { value: Vector4 };
  /** Catchlight strength (linear radiance, bounded) and its direction in view space. */
  ssEdCatch: { value: number };
  ssEdCatchDir: { value: Vector3 };
}

export function createEyeUniforms(): EyeDetailUniforms {
  return {
    ssEdCL: { value: new Vector3() }, ssEdCR: { value: new Vector3() }, ssEdAxis: { value: new Vector3(1, 0, 0) },
    ssEdSplit: { value: 0 }, ssEdToBind: { value: new Matrix3() }, ssEdRadius: { value: 0.012 },
    ssEdLids: { value: new Vector4(0.42, -0.48, 0.42, -0.48) },
    ssEdCatch: { value: 0.55 }, ssEdCatchDir: { value: new Vector3(-0.32, 0.42, 1).normalize() },
  };
}

/** What the lids do on one side (each 0–1; `down`: −1 looking up … 1 looking down). */
export interface LidPose {
  closure: number;
  wide: number;
  squint: number;
  down: number;
}

/** Lid line heights (eye radii) for a lid pose: open about +0.42 / −0.48, meeting at −0.25 when closed. Pure. */
export function lidLines(p: LidPose): { up: number; low: number } {
  const c = Math.min(1, Math.max(0, p.closure));
  const up0 = 0.42 + 0.22 * p.wide - 0.15 * p.squint - 0.3 * Math.max(0, p.down) + 0.2 * Math.max(0, -p.down);
  const low0 = -0.48 + 0.22 * p.squint - 0.12 * Math.max(0, p.down) + 0.06 * Math.max(0, -p.down);
  const shut = -0.25;
  return { up: up0 + (shut - up0) * c, low: low0 + (shut - low0) * c * c * 0.6 };
}

export function setLidUniforms(u: EyeDetailUniforms, l: LidPose, r: LidPose): void {
  const a = lidLines(l);
  const b = lidLines(r);
  u.ssEdLids.value.set(a.up, a.low, b.up, b.low);
}

const VERTEX_HEAD = 'uniform vec3 ssEdCL;\nuniform vec3 ssEdCR;\nuniform vec3 ssEdAxis;\nuniform float ssEdSplit;\nuniform mat3 ssEdToBind;\nuniform float ssEdRadius;\nvarying vec4 vSsEd;\n';
const FRAGMENT_HEAD = 'uniform vec4 ssEdLids;\nuniform float ssEdCatch;\nuniform vec3 ssEdCatchDir;\nvarying vec4 vSsEd;\n';

/** Patches the per-character eye material (QR4's gaze patch may sit on it too; this one reads the turned eye). */
export function patchEyeDetail(material: MeshStandardMaterial, uniforms: EyeDetailUniforms): void {
  material.roughness = Math.min(material.roughness, 0.12);
  material.metalness = 0;
  addShaderPatch(material, 'ss-eye-detail', (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = VERTEX_HEAD + replaceOnce(shader.vertexShader, '#include <morphtarget_vertex>', `{
		bool ssEdLeft = dot( position, ssEdAxis ) > ssEdSplit;
		vSsEd = vec4( ssEdToBind * ( transformed - ( ssEdLeft ? ssEdCL : ssEdCR ) ) / ssEdRadius, ssEdLeft ? 1.0 : 0.0 );
	}
	#include <morphtarget_vertex>`, 'eye detail vertex');
    shader.fragmentShader = FRAGMENT_HEAD + replaceOnce(shader.fragmentShader, '#include <aomap_fragment>', `#include <aomap_fragment>
	{
		float ssUp = mix( ssEdLids.z, ssEdLids.x, vSsEd.w );
		float ssLow = mix( ssEdLids.w, ssEdLids.y, vSsEd.w );
		float ssY = vSsEd.y;
		float ssFront = smoothstep( -0.2, 0.5, vSsEd.z );
		// Occlusion: the lids shade the eyeball below their lines (the upper lid more), the socket its sides.
		float ssAo = mix( 0.45, 1.0, smoothstep( 0.0, 0.3, ssUp - ssY ) ) * mix( 0.7, 1.0, smoothstep( 0.0, 0.16, ssY - ssLow ) );
		ssAo = mix( 0.6, ssAo, ssFront );
		reflectedLight.directDiffuse *= ssAo;
		reflectedLight.indirectDiffuse *= ssAo;
		reflectedLight.directSpecular *= mix( 0.5, 1.0, ssAo );
		reflectedLight.indirectSpecular *= mix( 0.35, 1.0, ssAo );
		// Wet line: the tear meniscus along the lower lid (and faintly the upper) catches the ambient light.
		float ssWet = 1.0 - smoothstep( 0.0, 0.05, abs( ssY - ssLow - 0.035 ) );
		ssWet += 0.4 * ( 1.0 - smoothstep( 0.0, 0.04, abs( ssUp - ssY - 0.03 ) ) );
		vec3 ssAmbient = min( reflectedLight.indirectDiffuse / max( diffuseColor.rgb, vec3( 0.2 ) ), vec3( 4.0 ) );
		reflectedLight.indirectSpecular += ssFront * ssWet * ( 0.25 * ssAmbient + 0.01 );
		// Catchlight: a soft key reflected in the cornea (over the iris, fainter on the white).
		float ssCornea = 1.0;
#ifdef USE_MAP
		float ssIrisDist = min( distance( vMapUv, ${IRIS_CENTERS[0]} ), distance( vMapUv, ${IRIS_CENTERS[1]} ) );
		ssCornea = mix( 0.35, 1.0, 1.0 - smoothstep( ${(IRIS_RADIUS * 1.05).toFixed(3)}, ${(IRIS_RADIUS * 1.5).toFixed(3)}, ssIrisDist ) );
#endif
		vec3 ssR = reflect( -normalize( vViewPosition ), normal );
		float ssCatch = smoothstep( 0.978, 0.994, dot( ssR, ssEdCatchDir ) ) * ssFront * ssCornea * smoothstep( 0.0, 0.08, ssUp - ssY );
		reflectedLight.directSpecular += vec3( ssEdCatch * ssCatch );
	}`, 'eye detail fragment');
  });
}

export interface MouthUniforms {
  /** Light reaching the teeth and tongue (0.28 closed → 0.65 wide open). */
  ssMouthLight: { value: number };
}

export function createMouthUniforms(): MouthUniforms {
  return { ssMouthLight: { value: 0.28 } };
}

/** Mouth light for a jaw opening (0–1). Pure. */
export function mouthLight(jaw: number): number {
  const x = Math.min(1, Math.max(0, jaw / 0.6));
  return 0.28 + 0.37 * x * x * (3 - 2 * x);
}

const plain = new Color();

/** Teeth and tongue: shaded by the mouth opening, a little darker albedo and duller highlights (no glowing teeth). */
export function patchMouthInterior(material: MeshStandardMaterial, uniforms: MouthUniforms, albedo: number): void {
  material.color.multiplyScalar(albedo);
  material.envMapIntensity = Math.min(material.envMapIntensity, 0.6);
  material.roughness = Math.max(material.roughness, 0.4);
  addShaderPatch(material, 'ss-mouth-interior', (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = `uniform float ssMouthLight;\n${replaceOnce(shader.fragmentShader, '#include <aomap_fragment>', `#include <aomap_fragment>
	reflectedLight.directDiffuse *= ssMouthLight;
	reflectedLight.indirectDiffuse *= ssMouthLight;
	reflectedLight.directSpecular *= ssMouthLight * 0.6;
	reflectedLight.indirectSpecular *= ssMouthLight * 0.5;`, 'mouth interior')}`;
  }, { color: () => plain.setScalar(uniforms.ssMouthLight.value) });
}
