// Cached shadow maps (PERF2, SPEC §45.2): which lights re-render their map this frame. A map re-renders only when it
// has none yet, its light changed (signature.ts lightVersion: moved, aimed, resized, shadow switched on) or a caster
// moved (the frame's CasterTracker version, plus an epoch the viewport bumps when the profile, the document or the
// playhead changes), and keeps rendering for SETTLE_FRAMES after a change so GPU-only tails (soft tissue, breathing) settle in.
// While playing, a cube map renders at most every `cubeEvery` frames. A light whose shadow is off (intensity 0, the
// stable allocation's members outside the budget) keeps its map frozen until it is on again. Pure.

/** Frames a map keeps updating after its last change. */
export const SETTLE_FRAMES = 20;

export interface ShadowLightState<K> {
  key: K;
  /** lightVersion of the light now. */
  signature: number;
  /** Renders a cube map (6 faces). */
  cube: boolean;
  /** Its map exists (three allocates it on the first render). */
  hasMap: boolean;
  /** Its shadow shows (shadow intensity > 0). */
  on: boolean;
}

export interface ShadowFrame {
  frame: number;
  /** The casters' version this frame, mixed with the viewport's epoch. */
  casters: number;
  playing: boolean;
  /** Profile cubeUpdateEvery. */
  cubeEvery: number;
}

interface LightRecord {
  signature: number;
  casters: number;
  /** Last frame the map rendered. */
  rendered: number;
  /** The map keeps rendering until this frame (the settle tail). */
  settleUntil: number;
}

/** Why a map rendered in the last plan (perf report and debugging). */
export type ShadowUpdateReason = 'new map' | 'light' | 'casters' | 'settle' | 'kept' | 'off' | 'cube wait';

export class ShadowCacheState<K> {
  private readonly records = new Map<K, LightRecord>();
  /** The last plan's reason per light. */
  readonly reasons = new Map<K, ShadowUpdateReason>();

  /** The lights whose map renders this frame (records them as rendered). */
  plan(lights: readonly ShadowLightState<K>[], input: ShadowFrame): K[] {
    const out: K[] = [];
    for (const light of lights) {
      let record = this.records.get(light.key);
      if (!record) {
        record = { signature: NaN, casters: NaN, rendered: -Infinity, settleUntil: -Infinity };
        this.records.set(light.key, record);
      }
      const lightChanged = record.signature !== light.signature;
      const changed = lightChanged || record.casters !== input.casters;
      if (changed) record.settleUntil = input.frame + SETTLE_FRAMES;
      const reason: ShadowUpdateReason = !light.hasMap ? 'new map' : !light.on ? 'off' : lightChanged ? 'light'
        : changed ? 'casters' : input.frame > record.settleUntil ? 'kept' : 'settle';
      if (reason === 'off' || reason === 'kept') {
        this.reasons.set(light.key, reason);
        continue;
      }
      // A missing map renders even with the shadow off: three allocates it there and materials sample it.
      if (reason !== 'new map' && light.cube && input.playing && input.cubeEvery > 1 && input.frame - record.rendered < input.cubeEvery) {
        this.reasons.set(light.key, 'cube wait');
        continue;
      }
      this.reasons.set(light.key, reason);
      this.rendered(record, light, input);
      out.push(light.key);
    }
    return out;
  }

  /** Forgets lights that are gone. */
  prune(keep: (key: K) => boolean): void {
    for (const key of this.records.keys()) if (!keep(key)) this.records.delete(key);
    for (const key of this.reasons.keys()) if (!keep(key)) this.reasons.delete(key);
  }

  /** Every map renders on its next plan. */
  invalidate(): void {
    this.records.clear();
    this.reasons.clear();
  }

  private rendered(record: LightRecord, light: ShadowLightState<K>, input: ShadowFrame): void {
    record.signature = light.signature;
    record.casters = input.casters;
    record.rendered = input.frame;
  }
}
