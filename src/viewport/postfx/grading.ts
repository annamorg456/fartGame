// Camera grading (SPEC §34.4, LGT2): contrast, saturation and warm/cool after tone mapping (display-referred), before
// vignette and grain. Graded in a gamma-2.2 space (perceptual mid-gray at 0.5), then back to linear for the output
// conversion. `gradeColor` mirrors the shader for unit tests. Neutral values (all 0) leave the frame unchanged.
import { BlendFunction, Effect } from 'postprocessing';
import { Uniform, Vector3 } from 'three';
import type { CameraLookParams } from '../../cameras/model.ts';
import type { Rgb } from '../../rooms/lighting/kelvin.ts';

export interface GradingUniforms {
  /** Contrast factor around mid-gray (0.5–1.5). */
  contrast: number;
  /** Saturation factor (0 = gray, 1 = unchanged, 2 = double). */
  saturation: number;
  /** Channel gains of warm/cool (red up and blue down when warm). */
  tint: Rgb;
}

/** Maps the camera's −1…1 grading sliders to shader uniforms. */
export function gradingUniforms(look: Pick<CameraLookParams, 'contrast' | 'saturation' | 'warmth'>): GradingUniforms {
  const c = (v: number): number => Math.min(1, Math.max(-1, v));
  const w = c(look.warmth) * 0.12;
  return { contrast: 1 + c(look.contrast) * 0.5, saturation: 1 + c(look.saturation), tint: [1 + w, 1 + w * 0.15, 1 - w] };
}

export function isNeutralGrading(u: GradingUniforms): boolean {
  return u.contrast === 1 && u.saturation === 1 && u.tint[0] === 1 && u.tint[2] === 1;
}

const LUMA: Rgb = [0.2126, 0.7152, 0.0722];

/** CPU mirror of the shader (linear display color in, linear out). */
export function gradeColor(rgb: Rgb, u: GradingUniforms): Rgb {
  const g = rgb.map((v) => Math.max(0, v) ** (1 / 2.2)) as Rgb;
  const contrasted = g.map((v, i) => Math.max(0, ((v - 0.5) * u.contrast + 0.5) * u.tint[i]!)) as Rgb;
  const y = contrasted[0] * LUMA[0] + contrasted[1] * LUMA[1] + contrasted[2] * LUMA[2];
  return contrasted.map((v) => Math.max(0, y + (v - y) * u.saturation) ** 2.2) as Rgb;
}

const shader = /* glsl */ `
uniform float contrast;
uniform float saturation;
uniform vec3 tint;

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  vec3 g = pow(max(inputColor.rgb, vec3(0.0)), vec3(1.0 / 2.2));
  g = max(((g - 0.5) * contrast + 0.5) * tint, vec3(0.0));
  float y = dot(g, vec3(0.2126, 0.7152, 0.0722));
  g = max(vec3(y) + (g - vec3(y)) * saturation, vec3(0.0));
  outputColor = vec4(pow(g, vec3(2.2)), inputColor.a);
}
`;

export class GradingEffect extends Effect {
  constructor() {
    super('GradingEffect', shader, {
      blendFunction: BlendFunction.NORMAL,
      uniforms: new Map<string, Uniform>([
        ['contrast', new Uniform(1)],
        ['saturation', new Uniform(1)],
        ['tint', new Uniform(new Vector3(1, 1, 1))],
      ]),
    });
  }

  set(u: GradingUniforms): void {
    this.uniforms.get('contrast')!.value = u.contrast;
    this.uniforms.get('saturation')!.value = u.saturation;
    (this.uniforms.get('tint')!.value as Vector3).set(u.tint[0], u.tint[1], u.tint[2]);
  }
}

/**
 * ANIME3 (SPEC §46.3): the Anime style's grading: its own saturation and contrast factors, times the camera look's
 * grading when "Use camera look" is on (`camera` null = off: the anime colour only).
 */
export function animeGrading(color: { saturation: number; contrast: number }, camera: GradingUniforms | null): GradingUniforms {
  const f = (v: number, lo: number, hi: number): number => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : 1);
  const saturation = f(color.saturation, 0, 2);
  const contrast = f(color.contrast, 0.5, 1.5);
  if (!camera) return { contrast, saturation, tint: [1, 1, 1] };
  return { contrast: contrast * camera.contrast, saturation: saturation * camera.saturation, tint: camera.tint };
}
