// Every girl in the sessions (E3B, the visual pass): the beat libraries are baked on Sophie and the others play her part
// on their own bodies (E2A D6), so a fuller seat or thicker clothes put his nose in them. Measured on the baked bodies and
// clips in the browser (his nose to her skin and her clothes, per position, against Sophie's): Kiki within 5 mm of Sophie;
// Elena 1.2 to 4 cm closer wherever her seat is on or before his face (couch, real sit, bed, dinner, closet); Maya's skin
// as Sophie's, her sweatpants 2 to 4 cm thicker when Dressed. A shift of her body that gives Sophie's distances back, up
// and forward (away from a face behind her). Pure.
import type { FartGirlId, PositionId } from '../core/contracts.ts';
import type { DressLevel } from '../core/types.ts';

export interface GirlShift {
  /** Metres up, and ahead of her. */
  up: number;
  ahead: number;
}

type Fit = Partial<Record<PositionId, Partial<GirlShift>>>;

const SKIN: Partial<Record<FartGirlId, Fit>> = {
  elena: {
    floor_facesit: { up: 0.008 }, couch_sit: { up: 0.02 }, real_sit: { up: 0.025 }, bed_facesit: { up: 0.008 },
    behind_chair: { ahead: 0.03 }, all_fours: { up: 0.008, ahead: 0.004 },
  },
};
/** More when she is Dressed (Maya's sweatpants). */
const DRESSED: Partial<Record<FartGirlId, Fit>> = {
  maya: {
    floor_facesit: { up: 0.018 }, couch_sit: { up: 0.006 }, real_sit: { up: 0.015 }, bed_facesit: { up: 0.022 },
    behind_chair: { ahead: 0.012 }, all_fours: { up: 0.008, ahead: 0.014 },
  },
};

export function girlShift(girl: string, position: PositionId, dress: DressLevel): GirlShift {
  const a = SKIN[girl as FartGirlId]?.[position];
  const b = dress === 'dressed' ? DRESSED[girl as FartGirlId]?.[position] : undefined;
  return { up: (a?.up ?? 0) + (b?.up ?? 0), ahead: (a?.ahead ?? 0) + (b?.ahead ?? 0) };
}
