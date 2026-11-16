// BLQ3 (SPEC §44.3): cloth padding of the body proxies, the capped and spread release burst, the new grab windows.
import { describe, expect, it } from 'vitest';
import { clipGrabWindows } from '../grabWindows.ts';
import { burstScale, RELEASE_SECONDS, RELEASE_SIZE_CAP, releaseBurst, releaseDensity, type Release } from '../release.ts';
import { handGrab } from './grab.ts';
import { clothPadding, FOOTWEAR_PAD, FOOTWEAR_SHIN_PAD } from './padding.ts';

describe('cloth padding', () => {
  it('pads shoes, hair and clothes past the skin-fitted proxies', () => {
    expect(clothPadding('foot', true)).toBe(FOOTWEAR_PAD);
    expect(clothPadding('foot', true)).toBeGreaterThan(clothPadding('foot', false));
    expect(clothPadding('shin', true)).toBe(FOOTWEAR_SHIN_PAD);
    expect(clothPadding('shin', true)).toBeGreaterThan(clothPadding('shin', false));
    expect(clothPadding('head', false)).toBeGreaterThanOrEqual(0.02);
    for (const region of ['chest', 'belly', 'hips', 'upperarm', 'forearm', 'thigh', 'shin'] as const) {
      expect(clothPadding(region, false)).toBeGreaterThan(0.005);
      expect(clothPadding(region, false)).toBeLessThan(0.03);
    }
    // Bare hands grab the cloth: almost no padding.
    expect(clothPadding('hand', false)).toBeLessThan(clothPadding('forearm', false));
  });
});

describe('release burst', () => {
  it('grows with the trapped amount but is capped', () => {
    expect(burstScale(2)).toBeGreaterThan(burstScale(1));
    expect(burstScale(1)).toBeGreaterThan(burstScale(0.3));
    expect(burstScale(3)).toBeLessThanOrEqual(RELEASE_SIZE_CAP);
    expect(burstScale(50)).toBe(RELEASE_SIZE_CAP);
    expect(burstScale(0)).toBeGreaterThan(0);
  });

  it('comes out over a second, fading', () => {
    const release = { id: 'r1', t: 2, amount: 2.4, palette: 'green', seed: 7 } as unknown as Release;
    const burst = releaseBurst(release);
    expect(burst.shape?.duration).toBe(RELEASE_SECONDS);
    expect(burst.shape?.curve).toBe('fadeOut');
    expect(burst.sizeScale).toBeLessThanOrEqual(RELEASE_SIZE_CAP);
    // Never the room-filling big cloud; thicker for more gas, within bounds.
    expect(burst.presetId).toBe('fart-puff');
    expect(releaseDensity(4)).toBeGreaterThan(releaseDensity(1));
    expect(releaseDensity(100)).toBeLessThanOrEqual(1.6);
  });
});

describe('BLQ3 grab windows', () => {
  it('turning over and the foot-end gag grab nothing (a pinned hand dragged the whole duvet off the sleepers)', () => {
    expect(clipGrabWindows('clip.cov_toss_turn')).toHaveLength(0);
    expect(clipGrabWindows('clip.cov_roll_over')).toHaveLength(0);
    expect(clipGrabWindows('clip.cov_kneel_foot_gag')).toHaveLength(0);
    // The BLQ2 windows stay.
    expect(handGrab(clipGrabWindows('clip.cov_yank'), 'l', 2)).toBe(1);
  });
});
