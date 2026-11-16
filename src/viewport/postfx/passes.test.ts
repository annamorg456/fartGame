import { WebGLRenderTarget } from 'three';
import { describe, expect, it } from 'vitest';
import { type AoTransparencyPass, aoTransparencyExact, applyAoTransparency } from './aoTransparency.ts';
import { frameScissor } from './frameScissor.ts';

function aoPass(aware: boolean, auto: boolean): AoTransparencyPass {
  return { autoDetectTransparency: auto, configuration: { transparencyAware: aware } };
}

describe('PERF3 pass savings', () => {
  it('N8AO transparency: the editor turns detection and the mode off; renders get a fresh N8AO\'s behaviour back', () => {
    const pass = aoPass(true, false);
    applyAoTransparency(pass, false);
    expect(pass).toMatchObject({ autoDetectTransparency: false, configuration: { transparencyAware: false } });
    expect(aoTransparencyExact(pass)).toBe(false);
    applyAoTransparency(pass, true);
    expect(pass.autoDetectTransparency).toBe(true);
    expect(aoTransparencyExact(pass)).toBe(true);
    // Already detected (mode on, detection off, as N8AO leaves it): nothing changes.
    const detected = aoPass(true, false);
    applyAoTransparency(detected, true);
    expect(detected).toMatchObject({ autoDetectTransparency: false, configuration: { transparencyAware: true } });
  });

  it('frame scissor: a 9:16 frame in a landscape view scissors a target to the frame, rounded outwards', () => {
    const target = new WebGLRenderTarget(1600, 900);
    frameScissor.set(null);
    expect(frameScissor.applyTo(target)).toBe(false);
    // 800×450 CSS view, a 9:16 frame 253.125 wide centered.
    frameScissor.set({ x: 273.4375, y: 0, width: 253.125, height: 450 }, 800, 450);
    expect(frameScissor.active()).toBe(true);
    expect(frameScissor.applyTo(target)).toBe(true);
    expect(target.scissorTest).toBe(true);
    expect([target.scissor.x, target.scissor.y, target.scissor.z, target.scissor.w]).toEqual([546, 0, 508, 900]);
    frameScissor.release(target);
    expect(target.scissorTest).toBe(false);
    expect([target.scissor.z, target.scissor.w]).toEqual([1600, 900]);
    // A frame that fills the view records nothing.
    frameScissor.set({ x: 0, y: 0, width: 800, height: 450 }, 800, 450);
    expect(frameScissor.active()).toBe(false);
  });
});
