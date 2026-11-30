// The judge of a rated session on the lean runtime (E3A; the studio's scene/judge.ts): Marco (or another guy named by the
// request) stands by the stage, dressed, watching; he never takes part. Drawn from his own modular parts like Luca
// (data/guyLean.ts), on the roam idle of his body; on the floor's rug west of his head, elsewhere beside the stage's
// centre. He leaves with the session. No React.
import type { GuyId, SessionRequest } from '../core/contracts.ts';
import type { HisLook } from '../core/types.ts';
import { guyLookBeside } from '../data/guyLean.ts';
import { loadPack } from './assets.ts';
import { himParts, himSets } from './cast.ts';
import { LeanCharacter } from './character.ts';
import { clipOf, clipSet } from './clips.ts';
import type { LeanWorld } from './world.ts';

export interface Judge {
  tick: (dt: number) => void;
  leave: () => void;
}

/** A rated session's guys watch and rate (they are never on the floor). */
export const judging = (req: SessionRequest): boolean => req.mode === 'rate' && !!req.guys?.length;

const RUG = { x: -7.1, z: 2.4 };

export async function placeJudge(w: LeanWorld, id: GuyId, player: HisLook, focus: readonly number[]): Promise<Judge> {
  const look = guyLookBeside(id, player);
  const [pack, set] = await Promise.all([loadPack(), clipSet(himSets(look).roam)]);
  const c = await LeanCharacter.load(id, himParts(pack, look, 'dressed', 'roam'));
  const rug = w.house?.roomAt(focus[0]!, focus[2]!, 0)?.id === 'living';
  const want = rug ? RUG : { x: focus[0]! - 1.25, z: focus[2]! + 0.9 };
  const at = w.house?.navOf(0)?.nearestWalkable(want.x, want.z) ?? want;
  c.group.position.set(at.x, 0, at.z);
  c.group.rotation.set(0, Math.atan2(focus[0]! - at.x, focus[2]! - at.z), 0);
  c.play(clipOf(set, 'idle'), { fade: 0 });
  c.update(0);
  w.scene.add(c.group, c.shadow);
  return {
    tick: (dt) => c.update(dt),
    leave: () => {
      w.scene.remove(c.group, c.shadow);
    },
  };
}
