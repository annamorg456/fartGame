// My sounds and sound groups (SPEC §24.2, SND1). A sound reference is a preset id (`fart.short`), a my-sound id
// (`mysound.*`, or a built-in `starter.*`) or an imported file id (`audio.*`). A group is a weighted list of sound
// references; an event picks one by its seed, skipping the previous event's sound on the same character when the
// group has more than one sound. Both are app-level (IndexedDB) and copied into a project when used
// (`SceneDoc.sounds`, `SceneDoc.soundGroups`, files in `SceneDoc.imports`). Pure: no React, no storage.
import type { AudioSource } from '../animation/timeline/model.ts';
import type { ImportedFile } from '../document/types.ts';
import { sourceFileId } from './bases/types.ts';
import { Rng } from './dsp.ts';
import { isSoundPresetId, soundPreset, synthSource } from './presets.ts';
import { STARTER_GROUPS, starterGroup, starterSound } from './starterSounds.ts';

/** A preset id, a my-sound id or an imported file id. */
export type SoundRef = string;

/** A named custom sound: synth settings (maybe a chain), or an imported file plus its edits (`file` = its record). */
export interface MySound {
  id: string;
  name: string;
  source: AudioSource;
  file?: ImportedFile;
  createdAt?: string;
}

export interface SoundGroupItem {
  sound: SoundRef;
  /** Relative chance (0 = never). */
  weight: number;
}

export interface SoundGroup {
  id: string;
  name: string;
  items: SoundGroupItem[];
  /** A shipped starter group (editing it saves a copy under the same id). */
  starter?: boolean;
}

/** What a fart (or a prank trigger) sounds like: one sound, or a pick from a group. */
export type SoundChoice = { kind: 'sound'; id: SoundRef } | { kind: 'group'; id: string };

export const MY_SOUND_PREFIX = 'mysound.';
export const GROUP_PREFIX = 'group.';
export const isMySoundId = (id: string): boolean => id.startsWith(MY_SOUND_PREFIX) || id.startsWith('starter.');
export const isImportRef = (id: string): boolean => id.startsWith('audio.');

/** Where references resolve: the project's copies first, then the app library, then the built-in starters. */
export interface SoundLookup {
  sounds?: Readonly<Record<string, MySound>>;
  groups?: Readonly<Record<string, SoundGroup>>;
  imports?: Readonly<Record<string, ImportedFile>>;
}

export const lookupSound = (id: string, lib: SoundLookup): MySound | undefined => lib.sounds?.[id] ?? starterSound(id);
export const lookupGroup = (id: string, lib: SoundLookup): SoundGroup | undefined => lib.groups?.[id] ?? starterGroup(id);

/** Every group a picker offers: the library's, then the starters it does not override. */
export function allGroups(lib: SoundLookup): SoundGroup[] {
  const own = Object.values(lib.groups ?? {});
  const ids = new Set(own.map((g) => g.id));
  return [...STARTER_GROUPS.filter((g) => !ids.has(g.id)), ...own];
}

function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/**
 * A weighted pick from a group by seed (deterministic). `avoid`: the previous pick on the same character, skipped when
 * the group has more than one distinct sound. Null for an empty group.
 */
export function pickFromGroup(group: SoundGroup, seed: number, avoid?: SoundRef): SoundRef | null {
  const items = group.items.filter((i) => i.weight > 0 && i.sound);
  if (!items.length) return null;
  const distinct = new Set(items.map((i) => i.sound));
  const pool = avoid !== undefined && distinct.size > 1 ? items.filter((i) => i.sound !== avoid) : items;
  const total = pool.reduce((sum, i) => sum + i.weight, 0);
  let u = new Rng((Math.floor(seed) ^ hashString(group.id)) >>> 0).next() * total;
  for (const i of pool) {
    u -= i.weight;
    if (u < 0) return i.sound;
  }
  return pool[pool.length - 1]!.sound;
}

/** The sound a choice resolves to for one event (absent choice or a missing/empty group = `fallback`). */
export function resolveChoice(choice: SoundChoice | undefined, o: { seed: number; fallback: SoundRef; avoid?: SoundRef; lib: SoundLookup }): SoundRef {
  if (!choice) return o.fallback;
  if (choice.kind === 'sound') return choice.id;
  const group = lookupGroup(choice.id, o.lib);
  return (group && pickFromGroup(group, o.seed, o.avoid)) ?? o.fallback;
}

/**
 * The clip source of a sound reference: a preset with the event's seed, a my sound as saved (its own seed), or an
 * imported file. Null when the reference is unknown.
 */
export function refSource(ref: SoundRef, seed: number, lib: SoundLookup): AudioSource | null {
  if (isSoundPresetId(ref)) return synthSource(ref, seed);
  const mine = lookupSound(ref, lib);
  if (mine) return structuredClone(mine.source);
  if (isImportRef(ref) && lib.imports?.[ref]) return { type: 'file', assetId: ref };
  return null;
}

/** A readable name of a sound reference. */
export function refLabel(ref: SoundRef, lib: SoundLookup): string {
  const preset = soundPreset(ref);
  if (preset) return preset.label;
  const mine = lookupSound(ref, lib);
  if (mine) return mine.name;
  return lib.imports?.[ref]?.name ?? 'Missing sound';
}

/** A readable name of a choice. */
export function choiceLabel(choice: SoundChoice | undefined, lib: SoundLookup): string {
  if (!choice) return 'Preset sound';
  if (choice.kind === 'sound') return refLabel(choice.id, lib);
  return `Group: ${lookupGroup(choice.id, lib)?.name ?? 'missing'}`;
}

/** The sounds, groups and imported files a project needs to keep a copy of a choice (SPEC §24.2), from `lib`. */
export interface SoundBundle {
  sounds: MySound[];
  groups: SoundGroup[];
  imports: ImportedFile[];
}

export function bundleFor(choices: ReadonlyArray<SoundChoice | SoundRef | undefined>, lib: SoundLookup): SoundBundle {
  const sounds = new Map<string, MySound>();
  const groups = new Map<string, SoundGroup>();
  const imports = new Map<string, ImportedFile>();
  const addRef = (ref: SoundRef): void => {
    const mine = lookupSound(ref, lib);
    if (mine && !sounds.has(mine.id)) {
      sounds.set(mine.id, structuredClone(mine));
      if (mine.file) imports.set(mine.file.id, mine.file);
    }
    const file = lib.imports?.[ref];
    if (file) imports.set(file.id, file);
  };
  for (const c of choices) {
    if (!c) continue;
    if (typeof c === 'string') addRef(c);
    else if (c.kind === 'sound') addRef(c.id);
    else {
      const group = lookupGroup(c.id, lib);
      if (!group) continue;
      groups.set(group.id, structuredClone(group));
      for (const i of group.items) addRef(i.sound);
    }
  }
  return { sounds: [...sounds.values()], groups: [...groups.values()], imports: [...imports.values()] };
}

/** Imported file ids a project's sounds and groups refer to (kept when no clip uses them, P3 pruning). */
export function referencedImports(sounds: Readonly<Record<string, MySound>> | undefined, groups: Readonly<Record<string, SoundGroup>> | undefined): Set<string> {
  const ids = new Set<string>();
  for (const s of Object.values(sounds ?? {})) {
    const file = sourceFileId(s.source);
    if (file) ids.add(file);
  }
  for (const g of Object.values(groups ?? {})) for (const i of g.items) if (isImportRef(i.sound)) ids.add(i.sound);
  return ids;
}

export const sameChoice = (a: SoundChoice | undefined, b: SoundChoice | undefined): boolean =>
  (a?.kind ?? null) === (b?.kind ?? null) && (a?.id ?? null) === (b?.id ?? null);
