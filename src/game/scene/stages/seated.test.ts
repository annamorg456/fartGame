// W3's seated sessions (docs/work/W3-seated.md): the couch real sit and dinner behind her chair at the table's end, as
// the lean runtime plays them in its baked house. Every lens stands inside its room, clear of the furniture and of the
// walls, nothing of the room hides the two of them, every lens keeps the Bare camera rule (one coverage for every dress
// level: the set's `bare: 'same'`), his body is on open floor, and a few beats write their cuts.
import { describe, expect, it } from 'vitest';
import type { CameraEntity, SceneDoc, Vec3 } from '../../../document/types.ts';
import { blocksWalking, footprint } from '../../../rooms/footprint.ts';
import { kitData } from '../../../../tools/kitData.ts';
import { DEFAULT_LOOK } from '../../core/save.ts';
import { bareSafe } from '../../session/bareSafe.ts';
import { docs } from '../../../document/store.ts';
import { bareShots, LiveSession } from '../session.ts';
import { fromChair, HER_YAW, KNEES, SUBJECTS as TABLE_SUBJECTS, TABLE_END, TABLE_HER, tableLenses } from './tableEnd.ts';
import { LENSES } from './types.ts';

type Rect = [number, number, number, number];
interface Box { name: string; lo: Vec3; hi: Vec3 }

const ROOMS: Record<'living' | 'kitchen', Rect> = { living: [-7.8, -0.7, -1.6, 5.3], kitchen: [-7.8, -5.3, -0.3, -0.82] };
const CEILING = 2.55;

/**
 * The room's pieces as boxes (footprint, foot to top). The pieces the two of them are on get their parts: the couch's
 * base, backrest and armrests; her chair's seat and backrest (she sits sideways on it, the backrest at her right).
 */
function boxes(doc: SceneDoc, cell: string): Box[] {
  const assets = new Map(kitData().assets.map((a) => [a.id, a]));
  const out: Box[] = [];
  for (const id of doc.order) {
    const e = doc.entities[id];
    if (e?.kind !== 'prop' || e.cellId !== cell || !e.visible) continue;
    if (e.name === 'Couch') {
      out.push({ name: 'Couch (base)', lo: [-6.35, 0, 1.14], hi: [-4.25, 0.45, 2.06] }, { name: 'Couch (back)', lo: [-6.35, 0.45, 1.14], hi: [-4.25, 0.861, 1.31] },
        { name: 'Couch (west arm)', lo: [-6.35, 0.45, 1.14], hi: [-6.17, 0.62, 2.06] }, { name: 'Couch (east arm)', lo: [-4.43, 0.45, 1.14], hi: [-4.25, 0.62, 2.06] });
      continue;
    }
    if (e.name === TABLE_END.piece) {
      out.push({ name: 'Her chair (seat)', lo: [-1.867, 0, -2.525], hi: [-1.433, 0.47, -1.949] }, { name: 'Her chair (back)', lo: [-1.867, 0.47, -2.16], hi: [-1.433, 0.975, -1.949] });
      continue;
    }
    const a = assets.get(e.assetId);
    const size = a?.dimensions as Vec3 | undefined;
    if (!a || !size) continue;
    const item = { position: e.transform.position, size, scale: e.transform.scale };
    if (!blocksWalking(item, a.tags ?? [])) continue;
    const r = footprint({ ...item, yawDeg: e.transform.rotationDeg[1], wallMounted: (a.tags ?? []).includes('wall') }) as Rect;
    out.push({ name: e.name, lo: [r[0], e.transform.position[1], r[1]], hi: [r[2], e.transform.position[1] + size[1] * Math.abs(e.transform.scale[1]), r[3]] });
  }
  return out;
}

/** Where the segment a→b enters a box (0…1), or null. */
function hit(a: Vec3, b: Vec3, x: Box): number | null {
  let t0 = 0;
  let t1 = 1;
  for (let k = 0; k < 3; k++) {
    const d = b[k]! - a[k]!;
    if (Math.abs(d) < 1e-9) {
      if (a[k]! < x.lo[k]! || a[k]! > x.hi[k]!) return null;
      continue;
    }
    let u = (x.lo[k]! - a[k]!) / d;
    let v = (x.hi[k]! - a[k]!) / d;
    if (u > v) [u, v] = [v, u];
    t0 = Math.max(t0, u);
    t1 = Math.min(t1, v);
    if (t0 > t1) return null;
  }
  return t0;
}

const inRect = (r: Rect, x: number, z: number, m = 0): boolean => x > r[0] - m && x < r[2] + m && z > r[1] - m && z < r[3] + m;

/**
 * The checks of one stage's lenses: in the room, out of the pieces, nothing of the room between them and the subjects
 * (each lens's own when it names them).
 */
function checkLenses(lenses: Record<string, { eye: Vec3; target: Vec3; mm: number; sees?: readonly string[] }>, room: Rect, pieces: Box[], all: ReadonlyArray<{ name: string; at: Vec3 }>): string[] {
  const bad: string[] = [];
  for (const [role, l] of Object.entries(lenses)) {
    const subjects = l.sees ? all.filter((s) => l.sees!.includes(s.name)) : all;
    const [x, y, z] = l.eye;
    if (!inRect(room, x, z, -0.05)) bad.push(`${role} outside the room`);
    if (y > CEILING) bad.push(`${role} in the ceiling`);
    for (const p of pieces) if (x > p.lo[0] - 0.05 && x < p.hi[0] + 0.05 && z > p.lo[2] - 0.05 && z < p.hi[2] + 0.05 && y > p.lo[1] - 0.05 && y < p.hi[1] + 0.08) bad.push(`${role} in ${p.name}`);
    for (const s of subjects) {
      const len = Math.hypot(s.at[0] - x, s.at[1] - y, s.at[2] - z);
      // A subject outside the frame is not hidden by anything (the frame's half-diagonal, generously).
      const v = [l.target[0] - x, l.target[1] - y, l.target[2] - z];
      const cos = (v[0]! * (s.at[0] - x) + v[1]! * (s.at[1] - y) + v[2]! * (s.at[2] - z)) / (Math.hypot(v[0]!, v[1]!, v[2]!) * len);
      if (cos < Math.cos(Math.atan((24 / l.mm) * 1.05))) continue;
      for (const p of pieces) {
        const t = hit(l.eye, s.at, p);
        if (t !== null && t * len < len - 0.06) bad.push(`${p.name} hides ${s.name} from ${role}`);
      }
    }
  }
  return bad;
}

const lensesOf = (shots: Record<string, unknown>): Record<string, { eye: Vec3; target: Vec3; mm: number }> =>
  Object.fromEntries(Object.entries(shots).flatMap(([role, c]) => {
    const l = c && !Array.isArray(c) ? LENSES.get(c as CameraEntity) : undefined;
    return l ? [[role, l]] : [];
  }));

const session = (position: 'couch_sit' | 'behind_chair', dress: 'underwear' | 'bare', body: 'normal' | 'skinny' | 'built' | 'fit' = 'normal'): LiveSession =>
  new LiveSession({ him: { ...DEFAULT_LOOK, body }, dress, preset: 'day', seed: 5, position, girls: ['sophie'], ...(position === 'behind_chair' ? { place: 'table_end' } : {}) });

const COUCH_SUBJECTS: ReadonlyArray<{ name: string; at: Vec3 }> = [
  { name: 'her head', at: [-5.8, 1.42, 1.85] }, { name: 'her hips', at: [-5.8, 0.78, 1.88] }, { name: 'his face', at: [-5.8, 0.62, 1.8] },
  { name: 'his chest', at: [-5.45, 0.66, 1.8] }, { name: 'his knees', at: [-4.85, 0.62, 1.8] },
];

describe('the couch real sit (movie night) as the lean runtime plays it', () => {
  it('has every lens inside the living room, clear of its furniture, and nothing hides the two of them', () => {
    const live = session('couch_sit', 'underwear');
    // The session takes the coffee table, its books and the throw pillows away (the lean house hides them).
    expect(boxes(live.doc, 'living').map((p) => p.name)).not.toEqual(expect.arrayContaining(['Coffee table']));
    expect(checkLenses(lensesOf(live.stage.shots), ROOMS.living, boxes(live.doc, 'living'), COUCH_SUBJECTS)).toEqual([]);
  }, 30_000);

  it('keeps the Bare camera rule on every lens (one coverage for every dress level)', () => {
    const live = session('couch_sit', 'bare');
    expect(Object.keys(bareShots(live.stage)).sort()).toEqual(Object.keys(live.stage.shots).sort());
    const her = live.stage.bare![0]!;
    for (const [role, l] of Object.entries(lensesOf(live.stage.shots))) expect(bareSafe(l, her), role).toBe(true);
    docs.load(live.doc);
    live.beat(5, 'puff', 'sniff');
    live.beat(12, 'deadly', 'gag');
    expect(docs.store.getState().doc.timeline.cameraTrack.length).toBeGreaterThan(2);
  }, 30_000);
});

describe('dinner behind her chair at the table\'s end as the lean runtime plays it', () => {
  it('seats her sideways on the end chair facing east, him on all fours behind her by his body', () => {
    const live = session('behind_chair', 'underwear', 'built');
    expect(live.her.attachment?.target).toEqual({ type: 'object', id: live.doc.order.find((id) => live.doc.entities[id]?.name === TABLE_END.piece) });
    expect(HER_YAW - TABLE_END.yaw).toBe(-80);
    expect(live.man.attachment?.pose).toBe('kneel');
    expect(live.man.transform.position[0]).toBeCloseTo(TABLE_END.at[0] - KNEES.built, 3);
    expect(KNEES.skinny).toBeLessThan(KNEES.normal);
    expect(KNEES.built).toBeGreaterThan(KNEES.normal);
    expect(live.stage.afterActivity).toBe('eat');
  }, 30_000);

  it('has every lens inside the kitchen, clear of its furniture, and nothing hides the two of them', () => {
    const live = session('behind_chair', 'underwear');
    const pieces = boxes(live.doc, 'kitchen');
    expect(pieces.map((p) => p.name)).toEqual(expect.arrayContaining(['Dining table', 'Her chair (back)', 'Kitchen island']));
    const subjects = Object.entries(TABLE_SUBJECTS).map(([name, at]) => ({ name, at }));
    expect(checkLenses(tableLenses(), ROOMS.kitchen, pieces, subjects)).toEqual([]);
    // His body from his face to his feet on open floor (clear of the table, the other chairs, the island).
    for (let back = 0.3; back <= 1.25; back += 0.05) {
      for (const side of [-0.18, 0, 0.18]) {
        const [x, , z] = fromChair(-back, 0, side - 0.13);
        for (const p of pieces.filter((q) => !q.name.startsWith('Her chair'))) expect(x > p.lo[0] && x < p.hi[0] && z > p.lo[2] && z < p.hi[2], `his body at ${back.toFixed(2)} in ${p.name}`).toBe(false);
      }
    }
  }, 30_000);

  it('keeps the Bare camera rule on every lens and writes its cuts', () => {
    const live = session('behind_chair', 'bare');
    expect(Object.keys(bareShots(live.stage)).sort()).toEqual(Object.keys(live.stage.shots).sort());
    for (const [role, l] of Object.entries(tableLenses())) expect(bareSafe(l, TABLE_HER), role).toBe(true);
    docs.load(live.doc);
    for (const [at, answer] of [[5, 'sniff'], [12, 'gag'], [19, 'tapout']] as const) live.beat(at, 'puff', answer);
    expect(docs.store.getState().doc.timeline.cameraTrack.length).toBeGreaterThan(3);
  }, 30_000);
});
