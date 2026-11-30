// The Sniff's kneel (the user, 2026-11-30: "the neck is unnatural, in any sniffing cutscene"): the authored pose keeps the
// neck and head in line with the back (bent back no more than it leans forward), he stands where he is from second 0 (the
// first attach key holds backwards: he used to kneel or sit from the start and walk in floating), the sniff is its own clip
// and nothing aims his head.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { CharacterEntity } from '../../document/types.ts';
import { DEFAULT_LOOK } from '../core/save.ts';
import { ACTIVITIES } from '../data/activities.ts';
import { buildSniffScene } from './sniffScene.ts';

interface PoseFile {
  keys: Array<{ bones?: Record<string, [number, number, number]> }>;
}
const pose = (name: string): PoseFile => JSON.parse(readFileSync(`asset-pipeline/config/poses/game/${name}.json`, 'utf8')) as PoseFile;

describe('his neck in the Sniff', () => {
  for (const name of ['kneel_sniff', 'kneel_sniff_in']) {
    it(`${name}: the neck and head bend back no more than the back leans, and never far`, () => {
      for (const k of pose(name).keys) {
        const x = (bone: string): number => k.bones?.[bone]?.[0] ?? 0;
        const lean = x('pelvis') + x('spine_01') + x('spine_02') + x('spine_03');
        const back = -(x('neck_01') + x('head'));
        // A sniff tips the head a few degrees more than it leans.
        expect(back).toBeLessThanOrEqual(Math.max(0, lean) + 8);
        expect(back).toBeLessThanOrEqual(18);
      }
    });
  }

  for (const [label, stoodUp] of [['at the stove', false], ['up from the couch', true]] as const) {
    it(`${label}: he stands from second 0, kneels on the sniff pose, and no look-at bends his head`, () => {
      const spot = ACTIVITIES[stoodUp ? 'phone' : 'cook'].spots[0]!;
      const built = buildSniffScene({
        him: DEFAULT_LOOK, dress: 'dressed', preset: 'day', girl: 'sophie', spot, upper: spot.upper ?? null,
        himAt: stoodUp ? { x: -3.9, z: 2.9, yaw: 0 } : { x: -6.15, z: -2.75, yaw: 180 }, enjoy: true, seed: 7, ...(stoodUp ? { stoodUp: true, aside: 0.6 } : {}),
      });
      const man = built.doc.entities['gamehim00001'] as CharacterEntity;
      const track = built.doc.timeline.tracks[man.id]!;
      const keys = track.attachKeys ?? [];
      expect(keys[0]!.t).toBe(0);
      expect(keys[0]!.value.attachment).toBeNull();
      expect(keys[1]!.value.attachment?.pose).toBe('kneel');
      expect(keys[1]!.value.clipId).toBe('clip.kneel_sniff');
      expect(keys.at(-1)!.value.attachment).toBeNull();
      const base = track.layers?.base?.map((b) => b.clipId) ?? [];
      expect(base).toContain('clip.kneel_sniff_in');
      expect(man.pose.lookAt?.mode ?? 'none').toBe('none');
    });
  }
});
