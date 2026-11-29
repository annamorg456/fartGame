// A dip to black over the lean runtime's view (W6: she takes her underwear off under it): a black layer over the
// canvas, faded with a CSS transition. Plain DOM, no React.
import { leanWorld } from './world.ts';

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
