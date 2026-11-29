// Dinner, behind her seat ("Dinner judges", tools/longFilms/dinnerJudges.ts): at the dining table the girls sit on
// backless stools (a chair's back would be between his face and her), eating; he is on all fours behind the stool of
// the girl whose turn it is, his face at seat height, 0.1 m behind her back (knees 0.88 m behind the stool), she sits
// back on it. A turn: he crawls over to the next girl's stool (under a cut). Cameras beside and behind her, his face from
// the open side of her stool, her face over the table head-and-shoulders only. W3: place 'table_end' is the lean
// runtime's dinner (stages/tableEnd.ts: its house has the dining chairs baked in; she sits sideways on the end chair).
import type { CameraEntity, CharacterEntity, Vec3 } from '../../../document/types.ts';
import { pose } from '../../../../tools/boxFilmBuilder.ts';
import { floorKneel } from '../../../../tools/partyFilm/attach.ts';
import type { ShotSet } from '../../../../tools/longFilms/shots.ts';
import { EAT_CLIP } from '../../data/activities.ts';
import { makeGirl, makeHim } from '../cast.ts';
import { aimPov, povCamera } from './pov.ts';
import { tableEndStage } from './tableEnd.ts';
import { cam16, cur, type Stage, type StageInput } from './types.ts';

/**
 * The stools (where the chairs stood): the west side first, so two girls sit side by side facing east (the cameras on
 * the west side see both from behind or beside), a third and fourth across the table.
 */
const STOOLS: ReadonlyArray<{ chair: string; at: Vec3; yaw: number }> = [
  { chair: 'Dining chair (west 1)', at: [-2.42, 0, -3.95], yaw: 90 },
  { chair: 'Dining chair (west 2)', at: [-2.42, 0, -3.05], yaw: 90 },
  { chair: 'Dining chair (east 1)', at: [-0.88, 0, -3.95], yaw: -90 },
  { chair: 'Dining chair (east 2)', at: [-0.88, 0, -3.05], yaw: -90 },
];
/** She sits this far back on her stool (m): her bottom over its back edge, against his face. */
const SIT_BACK = 0.05;
/** His knees behind the stool (all fours: his head 0.68 m ahead of his knees). */
const KNEES = 0.88;

const r3 = (v: number): number => Math.round(v * 1000) / 1000;
const facing = (yaw: number): Vec3 => [r3(Math.sin((yaw * Math.PI) / 180)), 0, r3(Math.cos((yaw * Math.PI) / 180))];
const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [r3(a[0] + b[0] * k), r3(a[1] + b[1] * k), r3(a[2] + b[2] * k)];

export function chairStage(o: StageInput): Stage {
  if (o.place === 'table_end') return tableEndStage(o);
  const t = o.t;
  for (const s of STOOLS) t.removePiece(s.chair);
  t.removePiece('Vase (dining)');
  const man = makeHim(t, o.him, o.dress, 'session');
  const girls = o.girls.map((g) => makeGirl(t, g, o.dress, 'session'));
  const stools = girls.map((_, i) => t.prop('prop.stool', `Stool ${i + 1}`, STOOLS[i % STOOLS.length]!.at, STOOLS[i % STOOLS.length]!.yaw));
  girls.forEach((w, i) => {
    const s = STOOLS[i % STOOLS.length]!;
    const a = t.seatOn(stools[i]!.name, 'seat', 'clip.sit_couch');
    a.offset = [0, 0, -SIT_BACK];
    w.attachment = structuredClone(a);
    w.pose.clipId = 'clip.sit_couch';
    t.attachAt(w, 0, a, pose(s.at, s.yaw), 'clip.sit_couch');
    // They keep eating through it.
    t.block(w, 'upper', EAT_CLIP, 0.6 + i * 0.7, o.duration - 2, { loop: true, weight: 0.85, blendIn: 0.4, blendOut: 0.4 });
    t.lookAt(w, [-1.65, 0.78, -3.5]);
  });
  t.prop('prop.cooking_pot', 'Pot of beans', [-1.65, 0.75, -3.5], 0);
  girls.forEach((_, i) => {
    const s = STOOLS[i % STOOLS.length]!;
    t.prop('prop.dinner_plate', `Plate ${i + 1}`, add(add(s.at, facing(s.yaw), 0.42), [0, 0.75, 0]), s.yaw + 10);
  });
  const kneelBehind = (i: number, at: number): void => {
    const s = STOOLS[i % STOOLS.length]!;
    const f = facing(s.yaw);
    const knees = add(s.at, f, -KNEES);
    const a = floorKneel(knees, f, 'clip.all_fours');
    if (at < 0.05) {
      man.attachment = structuredClone(a);
      man.pose.clipId = 'clip.all_fours';
      man.transform.position = [...knees];
    }
    t.attachAt(man, at, a, pose(knees, s.yaw), 'clip.all_fours');
    t.lookAt(cur(t, man), add(s.at, [0, 0.5, 0]));
  };
  kneelBehind(0, 0);
  const shots = cameras(t, 0);
  let rider: CharacterEntity = girls[0]!;
  const stage: Stage = {
    man, girls, guys: [], shots, opening: shots.wide, pov: hisEyes(t, man, girls[0]!), posture: 'sitting', rider: null, riderY: 0,
    focus: add(STOOLS[0]!.at, facing(STOOLS[0]!.yaw), -0.2), after: { x: -3.4, z: -2.2, yaw: 90 }, afterActivity: 'eat',
    bare: girls.map((_, i) => ({ at: add(STOOLS[i % STOOLS.length]!.at, [0, 0.5, 0]), facing: facing(STOOLS[i % STOOLS.length]!.yaw), shoulderY: 1.0 })),
    swap: (g, at) => {
      const i = girls.indexOf(g);
      if (i < 0 || g === rider) return;
      kneelBehind(i, at);
      rider = g;
      aimPov(t, stage.pov, g);
      // The coverage keeps the same names; the lenses move to her stool.
      const next = cameras(t, i);
      for (const role of Object.keys(next) as Array<keyof ShotSet>) {
        const from = next[role];
        const to = stage.shots[role];
        if (!from || !to || Array.isArray(from) || Array.isArray(to)) continue;
        t.doc.entities[to.id] = { ...from, id: to.id, name: to.name };
        delete t.doc.entities[from.id];
        t.doc.order = t.doc.order.filter((x) => x !== from.id);
      }
    },
  };
  return stage;
}

/** The station round stool `i`: his face from the open side, her from beside and behind, the wide over the table. */
function cameras(t: StageInput['t'], i: number): ShotSet {
  const s = STOOLS[i % STOOLS.length]!;
  const f = facing(s.yaw);
  const back: Vec3 = [-f[0], 0, -f[2]];
  // The open side: away from the table's middle (z −3.5).
  const side: Vec3 = [0, 0, s.at[2] < -3.5 ? -1 : 1];
  const p = s.at;
  const cam = (name: string, eye: Vec3, target: Vec3, mm: number): CameraEntity => cam16(t, name, eye, target, mm);
  const seat = add(p, [0, 0.52, 0]);
  return {
    // Inside the kitchen: 0.9 m to the open side at most (1.5 m put the north stools' wide through the north wall).
    wide: cam('The dinner · wide', add(add(add(p, back, 2.0), side, 0.85), [0, 1.65, 0]), add(add(p, f, 0.5), [0, 0.6, 0]), 20),
    face: cam('His face at her seat', add(add(add(p, side, 0.8), back, 0.6), [0, 0.66, 0]), add(add(p, back, 0.2), [0, 0.52, 0]), 32),
    profileL: cam('His side profile', add(add(add(p, side, 0.72), back, 0.32), [0, 0.55, 0]), add(add(p, back, 0.3), [0, 0.5, 0]), 45),
    front: cam('Her at the table, from the side', add(add(p, side, 1.3), [0, 1.0, 0]), add(p, [0, 0.75, 0]), 30),
    herFace: cam('Her face over the table', add(add(add(p, f, 1.05), side, 0.25), [0, 1.18, 0]), add(p, [0, 1.12, 0]), 50),
    feet: cam('His legs', add(add(add(p, back, 1.9), side, 0.7), [0, 0.6, 0]), add(add(p, back, 1.0), [0, 0.3, 0]), 35),
    twoShot: cam('Side on', add(add(add(p, side, 2.0), back, 0.4), [0, 0.85, 0]), add(add(p, back, 0.4), [0, 0.5, 0]), 26),
    overShoulder: cam('Over her shoulder, down at him', add(add(add(p, f, 0.15), side, 0.35), [0, 1.4, 0]), add(add(p, back, 0.45), [0, 0.45, 0]), 28),
    top: cam('From above', add(add(p, back, 0.55), [0, 2.1, 0]), seat, 24),
  };
}

/**
 * His view on all fours at her seat (off with Bare): his face is a hand from her back (a lens there saw only her waistband),
 * so just over and behind his head (his own axes: he crawls round), up her back to her head.
 */
function hisEyes(t: StageInput['t'], man: CharacterEntity, her: CharacterEntity): CameraEntity {
  const s = STOOLS[0]!;
  return povCamera(t, man, her, { eyes: add(add(s.at, facing(s.yaw), -0.22), [0, 0.55, 0]), offset: [0, 0.2, -0.15], space: 'target', bone: 'head', mm: 22 });
}
