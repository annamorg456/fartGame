// The dutch oven (W4; scene/stages/bed.ts dutchOvenStage, the films' "Dutch oven: on her side"): she lies on her side
// on the bed's south half, he lies on his front with his cheek on her hip, the duvet over them (duvet.ts: it puffs at
// her farts, the gas leaks at its hems). Its beat library `session-dutch-<body>` with the duvet baked over them
// (tools/gamePack/positionSets.ts, duvetBake.ts); the stink model's dutch oven (0.7 a fart, build-up 0.35).
import { Duvet, type DuvetMeta } from './duvet.ts';
import type { LeanPosition, PositionStage } from './types.ts';

/** A position under the duvet: the set's baked cloth over them, her farts trapped under it. */
export async function underDuvet({ world, set, player }: Parameters<NonNullable<LeanPosition['enter']>>[0]): Promise<PositionStage | null> {
  const meta = set.meta['setup/him']?.duvet as DuvetMeta | undefined;
  if (!meta) {
    console.warn(`${set.name}: no duvet baked (npm run pipeline -- game-pack anims --only session:dutch_oven,dutch_flat)`);
    return null;
  }
  const duvet = await Duvet.show(world, meta);
  // Her farts stay under it: the duvet puffs, the gas comes out at the hems (not a cloud at her hips).
  player.fartCloud = (kind, size) => duvet.fart(kind, size);
  return {
    frame: (dt) => duvet.frame(dt),
    leave: () => {
      player.fartCloud = null;
      duvet.remove();
    },
  };
}

export const dutchOven: LeanPosition = {
  id: 'dutch_oven',
  set: (look) => `session-dutch-${look.body}`,
  after: { at: { x: 0.9, z: 1.6, yaw: -90 }, activity: 'phone' },
  enter: underDuvet,
};
