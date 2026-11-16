// The loaded recording library (SPEC §24.4, SND2): `library.json` and the decoded WAVs, fetched on first use and
// kept in memory. The current library is a module-level value so presets can resolve a category pick to a recording
// (and store its length) when a clip is made. WAVs are parsed in JS (catalog.ts), so every browser gets the same
// samples. No React.
import { decodeWav, type RecordingLibrary } from './catalog.ts';
import type { PcmSource } from './recorded.ts';

let current: RecordingLibrary | null = null;
const listeners = new Set<() => void>();

/** The library, or null until it has loaded (or when it is missing). */
export const currentLibrary = (): RecordingLibrary | null => current;

export function setCurrentLibrary(lib: RecordingLibrary | null): void {
  current = lib;
  for (const l of listeners) l();
}

export function onLibraryChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export type FetchBytes = (path: string) => Promise<Uint8Array>;

/** The fart library and (follow-up #38) the recorded sound library: voices, foley, ambiences. */
export const LIBRARY_FILES = ['sounds/farts/library.json', 'sounds/library/library.json'] as const;

/** Loads the library files once (merged; a missing file is skipped) and the recordings they list on demand. */
export class RecordingStore {
  private libraryJob: Promise<RecordingLibrary | null> | null = null;
  private readonly pcm = new Map<string, PcmSource>();
  private readonly jobs = new Map<string, Promise<PcmSource | null>>();
  private readonly failed = new Set<string>();

  /** `fetchBytes` gets paths under public/assets (`sounds/farts/...`). */
  constructor(private readonly fetchBytes: FetchBytes, private readonly files: readonly string[] = [LIBRARY_FILES[0]]) {}

  library(): RecordingLibrary | null {
    return current;
  }

  loadLibrary(): Promise<RecordingLibrary | null> {
    if (!this.libraryJob) {
      this.libraryJob = (async () => {
        const parts = await Promise.all(this.files.map(async (file) => {
          try {
            const lib = JSON.parse(new TextDecoder().decode(await this.fetchBytes(file))) as RecordingLibrary;
            if (lib.version !== 1 || !Array.isArray(lib.recordings)) throw new Error('unknown library format');
            return lib;
          } catch (error) {
            console.warn(`The recording library ${file} could not be loaded`, error);
            return null;
          }
        }));
        const found = parts.filter((p): p is RecordingLibrary => p !== null);
        if (!found.length) return null;
        // One file keeps its object (the fart library alone, as before); several are merged in file order.
        const lib: RecordingLibrary = found.length === 1 ? found[0]! : { version: 1, recordings: found.flatMap((p) => p.recordings) };
        setCurrentLibrary(lib);
        return lib;
      })();
    }
    return this.libraryJob;
  }

  /** A decoded recording, if loaded. */
  recording(id: string): PcmSource | undefined {
    return this.pcm.get(id);
  }

  /** True when every listed recording is loaded (or known to be missing). */
  ready(ids: readonly string[]): boolean {
    return ids.every((id) => this.pcm.has(id) || this.failed.has(id));
  }

  /** Loads the listed recordings (missing ones are remembered and skipped). */
  async ensure(ids: readonly string[]): Promise<void> {
    const lib = await this.loadLibrary();
    await Promise.all(ids.map((id) => this.load(id, lib)));
  }

  private load(id: string, lib: RecordingLibrary | null): Promise<PcmSource | null> {
    const hit = this.pcm.get(id);
    if (hit) return Promise.resolve(hit);
    if (this.failed.has(id)) return Promise.resolve(null);
    let job = this.jobs.get(id);
    if (!job) {
      job = (async () => {
        try {
          const info = lib?.recordings.find((r) => r.id === id);
          if (!info) throw new Error('not in the library');
          const wav = decodeWav(await this.fetchBytes(info.file));
          if (!wav) throw new Error('not a WAV file');
          this.pcm.set(id, wav);
          return wav;
        } catch (error) {
          console.warn(`Recording ${id} could not be loaded`, error);
          this.failed.add(id);
          return null;
        } finally {
          this.jobs.delete(id);
        }
      })();
      this.jobs.set(id, job);
    }
    return job;
  }
}
