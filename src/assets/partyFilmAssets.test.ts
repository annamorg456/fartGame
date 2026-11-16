/// <reference types="node" />
// Follow-up #45 (SPEC §49.6): the party film's new clips and the board game in the generated manifest, with the
// metadata the film's template builders rely on (layers, bases, the all-fours `back` anchor, the prop's budget).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { stackAnchorFrame, stackOptionLabel, stackPoses } from '../stacking/anchors.ts';
import { manifestSchema } from './manifest.ts';

const manifest = manifestSchema.parse(JSON.parse(readFileSync(join(process.cwd(), 'public', 'assets', 'manifest.json'), 'utf8')));
const byId = new Map(manifest.assets.map((a) => [a.id, a]));
const clip = (id: string) => byId.get(id)?.clip;

/** id: [kind, posture, layerHint, compatible bases]. */
const CLIPS: Record<string, [string, string, string, string[]]> = {
  'clip.all_fours': ['pose', 'kneel', 'base', ['kneel']],
  'clip.all_fours_shift': ['loop', 'kneel', 'base', ['kneel']],
  'clip.tied_wrists_front': ['pose', 'stand', 'upper', ['stand', 'sit', 'kneel', 'stacked']],
  'clip.tied_wrists_lying': ['pose', 'lie_back', 'upper', ['lie_back']],
  'clip.tied_wrists_overhead_lying': ['pose', 'lie_back', 'upper', ['lie_back']],
  'clip.prone_head_rest': ['loop', 'lie_front', 'base', ['lie_front']],
  'clip.pull_blanket': ['oneshot', 'stand', 'upper', ['stand']],
  'clip.stand_hips_back': ['loop', 'stand', 'base', ['stand']],
};

describe('party film clips (follow-up #45)', () => {
  it('are published for both bodies with their layer metadata', () => {
    for (const [id, [kind, posture, layerHint, bases]] of Object.entries(CLIPS)) {
      const asset = byId.get(id);
      expect(asset, id).toBeDefined();
      expect(Object.keys(asset?.files ?? {}).sort(), id).toEqual(['female', 'male']);
      expect(asset?.license.spdx, id).toBe('self');
      const info = clip(id);
      expect([info?.kind, info?.posture, info?.layerHint], id).toEqual([kind, posture, layerHint]);
      expect(info?.compatibleBases, id).toEqual(bases);
      // Every one of them moves both arms (an upper layer overrides both; the base poses plant both hands).
      expect(info?.activeArms, id).toEqual(['l', 'r']);
    }
    expect(clip('clip.pull_blanket')?.duration).toBeCloseTo(1.8, 2);
  });

  it('lets a rider sit on the back of a man on all fours (sit only), at his back height', () => {
    for (const id of ['clip.all_fours', 'clip.all_fours_shift']) {
      const back = clip(id)?.anchors?.find((a) => a.id === 'back');
      expect(back, id).toBeDefined();
      if (!back) continue;
      expect(back.bone).toBe('spine_02');
      expect(stackPoses(back)).toEqual(['sit']);
      expect(stackOptionLabel('back', 'sit')).toBe('Sit on back');
      // Measured on the skinned male back (SPEC §49.6): his mid back is about 0.59 m up, hers 0.54 m.
      expect(back.supportHeight.male).toBeGreaterThan(0.55);
      expect(back.supportHeight.male).toBeLessThan(0.62);
      expect(back.supportHeight.female).toBeGreaterThan(0.5);
      const f = stackAnchorFrame(back);
      expect(Math.hypot(...f.normal)).toBeCloseTo(1, 3);
    }
  });
});

describe('board game prop (follow-up #45)', () => {
  it('is a self-built game-room prop within 3k triangles, about 0.5 m square', () => {
    const board = byId.get('prop.board_game');
    expect(board).toBeDefined();
    expect(board?.category).toBe('gameroom');
    expect(board?.license.spdx).toBe('self');
    expect(board?.thumbnail).toBeTruthy();
    expect(board?.stats.triangles).toBeLessThanOrEqual(3000);
    const [w, h, d] = board?.dimensions ?? [0, 0, 0];
    expect(w).toBeCloseTo(0.5, 2);
    expect(d).toBeCloseTo(0.5, 2);
    expect(h).toBeLessThan(0.06);
    expect(board?.materials?.map((m) => m.slot)).toEqual(['main', 'accent']);
  });
});
