// N8AO's transparency-aware mode (PERF3, SPEC §45.3). N8AO switches itself into it the first time it sees any
// transparent material (and there always is one: room glass, particles, thin glass); it then renders the scene twice
// more per frame (each one with every shadow map) to keep AO off transparent surfaces. The editor profile
// (`aoTransparency: false`) turns the auto-detection off and the mode off; Final and renders get N8AO's own behaviour
// back: auto-detection on until it finds transparency, exactly as on a fresh page. Applied every frame (cheap) and
// probed before each drawn render step.
import type { WebGLRenderTarget } from 'three';

/** The parts of N8AO's post pass this touches (class names are minified in builds). */
export interface AoTransparencyPass {
  autoDetectTransparency: boolean;
  configuration: { transparencyAware: boolean };
  transparencyRenderTargetDWFalse?: WebGLRenderTarget;
  transparencyRenderTargetDWTrue?: WebGLRenderTarget;
}

/** Puts the pass in the profile's transparency state (no-op when it already is). */
export function applyAoTransparency(pass: AoTransparencyPass, allowed: boolean): void {
  if (allowed) {
    // A fresh N8AO: detection runs until it finds transparency, then the mode stays on (and detection off).
    if (!pass.configuration.transparencyAware && !pass.autoDetectTransparency) pass.autoDetectTransparency = true;
    return;
  }
  pass.autoDetectTransparency = false;
  if (!pass.configuration.transparencyAware) return;
  // N8AO's setter switches the mode off but keeps its two full-resolution targets; it makes new ones when it is on again.
  pass.configuration.transparencyAware = false;
  pass.transparencyRenderTargetDWTrue?.depthTexture?.dispose();
  pass.transparencyRenderTargetDWTrue?.dispose();
  pass.transparencyRenderTargetDWFalse?.dispose();
}

/** The probe's view: true when the pass matches what a fresh N8AO would do (render profile). */
export function aoTransparencyExact(pass: AoTransparencyPass): boolean {
  return pass.configuration.transparencyAware || pass.autoDetectTransparency;
}

/**
 * PERF3: true while N8AO's transparency renders run (shadows/ShadowPass.tsx keeps re-rendering the maps for them on
 * the exact path, as before: they hide the opaque casters, so their maps differ from the main pass's).
 */
export const aoTransparencyRender = { active: false };

const tracked = new WeakSet<object>();

/** Wraps the pass's transparency render once so the shadow pass can tell its scene renders apart. */
export function trackAoTransparencyRenders(pass: object): void {
  const target = pass as { renderTransparency?: (...args: unknown[]) => unknown };
  if (tracked.has(pass) || typeof target.renderTransparency !== 'function') return;
  tracked.add(pass);
  const original = target.renderTransparency.bind(pass);
  target.renderTransparency = (...args: unknown[]) => {
    aoTransparencyRender.active = true;
    try {
      return original(...args);
    } finally {
      aoTransparencyRender.active = false;
    }
  };
}
