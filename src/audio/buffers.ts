// Decoded and rendered sound buffers (SPEC §24, P3). Synth sources render on demand (a few ms) and are cached by
// their key; imported files are decoded once from the project's bytes. Shared by live playback, previews and the
// export mixdown. Browser only (AudioBuffer). SND2: sources with a base first load the library recordings or files
// they read (`get` returns null and calls `onReady` once they are in, like a decoding file).
// §49.1: the rendered-buffer cache is an LRU of up to MAX_SYNTH entries within MAX_SYNTH_BYTES (a long film's room
// ambience tiles, steps and voices fit, so replays do not render again). Renders are deterministic, so what is evicted
// renders again identically: eviction never changes a sound or the export.
import type { AudioSource } from '../animation/timeline/model.ts';
import type { ImportedFile } from '../document/types.ts';
import type { RecordingStore } from './bases/library.ts';
import type { PcmSource } from './bases/recorded.ts';
import { needsSamples, type SampleNeeds, sampleNeeds, type SampleProvider } from './bases/render.ts';
import { cleanBase } from './bases/types.ts';
import { decodeAudio } from './decode.ts';
import { SAMPLE_RATE } from './dsp.ts';
import { type FileEdits, processFile } from './effects.ts';
import { renderSound, type SynthSource, synthKey } from './presets.ts';

export type BytesLoader = (file: ImportedFile) => Uint8Array | undefined | Promise<Uint8Array | undefined>;

/** §49.1: rendered buffers kept (96 before; a 470-s film has about 70 ambience tiles plus steps and voices). */
export const MAX_SYNTH = 256;
/** §49.1: and at most this many bytes of samples (a 16-s mono ambience tile at 48 kHz is about 3 MB). */
export const MAX_SYNTH_BYTES = 320 * 1024 * 1024;

const bufferBytes = (b: AudioBuffer): number => b.length * b.numberOfChannels * 4;

/** An AudioBuffer holding mono samples. */
export function toAudioBuffer(samples: Float32Array, sampleRate = SAMPLE_RATE): AudioBuffer {
  const buffer = new AudioBuffer({ length: samples.length, sampleRate, numberOfChannels: 1 });
  buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
  return buffer;
}

export class BufferCache {
  private readonly synth = new Map<string, AudioBuffer>();
  private synthBytes = 0;
  private readonly files = new Map<string, AudioBuffer>();
  private readonly pending = new Map<string, Promise<AudioBuffer | null>>();
  private readonly failed = new Set<string>();
  private readonly mono = new Map<string, PcmSource>();

  constructor(private readonly loadBytes: BytesLoader, private readonly recordings?: RecordingStore) {}

  /** SND2: samples for base renders (library recordings and decoded files, mixed to mono). */
  private readonly provider: SampleProvider = {
    library: () => this.recordings?.library() ?? null,
    recording: (id) => this.recordings?.recording(id),
    file: (assetId) => {
      const hit = this.mono.get(assetId);
      if (hit) return hit;
      const buffer = this.files.get(assetId);
      if (!buffer) return undefined;
      const samples = new Float32Array(buffer.length);
      for (let c = 0; c < buffer.numberOfChannels; c++) {
        const data = buffer.getChannelData(c);
        for (let i = 0; i < samples.length; i++) samples[i] = samples[i]! + data[i]! / buffer.numberOfChannels;
      }
      const pcm = { samples, sampleRate: buffer.sampleRate };
      this.mono.set(assetId, pcm);
      return pcm;
    },
  };

  private needs(source: SynthSource): SampleNeeds | null {
    const base = cleanBase(source.base);
    if (!needsSamples(base)) return null;
    return sampleNeeds(base, source.seed, this.recordings?.library() ?? null);
  }

  /** True when a based source's recordings and files are loaded (or known missing). */
  private ready(needs: SampleNeeds): boolean {
    return (this.recordings?.ready(needs.recordings) ?? true) && needs.files.every((id) => this.files.has(id) || this.failed.has(id));
  }

  /** Loads what a based source reads (the library first: a category pick needs it). */
  private async loadNeeds(source: SynthSource, imports: Readonly<Record<string, ImportedFile>> | undefined): Promise<void> {
    await this.recordings?.loadLibrary();
    const needs = this.needs(source);
    if (!needs) return;
    await Promise.all([
      this.recordings?.ensure(needs.recordings),
      ...needs.files.map((id) => {
        const file = imports?.[id];
        if (file) return this.loadFile(file);
        this.failed.add(id);
        return null;
      }),
    ]);
  }

  /** A synth source's buffer (rendered now if needed; a based source renders silence for samples not loaded). */
  synthBuffer(source: SynthSource): AudioBuffer {
    const key = synthKey(source);
    const hit = this.synth.get(key);
    if (hit) {
      // Keep recently used entries at the end (simple LRU).
      this.synth.delete(key);
      this.synth.set(key, hit);
      return hit;
    }
    const buffer = toAudioBuffer(renderSound(source, SAMPLE_RATE, this.provider));
    this.keep(key, buffer);
    return buffer;
  }

  /** Caches a rendered buffer, dropping the least recently used ones past MAX_SYNTH or MAX_SYNTH_BYTES (keeps the newest). */
  private keep(key: string, buffer: AudioBuffer): void {
    this.synth.set(key, buffer);
    this.synthBytes += bufferBytes(buffer);
    while (this.synth.size > 1 && (this.synth.size > MAX_SYNTH || this.synthBytes > MAX_SYNTH_BYTES)) {
      const oldest = this.synth.keys().next().value!;
      this.synthBytes -= bufferBytes(this.synth.get(oldest)!);
      this.synth.delete(oldest);
    }
  }

  /** The buffer now, or null while a file is still decoding (the decode starts; `onReady` runs when it is done). */
  get(source: AudioSource, imports: Readonly<Record<string, ImportedFile>> | undefined, onReady?: () => void): AudioBuffer | null {
    if (source.type === 'synth') {
      const needs = this.needs(source);
      if (!needs || (this.recordings?.library() && this.ready(needs))) return this.synthBuffer(source);
      void this.loadNeeds(source, imports).then(() => onReady?.());
      return null;
    }
    const hit = this.files.get(source.assetId);
    if (hit) return source.edits ? this.edited(source.assetId, hit, source.edits) : hit;
    const file = imports?.[source.assetId];
    if (!file || this.failed.has(file.id)) return null;
    void this.loadFile(file).then((b) => {
      if (b) onReady?.();
    });
    return null;
  }

  /** SND1: a decoded file with the editor's edits baked in (cached by file and edits). */
  private edited(assetId: string, buffer: AudioBuffer, edits: FileEdits): AudioBuffer {
    const key = `${assetId}:${JSON.stringify(edits)}`;
    const hit = this.synth.get(key);
    if (hit) return hit;
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
    const out = processFile(channels, buffer.sampleRate, edits);
    const result = new AudioBuffer({ length: Math.max(1, out[0]?.length ?? 1), sampleRate: buffer.sampleRate, numberOfChannels: out.length || 1 });
    out.forEach((c, i) => result.copyToChannel(c as Float32Array<ArrayBuffer>, i));
    this.keep(key, result);
    return result;
  }

  /** Waits for a source's buffer (null when an imported file is missing or cannot be decoded). */
  async load(source: AudioSource, imports: Readonly<Record<string, ImportedFile>> | undefined): Promise<AudioBuffer | null> {
    if (source.type === 'synth') {
      if (this.needs(source)) await this.loadNeeds(source, imports);
      return this.synthBuffer(source);
    }
    const file = imports?.[source.assetId];
    if (!file) return null;
    const buffer = await this.loadFile(file);
    return buffer && source.edits ? this.edited(source.assetId, buffer, source.edits) : buffer;
  }

  /** Stores a buffer decoded at import time. */
  putFile(assetId: string, buffer: AudioBuffer): void {
    this.files.set(assetId, buffer);
    this.mono.delete(assetId);
    this.failed.delete(assetId);
  }

  private loadFile(file: ImportedFile): Promise<AudioBuffer | null> {
    const hit = this.files.get(file.id);
    if (hit) return Promise.resolve(hit);
    let job = this.pending.get(file.id);
    if (!job) {
      job = (async () => {
        try {
          const bytes = await this.loadBytes(file);
          if (!bytes) throw new Error(`The bytes of "${file.name}" are missing`);
          const buffer = await decodeAudio(bytes);
          this.files.set(file.id, buffer);
          return buffer;
        } catch (error) {
          console.warn('Could not decode an imported sound', file.name, error);
          this.failed.add(file.id);
          return null;
        } finally {
          this.pending.delete(file.id);
        }
      })();
      this.pending.set(file.id, job);
    }
    return job;
  }
}
