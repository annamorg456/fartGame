// The judge in a session (docs/GAME_PLAN.md §8, §9 chapter 4: "a guy is the judge"): the contest's rated round has
// Marco standing by the stage, dressed, arms crossed, watching the girl on him; he never takes part and never farts.
// The floor face-sit puts him at the west side of the rug (behind the close-ups, in the wide); any other stage beside
// its centre.
import type { CharacterEntity, Vec3 } from '../../document/types.ts';
import type { LongFilm } from '../../../tools/longFilms/kit.ts';
import type { GuyId, PositionId } from '../core/contracts.ts';
import { makeGuy } from './cast.ts';
import type { Stage } from './stages/types.ts';

/** Where a judge stands for a position (the floor's rug: west of his head, clear of the cameras south of the line). */
const SPOTS: Partial<Record<PositionId, readonly Vec3[]>> = {
  floor_facesit: [[-7.05, 0, 3.45], [-7.1, 0, 2.1]],
};

const yawTo = (from: Vec3, to: Vec3): number => (Math.atan2(to[0] - from[0], to[2] - from[2]) * 180) / Math.PI;

/** The judges of a rated session, standing by the stage and watching. */
export function placeJudges(t: LongFilm, stage: Stage, position: PositionId, judges: readonly GuyId[]): CharacterEntity[] {
  return judges.map((id, i) => {
    const spot = SPOTS[position]?.[i] ?? ([stage.focus[0] - 1.25 - i * 0.7, 0, stage.focus[2] + 0.9] as Vec3);
    const c = makeGuy(t, id, 'dressed', 'roam');
    const yaw = Math.round(yawTo(spot, stage.focus) * 10) / 10;
    c.attachment = null;
    c.transform.position = [...spot];
    c.transform.rotationDeg = [0, yaw, 0];
    c.pose.clipId = 'clip.idle_cross_arms';
    t.lookAt(c, [stage.focus[0], stage.focus[1] + 0.3, stage.focus[2]]);
    return c;
  });
}
