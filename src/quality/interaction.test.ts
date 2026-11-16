import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_EDITOR_SETTINGS, editorProfile, EDITOR_INTERACTION, INTERACTION_SCALE } from './editor.ts';
import { createInteraction, type InteractionClock, RELEASE_MS, tierFor, WATCHDOG_MS } from './interaction.ts';
import { VIEWPORT_MODES } from './modes.ts';
import { profileDiff } from './profile.ts';
import { renderProfile } from './render.ts';
import { profileFor } from './store.ts';
import { QUALITY_PRESETS } from '../export/quality.ts';

/** A manual clock: timers fire when `advance` passes them. */
function manualClock(): InteractionClock & { advance(ms: number): void } {
  let t = 0;
  let timers: Array<{ at: number; fn: () => void; id: number }> = [];
  let next = 1;
  return {
    now: () => t,
    setTimeout: (fn, ms) => {
      const id = next++;
      timers.push({ at: t + ms, fn, id });
      return id;
    },
    clearTimeout: (handle) => {
      timers = timers.filter((x) => x.id !== handle);
    },
    advance(ms) {
      const end = t + ms;
      for (;;) {
        const due = timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        timers = timers.filter((x) => x !== due);
        t = due.at;
        due.fn();
      }
      t = end;
    },
  };
}

describe('interaction tier (PERF5)', () => {
  it('stays interacting while a source is held and for the release delay after the last one ends', () => {
    const clock = manualClock();
    const it = createInteraction(clock);
    it.begin('orbit');
    it.begin('pointer');
    it.begin('orbit');
    expect(it.store.getState().sources).toEqual(['orbit', 'pointer']);
    it.end('orbit');
    clock.advance(RELEASE_MS * 2);
    expect(it.isInteracting()).toBe(true);
    it.end('pointer');
    clock.advance(RELEASE_MS - 1);
    expect(it.isInteracting()).toBe(true);
    clock.advance(1);
    expect(it.isInteracting()).toBe(false);
  });

  it('a new begin during the release delay keeps the tier without a gap', () => {
    const clock = manualClock();
    const it = createInteraction(clock);
    it.begin('gizmo');
    it.end('gizmo');
    clock.advance(RELEASE_MS / 2);
    it.begin('gizmo');
    clock.advance(RELEASE_MS * 2);
    expect(it.isInteracting()).toBe(true);
    it.end('unknown');
    expect(it.isInteracting()).toBe(true);
  });

  it('the watchdog drops sources held without input and cancelAll ends at once', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const clock = manualClock();
    const it = createInteraction(clock);
    it.begin('pointer');
    clock.advance(WATCHDOG_MS / 2);
    it.touch();
    clock.advance(WATCHDOG_MS - 1);
    expect(it.isInteracting()).toBe(true);
    clock.advance(WATCHDOG_MS);
    expect(it.isInteracting()).toBe(false);
    expect(warn).toHaveBeenCalled();
    it.begin('orbit');
    it.cancelAll();
    expect(it.store.getState()).toEqual({ sources: [], interacting: false });
    warn.mockRestore();
  });

  it('the tier: an interaction wins over playback', () => {
    expect(tierFor(false, false)).toBe('idle');
    expect(tierFor(false, true)).toBe('playing');
    expect(tierFor(true, true)).toBe('interacting');
  });

  it('the interacting tier lowers the editor profile in every mode; the setting turns it off', () => {
    for (const mode of VIEWPORT_MODES) {
      const view = { mode, finalQuality: 'high' as const };
      // PERF9: Final's own interacting tier (progressive Final draws Preview frames instead; quality.test.ts).
      const settings = mode === 'final' ? { ...DEFAULT_EDITOR_SETTINGS, progressiveFinal: false } : DEFAULT_EDITOR_SETTINGS;
      const idle = editorProfile(view, 'idle', 0, settings);
      const busy = editorProfile(view, 'interacting', 0, settings);
      expect(busy).toMatchObject(EDITOR_INTERACTION);
      expect(busy.renderScale).toBeCloseTo(idle.renderScale * INTERACTION_SCALE);
      expect(editorProfile(view, 'playing', 0, settings)).toEqual(idle);
      expect(editorProfile(view, 'interacting', 0, { ...settings, interactionTier: false })).toEqual(idle);
      expect(idle).toMatchObject({ effectsMuted: false, shadowFreeze: false, demandFrames: true });
      // PERF7: Preview and Solid refine the spring windows progressively and skip unchanged characters; Final is exact.
      expect(idle).toMatchObject(mode === 'final' ? { springs: 'exact', poseSkipUnchanged: false } : { springs: 'progressive', poseSkipUnchanged: true });
    }
    expect(editorProfile({ mode: 'preview', finalQuality: 'high' }, 'idle', 0, { ...DEFAULT_EDITOR_SETTINGS, demandFrames: false }).demandFrames).toBe(false);
  });

  it('renders never see the interaction tier', () => {
    const session = renderProfile(QUALITY_PRESETS.high);
    expect(session).toMatchObject({ effectsMuted: false, shadowFreeze: false, springs: 'exact', poseSkipUnchanged: false, demandFrames: false, renderScale: 1 });
    const resolved = profileFor({ mode: 'preview', finalQuality: 'high', adaptive: 3, tier: 'interacting', session });
    expect(profileDiff(resolved, session)).toEqual([]);
  });
});
