// Camera white balance (SPEC §34.4, LGT2): von Kries style per-channel gains from the camera's `whiteBalanceK`,
// applied to scene-linear HDR color before bloom and tone mapping. A camera balanced for K renders a white lit by a
// K blackbody as neutral: 3200 K cools a tungsten room, 9000 K warms a blue one. 6500 K = no change. The gains keep
// the luminance of gray, so white balance never changes exposure. Has its own EffectPass so bloom sees its output.
import { BlendFunction, Effect } from 'postprocessing';
import { Uniform, Vector3 } from 'three';
import { kelvinToLinear, type Rgb } from '../../rooms/lighting/kelvin.ts';
import { NEUTRAL_WHITE_BALANCE_K } from '../../cameras/model.ts';

/** Rec. 709 luminance weights (linear). */
const LUMA: Rgb = [0.2126, 0.7152, 0.0722];

/** Per-channel gains (linear) for a camera white balance of `kelvin`; [1, 1, 1] at the neutral 6500 K. */
export function whiteBalanceGains(kelvin: number): Rgb {
  const neutral = kelvinToLinear(NEUTRAL_WHITE_BALANCE_K);
  const light = kelvinToLinear(kelvin);
  const g: Rgb = [neutral[0] / Math.max(light[0], 1e-4), neutral[1] / Math.max(light[1], 1e-4), neutral[2] / Math.max(light[2], 1e-4)];
  const y = g[0] * LUMA[0] + g[1] * LUMA[1] + g[2] * LUMA[2];
  return [g[0] / y, g[1] / y, g[2] / y];
}

const shader = /* glsl */ `
uniform vec3 gains;

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  outputColor = vec4(inputColor.rgb * gains, inputColor.a);
}
`;

export class WhiteBalanceEffect extends Effect {
  private kelvin = NEUTRAL_WHITE_BALANCE_K;

  constructor() {
    super('WhiteBalanceEffect', shader, {
      blendFunction: BlendFunction.NORMAL,
      uniforms: new Map<string, Uniform>([['gains', new Uniform(new Vector3(1, 1, 1))]]),
    });
  }

  /** Sets the white balance (recomputes the gains only when it changes). */
  setKelvin(kelvin: number): void {
    if (Math.abs(kelvin - this.kelvin) < 0.5) return;
    this.kelvin = kelvin;
    const g = whiteBalanceGains(kelvin);
    (this.uniforms.get('gains')!.value as Vector3).set(g[0], g[1], g[2]);
  }
}
