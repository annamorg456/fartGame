// Every session stage builds, plays beats and turns, and keeps the camera rule with Bare (lane LB, item 6).
import { describe, expect, it } from 'vitest';
import { docs } from '../../document/store.ts';
import { POSITION_LABEL, type GuyId, type PositionId } from '../core/contracts.ts';
import { DEFAULT_LOOK } from '../core/save.ts';
import { LiveSession } from './session.ts';

const POSITIONS = Object.keys(POSITION_LABEL) as PositionId[];

function build(position: PositionId, dress: 'underwear' | 'bare', guys: GuyId[] = []): LiveSession {
  return new LiveSession({ him: DEFAULT_LOOK, dress, preset: 'day', seed: 5, position, girls: ['sophie', 'kiki'], guys });
}

describe('the session stages', () => {
  it.each(POSITIONS)('%s builds, plays three beats and a turn', (position) => {
    const live = build(position, 'underwear');
    expect(live.doc.timeline.cameraTrack.length).toBeGreaterThan(0);
    expect(live.shots.wide).toBeDefined();
    docs.load(live.doc);
    live.beat(5, 'puff', 'sniff');
    live.beat(12, 'long', 'gag');
    if (live.canSwap) live.swap('kiki', 18);
    live.beat(20, 'deadly', 'protest');
    const events = Object.values(docs.store.getState().doc.timeline.tracks).flatMap((t) => t.events ?? []);
    expect(events.length).toBeGreaterThanOrEqual(3);
  }, 30_000);

  it('keeps the wide and his face with Bare and never warns on a front view', () => {
    const warnings: string[] = [];
    const warn = console.warn;
    console.warn = (...a: unknown[]) => warnings.push(a.join(' '));
    try {
      for (const position of POSITIONS) {
        const live = build(position, 'bare');
        expect(live.shots.wide).toBeDefined();
        expect(live.shots.face).toBeDefined();
      }
      build('floor_facesit', 'bare', ['luca']);
    } finally {
      console.warn = warn;
    }
    expect(warnings.filter((w) => w.includes('sees her front'))).toEqual([]);
  }, 60_000);

  it('plays the board game when the floor face-sit has another guy', () => {
    const live = build('floor_facesit', 'underwear', ['luca']);
    expect(live.stage.guys).toHaveLength(1);
    expect(live.stinkShare(live.stage.girls[1]!)).toBeLessThan(1);
    expect(live.stinkShare(live.stage.girls[0]!)).toBe(1);
  }, 30_000);
});
