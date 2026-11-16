// Timeline params (SPEC §26.1, §35): every numeric document value a timeline track can key, by stable id. B14 keys
// camera focal/focus/f-stop/roll/shake amount and the six Placement values of attached characters (ATT1); LGT1 the
// light params (rows/lightRows.ts); P1 the emitter params; BL1 the blanket params (rows/blanketRows.ts). Each param
// reads and writes its value on an entity (pure: works on plain objects and Immer drafts).
import { PLACEMENT_PARAMS } from '../../interaction/attachment/params.ts';
import type { Entity } from '../../document/types.ts';
import type { NumberInterp } from './sample.ts';
import { LIGHT_PARAMS } from './rows/lightRows.ts';
import { EMITTER_PARAMS } from './rows/emitterRows.ts';
import { BLANKET_PARAMS } from './rows/blanketRows.ts';
import { PROP_PARAMS } from './rows/propRows.ts'; // §49.3: prop.visible, character.handProp
import { DEFAULT_SKIN_PARAMS } from '../../character/materials/skinDetail.ts';
import { clampAmount, DEFAULT_MAKEUP, MAKEUP_PARAM_IDS, type MakeupRegion } from '../../character/materials/makeup.ts'; // §49.5
import { DEFAULT_BREATHING } from '../../character/softTissue/breathing.ts';
import { DEFAULT_SOFT_AMOUNT } from '../../character/softTissue/secondaryMotion.ts';
import { clampPhysicality, DEFAULT_PHYSICALITY } from '../physical/responses.ts';
import { clampHairMotion, DEFAULT_HAIR_MOTION } from '../../character/hair/styleMotion.ts';
import { clampClothMotion, DEFAULT_CLOTH_MOTION } from '../../character/outfit/clothMotionAmount.ts';
import { clampSway, DEFAULT_SWAY, SWAY_RANGES } from '../../stacking/sway.ts';
import { FIT_PARAM_IDS, type FitSettings, fitOf, mergeFit, modeFromIndex, modeIndex } from '../../interaction/fit/layer.ts';

export interface TimelineParam {
  /** Stable id stored in tracks, e.g. 'attachment.offset.x', 'camera.focal'. */
  id: string;
  label: string;
  /** Entity kind the param belongs to. */
  entity: 'character' | 'prop' | 'camera' | 'light' | 'emitter' | 'blanket';
  unit: 'm' | 'deg' | 'mm' | 'f' | 'K' | '';
  interp: NumberInterp;
  /** Only present on characters with an attachment. */
  requires?: 'attachment';
  /** The value on an entity, or null when the entity does not have it (wrong kind, no attachment, focus on a target). */
  get: (entity: Entity) => number | null;
  /** Writes the value (no-op when the entity does not have it). */
  set: (entity: Entity, value: number) => void;
}

const placementParams: TimelineParam[] = PLACEMENT_PARAMS.map((p): TimelineParam => ({
  id: p.id, label: `Placement ${p.label}`, entity: 'character', unit: p.unit, interp: 'linear', requires: 'attachment',
  get: (e) => (e.kind === 'character' && e.attachment ? p.get(e.attachment) : null),
  set: (e, v) => {
    if (e.kind === 'character' && e.attachment) p.set(e.attachment, v);
  },
}));

// SKIN1 (SPEC §39.1): Finish and Softness of every character (absent = the defaults; a key creates the field).
const skinParam = (key: 'finish' | 'softness', label: string): TimelineParam => ({
  id: `character.skin.${key}`, label, entity: 'character', unit: '', interp: 'linear',
  get: (e) => (e.kind === 'character' ? e.skin?.[key] ?? DEFAULT_SKIN_PARAMS[key] : null),
  set: (e, v) => {
    if (e.kind !== 'character') return;
    e.skin ??= { ...DEFAULT_SKIN_PARAMS };
    e.skin[key] = Math.min(1, Math.max(0, v));
  },
});

const skinParams: TimelineParam[] = [skinParam('finish', 'Skin finish'), skinParam('softness', 'Skin softness')];

// FLESH1 (SPEC §39.2): Soft-tissue motion of every character (absent = subtle; a key creates the field).
const softTissueParam: TimelineParam = {
  id: 'character.softTissue', label: 'Soft-tissue motion', entity: 'character', unit: '', interp: 'linear',
  get: (e) => (e.kind === 'character' ? e.softTissue ?? DEFAULT_SOFT_AMOUNT : null),
  set: (e, v) => {
    if (e.kind === 'character') e.softTissue = Math.min(1, Math.max(0, v));
  },
};

// FLESH2 (SPEC §39.4): Breathing of every character (absent = calm; a key creates the field).
const breathingParam: TimelineParam = {
  id: 'character.breathing', label: 'Breathing', entity: 'character', unit: '', interp: 'linear',
  get: (e) => (e.kind === 'character' ? e.breathing ?? DEFAULT_BREATHING : null),
  set: (e, v) => {
    if (e.kind === 'character') e.breathing = Math.min(1, Math.max(0, v));
  },
};

// HAIR1 (SPEC §42): Hair motion of every character (absent = natural; a key creates the field).
const hairMotionParam: TimelineParam = {
  id: 'character.hairMotion', label: 'Hair motion', entity: 'character', unit: '', interp: 'linear',
  get: (e) => (e.kind === 'character' ? e.hairMotion ?? DEFAULT_HAIR_MOTION : null),
  set: (e, v) => {
    if (e.kind === 'character') e.hairMotion = clampHairMotion(v);
  },
};

// QR9 (SPEC §43.9): Clothing motion of every character (absent = natural; a key creates the field).
const clothMotionParam: TimelineParam = {
  id: 'character.clothMotion', label: 'Clothing motion', entity: 'character', unit: '', interp: 'linear',
  get: (e) => (e.kind === 'character' ? e.clothMotion ?? DEFAULT_CLOTH_MOTION : null),
  set: (e, v) => {
    if (e.kind === 'character') e.clothMotion = clampClothMotion(v);
  },
};

// ANQ3 (SPEC §44.6): Physicality of every character (absent = 0.5; a key creates the field).
const physicalityParam: TimelineParam = {
  id: 'character.physicality', label: 'Physicality', entity: 'character', unit: '', interp: 'linear',
  get: (e) => (e.kind === 'character' ? e.physicality ?? DEFAULT_PHYSICALITY : null),
  set: (e, v) => {
    if (e.kind === 'character') e.physicality = clampPhysicality(v);
  },
};

// S3 (SPEC §29.5): the sway amount of the stack a character is the base of. Only on characters with sway settings
// (the Stack panel writes them), so ordinary characters get no extra row.
const stackSwayParam: TimelineParam = {
  id: 'character.stackSway', label: 'Stack sway', entity: 'character', unit: '', interp: 'linear',
  get: (e) => (e.kind === 'character' && e.stackSway ? e.stackSway.amount : null),
  set: (e, v) => {
    if (e.kind !== 'character') return;
    e.stackSway = clampSway({ ...(e.stackSway ?? DEFAULT_SWAY), amount: Math.min(SWAY_RANGES.amount[1], Math.max(0, v)) });
  },
};

// QR1 (SPEC §43.1): the Fit layer of attached characters: amount and slouch (linear), the leg mode (step, its index
// in FIT_MODES; the live layer crossfades a keyed change over MODE_BLEND_S). A key creates the field.
const fitParam = (id: string, label: string, interp: NumberInterp, get: (f: FitSettings) => number,
  set: (f: FitSettings, v: number) => FitSettings): TimelineParam => ({
  id, label, entity: 'character', unit: '', interp, requires: 'attachment',
  get: (e) => (e.kind === 'character' && e.attachment ? get(fitOf(e)) : null),
  set: (e, v) => {
    if (e.kind === 'character' && e.attachment && Number.isFinite(v)) e.fit = set(fitOf(e), v);
  },
});

const fitParams: TimelineParam[] = [
  fitParam(FIT_PARAM_IDS.amount, 'Fit amount', 'linear', (f) => f.amount, (f, v) => mergeFit(f, { amount: v })),
  fitParam(FIT_PARAM_IDS.mode, 'Fit legs', 'step', (f) => modeIndex(f.mode), (f, v) => mergeFit(f, { mode: modeFromIndex(v) })),
  fitParam(FIT_PARAM_IDS.slouch, 'Fit slouch', 'linear', (f) => f.slouch, (f, v) => mergeFit(f, { slouch: v })),
];

// BLQ2 (SPEC §44.2): "Grab blanket" per hand and the burrito wrap (step 0/1). Only on characters that have the field
// (the Blanket section of the character panel writes it), so ordinary characters get no extra rows.
const blanketGrabParam = (key: 'l' | 'r' | 'wrap', label: string): TimelineParam => ({
  id: `character.blanket.${key}`, label, entity: 'character', unit: '', interp: 'step',
  get: (e) => (e.kind === 'character' && e.blanketGrab ? e.blanketGrab[key] : null),
  set: (e, v) => {
    if (e.kind !== 'character') return;
    e.blanketGrab ??= { l: 0, r: 0, wrap: 0 };
    e.blanketGrab[key] = v > 0.5 ? 1 : 0;
  },
});

const blanketGrabParams: TimelineParam[] = [
  blanketGrabParam('l', 'Left hand grabs the blanket'), blanketGrabParam('r', 'Right hand grabs the blanket'),
  blanketGrabParam('wrap', 'Wrapped in the blanket'),
];

// Follow-up #45 (SPEC §49.5): the makeup amounts (linear, 0–1; the colours stay static). Only on characters that have
// the field (the Face tab's Makeup section or a template writes it), so ordinary characters get no extra rows.
const makeupParam = (region: MakeupRegion, label: string): TimelineParam => ({
  id: MAKEUP_PARAM_IDS[region], label, entity: 'character', unit: '', interp: 'linear',
  get: (e) => (e.kind === 'character' && e.makeup ? e.makeup[region]?.amount ?? 0 : null),
  set: (e, v) => {
    if (e.kind !== 'character') return;
    e.makeup ??= {};
    e.makeup[region] = { color: e.makeup[region]?.color ?? DEFAULT_MAKEUP[region].color, amount: clampAmount(v, 0) };
  },
});

const makeupTimelineParams: TimelineParam[] = [
  makeupParam('lips', 'Makeup lips'), makeupParam('cheeks', 'Makeup cheeks'), makeupParam('eyes', 'Makeup eyes'),
];

const cameraParam = (id: string, label: string, unit: TimelineParam['unit'], interp: NumberInterp,
  get: (e: Extract<Entity, { kind: 'camera' }>) => number | null,
  set: (e: Extract<Entity, { kind: 'camera' }>, v: number) => void): TimelineParam => ({
  id, label, entity: 'camera', unit, interp,
  get: (e) => (e.kind === 'camera' ? get(e) : null),
  set: (e, v) => {
    if (e.kind === 'camera') set(e, v);
  },
});

const cameraParams: TimelineParam[] = [
  cameraParam('camera.focal', 'Focal length', 'mm', 'log', (e) => e.focalLengthMm, (e, v) => { e.focalLengthMm = v; }),
  cameraParam('camera.focus', 'Focus distance', 'm', 'log',
    (e) => (e.dof.focus.type === 'distance' ? e.dof.focus.distance : null),
    (e, v) => { if (e.dof.focus.type === 'distance') e.dof.focus.distance = v; }),
  cameraParam('camera.fStop', 'f-stop', 'f', 'log', (e) => e.dof.fStop, (e, v) => { e.dof.fStop = v; }),
  cameraParam('camera.roll', 'Roll', 'deg', 'linear', (e) => e.rollDeg, (e, v) => { e.rollDeg = v; }),
  cameraParam('camera.shake', 'Shake amount', '', 'linear', (e) => e.shake.amplitude, (e, v) => { e.shake.amplitude = v; }),
  // LGT2 (SPEC §35): exposure (EV, relative to the preset) and white balance, for lights-off gags across cuts.
  cameraParam('camera.exposure', 'Exposure', '', 'linear', (e) => e.exposureEV, (e, v) => { e.exposureEV = Math.min(10, Math.max(-10, v)); }),
  cameraParam('camera.whiteBalance', 'White balance', 'K', 'linear', (e) => e.whiteBalanceK,
    (e, v) => { e.whiteBalanceK = Math.min(20000, Math.max(1000, Math.round(v))); }),
];

// §49.2: the blanket cutaway (0–1, linear; absent = 0 = the whole duvet). Every blanket shows the row, like its params.
const blanketCutawayParam: TimelineParam = {
  id: 'blanket.cutaway', label: 'Cutaway', entity: 'blanket', unit: '', interp: 'linear',
  get: (e) => (e.kind === 'blanket' ? e.cutaway ?? 0 : null),
  set: (e, v) => {
    if (e.kind === 'blanket') e.cutaway = Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
  },
};

export const TIMELINE_PARAMS: readonly TimelineParam[] = [...placementParams, ...fitParams, ...skinParams, softTissueParam, breathingParam, hairMotionParam, clothMotionParam, physicalityParam, stackSwayParam, ...blanketGrabParams, ...makeupTimelineParams, ...cameraParams, ...LIGHT_PARAMS, ...EMITTER_PARAMS, ...BLANKET_PARAMS, blanketCutawayParam, ...PROP_PARAMS];

export function timelineParam(id: string): TimelineParam | undefined {
  return TIMELINE_PARAMS.find((p) => p.id === id);
}

/** Params an entity can key now (placement only while attached). */
export function paramsOf(entity: Entity): TimelineParam[] {
  return TIMELINE_PARAMS.filter((p) => p.entity === entity.kind && p.get(entity) !== null);
}
