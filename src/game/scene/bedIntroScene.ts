// The bed face-sit's intro cut scene (W4; the user, docs/work/W6-session-place-and-bare.md §3: "if i say lie me down,
// or a session starts in any case, there has to be the cutscene ... she, still standing, goes over him, then, before
// her sitting, the camera switches to pov, and she sits, wait two seconds"). Bedtime: he lies on the bed (he went to
// bed), she stands on the mattress over his chest facing his feet:
//   1. her head and shoulders, a smirk, while she says her line (the game shows it from the meta's `line`);
//   2. the bed's wide: she stands over him;
//   3. just before she sits the camera is on his eyes looking up at her (the game shows `pov` from `marks.pov`; with
//      Bare there is no POV: the camera track has a side shot there), and she sits back onto his face (the kit's derived
//      sit-down into the session's seat, stages/bed.ts bedSeat, her legs crouching);
//   4. two seconds on that view; the session's setup follows from her seated.
// Baked as the bed set's `intro` part (tools/gamePack/positionSets.ts) with W6's meta names, so W6's SessionIntro plays it
// after the merge (engine/positions/intro.ts plays it on this branch). There is no climbing clip yet: the scene opens
// with her already up on the bed.
import type { CameraEntity, CharacterEntity, SceneDoc, Vec3 } from '../../document/types.ts';
import { pose } from '../../../tools/boxFilmBuilder.ts';
import { filmLook } from '../../../tools/filmLook.ts';
import type { FartGirlId } from '../core/contracts.ts';
import type { DressLevel, HisLook } from '../core/types.ts';
import type { Lens } from '../session/bareSafe.ts';
import { makeGirl, makeHim, parkOthers } from './cast.ts';
import { gameFilm, type LightingPreset } from './house.ts';
import { BED_POV, bedSeat, bedSeatY, layOnBed } from './stages/bed.ts';
import { povCamera } from './stages/pov.ts';

export interface BedIntroInput {
  him: HisLook;
  dress: DressLevel;
  preset: LightingPreset;
  /** The girl on him (Sophie by default; never the sister). */
  girl?: FartGirlId;
  seed: number;
}

export interface BedIntroScene {
  doc: SceneDoc;
  duration: number;
  him: CharacterEntity;
  her: CharacterEntity;
  pov: CameraEntity;
  /** Scene seconds: her line from `line` to `lineEnd`, his eyes on air from `pov`, her seat key `sit`. */
  marks: { line: number; lineEnd: number; pov: number; sit: number };
  /** The film lenses with where she is while each is on air (the Bare camera rule's check: standing on the bed or seated). */
  lenses: Array<{ name: string; lens: Lens; standing: boolean }>;
}

/** Where she stands on the mattress: over his upper chest, facing his feet (+X), her feet either side of him. */
export const BED_STAND: Vec3 = [-0.62, 0.56, 2.57];
const FACING = 90;
const LINE_END = 2.4;
/** Her seat key (the derived sit-down plays clip.sit_down for SIT_DOWN after it), his eyes a moment before. */
const SIT = 3.7;
const SIT_DOWN = 1.3;
const HOLD = 2.0;

/** The scene's lenses: her face head-and-shoulders from his feet' side (she stands tall on the bed), the wide, a side shot. */
export const BED_INTRO_LENSES: Readonly<Record<'herFace' | 'wide' | 'sitting', { name: string; lens: Lens }>> = {
  // Standing on the bed her eyes are about 2.27 m up, her collarbones 2.0 m: a long lens on her eyes from the front.
  herFace: { name: 'Bedtime · her face', lens: { eye: [0.35, 2.14, 2.7], target: [-0.6, 2.27, 2.57], mm: 55 } },
  wide: { name: 'Bedtime · on the bed', lens: { eye: [-0.45, 1.95, 4.95], target: [-0.5, 1.4, 2.65], mm: 20 } },
  // From the south, level with her hips as she sits (the Bare view at the POV mark: a side view).
  sitting: { name: 'Bedtime · she sits down', lens: { eye: [-0.55, 1.5, 4.6], target: [-0.75, 1.45, 2.6], mm: 28 } },
};

/**
 * His eyes in the intro: the session's lens (stages/bed.ts BED_POV) further along him, so looking up at her standing
 * over his chest stays well off the vertical (from the session's spot the look-at's world up flipped the frame upside
 * down as her head crossed over the lens). The session starts on its film camera, so the two lenses never meet.
 */
const INTRO_POV = { ...BED_POV, offset: [0.85, 0.14, 0] as Vec3 };

export function buildBedIntroScene(o: BedIntroInput): BedIntroScene {
  const t = gameFilm('Pass Out · bedtime', o.preset, 20);
  const girl = o.girl ?? 'sophie';
  const man = makeHim(t, o.him, o.dress, 'session');
  const her = makeGirl(t, girl, o.dress, 'session');
  parkOthers(t, [girl], o.dress);
  layOnBed(t, man, 20);
  // 1. She stands on the bed over his chest, facing his feet, and looks down at him. The kit's free keys stand people on
  // the floor (boxFilmBuilder pose() drops the height): hers keeps the mattress's.
  const stand = { ...pose(BED_STAND, FACING), position: [...BED_STAND] as Vec3 };
  her.attachment = null;
  her.transform.position = [...BED_STAND];
  her.transform.rotationDeg = [0, FACING, 0];
  her.pose.clipId = 'clip.idle_breathing';
  t.attachAt(her, 0, null, stand, 'clip.idle_breathing');
  ((t.doc.timeline.tracks[her.id] ??= {}).transformKeys ??= []).push({ t: 0, value: structuredClone(stand), easing: 'linear' });
  t.lookAt(her, man);
  t.expression(her, 'expr_smirk', 0.2, 2.8, 0.85);
  t.expression(man, 'expr_smile', 0.9, 1.5, 0.35);
  // 3. She sits back onto his face (the derived sit-down), her feet flat beside his head.
  const povAt = SIT - 0.4;
  t.attachAt(her, SIT, bedSeat(man.id, o.him.body), stand, 'clip.sit_couch');
  t.keys(her.id, 'attachment.offset.y', [[SIT, bedSeatY(o.him.body)]]);
  t.legs(her, SIT, 'crouching');
  t.expression(man, 'expr_hold_breath', SIT + 0.3, 2.2, 0.7);
  t.expression(her, 'expr_smirk', SIT + 1.0, 2.6, 0.8);
  const duration = Math.round((SIT + SIT_DOWN + HOLD) * 100) / 100;
  const L = BED_INTRO_LENSES;
  const cam = (k: keyof typeof L): CameraEntity => {
    const c = t.shotCamera(L[k].name, L[k].lens.eye, L[k].lens.target, L[k].lens.mm);
    c.aspect = '16:9';
    return c;
  };
  const cams = { herFace: cam('herFace'), wide: cam('wide'), sitting: cam('sitting') };
  t.cuts([{ camera: cams.herFace, at: 0 }, { camera: cams.wide, at: LINE_END }, { camera: cams.sitting, at: povAt }]);
  const pov = povCamera(t, man, her, INTRO_POV);
  filmLook(t.doc);
  t.doc.timeline.duration = duration;
  t.doc.foley = { ...(t.doc.foley ?? {}), enabled: false };
  return {
    doc: t.doc, duration, him: man, her, pov, marks: { line: 0.1, lineEnd: LINE_END, pov: povAt, sit: SIT },
    lenses: [
      { name: L.herFace.name, lens: L.herFace.lens, standing: true },
      { name: L.wide.name, lens: L.wide.lens, standing: true },
      { name: L.sitting.name, lens: L.sitting.lens, standing: true },
      { name: L.sitting.name, lens: L.sitting.lens, standing: false },
    ],
  };
}
