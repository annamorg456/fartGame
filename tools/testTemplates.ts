// Test scenes (follow-up #22): four short scenes that exercise most features at once, for checking the app by eye.
// Written by `npm run templates -- tests` into src/data/templates/tests/<nn>-<slug>.json; shown under Templates →
// "Test scenes". Times are scene seconds. What each one tests is in its description.
import type { AudioClip, SceneEvent } from '../src/animation/timeline/model.ts';
import { createSynthClip } from '../src/audio/clips.ts';
import { followShape } from '../src/audio/eventSound.ts';
import { soundForParticlePreset, synthSource } from '../src/audio/presets.ts';
import { frameOffset } from '../src/blanket/fillBed.ts';
import { keyBlanketGrab } from '../src/document/commands/blanketGrab.ts';
import { addEvents } from '../src/document/commands/timeline/events.ts';
import type { CharacterEntity, PaletteId, PropEntity, Vec3 } from '../src/document/types.ts';
import { type AttachmentPose, createAttachment } from '../src/interaction/attachment/model.ts';
import { chooseHeadPose, headHeights, headLayouts } from '../src/interaction/attachment/openings.ts';
import { createFartEvent } from '../src/particles/events.ts';
import { eventShape, type FartShape } from '../src/particles/shape.ts';
import { STACK_CATALOG, StackBuilder } from './stackBuilder.ts';
import { type Definition, lookup, round } from './templateBuilder.ts';
import { fartFeel, realFartClip } from './realFart.ts';

const LIVING = 'room.living';
const BEDROOM = 'room.bedroom';
const EMPTY = 'room.empty_medium';

/** Measured standing heights of the BODY1 bases at height scale 1 (SPEC §5.1). */
const BASE_HEIGHT = { female: 1.64, male: 1.765 } as const;

export const TEST_ORDER = 451;

interface ShapedFart {
  presetId: string;
  palette: PaletteId;
  sound?: string;
  shape?: FartShape;
  linger?: boolean;
}

export class TestBuilder extends StackBuilder {
  /** Lies a character on a piece (ATT2 "Lay", auto frame in the piece's local space; `forward` = where the feet point). */
  layOn(character: CharacterEntity, pieceName: string, position: Vec3, forward: Vec3, pose: AttachmentPose = 'lay-back'): void {
    const piece = this.piece(pieceName);
    const clipId = STACK_CATALOG.clip(pose, character.source.sex);
    if (!clipId) throw new Error(`${this.slug}: no ${pose} clip`);
    character.attachment = { ...createAttachment({ type: 'object', id: piece.id }, pose, { position, normal: [0, 1, 0], forward }), clipId };
    character.pose.clipId = clipId;
  }

  /** Sits `upper` on a stack anchor of `lower` (S1: e.g. the belly of a character lying on its back). */
  sitOn(upper: CharacterEntity, lower: CharacterEntity, anchor: string, yawDeg = 0, pose: AttachmentPose = 'sit'): void {
    const clipId = STACK_CATALOG.clip(pose, upper.source.sex);
    if (!clipId) throw new Error(`${this.slug}: no ${pose} clip`);
    const attachment = createAttachment({ type: 'character', id: lower.id }, pose, undefined, anchor);
    attachment.rotationDeg = { yaw: yawDeg, pitch: 0, roll: 0 };
    upper.attachment = { ...attachment, clipId };
    upper.pose.clipId = clipId;
  }

  /**
   * BOX1 "Head through hole" as the app chooses it (chooseHeadPose over every pose; follow-up #44: the kneel rests on
   * its knee, so its estimate holds), raised into the band and shifted so the head is centred under the hole.
   */
  headThroughHole(character: CharacterEntity, box: PropEntity, face: Vec3): void {
    const hollow = lookup(box.assetId)?.hollow;
    if (!hollow) throw new Error(`${this.slug}: ${box.assetId} is not hollow`);
    const height = BASE_HEIGHT[character.source.sex] * character.body.height;
    const lid = (hollow.rimHeight - hollow.innerFloorHeight) * box.transform.scale[1];
    const choice = chooseHeadPose(headHeights(height), lid);
    this.attachInside(character, box, face, choice.pose);
    const head = headLayouts(height)[choice.pose].head;
    if (character.attachment) character.attachment.offset = [round(-head[0]), round(choice.offset), round(-head[1])];
  }

  /** A fart marker with a P6 shape and its linked sound following the shape (as the Fart controls place it). */
  shapedFart(character: CharacterEntity, t: number, o: ShapedFart): SceneEvent {
    const seed = this.seed();
    const event = createFartEvent(this.id(), t, { presetId: o.presetId, palette: o.palette, sizeScale: o.shape?.size ?? 1, seed, linger: o.linger ?? true });
    if (o.shape) event.shape = { ...o.shape };
    const soundId = o.sound ?? soundForParticlePreset(event.presetId);
    let audio: AudioClip = this.realFarts
      ? realFartClip(this.id(), t, event.id, seed, fartFeel(event.presetId, soundId, o.shape?.duration))
      : { ...createSynthClip(this.id(), 'fart.short', t, 0, event.id), source: synthSource(soundId, seed), soundId };
    if (!this.realFarts) audio = followShape(audio, eventShape(event)) ?? audio;
    addEvents.apply(this.doc as Parameters<typeof addEvents.apply>[0], { entries: [{ id: character.id, event, audio }] });
    return event;
  }
}

export const TEST_DEFINITIONS: Definition[] = [
  {
    slug: 'test-couch-sit-fart', name: 'Test · Sat on and farted on',
    description: 'Mateo lies on the couch; Rosa hops onto his belly and lets a big one go, aimed down. Tests: lying on furniture, sitting on another character (stacking), shaped fart with linger and wisp, real fart sound, reactions while lying, soft contact (try Fix clipping).',
    build: (slug, name) => {
      const t = new TestBuilder(slug, name, LIVING, { presetId: 'day' }, 10);
      const mateo = t.character('preset.mateo', { offset: 0.3 });
      // Along the seat cushions, head on the left armrest (−X), feet to the right.
      t.layOn(mateo, 'Couch', [0.05, 0.45, 0.02], [1, 0, 0]);
      t.lookAt(mateo, [0.6, 1.5, 0.6]);
      const rosa = t.character('preset.rosa', { offset: 1.0 });
      t.sitOn(rosa, mateo, 'belly', 180);
      t.buildUp([rosa], 1.0, 0, { points: [[1.2, 0, -1.05]], face: [0, 0, -1.6] }, { height: 0.35 });
      t.expression(rosa, 'expr_smile', 2.2, 1.0, 0.8);
      t.shapedFart(rosa, 3.2, {
        presetId: 'big-cloud', palette: 'brown', sound: 'fart2.rumble',
        shape: { size: 0.85, strength: 1.1, pitch: -25, linger: 1.0, density: 0.75, curve: 'fadeOut', duration: 0.8 },
      });
      t.expression(mateo, 'expr_surprised', 3.3, 0.6, 1);
      t.expression(mateo, 'expr_disgusted', 3.9, 3.0, 1);
      // Follow-up #44: lying, he reacts with the head (the standing fanning arm dived his head 26 cm into the couch).
      t.reaction(mateo, 'cough', 3.9);
      t.reaction(mateo, 'look_around', 6.6);
      t.expression(rosa, 'expr_laugh', 3.8, 2.6, 0.9);
      // Upper body only: a full-body reaction would stand her up on top of him.
      t.block(rosa, 'upper', 'clip.point', 4.6, undefined, { blendIn: 0.25, blendOut: 0.4 });
      const wide = t.shotCamera('Wide', [1.55, 1.45, 0.55], [0.05, 0.65, -1.5], 24);
      const close = t.shotCamera('Mateo\'s face', [-0.75, 1.2, -0.75], [-0.45, 0.62, -1.5], 35);
      t.move(close, 'crashZoom', 3.25, { intensity: 2, duration: 0.2 });
      t.cuts([{ camera: wide, at: 0 }, { camera: close, at: 3.0 }, { camera: wide, at: 6.2 }]);
      return t;
    },
  },
  {
    slug: 'test-kneel-sniff', name: 'Test · The sniff check',
    description: 'Sophie lets a silent one go on the couch and gets up. Tony kneels to sniff the cushion she left and gets the lingering cloud. Tests: sit and stand up, a heavy silent fart that lingers on the seat, walking, kneeling on the floor, look-at, gag and cough reactions, a fall.',
    build: (slug, name) => {
      const t = new TestBuilder(slug, name, LIVING, { presetId: 'day' }, 10);
      const sophie = t.character('preset.sophie', { offset: 0.4 });
      t.seat(sophie, 'Couch', 'seat_middle', 'clip.sit_couch');
      t.expression(sophie, 'expr_smile', 1.2, 2.0, 0.8);
      t.shapedFart(sophie, 1.0, {
        presetId: 'silent-deadly', palette: 'green', sound: 'fart2.silent',
        shape: { size: 1.0, strength: 0.4, rise: -0.6, linger: 2.5, density: 1.4 },
      });
      // Stands up and steps aside, then watches.
      t.block(sophie, 'base', 'clip.stand_up', 2.2, undefined, { blendIn: 0.2, blendOut: 0.3 });
      sophie.transform.position = [0.85, 0, -0.7];
      sophie.transform.rotationDeg = [0, -60, 0];
      t.attachKey(sophie, 3.0, null, 'clip.hands_on_hips');
      const tony = t.character('preset.tony', { offset: 0.9 });
      t.walk(tony, [-1.5, 0, -0.35], [-0.05, 0, -0.78], 2.8, 4.3, 180);
      t.block(tony, 'base', 'clip.kneel', 4.4, 3.0, { blendIn: 0.35, blendOut: 0.25 });
      t.lookAt(tony, [0, 0.5, -1.4]);
      t.lookAt(sophie, tony);
      t.expression(tony, 'expr_surprised', 4.8, 0.7, 0.5);
      t.expression(tony, 'expr_disgusted', 5.4, 3.5, 1);
      t.reaction(tony, 'gag', 5.5);
      t.reaction(tony, 'cough', 6.6);
      t.block(tony, 'base', 'clip.fallen_knockback', 7.4, undefined, { blendIn: 0.25, blendOut: 0 });
      t.reaction(sophie, 'laugh_point', 6.2);
      const side = t.shotCamera('Side', [1.75, 1.15, -0.15], [0, 0.7, -1.2], 26);
      const face = t.shotCamera('Tony profile', [-1.15, 0.95, -0.95], [-0.05, 0.85, -0.9], 35);
      t.cuts([{ camera: side, at: 0 }, { camera: face, at: 4.6 }, { camera: side, at: 7.2 }]);
      t.slowmo(5.3, 6.0, 0.5);
      return t;
    },
  },
  {
    slug: 'test-box-fart', name: 'Test · Farting in the box',
    description: 'Rosa (glass box) and Hana (wooden box) stick their heads out of prank boxes; each farts inside. The cloud stays in the box, only wisps leak out of the holes. Tests: hollow boxes, head through hole, glass, gas trapped in a container, the side hole.',
    build: (slug, name) => {
      const t = new TestBuilder(slug, name, EMPTY, { presetId: 'day' }, 10);
      const glass = t.prop('prop.hollow_box_single_glass', 'Glass box', [-0.6, 0, -0.5]);
      const wood = t.prop('prop.hollow_box_single', 'Prank box', [0.6, 0, -0.5]);
      const rosa = t.character('preset.rosa', { offset: 0.2 });
      const hana = t.character('preset.hana', { offset: 1.2 });
      t.headThroughHole(rosa, glass, [0, 0, 2]);
      t.headThroughHole(hana, wood, [0, 0, 2]);
      const mateo = t.character('preset.mateo', { offset: 0.7, position: [1.35, 0, 0.3], face: [0, 0, -0.5], clipId: 'clip.thinking' });
      t.lookAt(mateo, rosa);
      t.lookAt(rosa, mateo);
      t.lookAt(hana, mateo);
      t.expression(rosa, 'expr_smile', 1.6, 1.4, 0.8);
      t.shapedFart(rosa, 2.0, { presetId: 'big-cloud', palette: 'green', sound: 'fart2.rumble', shape: { size: 1.1, strength: 1.2 } });
      t.reaction(mateo, 'cover_nose', 3.4);
      t.expression(rosa, 'expr_embarrassed', 4.0, 2.0, 0.8);
      t.shapedFart(hana, 5.4, { presetId: 'fart-puff', palette: 'brown', sound: 'fart2.squeaky', shape: { size: 1.4, strength: 1.5 } });
      t.reaction(mateo, 'step_away', 6.3);
      // Follow-up #44: only her head is out of the box: she laughs with her face (a pointing arm would go through it).
      t.expression(hana, 'expr_laugh', 6.6, 2.4, 1);
      const wide = t.shotCamera('Wide', [0, 1.45, 2.3], [0, 0.75, -0.5], 26);
      const glassClose = t.shotCamera('Glass box', [-0.05, 1.05, 0.65], [-0.6, 0.6, -0.5], 32);
      const woodClose = t.shotCamera('Prank box', [1.2, 1.1, 0.6], [0.6, 0.75, -0.5], 32);
      t.cuts([{ camera: wide, at: 0 }, { camera: glassClose, at: 1.8 }, { camera: wide, at: 4.2 }, { camera: woodClose, at: 5.2 }, { camera: wide, at: 7.6 }]);
      return t;
    },
  },
  {
    slug: 'test-under-covers', name: 'Test · Under the covers',
    description: 'Elena farts twice under the duvet; Omar lies on his stomach swinging his feet; Kiki kneels at the foot searching under the covers. The cloud reaches Kiki first: she gags and coughs under the duvet while it vents at the foot; then Elena smells it and yanks at the duvet. Tests: the baked cloth over sleepers and a kneeling searcher (BLQ3), raised feet, trapped gas, the releases at the foot and the yank, reactions.',
    build: (slug, name) => {
      const t = new TestBuilder(slug, name, BEDROOM, { presetId: 'night' }, 12);
      const blanket = t.blanket('Bed', 0.95);
      const bed = t.piece('Bed');
      const elena = t.character('preset.elena', { offset: 0.2 });
      const omar = t.character('preset.omar', { offset: 0.9 });
      const kiki = t.character('preset.kiki', { offset: 1.6 });
      t.seat(elena, 'Bed', 'lie_left', 'clip.lie_back');
      t.seat(omar, 'Bed', 'lie_right', 'clip.lay_front');
      // BLQ3: the kneeling searcher is back (low on her forearms, the foot of the duvet over her back).
      t.seat(kiki, 'Bed', 'kneel_foot', 'clip.cov_kneel_foot_search');
      t.block(elena, 'base', 'clip.cov_sleep_fidget', 0, 6.6, { loop: true, blendIn: 0, blendOut: 0.3 });
      t.block(elena, 'base', 'clip.cov_yank', 6.6, undefined, { blendIn: 0.3, blendOut: 0.3, linked: { blanketId: blanket.id, side: 'l' } });
      t.block(omar, 'base', 'clip.cov_prone_feet_swing', 0, 12, { loop: true, blendIn: 0, blendOut: 0 });
      t.block(kiki, 'base', 'clip.cov_kneel_foot_search', 0, 4.4, { loop: true, blendIn: 0, blendOut: 0.2 });
      // The gag holds its last pose (recoiled under the duvet, coughing) to the end.
      t.block(kiki, 'base', 'clip.cov_kneel_foot_gag', 4.4, 7.6, { blendIn: 0.2, blendOut: 0, linked: { blanketId: blanket.id, side: 'l' } });
      t.shapedFart(elena, 1.4, { presetId: 'big-cloud', palette: 'brown', sound: 'fart2.rumble', shape: { size: 0.8, density: 0.8 } });
      t.shapedFart(elena, 3.0, { presetId: 'fart-puff', palette: 'brown', sound: 'fart2.squeaky' });
      t.expression(elena, 'expr_smile', 1.7, 2.4, 0.7);
      t.expression(kiki, 'expr_disgusted', 4.75, 7.25, 1);
      t.expression(elena, 'expr_disgusted', 7.2, 1.6, 1);
      t.expression(elena, 'expr_laugh', 9.0, 2.6, 0.9);
      t.expression(omar, 'expr_disgusted', 7.8, 3.0, 1);
      // Follow-up #44: lying on his front, he looks round for the smell (the standing fanning arm went into the bed).
      t.reaction(omar, 'look_around', 8.1);
      const [bx, , bz] = bed.transform.position;
      const wide = t.shotCamera('Wide', [1.45, 1.75, 1.55], [0.2, 0.6, -0.6], 22);
      const pillows = t.shotCamera('Pillows', [-1.35, 1.45, -0.55], [0.25, 0.62, -1.25], 26);
      // Close on the foot end, from the foot-left corner (the wardrobe stands at the foot-right).
      const foot = t.shotCamera('Foot', [round(bx + 0.95), 1.35, round(bz + 2.0)], [round(bx + 0.05), 0.6, round(bz + 0.55)], 26);
      t.cuts([{ camera: wide, at: 0 }, { camera: pillows, at: 2.4 }, { camera: foot, at: 4.0 }, { camera: wide, at: 6.4 }, { camera: pillows, at: 7.6 }, { camera: wide, at: 9.6 }]);
      return t;
    },
  },
];

/** BLQ1: shifts a character attached to a bed anchor to bed-space (x, z) (placement offset in the anchor's frame). */
export function shiftOnBed(character: CharacterEntity, bed: PropEntity, x: number, z: number): void {
  const attachment = character.attachment;
  if (!attachment?.anchor) throw new Error('shiftOnBed: not on an anchor');
  const anchors = (lookup(bed.assetId)?.anchors ?? []) as Array<{ id: string; position: Vec3; rotationYDeg: number; families?: Record<string, { position?: Vec3; rotationYDeg?: number }> }>;
  const anchor = anchors.find((a) => a.id === attachment.anchor);
  if (!anchor) throw new Error(`shiftOnBed: no anchor ${attachment.anchor}`);
  const family = anchor.families?.[attachment.pose];
  attachment.offset = frameOffset({ id: anchor.id, position: family?.position ?? anchor.position, rotationYDeg: family?.rotationYDeg ?? anchor.rotationYDeg }, x, z);
}

// BLQ1 (SPEC §44.1): the baked cloth blanket.
TEST_DEFINITIONS.push(
  {
    slug: 'test-blanket-cloth', name: 'Test · Blanket cloth: drop and toss',
    description: 'BLQ1 review: the blanket drops onto the bed and drapes over the sides and the foot; under it Elena squirms, sits up and kicks while Tony snores, then rolls over onto his front toward his edge and stays there, dragging it into folds. Tests: the baked cloth simulation (the status line shows the bake), draping, folds, nothing passing through.',
    build: (slug, name) => {
      const t = new TestBuilder(slug, name, BEDROOM, { presetId: 'day' }, 10);
      const blanket = t.blanket('Bed', 0.95);
      blanket.dropIn = true;
      const bed = t.piece('Bed');
      const elena = t.character('preset.elena', { offset: 0.9 });
      const tony = t.character('preset.tony', { offset: 1.6 });
      // Follow-up #44 round 4: two sleepers in their own halves of the 1.6 m mattress (lying on the back Tony takes ±0.38 m,
      // Elena ±0.29; three 0.5 m apart overlapped 9-17 cm). Tony rolls over his left side toward his own edge and stays
      // face down (blending that end back onto his back in 0.3 s put shins and upper arms 14-15 cm through the bed).
      t.seat(elena, 'Bed', 'lie_right', 'clip.lie_back');
      t.seat(tony, 'Bed', 'lie_left', 'clip.lie_back');
      shiftOnBed(elena, bed, -0.47, -0.15);
      shiftOnBed(tony, bed, 0.25, -0.15);
      t.block(elena, 'base', 'clip.cov_squirm', 0, 4.4, { loop: true, blendIn: 0, blendOut: 0.3 });
      t.block(elena, 'base', 'clip.cov_sit_up', 4.4, undefined, { blendIn: 0.3, blendOut: 0.3 });
      t.block(elena, 'base', 'clip.cov_leg_kicks', 7.6, 2.9, { loop: true, blendIn: 0.3, blendOut: 0 });
      t.block(tony, 'base', 'clip.cov_snore', 0, 3, { loop: true, blendIn: 0, blendOut: 0.3 });
      t.block(tony, 'base', 'clip.cov_roll_over', 3, 7.5, { blendIn: 0.3, blendOut: 0 });
      const [bx, , bz] = bed.transform.position;
      // Landscape review cameras (the wardrobe stands at the foot-right corner): foot-left high, the foot, the left side.
      const wide = t.camera('Wide', [round(bx - 1.45), 1.75, round(bz + 2.5)], [round(bx + 0.05), 0.5, round(bz + 0.1)], 18);
      const foot = t.camera('Foot', [bx, 1.45, round(bz + 2.7)], [bx, 0.5, round(bz + 0.3)], 20);
      const side = t.camera('Side', [round(bx - 1.85), 1.05, round(bz + 0.2)], [round(bx + 0.05), 0.55, round(bz + 0.05)], 18);
      t.cuts([{ camera: wide, at: 0 }, { camera: foot, at: 4 }, { camera: side, at: 7 }]);
      return t;
    },
  },
  {
    slug: 'test-blanket-cloth-feet', name: 'Test · Blanket cloth: raised feet and the foot end',
    description: 'BLQ1 review: lying on her stomach, Elena swings her raised feet under the blanket (a soft tent, no peak or hole); Kiki kneels at the foot with her torso under the blanket (it drapes over her back, the hem on her lower back); Omar kicks his legs.',
    build: (slug, name) => {
      const t = new TestBuilder(slug, name, BEDROOM, { presetId: 'day' }, 10);
      t.blanket('Bed', 0.9);
      const bed = t.piece('Bed');
      const elena = t.character('preset.elena', { offset: 0.4 });
      t.seat(elena, 'Bed', 'lie_right', 'clip.lay_front');
      t.block(elena, 'base', 'clip.cov_prone_feet_swing', 0, 10, { loop: true, blendIn: 0, blendOut: 0 });
      const omar = t.character('preset.omar', { offset: 1.1 });
      t.seat(omar, 'Bed', 'lie_left', 'clip.lie_back');
      shiftOnBed(omar, bed, 0.45, -0.3);
      t.block(omar, 'base', 'clip.cov_leg_kicks', 0, 10, { loop: true, blendIn: 0, blendOut: 0 });
      const kiki = t.character('preset.kiki', { offset: 1.8 });
      t.seat(kiki, 'Bed', 'kneel_foot', 'clip.cov_kneel_foot_search');
      t.block(kiki, 'base', 'clip.cov_kneel_foot_search', 0, 10, { loop: true, blendIn: 0, blendOut: 0 });
      const [bx, , bz] = bed.transform.position;
      const foot = t.camera('Foot', [round(bx + 0.35), 1.4, round(bz + 2.7)], [bx, 0.55, round(bz + 0.5)], 22);
      const side = t.camera('Side', [round(bx - 1.85), 1.1, round(bz + 0.6)], [round(bx + 0.05), 0.5, round(bz + 0.4)], 20);
      t.cuts([{ camera: foot, at: 0 }, { camera: side, at: 5 }]);
      return t;
    },
  },
);

// BLQ2 (SPEC §44.2): hands on the cloth, tucked edges, the burrito, trapped gas as pressure, the duvet look.
TEST_DEFINITIONS.push(
  {
    slug: 'test-blanket-hands', name: 'Test · Blanket interactions: hands, gas and the yank',
    description: 'BLQ2 review: Elena gets into bed (her hand lifts the side, both hands pull the duvet up), pulls it over her head and peeks; under it she lets two go and the duvet puffs up; Liam sniffs, recoils and yanks it off, and the cloud comes out where it opens. The right side and the foot are tucked in, with a top sheet. Tests: grab windows, tucking, pressure, real openings, the quilted look.',
    build: (slug, name) => {
      const t = new TestBuilder(slug, name, BEDROOM, { presetId: 'day' }, 13);
      const blanket = t.blanket('Bed', 0.9);
      blanket.tuck = { l: false, r: true, foot: true };
      blanket.sheet = true;
      blanket.fabric = 'quilted';
      const bed = t.piece('Bed');
      const liam = t.character('preset.liam', { offset: 0.5 });
      t.seat(liam, 'Bed', 'lie_right', 'clip.lie_back');
      shiftOnBed(liam, bed, -0.4, -0.15);
      t.block(liam, 'base', 'clip.cov_sleep_fidget', 0, 9, { loop: true, blendIn: 0, blendOut: 0.3 });
      t.block(liam, 'base', 'clip.cov_yank', 9, undefined, { blendIn: 0.3, blendOut: 0.3, linked: { blanketId: blanket.id, side: 'r' } });
      // Elena waits at the left get-in anchor (bed (0.25, 0, -0.79) + (0.95, 0, 0)), facing the bed.
      const elena = t.character('preset.elena', { offset: 1.2, position: [1.2, 0, -0.79], face: -90, clipId: 'clip.idle_breathing' });
      t.bedAction(elena, blanket, 'get_in', 'l', 0.3, 'back');
      // Round 4: onto her side's lie anchor for the cover clips (a linked cover action never moves her: she lay beside the bed).
      t.attachKey(elena, 7.0, { pieceName: 'Bed', anchorId: 'lie_left', clipId: 'clip.lie_back' });
      t.block(elena, 'base', 'clip.cov_hide_peek', 7.0, undefined, { blendIn: 0.3, blendOut: 0.3, linked: { blanketId: blanket.id, side: 'l' } });
      t.fart(elena, 7.9, { presetId: 'fart-puff', palette: 'green' });
      t.fart(elena, 8.6, { presetId: 'big-cloud', palette: 'brown', size: 1.4 });
      t.expression(liam, 'expr_disgusted', 9.6, 2.4, 0.9);
      const [bx, , bz] = bed.transform.position;
      const wide = t.camera('Wide', [round(bx - 1.45), 1.75, round(bz + 2.5)], [round(bx + 0.05), 0.5, round(bz + 0.1)], 18);
      // From the right (−X) side across Liam to Elena (the wardrobe stands at the foot-right corner of the +X side).
      const close = t.camera('Close', [round(bx - 1.9), 1.55, round(bz + 0.55)], [round(bx + 0.15), 0.6, round(bz - 0.35)], 24);
      t.cuts([{ camera: wide, at: 0 }, { camera: close, at: 6.8 }, { camera: wide, at: 10.4 }]);
      return t;
    },
  },
  {
    slug: 'test-blanket-burrito', name: 'Test · Blanket interactions: the burrito',
    description: 'BLQ2 review: Tony is keyed "Wrapped in the blanket", tosses and turns, then rolls over onto his front and stays there: the fleece blanket winds around him; at 8 s he lets go of it. Omar holds the left hem with his right hand from 2 s to 5 s (a keyed "Grab blanket"). Tests: the burrito wrap, keyed grabs, the fleece preset.',
    build: (slug, name) => {
      const t = new TestBuilder(slug, name, BEDROOM, { presetId: 'day' }, 10);
      const blanket = t.blanket('Bed', 0.9);
      blanket.fabric = 'fleece';
      blanket.look.color = '#7c8fb3';
      const bed = t.piece('Bed');
      const tony = t.character('preset.tony', { offset: 0.3 });
      t.seat(tony, 'Bed', 'lie_left', 'clip.lie_back');
      // Round 4: centred (the toss reaches 0.75 m each side); the roll comes last and holds face down (see 55).
      shiftOnBed(tony, bed, 0, -0.15);
      t.block(tony, 'base', 'clip.cov_toss_turn', 1.0, undefined, { blendIn: 0.3, blendOut: 0.3 });
      t.block(tony, 'base', 'clip.cov_roll_over', 5.4, 5.1, { blendIn: 0.3, blendOut: 0 });
      const doc = t.doc as Parameters<typeof keyBlanketGrab.apply>[0];
      keyBlanketGrab.apply(doc, { id: tony.id, key: 'wrap', t: 0.6, on: true });
      keyBlanketGrab.apply(doc, { id: tony.id, key: 'wrap', t: 8, on: false });
      const omar = t.character('preset.omar', { offset: 1.0, position: [1.2, 0, -0.5], face: -90, clipId: 'clip.idle_breathing' });
      keyBlanketGrab.apply(doc, { id: omar.id, key: 'r', t: 2, on: true });
      keyBlanketGrab.apply(doc, { id: omar.id, key: 'r', t: 5, on: false });
      const [bx, , bz] = bed.transform.position;
      const foot = t.camera('Foot', [bx, 1.45, round(bz + 2.7)], [bx, 0.5, round(bz + 0.3)], 20);
      const side = t.camera('Side', [round(bx - 1.85), 1.05, round(bz + 0.2)], [round(bx + 0.05), 0.55, round(bz + 0.05)], 18);
      t.cuts([{ camera: foot, at: 0 }, { camera: side, at: 5 }]);
      return t;
    },
  },
);

// BLQ3 (SPEC §44.3): the under-the-covers clips on the cloth, three in a bed.
TEST_DEFINITIONS.push({
  slug: 'test-under-covers-three', name: 'Test · Under the covers: three in a bed',
  description: 'BLQ3 review: Hana, Max and Elena share the duvet. Hana snores through all of it; Max squirms after Elena lets one go, then shoves her toward the edge; Elena glares at him from the edge and lets another one go. Tests: the baked cloth over three moving sleepers, hands moving the duvet, the trapped puffs, natural folds, nothing poking through.',
  build: (slug, name) => {
    const t = new TestBuilder(slug, name, BEDROOM, { presetId: 'night' }, 12);
    const blanket = t.blanket('Bed', 0.92);
    const bed = t.piece('Bed');
    const hana = t.character('preset.hana', { offset: 0.2 });
    const max = t.character('preset.max', { offset: 0.9 });
    const elena = t.character('preset.elena', { offset: 1.6 });
    t.seat(hana, 'Bed', 'lie_left', 'clip.lie_back');
    t.seat(max, 'Bed', 'lie_left', 'clip.lie_back');
    t.seat(elena, 'Bed', 'lie_right', 'clip.lie_back');
    // Follow-up #44 round 4: lying on the back takes ±0.27-0.38 m, so three adults fit the 1.6 m mattress only slim and
    // spread to the edges (Omar, Tony and Elena 0.46 m apart overlapped 7-14 cm at rest). Each keeps to their strip: no
    // toss and turn (it reaches 0.6-0.75 m), and the shoved Elena stays at the edge (a roll from there went into Max).
    shiftOnBed(hana, bed, 0.6, -0.15);
    shiftOnBed(max, bed, 0.04, -0.15);
    shiftOnBed(elena, bed, -0.54, -0.15);
    const l = { blanketId: blanket.id, side: 'l' as const };
    const r = { blanketId: blanket.id, side: 'r' as const };
    // The last blocks run past the end, so the final frame still plays them.
    t.block(hana, 'base', 'clip.cov_snore', 0, 12.5, { loop: true, blendIn: 0, blendOut: 0, offset: 1.1 });
    t.block(max, 'base', 'clip.cov_snore', 0, 3, { loop: true, blendIn: 0, blendOut: 0.3, offset: 2.6 });
    t.block(max, 'base', 'clip.cov_squirm', 3, 2.5, { loop: true, blendIn: 0.3, blendOut: 0.3 });
    // Pair clips: the pusher (A) lies on the +X side of the shoved (B).
    t.block(max, 'base', 'clip.cov_pair_shove_a', 5.5, undefined, { blendIn: 0.3, blendOut: 0.3, linked: l });
    t.block(max, 'base', 'clip.cov_snore', 9, 3.5, { loop: true, blendIn: 0.3, blendOut: 0 });
    t.block(elena, 'base', 'clip.cov_sleep_fidget', 0, 5.5, { loop: true, blendIn: 0, blendOut: 0.3, offset: 1.7 });
    // Shoved 16 cm toward the edge, she holds the clip's last frame there (glaring at him) to the end.
    t.block(elena, 'base', 'clip.cov_pair_shove_b', 5.5, 7, { blendIn: 0.3, blendOut: 0, linked: r });
    t.fart(elena, 2.2, { presetId: 'fart-puff', palette: 'green' });
    t.expression(elena, 'expr_smile', 2.4, 1.6, 0.7);
    t.expression(max, 'expr_disgusted', 3.6, 2.2, 1);
    t.expression(elena, 'expr_surprised', 6.4, 1.4, 1);
    t.expression(max, 'expr_laugh', 7.0, 2.0, 0.8);
    // Her revenge: another one, right back at him.
    t.fart(elena, 10.0, { presetId: 'fart-puff', palette: 'green' });
    t.expression(elena, 'expr_smirk', 10.2, 1.8, 0.8);
    t.expression(max, 'expr_disgusted', 10.6, 1.4, 1);
    const wide = t.shotCamera('Wide', [1.45, 1.75, 1.55], [0.2, 0.6, -0.6], 22);
    const close = t.shotCamera('Close', [-1.35, 1.45, -0.55], [0.25, 0.62, -1.25], 26);
    t.cuts([{ camera: wide, at: 0 }, { camera: close, at: 3.2 }, { camera: wide, at: 5.2 }, { camera: close, at: 8.6 }]);
    return t;
  },
});
