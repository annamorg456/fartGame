// Camera-track transitions in the viewport (SPEC §26.1, C3). The camera rig resolves the shot at the playhead and
// writes `transitionFx`: a crossfade names the other camera and its weight (the TransitionFx component renders that
// camera into a target and `CrossfadeEffect` blends it in: double cost during the transition), a whip sets the
// directional blur of `DirectionalBlurEffect` (the "with blur" of the two fast pans; R1's motion blur replaces it in
// High). Both effects sit before tone mapping, so they blend HDR colour. R1: in Draft/Standard video renders the
// same blur also streaks any fast camera turn (whip pans), along the turn.
import { BlendFunction, Effect, EffectAttribute } from 'postprocessing';
import { type Texture, Uniform, Vector2 } from 'three';

/** Per-frame transition state (written by the camera rig, read by the post effects). */
export const transitionFx: { otherCameraId: string | null; mix: number; blur: number } = {
  otherCameraId: null,
  mix: 0,
  blur: 0,
};

export function clearTransitionFx(): void {
  transitionFx.otherCameraId = null;
  transitionFx.mix = 0;
  transitionFx.blur = 0;
}

const crossfadeShader = /* glsl */ `
uniform sampler2D otherBuffer;
uniform float mixAmount;

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  vec4 other = texture2D(otherBuffer, uv);
  outputColor = vec4(mix(inputColor.rgb, other.rgb, mixAmount), inputColor.a);
}
`;

/** Blends the frame with another camera's render (`otherBuffer`) by `mix`. */
export class CrossfadeEffect extends Effect {
  constructor() {
    super('CrossfadeEffect', crossfadeShader, {
      blendFunction: BlendFunction.NORMAL,
      uniforms: new Map<string, Uniform>([
        ['otherBuffer', new Uniform(null)],
        ['mixAmount', new Uniform(0)],
      ]),
    });
  }

  set other(texture: Texture | null) {
    this.uniforms.get('otherBuffer')!.value = texture;
  }

  set mix(value: number) {
    this.uniforms.get('mixAmount')!.value = value;
  }
}

const blurShader = /* glsl */ `
uniform float strength;
uniform vec2 direction;

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  if (strength <= 0.0001) {
    outputColor = inputColor;
    return;
  }
  vec4 sum = vec4(0.0);
  for (int i = 0; i < 16; i++) {
    float f = (float(i) / 15.0 - 0.5) * strength;
    sum += texture2D(inputBuffer, uv + direction * f);
  }
  outputColor = sum / 16.0;
}
`;

/** Blur along one screen direction (the whip's streak). `strength` is the streak length in UV units. */
export class DirectionalBlurEffect extends Effect {
  constructor() {
    super('DirectionalBlurEffect', blurShader, {
      blendFunction: BlendFunction.NORMAL,
      attributes: EffectAttribute.CONVOLUTION,
      uniforms: new Map<string, Uniform>([
        ['strength', new Uniform(0)],
        ['direction', new Uniform(new Vector2(1, 0))],
      ]),
    });
  }

  set strength(value: number) {
    this.uniforms.get('strength')!.value = value;
  }

  /** R1: the streak direction (unit, UV space); the whip transition streaks horizontally. */
  setDirection(x: number, y: number): void {
    (this.uniforms.get('direction')!.value as Vector2).set(x, y);
  }
}

/** Streak length (UV) at full whip blur. */
export const WHIP_BLUR_UV = 0.12;
