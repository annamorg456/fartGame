// Look-through draws only the camera frame (PERF3, SPEC §45.3). With the profile's `frameScissor` (the editor), the
// camera rig records the camera frame each frame while looking through; the composer's scene render (its RenderPass)
// and the soft-particle prepass are scissored to it, so the roughly 68 % of a landscape viewport outside a 9:16 frame
// is no longer shaded: it keeps the clear (a flat fill under the look-through dimming). The canvas, the projection and
// the post passes are unchanged. Renders never scissor (the probe checks no frame is recorded).
// three applies a render target's own scissor when it is bound (setRenderTarget), not the renderer's, so the scissor
// is set on the targets around their draws.
import type { WebGLRenderTarget } from 'three';
import type { Rect } from '../../cameras/model.ts';

/** The frame as fractions of the drawing buffer, GL origin (bottom left). */
interface UnitRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

let frame: UnitRect | null = null;
const scissored = new WeakSet<WebGLRenderTarget>();

export const frameScissor = {
  /** Records the camera frame (CSS pixels, top-left origin, in a view of the given size), or null for none. */
  set(rect: Rect | null, viewWidth = 1, viewHeight = 1): void {
    if (!rect || viewWidth <= 0 || viewHeight <= 0) {
      frame = null;
      return;
    }
    const x = Math.max(0, rect.x / viewWidth);
    const w = Math.min(1 - x, rect.width / viewWidth);
    const h = Math.min(1, rect.height / viewHeight);
    const y = Math.max(0, 1 - (rect.y + rect.height) / viewHeight);
    // A frame that fills the view saves nothing.
    frame = w >= 0.999 && h >= 0.999 ? null : { x, y, w, h };
  },
  /** True while a frame is recorded (the render probe expects none). */
  active(): boolean {
    return frame !== null;
  },
  /** Scissors a target to the frame (rounded outwards to whole pixels). False when there is no frame. */
  applyTo(target: WebGLRenderTarget): boolean {
    if (!frame) return false;
    const x0 = Math.max(0, Math.floor(frame.x * target.width));
    const y0 = Math.max(0, Math.floor(frame.y * target.height));
    const x1 = Math.min(target.width, Math.ceil((frame.x + frame.w) * target.width));
    const y1 = Math.min(target.height, Math.ceil((frame.y + frame.h) * target.height));
    target.scissor.set(x0, y0, Math.max(0, x1 - x0), Math.max(0, y1 - y0));
    target.scissorTest = true;
    scissored.add(target);
    return true;
  },
  /** Undoes applyTo (the full target again). */
  release(target: WebGLRenderTarget): void {
    if (!scissored.has(target)) return;
    scissored.delete(target);
    target.scissor.set(0, 0, target.width, target.height);
    target.scissorTest = false;
  },
};

/** The parts of postprocessing's RenderPass this wraps (class names are minified in builds). */
interface RenderPassLike {
  name: string;
  render: (renderer: unknown, inputBuffer: WebGLRenderTarget, ...rest: unknown[]) => void;
  clearPass: { render: (renderer: unknown, inputBuffer: WebGLRenderTarget, ...rest: unknown[]) => void };
}

const wrapped = new WeakSet<object>();

/**
 * Wraps the composer's RenderPass once: its clear still covers the whole input buffer, then the scene render is
 * scissored to the frame (when one is recorded) and the scissor is released after it.
 */
export function scissorRenderPass(pass: unknown): void {
  const render = pass as RenderPassLike;
  if (!render || render.name !== 'RenderPass' || !render.clearPass || wrapped.has(render)) return;
  wrapped.add(render);
  const clear = render.clearPass.render.bind(render.clearPass);
  render.clearPass.render = (renderer, inputBuffer, ...rest) => {
    clear(renderer, inputBuffer, ...rest);
    frameScissor.applyTo(inputBuffer);
  };
  const draw = render.render.bind(render);
  render.render = (renderer, inputBuffer, ...rest) => {
    try {
      draw(renderer, inputBuffer, ...rest);
    } finally {
      frameScissor.release(inputBuffer);
    }
  };
}
