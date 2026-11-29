// A dip to black over the lean runtime's view (W6: she takes her underwear off under it): a black layer over the
// canvas, faded with a CSS transition. Plain DOM, no React.
import { leanWorld } from './world.ts';
// W1's own fade below (going up and down the stairs) keeps its element; both are plain DOM, no React.

let layer: HTMLDivElement | null = null;

function overlay(): HTMLDivElement | null {
  if (layer?.isConnected) return layer;
  const host = leanWorld()?.renderer.canvas.parentElement;
  if (!host) return null;
  layer = document.createElement('div');
  layer.className = 'lean-fade';
  layer.dataset.testid = 'fade';
  Object.assign(layer.style, { position: 'absolute', inset: '0', background: '#000', opacity: '0', pointerEvents: 'none', zIndex: '1' });
  host.appendChild(layer);
  return layer;
}

/** Fades the view to `opacity` (0 clear, 1 black) over `seconds`; resolves when it is there. */
export function fadeTo(opacity: number, seconds: number): Promise<void> {
  const el = overlay();
  if (!el) return Promise.resolve();
  el.style.transition = `opacity ${seconds}s ease-in-out`;
  // A style read between the two writes, so the transition starts from the current opacity.
  void el.offsetWidth;
  el.style.opacity = String(opacity);
  return new Promise((done) => window.setTimeout(done, seconds * 1000));
}

let veil: HTMLDivElement | null = null;

function element(parent: HTMLElement): HTMLDivElement {
  if (veil && veil.parentElement === parent) return veil;
  veil?.remove();
  const d = document.createElement('div');
  d.className = 'lean-fade';
  Object.assign(d.style, { position: 'absolute', inset: '0', background: '#000', opacity: '0', pointerEvents: 'none', transition: 'opacity 0ms linear' });
  parent.appendChild(d);
  veil = d;
  return d;
}

/** Fades the view to black (`to` 1) or back (`to` 0) over `ms`; resolves when it is there. */
export function fade(parent: HTMLElement, to: 0 | 1, ms: number): Promise<void> {
  const d = element(parent);
  d.style.transition = `opacity ${ms}ms ease-in-out`;
  // Read the current value first so the browser starts the transition from it.
  void d.getBoundingClientRect();
  d.style.opacity = String(to);
  return new Promise((resolve) => window.setTimeout(resolve, ms + 30));
}

/** True while the view is (partly) faded out. */
export function faded(): boolean {
  return !!veil && veil.style.opacity !== '0';
}
