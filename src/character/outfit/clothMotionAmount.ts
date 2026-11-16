// The per-character Clothing motion amount (QR9, SPEC §43.9): 0 = garments as skinned (no swing, no wrinkles),
// 1 = natural, up to 2 = floppy. Keyframeable (timeline param `character.clothMotion`); absent on an entity = 1. Pure.

export const DEFAULT_CLOTH_MOTION = 1;
export const CLOTH_MOTION_RANGE = [0, 2] as const;

export const clampClothMotion = (v: number | undefined): number =>
  Number.isFinite(v) ? Math.min(CLOTH_MOTION_RANGE[1], Math.max(CLOTH_MOTION_RANGE[0], v as number)) : DEFAULT_CLOTH_MOTION;
