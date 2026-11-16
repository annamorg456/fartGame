// Particle actions (SPEC §22.2–§22.4, P1): add an emitter (on the selected character's hips for character effects, in
// the room for fog), edit emitters, apply presets, and the live "Fart" button: a transient preview (not saved, not
// undoable) from the selected characters' hips, played on the wall clock so it shows while paused too. With Auto key
// on (P2) it also places an event marker on the character's Events row (eventActions.ts).
import { Vector3 } from 'three';
import { create } from 'zustand';
import { applyEmitterPreset, type EmitterPatch, setEmitter } from '../document/commands/emitter.ts';
import { addEntity } from '../document/commands/entities.ts';
import { createEmitter, createId } from '../document/factory.ts';
import { docs } from '../document/store.ts';
import type { Id, SceneDoc, Vec3 } from '../document/types.ts';
import type { PaletteId } from '../particles/params.ts';
import { type FartShape, type ParamOverrides, storedShape } from '../particles/shape.ts';
import {
  DEFAULT_PRESET_ID, PARTICLE_PRESETS, particlePreset, type ParticlePresetId, PELVIS_BONE, PELVIS_OFFSET,
} from '../particles/presets.ts';
import { viewState } from '../viewport/objects.ts';
import { previewFartSound } from './audioActions.ts';
import { editor } from './editorStore.ts';
import { placeFartEvents } from './eventActions.ts';
import { farters, FART_RULE_NOTE } from '../interaction/pranks/fartRule.ts';
import { playback } from './playback.ts';

const doc = (): SceneDoc => docs.store.getState().doc;

function nextName(base: string): string {
  const names = new Set(Object.values(doc().entities).map((e) => e.name));
  if (!names.has(base)) return base;
  let n = 2;
  while (names.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

const randomSeed = (): number => Math.floor(Math.random() * 1_000_000);

/** 3 m in front of the editor view, between 0.6 and 1.6 m high. */
function inFrontOfView(): Vec3 {
  const camera = viewState.camera;
  if (!camera) return [0, 1, 0];
  const p = camera.position.clone().addScaledVector(camera.getWorldDirection(new Vector3()), 3);
  const r = (v: number): number => Math.round(v * 1000) / 1000;
  return [r(p.x), r(Math.max(0.6, Math.min(1.6, p.y))), r(p.z)];
}

/** Characters that effects come from: the selected ones. */
export function selectedCharacters(): Id[] {
  const entities = doc().entities;
  return editor.get().selection.filter((id) => entities[id]?.kind === 'character');
}

/**
 * Adds an emitter with a preset at the playhead: character effects on the first selected character's hips (12 cm
 * behind, 5 cm down), otherwise in front of the view; room fog in the middle of the room. Selects it.
 */
export function addEmitter(presetId: ParticlePresetId, palette?: PaletteId): Id {
  const preset = particlePreset(presetId);
  const character = preset.target === 'character' ? selectedCharacters()[0] : undefined;
  const id = createId();
  const owner = character ? doc().entities[character] : undefined;
  const entity = createEmitter(id, presetId, nextName(owner ? `${preset.label} (${owner.name})` : preset.label), {
    position: preset.target === 'room' ? [0, 1.2, 0] : inFrontOfView(),
    attach: character ? { type: 'bone', characterId: character, bone: PELVIS_BONE, offset: [...PELVIS_OFFSET] } : undefined,
    palette, seed: randomSeed(), start: playback.get().time,
  });
  docs.dispatch(addEntity, { entity });
  editor.select([id]);
  return id;
}

/** Edits emitters (one step; `coalesce` merges a slider drag). */
export function editEmitters(ids: readonly Id[], patch: EmitterPatch, label: string, coalesce?: string): void {
  docs.dispatch(setEmitter, { ids: [...ids], patch, label, coalesce });
}

export function applyPresetTo(ids: readonly Id[], presetId: ParticlePresetId): void {
  docs.dispatch(applyEmitterPreset, { ids: [...ids], presetId, label: particlePreset(presetId).label });
}

/** The live button's choices (editor state, not saved). Room fog is placed as an emitter, not previewed. */
export const FART_PRESETS = PARTICLE_PRESETS.filter((p) => p.target === 'character');

/**
 * P5: `linger` = new farts (preview and markers) get the lingering wisp (on by default). P6: the shape and Advanced
 * overrides of the next fart (§22.6; editor settings, not saved).
 */
export interface FartSettings {
  presetId: ParticlePresetId;
  palette: PaletteId;
  linger: boolean;
  shape: FartShape;
  overrides: ParamOverrides;
}

export const useFartSettings = create<FartSettings>()(() => ({
  presetId: DEFAULT_PRESET_ID, palette: 'green', linger: true, shape: {}, overrides: {},
}));

export interface TransientEmitter {
  id: string;
  characterId: Id;
  presetId: ParticlePresetId;
  palette: PaletteId;
  seed: number;
  sizeScale: number;
  /** P5: the preview plays the lingering wisp after the cloud. */
  linger: boolean;
  /** P6: the Fart controls' shape (without the size) and overrides. */
  shape?: FartShape;
  overrides?: ParamOverrides;
  /** performance.now() at the press. */
  startedAt: number;
}

/** Live previews (SPEC §22.4): transient emitters, never in the document. */
export const useTransientEmitters = create<{ items: TransientEmitter[] }>()(() => ({ items: [] }));

let counter = 0;

/**
 * "Fart" on characters (default: the selection) with the live button's preset and color. False when none. With Auto
 * key on (P2) it also places event markers at the playhead with the same seeds; while playing, the markers play
 * themselves, so no extra preview is shown.
 */
export function fart(requested: readonly Id[] = selectedCharacters()): boolean {
  // Follow-up #31: only women fart.
  const characterIds = farters(docs.store.getState().doc, requested);
  if (characterIds.length === 0) {
    if (requested.length) editor.toast(FART_RULE_NOTE);
    return false;
  }
  const { presetId, palette, linger, shape, overrides } = useFartSettings.getState();
  const startedAt = performance.now();
  const stored = storedShape(shape);
  const items = characterIds.map((characterId): TransientEmitter => ({
    id: `fart-${++counter}`, characterId, presetId, palette, seed: randomSeed(), sizeScale: shape.size ?? 1, linger, startedAt,
    ...(stored ? { shape: stored } : {}), ...(Object.keys(overrides).length ? { overrides } : {}),
  }));
  const { autoKey, playing, time } = playback.get();
  if (autoKey) {
    placeFartEvents(characterIds, time, { presetId, palette, linger, shape, overrides, seeds: items.map((i) => i.seed) });
    editor.toast('Fart marker added · "Add reactions to nearby characters" is in the timeline footer');
  }
  if (!(autoKey && playing)) {
    useTransientEmitters.setState((s) => ({ items: [...s.items, ...items].slice(-12) }));
    // P3: the preview sounds too (once, with the first character's seed).
    if (items[0]) previewFartSound(presetId, items[0].seed, items[0].characterId, time, shape);
  }
  return true;
}

/** A preview is done (its window has passed). */
export function endTransient(id: string): void {
  useTransientEmitters.setState((s) => ({ items: s.items.filter((i) => i.id !== id) }));
}
