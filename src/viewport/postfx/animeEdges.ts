// The anime edge pass (ANIME5, SPEC §46.5): ink lines from the depth buffer, the second outline method. Mounted in the
// post stack only while the resolved style draws edges (Standard keeps its stack exactly as before), after tone mapping,
// grading and the camera look, before SMAA. The effect is flagged as a convolution so the composer does not merge SMAA
// into its pass: SMAA then anti-aliases the finished lines.
// Per frame (`update`, before the effect pass draws):
// 1. Room scope: a full-screen quad with a stencil test draws the room mask (1 where the room bit STENCIL_ROOM is set:
//    the room shell's and room-owned props' anime variants write it, scopeStencil.ts) into the colour of the composer's
//    stable depth target, the framebuffer that holds this frame's depth and stencil copy (postprocessing blits both
//    after the scene render; the target's colour is otherwise unused).
// 2. Detection: the kernel of src/style/edges.ts (its pure mirror) over the stable depth at the profile's
//    `animeEdgeScale` into a small R8 target: steps (near side) and creases from the depth curvature, 4 directions
//    ('depth') or 8 ('buffer', renders), at the thickness in px at 1080p scaled to the buffer height (whole texels;
//    lines thinner than a pixel fade).
// 3. Composite (the merged effect shader): the line colour (ink, or the surface colour × 0.35 for coloured lines) mixed
//    in by the line strength, faded out while a crossfade blends in the other camera.
// Particles draw no depth, backdrops sit behind the window glass (never room) and the background is never the near side
// of a step, so none of them get lines. No React.
import { BlendFunction, Effect, EffectAttribute } from 'postprocessing';
import {
  BufferGeometry, type Camera, Color, EqualStencilFunc, Float32BufferAttribute, LinearFilter, Mesh, OrthographicCamera,
  type PerspectiveCamera, RedFormat, ShaderMaterial, type Texture, Uniform, UnsignedByteType, Vector2, type WebGLRenderer, WebGLRenderTarget,
} from 'three';
import { STENCIL_ROOM } from '../../rooms/roomRuntime.ts';
import { COLORED_LINE_FACTOR } from '../../style/outline.ts';
import {
  EDGE_CREASE_TAN_MAX, type EdgeScope, edgeOpacity, edgeRadius, edgeTargetSize, edgeThresholds, pixelAngle,
} from '../../style/edges.ts';
import { offlineFrame } from '../offline/renderState.ts';

/** A threshold the shader treats as "never" (smoothstep's edges stay finite, §34.7). */
const NEVER = 1e9;

/**
 * What the edge pass draws this frame (set by setFrame before the composer renders: render probes, perf HUD); null
 * fields = no edge work. `masked`: the last detection had the room mask.
 */
export const animeEdgeState = { scale: null as number | null, normals: null as 'depth' | 'buffer' | null, scope: 'off' as EdgeScope, masked: false };

const VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const MASK_FRAGMENT = /* glsl */ `
void main() {
  gl_FragColor = vec4(1.0);
}
`;

// Mirror: src/style/edges.ts pairEdge / edgeStrength (keep both in step).
const EDGE_FRAGMENT = /* glsl */ `
#include <packing>
uniform highp sampler2D depthMap;
uniform sampler2D roomMask;
uniform float useMask;
uniform vec2 texel;
uniform float radius;
uniform float angle;
uniform float cameraNear;
uniform float cameraFar;
uniform float ortho;
uniform vec2 thresholds;
uniform float fine;
varying vec2 vUv;

float linearZ(const in vec2 uv) {
  float d = texture2D(depthMap, uv).x;
  float viewZ = ortho > 0.5 ? orthographicDepthToViewZ(d, cameraNear, cameraFar) : perspectiveDepthToViewZ(d, cameraNear, cameraFar);
  return max(-viewZ, 1e-6);
}

float pairEdge(const in float zc, const in vec2 dir) {
  vec2 o = dir * radius * texel;
  float wc = 1.0 / zc;
  float wa = 1.0 / linearZ(vUv + o);
  float wb = 1.0 / linearZ(vUv - o);
  float res = (wa + wb - 2.0 * wc) / wc;
  float stepLine = smoothstep(thresholds.x, thresholds.x * 1.5, -res);
  float jump = max(abs(wc - wa), abs(wc - wb)) / wc;
  float kappa = jump < min(thresholds.x * 0.5, radius * angle * ${EDGE_CREASE_TAN_MAX.toFixed(1)}) ? abs(res) / max(radius * angle, 1e-9) : 0.0;
  float crease = smoothstep(thresholds.y, thresholds.y * 1.5, kappa);
  return max(stepLine, crease);
}

void main() {
  if (useMask > 0.5 && texture2D(roomMask, vUv).r < 0.5) {
    gl_FragColor = vec4(0.0);
    return;
  }
  float d = texture2D(depthMap, vUv).x;
  if (d >= 1.0) {
    gl_FragColor = vec4(0.0);
    return;
  }
  float zc = linearZ(vUv);
  float e = max(max(pairEdge(zc, vec2(1.0, 0.0)), pairEdge(zc, vec2(0.70710678, 0.70710678))),
    max(pairEdge(zc, vec2(0.0, 1.0)), pairEdge(zc, vec2(-0.70710678, 0.70710678))));
  if (fine > 0.5) {
    e = max(e, max(max(pairEdge(zc, vec2(0.92387953, 0.38268343)), pairEdge(zc, vec2(0.38268343, 0.92387953))),
      max(pairEdge(zc, vec2(-0.38268343, 0.92387953)), pairEdge(zc, vec2(-0.92387953, 0.38268343)))));
  }
  gl_FragColor = vec4(e, 0.0, 0.0, 1.0);
}
`;

const COMPOSITE = /* glsl */ `
uniform sampler2D edgeMap;
uniform vec3 ink;
uniform float colored;
uniform float strength;
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  float e = texture2D(edgeMap, uv).r * strength;
  vec3 line = mix(ink, inputColor.rgb * ${COLORED_LINE_FACTOR.toFixed(4)}, colored);
  outputColor = vec4(mix(inputColor.rgb, line, e), inputColor.a);
}
`;

/** One full-screen triangle (shared by the mask and the detection draws). */
function fullscreenTriangle(): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  return geometry;
}

/** The composer's stable depth target (postprocessing 6.39: depth and stencil are blitted there after the scene). */
interface StableDepthHolder {
  depthRenderTarget?: WebGLRenderTarget | null;
}

/** What the post setup hands the pass each frame. */
export interface EdgeFrame {
  /** The camera the composer renders with. */
  camera: Camera;
  /** Where lines draw ('off': no edge work at all). */
  scope: EdgeScope;
  /** Line thickness in px at 1080p. */
  thicknessPx: number;
  /** Sensitivities (0–4). */
  depth: number;
  normal: number;
  /** Ink (hex) and coloured lines. */
  ink: string;
  colored: boolean;
  /** Profile: detection resolution scale and crease source. */
  scale: number;
  normals: 'depth' | 'buffer';
  /** Line opacity (1; a crossfade fades the outgoing view's lines). */
  strength: number;
}

export class AnimeEdgeEffect extends Effect {
  private depthTexture: Texture | null = null;
  private readonly bufferSize = new Vector2(1, 1);
  private readonly edgeTarget = new WebGLRenderTarget(1, 1, {
    type: UnsignedByteType, format: RedFormat, depthBuffer: false, stencilBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter,
  });
  private readonly quadCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly geometry = fullscreenTriangle();
  private readonly maskMaterial = new ShaderMaterial({
    name: 'AnimeEdgeMask', vertexShader: VERTEX, fragmentShader: MASK_FRAGMENT, depthTest: false, depthWrite: false,
    stencilWrite: true, stencilFunc: EqualStencilFunc, stencilRef: STENCIL_ROOM, stencilFuncMask: STENCIL_ROOM, stencilWriteMask: 0,
  });
  private readonly edgeMaterial = new ShaderMaterial({
    name: 'AnimeEdgeDetect', vertexShader: VERTEX, fragmentShader: EDGE_FRAGMENT, depthTest: false, depthWrite: false,
    uniforms: {
      depthMap: new Uniform<Texture | null>(null), roomMask: new Uniform<Texture | null>(null), useMask: new Uniform(0),
      texel: new Uniform(new Vector2(1, 1)), radius: new Uniform(1), angle: new Uniform(0.001), cameraNear: new Uniform(0.1),
      cameraFar: new Uniform(100), ortho: new Uniform(0), thresholds: new Uniform(new Vector2(NEVER, NEVER)), fine: new Uniform(0),
    },
  });
  private readonly maskQuad = new Mesh(this.geometry, this.maskMaterial);
  private readonly edgeQuad = new Mesh(this.geometry, this.edgeMaterial);
  private readonly clearColor = new Color();
  private frame: EdgeFrame | null = null;
  private targetScale = 1;

  constructor() {
    super('AnimeEdgeEffect', COMPOSITE, {
      // DEPTH: the composer keeps a depth texture for this pass. CONVOLUTION: SMAA is not merged into this pass.
      attributes: EffectAttribute.DEPTH | EffectAttribute.CONVOLUTION,
      blendFunction: BlendFunction.NORMAL,
      uniforms: new Map<string, Uniform>([
        ['edgeMap', new Uniform<Texture | null>(null)],
        ['ink', new Uniform(new Color(0, 0, 0))],
        ['colored', new Uniform(1)],
        ['strength', new Uniform(0)],
      ]),
    });
    this.uniforms.get('edgeMap')!.value = this.edgeTarget.texture;
    this.edgeTarget.texture.name = 'AnimeEdges.lines';
    this.maskQuad.frustumCulled = false;
    this.edgeQuad.frustumCulled = false;
  }

  override setDepthTexture(depthTexture: Texture): void {
    this.depthTexture = depthTexture;
  }

  override setSize(width: number, height: number): void {
    this.bufferSize.set(Math.max(1, width), Math.max(1, height));
    this.resizeTarget();
  }

  /** The post setup's per-frame inputs (before the composer renders). */
  setFrame(frame: EdgeFrame): void {
    this.frame = frame;
    const opacity = Math.min(1, Math.max(0, frame.strength)) * edgeOpacity(frame.thicknessPx, this.bufferSize.y);
    const on = frame.scope !== 'off' && opacity > 0;
    this.uniforms.get('strength')!.value = on ? opacity : 0;
    (this.uniforms.get('ink')!.value as Color).set(frame.ink);
    this.uniforms.get('colored')!.value = frame.colored ? 1 : 0;
    const scale = Number.isFinite(frame.scale) && frame.scale > 0 ? Math.min(1, frame.scale) : 1;
    if (scale !== this.targetScale) {
      this.targetScale = scale;
      this.resizeTarget();
    }
    animeEdgeState.scope = on ? frame.scope : 'off';
    animeEdgeState.scale = on ? scale : null;
    animeEdgeState.normals = on ? frame.normals : null;
  }

  private resizeTarget(): void {
    const [w, h] = edgeTargetSize(this.bufferSize.x, this.bufferSize.y, this.targetScale);
    if (this.edgeTarget.width !== w || this.edgeTarget.height !== h) this.edgeTarget.setSize(w, h);
  }

  /** The stable depth target when it holds this pass's depth texture (null: no mask possible). */
  private stableTarget(): WebGLRenderTarget | null {
    const target = (offlineFrame.composer as unknown as StableDepthHolder | null)?.depthRenderTarget ?? null;
    return target && this.depthTexture && target.depthTexture === this.depthTexture ? target : null;
  }

  override update(renderer: WebGLRenderer): void {
    const frame = this.frame;
    const strength = this.uniforms.get('strength')!.value as number;
    if (!frame || strength <= 0 || !this.depthTexture) {
      this.uniforms.get('strength')!.value = 0;
      animeEdgeState.masked = false;
      return;
    }
    const previous = renderer.getRenderTarget();
    const u = this.edgeMaterial.uniforms;
    let masked = false;
    if (frame.scope === 'room') {
      const stable = this.stableTarget();
      if (stable) {
        this.clearTo(renderer, stable);
        renderer.render(this.maskQuad, this.quadCamera);
        u.roomMask!.value = stable.texture;
        masked = true;
      }
    }
    // Room scope without a mask (no stable target yet) draws nothing rather than lines on characters.
    u.useMask!.value = frame.scope === 'room' ? 1 : 0;
    if (frame.scope === 'room' && !masked) u.roomMask!.value = null;
    u.depthMap!.value = this.depthTexture;
    (u.texel!.value as Vector2).set(1 / this.bufferSize.x, 1 / this.bufferSize.y);
    const radius = edgeRadius(frame.thicknessPx, this.bufferSize.y);
    u.radius!.value = radius;
    const camera = frame.camera as PerspectiveCamera & { isOrthographicCamera?: boolean; near: number; far: number };
    const ortho = camera.isOrthographicCamera === true;
    u.ortho!.value = ortho ? 1 : 0;
    u.cameraNear!.value = camera.near;
    u.cameraFar!.value = camera.far;
    u.angle!.value = Math.max(1e-6, pixelAngle(camera.projectionMatrix.elements[5] ?? 1, this.bufferSize.y));
    const t = edgeThresholds(frame.depth, frame.normal);
    // Orthographic views have no perspective slope: creases fall back to the step test only.
    (u.thresholds!.value as Vector2).set(Math.min(NEVER, t.depth), ortho ? NEVER : Math.min(NEVER, t.normal));
    u.fine!.value = frame.normals === 'buffer' ? 1 : 0;
    if (frame.scope === 'room' && !masked) this.clearTo(renderer, this.edgeTarget);
    else {
      renderer.setRenderTarget(this.edgeTarget);
      renderer.render(this.edgeQuad, this.quadCamera);
    }
    renderer.setRenderTarget(previous);
    animeEdgeState.masked = masked;
  }

  /** Binds a target and clears its colour to 0 (the renderer's clear colour is kept). */
  private clearTo(renderer: WebGLRenderer, target: WebGLRenderTarget): void {
    renderer.getClearColor(this.clearColor);
    const alpha = renderer.getClearAlpha();
    renderer.setRenderTarget(target);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, false, false);
    renderer.setClearColor(this.clearColor, alpha);
  }

  override dispose(): void {
    this.edgeTarget.dispose();
    this.geometry.dispose();
    this.maskMaterial.dispose();
    this.edgeMaterial.dispose();
    super.dispose();
  }
}
