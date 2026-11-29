// The seat box (E2B; scene/stages/seatBox.ts, the films' "Seat box" and "Gamer girl"): in the game room facing the TV, the
// seat box chair (its seat a U round his head) and a narrow bench in front of it; he lies on the bench, his head in the
// U, his wrists cuffed under it; she sits on the chair over his face facing along his body, her feet flat either side.
// Its beat library `session-seat_box-<body>` with the chair and the bench baked as the set's props (propsBake.ts), drawn
// while it plays; the game room's bean bag (where the bench stands: the bake's `gameroom:fabric`) is hidden meanwhile.
import { StageProps } from './props.ts';
import type { LeanPosition, PositionStage } from './types.ts';

interface PropsMeta { glb: string; hide?: string[] }

export const seatBox: LeanPosition = {
  id: 'seat_box',
  set: (look) => `session-seat_box-${look.body}`,
  after: { at: { x: 5.2, z: -2.2, yaw: 180 }, activity: 'phone' },
  async enter({ world, set }): Promise<PositionStage | null> {
    const meta = set.meta['setup/him']?.props as PropsMeta | undefined;
    const house = world.house;
    if (!meta || !house) {
      console.warn(`${set.name}: no seat box props baked (npm run pipeline -- game-pack anims --only session:seat_box)`);
      return null;
    }
    const props = await StageProps.load(world, meta.glb);
    const hide = meta.hide ?? [];
    for (const m of hide) house.hideBaked(m, true);
    return {
      leave: () => {
        for (const m of hide) house.hideBaked(m, false);
        props.remove();
      },
    };
  },
};
