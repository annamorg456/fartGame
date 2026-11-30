// Every session stage builds, plays beats and turns, and keeps the camera rule with Bare (lane LB, item 6).
import { describe, expect, it } from 'vitest';
import { docs } from '../../document/store.ts';
import { POSITION_LABEL, type GuyId, type PositionId } from '../core/contracts.ts';
import { DEFAULT_LOOK } from '../core/save.ts';
import { bareSafe, inFrontOf } from '../session/bareSafe.ts';
import { LiveSession } from './session.ts';
import { DUTCH_HER, DUVET_LENSES } from './stages/bed.ts';

const POSITIONS = Object.keys(POSITION_LABEL) as PositionId[];

function build(position: PositionId, dress: 'underwear' | 'bare', guys: GuyId[] = []): LiveSession {
  return new LiveSession({ him: DEFAULT_LOOK, dress, preset: 'day', seed: 5, position, girls: ['sophie', 'kiki'], guys });
}

describe('the session stages', () => {
  it.each(POSITIONS)('%s builds, plays three beats and a turn, with his eyes on the girl on him', (position) => {
    const live = build(position, 'underwear');
    expect(live.doc.timeline.cameraTrack.length).toBeGreaterThan(0);
    expect(live.shots.wide).toBeDefined();
    // Every position has a POV: a lens riding his eyes, aimed at the girl whose turn it is.
    expect(live.pov?.follow?.targetId).toBe(live.man.id);
    expect(live.pov?.lookAt?.targetId).toBe(live.stage.girls[0]!.id);
    docs.load(live.doc);
    live.beat(5, 'puff', 'sniff');
    live.beat(12, 'long', 'gag');
    if (live.canSwap) {
      live.swap('kiki', 18);
      const pov = docs.store.getState().doc.entities[live.pov!.id];
      expect(pov?.kind === 'camera' ? pov.lookAt?.targetId : null).toBe(live.stage.girls[1]!.id);
    }
    live.beat(20, 'deadly', 'protest');
    const events = Object.values(docs.store.getState().doc.timeline.tracks).flatMap((t) => t.events ?? []);
    expect(events.length).toBeGreaterThanOrEqual(3);
  }, 30_000);

  it('shows the closet from inside while his eyes are held there', () => {
    const live = build('all_fours', 'underwear');
    docs.load(live.doc);
    const closet = Object.values(live.doc.entities).find((e) => e.kind === 'prop' && e.name === 'Walk-in closet')!;
    const shell = Object.values(live.doc.entities).find((e) => e.kind === 'prop' && e.name === 'Walk-in closet (outside)')!;
    const visibleAt = (id: string, at: number): number | undefined =>
      docs.store.getState().doc.timeline.tracks[id]?.params?.['prop.visible']?.filter((k) => k.t <= at).at(-1)?.value;
    live.cutTo(live.shots.wide, 9);
    expect(visibleAt(shell.id, 10)).toBe(1);
    live.holdPov(9.5);
    expect(visibleAt(closet.id, 10)).toBe(1);
    expect(visibleAt(shell.id, 10)).toBe(0);
    live.holdPov(null);
    expect(visibleAt(shell.id, 10)).toBe(1);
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

  it('films the dutch oven from under the duvet too, never at her front', () => {
    for (const l of Object.values(DUVET_LENSES)) {
      expect(inFrontOf(l, DUTCH_HER)).toBe(false);
      expect(bareSafe(l, DUTCH_HER)).toBe(true);
    }
    for (const dress of ['underwear', 'bare'] as const) {
      const live = build('dutch_oven', dress);
      docs.load(live.doc);
      expect([live.shots.face, live.shots.profileL, live.shots.profileTight].map((c) => c?.name)).toEqual([DUVET_LENSES.face.name, DUVET_LENSES.legs.name, DUVET_LENSES.tight.name]);
      for (const [i, kind] of (['puff', 'long', 'squeak', 'deadly'] as const).entries()) live.beat(5 + i * 10, kind, i % 2 ? 'enjoy' : 'gag');
      const doc = docs.store.getState().doc;
      const onAir = doc.timeline.cameraTrack.map((c) => doc.entities[c.cameraId]?.name ?? '');
      expect(onAir.some((n) => !n.startsWith('Under the duvet'))).toBe(true);
      // Every fart has him on screen under the duvet when the smell reaches him (a deadly one once played outside only).
      const cuts = [...doc.timeline.cameraTrack].sort((a, b) => a.start - b.start).map((c) => ({ at: c.start, under: (doc.entities[c.cameraId]?.name ?? '').startsWith('Under the duvet') }));
      [5, 15, 25, 35].forEach((t) => {
        const window = cuts.filter((c, i) => c.under && c.at < t + 4 && (cuts[i + 1]?.at ?? 99) > t + 0.6);
        expect(window.length, `the fart at ${t} s`).toBeGreaterThan(0);
      });
    }
  }, 30_000);

  it('plays the board game when the floor face-sit has another guy', () => {
    const live = build('floor_facesit', 'underwear', ['luca']);
    expect(live.stage.guys).toHaveLength(1);
    expect(live.stinkShare(live.stage.girls[1]!)).toBeLessThan(1);
    expect(live.stinkShare(live.stage.girls[0]!)).toBe(1);
  }, 30_000);
});
