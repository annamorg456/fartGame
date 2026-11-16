// Gas mask state shared by the viewport, the panels, the characters and the audio mix (SPEC §23.8, P7): which farts
// each mask's hose captures, cached per document and per measured decision.
// A fart carried at the hips by the hose end's character is captured from the document alone. Otherwise the capture
// needs the fart's source and the hose opening at the fart's time: the viewport measures them (GasMaskView) and
// records the answer here. A measurement taken while the playhead is at the fart ("live") wins over one taken at
// another time (provisional, from where things are now); a decision goes stale when the hose end, the farter or the
// mask change in the document (identity of their entities and tracks), and is measured again.
// The audio: a whoosh plays while the gas travels through the hose (transient clips, never stored). Follow-up #38: a
// captured fart keeps its own sound (it was muffled through the hose, with a hollow resonance, before).
import { create } from 'zustand';
import type { AudioClip } from '../animation/timeline/model.ts';
import { synthSource } from '../audio/presets.ts';
import { docs } from '../document/store.ts';
import type { Id, SceneDoc } from '../document/types.ts';
import { allCaptures, type DistanceDecision, type FartRef, gasMasks, type MaskRef } from '../interaction/pranks/gasMask/capture.ts';
import type { Capture } from '../interaction/pranks/gasMask/fill.ts';

interface Decision {
  value: boolean;
  live: boolean;
  sig: readonly unknown[];
}

const decisions = new Map<string, Decision>();

/** Bumped whenever a decision changes the captures (components re-derive from it). */
export const useGasMaskVersion = create<{ version: number }>(() => ({ version: 0 }));

const keyOf = (maskId: Id, eventId: Id): string => `${maskId}|${eventId}`;

/** What a decision depends on (identity: Immer keeps unchanged objects). */
function signature(doc: SceneDoc, mask: MaskRef, fart: FartRef): unknown[] {
  return [doc.entities[mask.maskId], mask.endId ? doc.entities[mask.endId] : null, mask.endId ? doc.timeline.tracks[mask.endId] : null,
    doc.entities[fart.characterId], doc.timeline.tracks[fart.characterId], fart.event];
}

const same = (a: readonly unknown[], b: readonly unknown[]): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

/** The recorded decision if it is still valid for this document, else null. */
export function decisionFor(doc: SceneDoc, mask: MaskRef, fart: FartRef): Decision | null {
  const d = decisions.get(keyOf(mask.maskId, fart.event.id));
  return d && same(d.sig, signature(doc, mask, fart)) ? d : null;
}

/** Records a measured decision (a provisional one never replaces a valid live one). */
export function recordDecision(doc: SceneDoc, mask: MaskRef, fart: FartRef, value: boolean, live: boolean): void {
  const key = keyOf(mask.maskId, fart.event.id);
  const prev = decisionFor(doc, mask, fart);
  if (prev && prev.live && !live) return;
  if (prev && prev.value === value && prev.live === live) return;
  decisions.set(key, { value, live, sig: signature(doc, mask, fart) });
  if (prev?.value !== value) {
    cache = null;
    useGasMaskVersion.setState((s) => ({ version: s.version + 1 }));
  }
}

export interface GasMaskState {
  masks: MaskRef[];
  byMask: Map<Id, Capture[]>;
  /** Captured fart event → the mask that took it. */
  byEvent: Map<Id, Id>;
}

let cache: { doc: SceneDoc; state: GasMaskState } | null = null;

/** The captures of every mask (cached per document and decision version). */
export function gasMaskState(doc: SceneDoc = docs.store.getState().doc): GasMaskState {
  if (cache && cache.doc === doc) return cache.state;
  const masks = gasMasks(doc);
  if (!masks.length) {
    const state: GasMaskState = { masks, byMask: new Map(), byEvent: new Map() };
    cache = { doc, state };
    return state;
  }
  const decide: DistanceDecision = (mask, fart) => decisionFor(doc, mask, fart)?.value ?? null;
  const { byMask, byEvent } = allCaptures(doc, decide);
  const state: GasMaskState = { masks, byMask, byEvent };
  cache = { doc, state };
  return state;
}

/**
 * The audio mix with the gas mask's sounds: a whoosh while the gas travels through the hose. Captured farts keep
 * their own sound (follow-up #38: "normal fart sound, not muffled, keep it original"). Returns the input array when
 * nothing is captured.
 */
export function gasMaskAudio(doc: SceneDoc, clips: readonly AudioClip[]): readonly AudioClip[] {
  const state = gasMaskState(doc);
  if (state.byEvent.size === 0) return clips;
  const out = [...clips];
  for (const list of state.byMask.values()) {
    for (const c of list) {
      const transit = c.arrive - c.drawnAt;
      if (transit <= 0.05) continue;
      const source = synthSource('sfx.spray', c.seed + 17);
      source.params = { ...source.params, length: Math.min(8, Math.max(0.1, transit + 0.25)), pitch: 0.15, volume: 0.3, muffle: 0.5 };
      out.push({
        id: `derived:gm-whoosh~${c.eventId}`, source, start: Math.max(0, c.drawnAt - 0.1), trimIn: 0, trimOut: 0, volume: Math.min(1, 0.5 + 0.3 * c.amount),
        fadeIn: Math.min(0.25, transit / 3), fadeOut: Math.min(0.4, transit / 2), timeBase: 'scene', soundId: 'sfx.spray',
      });
    }
  }
  return out;
}
