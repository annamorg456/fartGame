// The Sniff cut scene (docs/GAME_PLAN.md §4.1, the user's addition): she just farted; the camera moves, he walks over,
// kneels behind her (standing at the stove, the fridge, the sink, the mirror, the window, the laundry), kneels beside
// her chair (the desk, the table) or her bed, or sits beside her on the couch; he sniffs first, reacts (by his meter:
// a pleased "mmm" when he can take more, a cough near his limit), she looks back with a smirk, he gets up. Every staging
// has its own camera move. A short document built with the film kit like a film (walks, attach keys, cuts, moves),
// played through the scene-camera view; free roam picks up where it ends. Free roam's dress (never Bare here), any girl
// but the sister. The other girls in the house stand by in their spots (hidden when they are where he goes).
import type { LongFilm } from '../../../tools/longFilms/kit.ts';
import type { GirlId } from '../core/contracts.ts';
import { rand } from '../core/random.ts';
import { silentCloud } from '../session/fartWriter.ts';
import { makeGirl, makeHim, parkOthers } from './cast.ts';
import { gameFilm, roamFurniture } from './house.ts';
import { couch, seatedChair, onBed } from './sniffSeated.ts';
import { standing } from './sniffStanding.ts';
import { type Cam, type SniffInput, type SniffScene } from './sniffKit.ts';

export type { SniffInput, SniffScene } from './sniffKit.ts';

export function buildSniffScene(o: SniffInput): SniffScene {
  const t = gameFilm('Pass Out · sniff', o.preset, 30);
  roamFurniture(t);
  const man = makeHim(t, o.him, o.dress, 'roam');
  const her = makeGirl(t, o.girl, o.dress, 'roam');
  const nearby = standBy(t, o);
  parkOthers(t, [o.girl, ...nearby], o.dress);
  const r = rand(o.seed);
  const cam: Cam = (name, eye, target, mm) => {
    const c = t.shotCamera(name, eye, target, mm);
    c.aspect = '16:9';
    return c;
  };
  // The cloud she left still hangs at her hips (no sound: the fart was heard in free roam).
  silentCloud(t.doc, her.id, 0.05, r);
  const s = o.spot;
  const scene = o.stoodUp ? standing(t, man, her, o, cam)
    : s.seat?.piece === 'Couch' ? couch(t, man, her, o, cam)
    : s.seat && s.seat.anchor.startsWith('lie_') ? onBed(t, man, her, o, cam)
      : s.seat ? seatedChair(t, man, her, o, cam)
        : standing(t, man, her, o, cam);
  t.doc.timeline.duration = scene.duration;
  return { doc: t.doc, ...scene };
}

/** The other girls in the house stay in their spots (seated or standing, static), unless near where he goes. */
function standBy(t: LongFilm, o: SniffInput): GirlId[] {
  const out: GirlId[] = [];
  const herAt = o.spot.stand.at;
  for (const other of o.others ?? []) {
    if (other.id === o.girl) continue;
    const at = other.spot.stand.at;
    // Too close to the action (he walks or kneels there): she is left out of the scene.
    if (Math.hypot(at[0] - herAt[0], at[2] - herAt[2]) < 1.6) continue;
    const c = makeGirl(t, other.id, o.dress, 'roam');
    if (other.spot.seat) t.seat(c, other.spot.seat.piece, other.spot.seat.anchor, other.spot.clip);
    else {
      c.transform.position = [at[0], 0, at[2]];
      c.transform.rotationDeg = [0, other.spot.stand.yaw, 0];
      c.pose.clipId = other.spot.clip;
    }
    if (other.spot.handProp) c.pose.handProp = other.spot.handProp;
    out.push(other.id);
  }
  return out;
}

