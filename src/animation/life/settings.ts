// QR4 (SPEC §43.4): the life and gaze settings of a character (Properties → Life and gaze), stored as
// `CharacterEntity.life` (absent = the defaults: idle life, fidgets, gaze and state blinks on, Liveliness 0.5, not
// looking at whoever talks). Writing the defaults back removes the field. Pure.

export interface LifeSettings {
  /** The additive idle life layer: weight shifts, micro head motion, shoulder settles, finger fidgets. */
  idle: boolean;
  /** Calm (0) ↔ fidgety (1): amplitudes of the idle life and how often fidgets come. */
  liveliness: number;
  /** Occasional larger fidgets from the pool that fits the posture (derived blocks). */
  fidgets: boolean;
  /** Eye saccades, glances with the eyes leading the head, gaze aversion and convergence. */
  gaze: boolean;
  /** Eyes and head turn to whoever talks (another character's voice line). */
  speakers: boolean;
  /** Blink rate by state (talking, nervous, staring), half blinks, slow blinks when tired or relieved. */
  blinks: boolean;
}

export const DEFAULT_LIFE: Readonly<LifeSettings> = {
  idle: true, liveliness: 0.5, fidgets: true, gaze: true, speakers: false, blinks: true,
};

const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);
const num = (v: unknown, fallback: number, lo: number, hi: number): number =>
  (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback);

/** The settings of a character (defaults where absent or invalid). */
export function lifeOf(entity: { life?: Partial<LifeSettings> | undefined }): LifeSettings {
  const p = entity.life;
  if (!p) return { ...DEFAULT_LIFE };
  return {
    idle: bool(p.idle, DEFAULT_LIFE.idle),
    liveliness: num(p.liveliness, DEFAULT_LIFE.liveliness, 0, 1),
    fidgets: bool(p.fidgets, DEFAULT_LIFE.fidgets),
    gaze: bool(p.gaze, DEFAULT_LIFE.gaze),
    speakers: bool(p.speakers, DEFAULT_LIFE.speakers),
    blinks: bool(p.blinks, DEFAULT_LIFE.blinks),
  };
}

/** Settings with a partial change applied. */
export function mergeLife(current: LifeSettings, change: Partial<LifeSettings>): LifeSettings {
  return lifeOf({ life: { ...current, ...change } });
}

export function isDefaultLife(p: LifeSettings): boolean {
  return (Object.keys(DEFAULT_LIFE) as Array<keyof LifeSettings>).every((k) => p[k] === DEFAULT_LIFE[k]);
}
