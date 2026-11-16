// Audio import (SPEC §24, §14, P3): MP3, WAV and OGG files are checked by extension, MIME type and magic bytes,
// hashed (SHA-256 of the content, so the same file is stored once), decoded with `decodeAudioData` to learn their
// duration, and recorded as an `ImportedFile` at `assets/imported/<hash>/<name>`.
import type { ImportedFile } from '../document/types.ts';
import { SAMPLE_RATE } from './dsp.ts';

export type AudioFormat = 'mp3' | 'wav' | 'ogg';

/** Largest audio file accepted (music beds for 60 s videos fit easily). */
export const MAX_AUDIO_BYTES = 64 * 1024 * 1024;

export const AUDIO_ACCEPT = '.mp3,.wav,.ogg,.oga,audio/mpeg,audio/wav,audio/x-wav,audio/ogg';

const MIME: Readonly<Record<AudioFormat, string>> = { mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg' };

/** The format from a file name and MIME type, or null when it is not MP3/WAV/OGG. */
export function audioFormatOf(name: string, mime = ''): AudioFormat | null {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  if (ext === 'mp3' || mime === 'audio/mpeg' || mime === 'audio/mp3') return 'mp3';
  if (ext === 'wav' || mime === 'audio/wav' || mime === 'audio/x-wav' || mime === 'audio/wave') return 'wav';
  if (ext === 'ogg' || ext === 'oga' || mime === 'audio/ogg') return 'ogg';
  return null;
}

/** The format from the first bytes (ID3 / MPEG frame sync, RIFF…WAVE, OggS), or null. */
export function sniffAudio(bytes: Uint8Array): AudioFormat | null {
  const b = (i: number): number => bytes[i] ?? -1;
  const ascii = (i: number, s: string): boolean => [...s].every((c, k) => b(i + k) === c.charCodeAt(0));
  if (ascii(0, 'ID3') || (b(0) === 0xff && (b(1) & 0xe0) === 0xe0)) return 'mp3';
  if (ascii(0, 'RIFF') && ascii(8, 'WAVE')) return 'wav';
  if (ascii(0, 'OggS')) return 'ogg';
  return null;
}

export const mimeOf = (format: AudioFormat): string => MIME[format];

/** Hex SHA-256 of the bytes (Web Crypto; also present in Node 22 for the tests). */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(digest)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/** A file name safe inside a project folder or zip (no separators, no control characters, at most 80 chars). */
export function safeFileName(name: string, format: AudioFormat): string {
  // eslint-disable-next-line no-control-regex -- control characters are exactly what must be removed
  const base = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^\.+/, '').trim().slice(0, 80);
  if (!base) return `sound.${format}`;
  return audioFormatOf(base) ? base : `${base}.${format}`;
}

/** The record of an imported audio file (id and folder from the first 16 hex digits of the hash). */
export function importedAudio(o: { hash: string; name: string; format: AudioFormat; bytes: number; duration: number }): ImportedFile {
  const short = o.hash.slice(0, 16);
  return {
    id: `audio.${short}`, kind: 'audio', name: o.name, mime: mimeOf(o.format),
    path: `assets/imported/${short}/${safeFileName(o.name, o.format)}`, bytes: o.bytes, duration: Math.round(o.duration * 1e4) / 1e4,
  };
}

/** Decodes audio bytes (a copy: decodeAudioData detaches its input) into an AudioBuffer. Browser only. */
export async function decodeAudio(bytes: Uint8Array, context?: BaseAudioContext): Promise<AudioBuffer> {
  const ctx = context ?? new OfflineAudioContext(1, 1, SAMPLE_RATE);
  const copy = bytes.slice().buffer;
  return await ctx.decodeAudioData(copy);
}

export interface DecodedImport {
  file: ImportedFile;
  bytes: Uint8Array;
  buffer: AudioBuffer;
}

/** Checks, hashes and decodes a dropped or picked file. Throws a readable error for anything else. */
export async function importAudioFile(file: Blob & { name: string }): Promise<DecodedImport> {
  if (file.size > MAX_AUDIO_BYTES) throw new Error(`"${file.name}" is larger than ${MAX_AUDIO_BYTES / 1024 / 1024} MB.`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const format = sniffAudio(bytes) ?? audioFormatOf(file.name, file.type);
  if (!format || !audioFormatOf(file.name, file.type)) throw new Error(`"${file.name}" is not an MP3, WAV or OGG file.`);
  let buffer: AudioBuffer;
  try {
    buffer = await decodeAudio(bytes);
  } catch (error) {
    throw new Error(`"${file.name}" could not be decoded (this browser may not support the format).`, { cause: error });
  }
  const hash = await sha256Hex(bytes);
  return { file: importedAudio({ hash, name: file.name, format, bytes: bytes.length, duration: buffer.duration }), bytes, buffer };
}
