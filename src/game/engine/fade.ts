// A black fade over the 3D view (W1: going up and down the stairs), owned by the engine: a plain element laid over the
// canvas (under the HUD, which is drawn after it), its opacity eased by CSS. No React, no store.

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
