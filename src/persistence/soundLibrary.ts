// My sounds and sound groups (SPEC §24.2, SND1): app-level like the character presets (§5.8), stored in IndexedDB by
// id and validated on read (a damaged entry is skipped). Imported files of my sounds keep their bytes in the 'assets'
// store by path (content-addressed, shared with the project mirror). Export/import as a `scene-studio-sounds` JSON
// file, or a zip (`sounds.json` + the files) when files are involved.
import { unzipSync, zipSync } from 'fflate';
import { isImportRef, type MySound, type SoundGroup } from '../audio/groups.ts';
import { importedFileSchema, mySoundSchema, soundGroupSchema } from '../document/soundSchema.ts';
import type { ImportedFile } from '../document/types.ts';
import { idbAll, idbDelete, idbGet, idbSet } from './idb.ts';
import { safeRelativePath } from './projectFiles.ts';

export const SOUNDS_FORMAT = 'scene-studio-sounds';
const MAX_UNPACKED = 256 * 1024 * 1024;

export interface SoundLibraryData {
  sounds: MySound[];
  groups: SoundGroup[];
  /** Imported files group items refer to directly (my sounds carry their own `file`). */
  files: ImportedFile[];
}

function parseList<T>(raw: readonly unknown[], parse: (v: unknown) => T, what: string): T[] {
  const out: T[] = [];
  for (const value of raw) {
    try {
      out.push(parse(value));
    } catch (error) {
      console.warn(`Skipping a damaged ${what}`, error);
    }
  }
  return out;
}

const parseSound = (v: unknown): MySound => mySoundSchema.parse(v) as MySound;
const parseGroup = (v: unknown): SoundGroup => soundGroupSchema.parse(v) as SoundGroup;

/** Every stored my sound and group (oldest first / by name). */
export async function loadSoundLibrary(): Promise<{ sounds: MySound[]; groups: SoundGroup[]; files: ImportedFile[] }> {
  const [rawSounds, rawGroups, rawFiles] = await Promise.all([idbAll<unknown>('sounds'), idbAll<unknown>('soundGroups'), idbGet<unknown[]>('library-files', 'kv')]);
  const sounds = parseList(rawSounds, parseSound, 'my sound')
    .sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? '') || a.name.localeCompare(b.name));
  const groups = parseList(rawGroups, parseGroup, 'sound group');
  const files = parseList(rawFiles ?? [], (v) => importedFileSchema.parse(v) as ImportedFile, 'library file');
  return { sounds, groups, files };
}

export const storeMySound = (sound: MySound): Promise<boolean> => idbSet(sound.id, sound, 'sounds');
export const deleteMySound = (id: string): Promise<void> => idbDelete(id, 'sounds');
export const storeSoundGroup = (group: SoundGroup): Promise<boolean> => idbSet(group.id, group, 'soundGroups');
export const deleteSoundGroup = (id: string): Promise<void> => idbDelete(id, 'soundGroups');
/** The records of imported files the library's groups refer to directly. */
export const storeLibraryFiles = (files: readonly ImportedFile[]): Promise<boolean> => idbSet('library-files', [...files], 'kv');

/** Keeps the bytes of a library file (by its content-addressed path). */
export const storeFileBytes = (file: ImportedFile, bytes: Uint8Array): Promise<boolean> => idbSet(file.path, bytes, 'assets');
export const loadFileBytes = (file: ImportedFile): Promise<Uint8Array | undefined> => idbGet<Uint8Array>(file.path, 'assets');

/** The files a set of sounds and groups needs (my sounds' files plus files groups list directly). */
export function filesOf(data: SoundLibraryData): ImportedFile[] {
  const out = new Map<string, ImportedFile>();
  for (const s of data.sounds) if (s.file) out.set(s.file.id, s.file);
  const byId = new Map(data.files.map((f) => [f.id, f]));
  for (const g of data.groups) for (const i of g.items) {
    const f = isImportRef(i.sound) ? byId.get(i.sound) : undefined;
    if (f) out.set(f.id, f);
  }
  return [...out.values()];
}

/** The library file: JSON text, or a zip with `sounds.json` and the files when any are needed. */
export async function exportSoundLibrary(data: SoundLibraryData, bytesOf: (f: ImportedFile) => Promise<Uint8Array | undefined>):
  Promise<{ bytes: Uint8Array; name: string; mime: string }> {
  const files = filesOf(data);
  const json = JSON.stringify({ format: SOUNDS_FORMAT, version: 1, sounds: data.sounds, groups: data.groups, files }, null, 2);
  const text = new TextEncoder().encode(json);
  if (!files.length) return { bytes: text, name: 'my-sounds.scene-studio-sounds.json', mime: 'application/json' };
  const entries: Record<string, Uint8Array | [Uint8Array, { level: 0 | 6 }]> = { 'sounds.json': [text, { level: 6 }] };
  for (const f of files) {
    const bytes = await bytesOf(f);
    safeRelativePath(f.path);
    if (bytes) entries[f.path] = [bytes, { level: 0 }];
  }
  return { bytes: zipSync(entries), name: 'my-sounds.scene-studio-sounds.zip', mime: 'application/zip' };
}

/** Parses a library file (JSON or zip). Damaged entries are skipped; a wrong format throws. */
export function parseSoundLibraryFile(bytes: Uint8Array): SoundLibraryData & { bytes: Map<string, Uint8Array> } {
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  const fileBytes = new Map<string, Uint8Array>();
  let jsonText: string;
  if (isZip) {
    let total = 0;
    const raw = unzipSync(bytes, {
      filter: (f) => {
        total += f.originalSize;
        if (total > MAX_UNPACKED) throw new Error('The zip is too large to import.');
        return !f.name.endsWith('/');
      },
    });
    const json = raw['sounds.json'];
    if (!json) throw new Error('This zip has no sounds.json.');
    jsonText = new TextDecoder().decode(json);
    for (const [name, data] of Object.entries(raw)) {
      if (name === 'sounds.json') continue;
      safeRelativePath(name);
      fileBytes.set(name, data);
    }
  } else jsonText = new TextDecoder().decode(bytes);
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch (error) {
    throw new Error('This is not a sound library file.', { cause: error });
  }
  const obj = parsed as { format?: unknown; sounds?: unknown; groups?: unknown; files?: unknown };
  if (!obj || obj.format !== SOUNDS_FORMAT) throw new Error('This is not a Scene Studio sound library file.');
  return {
    sounds: parseList(Array.isArray(obj.sounds) ? obj.sounds : [], parseSound, 'my sound'),
    groups: parseList(Array.isArray(obj.groups) ? obj.groups : [], parseGroup, 'sound group'),
    files: parseList(Array.isArray(obj.files) ? obj.files : [], (v) => importedFileSchema.parse(v) as ImportedFile, 'file'),
    bytes: fileBytes,
  };
}
