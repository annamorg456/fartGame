// What a cough adds to his baked reaction (docs/GAME_FEEDBACK.md 6): a DEADLY fart makes him cough; from meter 70 every
// fart's answer is gag and cough together (both sounds and both animations). The beat libraries are baked with his
// sniff, his face and his body; on the lean runtime the voices after his sniff are replaced by these, and each cough is
// a quick double nod of his head over the baked pose (engine/scenePlayer.ts, LeanCharacter.jolt). Pure.
import type { Answer } from './session.ts';

/** The baked beat of each answer (tools/gamePack/anims.ts BEATS order): a cough plays the deadly fart's beat. */
export const BEAT_OF: Readonly<Record<Answer, number>> = { sniff: 0, enjoy: 1, none: 2, gag: 3, protest: 4, cough: 4, tapout: 5 };

export interface ReactionPlan {
  /** His voices after the sniff (seconds in the part), instead of the baked ones. */
  voices: ReadonlyArray<{ t: number; sound: 'lib.cough_m' | 'lib.gag_m' }>;
  /** The coughs' nods (seconds in the part). */
  coughs: readonly number[];
}

/** The baked voices a plan replaces (his sniffs and sighs stay). */
export const REPLACED: ReadonlySet<string> = new Set(['lib.cough_m', 'lib.gag_m', 'lib.gasp_m', 'lib.disgust_m', 'lib.mmm_m']);

/** Seconds after his first sniff before the first sound of it. */
const AFTER_SNIFF = 0.95;

/** The plan for an answer whose first sniff sounds at `sniffAt` (null: the baked reaction as it is). */
export function reactionPlan(answer: Answer, sniffAt: number): ReactionPlan | null {
  const t = sniffAt + AFTER_SNIFF;
  switch (answer) {
    case 'cough':
      return { voices: [{ t, sound: 'lib.cough_m' }, { t: t + 1.5, sound: 'lib.cough_m' }], coughs: [t, t + 1.5] };
    case 'gag':
    case 'tapout':
      return { voices: [{ t, sound: 'lib.gag_m' }, { t: t + 0.75, sound: 'lib.cough_m' }, { t: t + 2.4, sound: 'lib.cough_m' }], coughs: [t + 0.75, t + 2.4] };
    default:
      return null;
  }
}

/** Two quick nods, the second smaller: how far his head is into them at `t` (0 to 1). */
export function coughNod(t: number, coughs: readonly number[]): number {
  let out = 0;
  for (const at of coughs) {
    for (const [start, size] of [[at + 0.08, 1], [at + 0.46, 0.65]] as const) {
      const k = (t - start) / 0.3;
      // Fast down, slower back.
      if (k > 0 && k < 1) out = Math.max(out, size * (k < 0.3 ? Math.sin((k / 0.3) * (Math.PI / 2)) : Math.cos(((k - 0.3) / 0.7) * (Math.PI / 2))));
    }
  }
  return out;
}
