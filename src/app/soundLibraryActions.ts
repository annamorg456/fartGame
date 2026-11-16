// My sounds and sound groups in the app (SPEC §24.2, SND1): the app-level library (IndexedDB, like the character
// presets) with save, rename, duplicate, delete, groups (create, rename, items and weights), export/import, and the
// lookups the pickers and the event placement use. A project keeps copies of what it uses (`bundleForChoices` → the
// commands' `bundle`), so it opens anywhere. Not part of a project's undo history.
import { create } from 'zustand';
import type { AudioSource } from '../animation/timeline/model.ts';
import {
  bundleFor, GROUP_PREFIX, MY_SOUND_PREFIX, type MySound, type SoundBundle, type SoundChoice, type SoundGroup, type SoundGroupItem,
  type SoundLookup, type SoundRef,
} from '../audio/groups.ts';
import { starterGroup } from '../audio/starterSounds.ts';
import { addProjectSounds } from '../document/commands/sounds.ts';
import { createId } from '../document/factory.ts';
import { docs } from '../document/store.ts';
import type { ImportedFile } from '../document/types.ts';
import { projectAssets } from '../persistence/projectAssets.ts';
import {
  deleteMySound, deleteSoundGroup, exportSoundLibrary, loadFileBytes, loadSoundLibrary, parseSoundLibraryFile, storeFileBytes,
  storeLibraryFiles, storeMySound, storeSoundGroup,
} from '../persistence/soundLibrary.ts';
import { importAudioFile } from '../audio/decode.ts';
import { soundBuffers } from './audioActions.ts';
import { editor } from './editorStore.ts';

interface SoundLibraryState {
  sounds: Record<string, MySound>;
  groups: Record<string, SoundGroup>;
  files: Record<string, ImportedFile>;
  loaded: boolean;
}

export const useSoundLibrary = create<SoundLibraryState>()(() => ({ sounds: {}, groups: {}, files: {}, loaded: false }));

let loading: Promise<void> | null = null;

const byId = <T extends { id: string }>(list: readonly T[]): Record<string, T> => Object.fromEntries(list.map((x) => [x.id, x]));

/** Loads the library once (the pickers and Library → Sounds call it). */
export function ensureSoundLibrary(): Promise<void> {
  loading ??= loadSoundLibrary().then(({ sounds, groups, files }) =>
    useSoundLibrary.setState({ sounds: byId(sounds), groups: byId(groups), files: byId(files), loaded: true }));
  return loading;
}

const doc = () => docs.store.getState().doc;

/** Resolution for the app library first (then the project's copies), with every known imported file. */
export function appLookup(): SoundLookup {
  const lib = useSoundLibrary.getState();
  const d = doc();
  return {
    sounds: { ...d.sounds, ...lib.sounds },
    groups: { ...d.soundGroups, ...lib.groups },
    imports: { ...lib.files, ...Object.fromEntries(Object.values(lib.sounds).flatMap((s) => (s.file ? [[s.file.id, s.file]] : []))), ...d.imports },
  };
}

/** The copies a project needs for these choices (the library's current versions). */
export function bundleForChoices(choices: ReadonlyArray<SoundChoice | SoundRef | undefined>): SoundBundle | undefined {
  if (!choices.some(Boolean)) return undefined;
  const bundle = bundleFor(choices, appLookup());
  // Library files go into the open project's assets so they save with it.
  for (const file of bundle.imports) void ensureProjectBytes(file);
  return bundle.sounds.length || bundle.groups.length || bundle.imports.length ? bundle : undefined;
}

async function ensureProjectBytes(file: ImportedFile): Promise<void> {
  if (projectAssets.get(file.path)) return;
  const bytes = await loadFileBytes(file);
  if (bytes) projectAssets.put(file, bytes);
}

function persistFailed(): void {
  editor.toast('Could not store the sound (browser storage is blocked or full).', 'error');
}

function uniqueName(name: string, taken: readonly string[]): string {
  if (!taken.includes(name)) return name;
  for (let i = 2; ; i++) if (!taken.includes(`${name} ${i}`)) return `${name} ${i}`;
}

/** "Save as my sound": stores a source (and its file's bytes) under a new id. */
export async function saveMySound(name: string, source: AudioSource, file?: ImportedFile): Promise<MySound | null> {
  await ensureSoundLibrary();
  const taken = Object.values(useSoundLibrary.getState().sounds).map((s) => s.name);
  const sound: MySound = { id: `${MY_SOUND_PREFIX}${createId()}`, name: uniqueName(name.trim() || 'My sound', taken), source: structuredClone(source), createdAt: new Date().toISOString() };
  if (file) {
    sound.file = { ...file };
    const bytes = await projectAssets.load(file);
    if (bytes) await storeFileBytes(file, bytes);
  }
  if (!(await storeMySound(sound))) {
    persistFailed();
    return null;
  }
  useSoundLibrary.setState((s) => ({ sounds: { ...s.sounds, [sound.id]: sound } }));
  editor.toast(`Saved "${sound.name}" to My sounds`, 'success');
  return sound;
}

/** Replaces a my sound's source (the editor's Apply on a library sound). */
export async function updateMySound(id: string, patch: Partial<Pick<MySound, 'name' | 'source'>>): Promise<void> {
  const current = useSoundLibrary.getState().sounds[id];
  if (!current) return;
  const next: MySound = { ...current, ...patch, name: (patch.name ?? current.name).trim() || current.name };
  if (!(await storeMySound(next))) return persistFailed();
  useSoundLibrary.setState((s) => ({ sounds: { ...s.sounds, [id]: next } }));
}

export async function duplicateMySound(id: string): Promise<void> {
  const current = useSoundLibrary.getState().sounds[id];
  if (current) await saveMySound(`${current.name} copy`, current.source, current.file);
}

export function confirmDeleteMySound(id: string): void {
  const sound = useSoundLibrary.getState().sounds[id];
  if (!sound) return;
  editor.set({
    dialog: {
      kind: 'confirm', title: `Delete "${sound.name}"?`, confirmLabel: 'Delete sound',
      message: 'The sound is removed from My sounds and from your groups. Projects that use it keep their own copy.',
      onConfirm: () => void deleteSound(id),
    },
  });
}

async function deleteSound(id: string): Promise<void> {
  await deleteMySound(id);
  const { sounds, groups } = useSoundLibrary.getState();
  const rest = { ...sounds };
  delete rest[id];
  useSoundLibrary.setState({ sounds: rest });
  for (const g of Object.values(groups)) if (g.items.some((i) => i.sound === id)) await saveGroup({ ...g, items: g.items.filter((i) => i.sound !== id) });
}

/** Stores a group (starter groups are saved as an edited copy under the same id). */
export async function saveGroup(group: SoundGroup): Promise<void> {
  const next: SoundGroup = { ...group, items: group.items.map((i) => ({ sound: i.sound, weight: Math.max(0, Math.min(100, i.weight)) })) };
  if (!(await storeSoundGroup(next))) return persistFailed();
  useSoundLibrary.setState((s) => ({ groups: { ...s.groups, [next.id]: next } }));
}

export async function createGroup(name = 'New group', items: SoundGroupItem[] = []): Promise<SoundGroup> {
  await ensureSoundLibrary();
  const group: SoundGroup = { id: `${GROUP_PREFIX}${createId()}`, name, items };
  await saveGroup(group);
  return group;
}

/** Deletes a group (a starter group goes back to its shipped version). */
export async function deleteGroup(id: string): Promise<void> {
  await deleteSoundGroup(id);
  const rest = { ...useSoundLibrary.getState().groups };
  delete rest[id];
  useSoundLibrary.setState({ groups: rest });
  editor.toast(starterGroup(id) ? 'The starter group is back to its original sounds' : 'Group deleted', 'info');
}

/** Adds an imported file (already in the open project) to the library's files, so groups can list it. */
export async function addLibraryFile(file: ImportedFile): Promise<void> {
  await ensureSoundLibrary();
  const bytes = await projectAssets.load(file);
  if (bytes) await storeFileBytes(file, bytes);
  const files = { ...useSoundLibrary.getState().files, [file.id]: file };
  useSoundLibrary.setState({ files });
  await storeLibraryFiles(Object.values(files));
}

/** Copies the whole library into the project (so it travels with an exported zip even before it is used). */
export function copyLibraryIntoProject(): void {
  const lib = useSoundLibrary.getState();
  const bundle = bundleForChoices([...Object.keys(lib.sounds), ...Object.keys(lib.groups).map((id) => ({ kind: 'group' as const, id }))]);
  if (bundle) docs.dispatch(addProjectSounds, { bundle, label: 'Copy my sounds into the project' });
}

/** Imports MP3/WAV/OGG files as my sounds (the editor then trims, speeds up, muffles…). */
export async function importSoundFilesToLibrary(files: ReadonlyArray<Blob & { name: string }>): Promise<MySound[]> {
  const added: MySound[] = [];
  for (const f of files) {
    try {
      const done = await importAudioFile(f);
      projectAssets.put(done.file, done.bytes);
      soundBuffers.putFile(done.file.id, done.buffer);
      const saved = await saveMySound(done.file.name.replace(/\.[a-z0-9]+$/i, ''), { type: 'file', assetId: done.file.id }, done.file);
      if (saved) added.push(saved);
    } catch (error) {
      editor.showError('Could not import the sound', error);
    }
  }
  return added;
}

/** Adds a sound to a group (weight 1; already there = weight + 1). */
export async function addToGroup(group: SoundGroup, ref: SoundRef): Promise<void> {
  const has = group.items.find((i) => i.sound === ref);
  const items = has ? group.items.map((i) => (i.sound === ref ? { ...i, weight: i.weight + 1 } : i)) : [...group.items, { sound: ref, weight: 1 }];
  await saveGroup({ ...group, items });
}

/** Downloads my sounds and groups (JSON, or a zip with the files). */
export async function exportSoundLibraryFile(): Promise<void> {
  await ensureSoundLibrary();
  const lib = useSoundLibrary.getState();
  const out = await exportSoundLibrary({ sounds: Object.values(lib.sounds), groups: Object.values(lib.groups), files: Object.values(lib.files) },
    (f) => loadFileBytes(f).then((b) => b ?? projectAssets.get(f.path)));
  const url = URL.createObjectURL(new Blob([out.bytes as Uint8Array<ArrayBuffer>], { type: out.mime }));
  const link = document.createElement('a');
  link.href = url;
  link.download = out.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  editor.toast(`Exported ${out.name}`, 'success');
}

/** Imports a library file: sounds and groups keep their ids (an existing id is replaced), files are stored. */
export async function importSoundLibraryFile(file: File): Promise<void> {
  let data: ReturnType<typeof parseSoundLibraryFile>;
  try {
    data = parseSoundLibraryFile(new Uint8Array(await file.arrayBuffer()));
  } catch (error) {
    editor.showError('Could not import the sounds', error);
    return;
  }
  await ensureSoundLibrary();
  for (const f of [...data.files, ...data.sounds.flatMap((s) => (s.file ? [s.file] : []))]) {
    const bytes = data.bytes.get(f.path);
    if (bytes) await storeFileBytes(f, bytes);
  }
  for (const s of data.sounds) await storeMySound(s);
  for (const g of data.groups) await storeSoundGroup(g);
  const files = { ...useSoundLibrary.getState().files, ...byId(data.files) };
  await storeLibraryFiles(Object.values(files));
  useSoundLibrary.setState((s) => ({ sounds: { ...s.sounds, ...byId(data.sounds) }, groups: { ...s.groups, ...byId(data.groups) }, files }));
  editor.toast(`Imported ${data.sounds.length} sounds and ${data.groups.length} groups`, 'success');
}
