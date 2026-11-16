// Voice envelopes (SPEC §31.2, V1): the loudness of a voice line, computed once when the file is added. The decoded
// samples are mixed to mono and cut into 10 ms windows; each window's RMS is one value of a 100 Hz envelope. It is
// stored with the project (`assets/voice/<hash>.env`, little-endian Float32), so playback and rendering never decode
// the file again just to move the mouth. Pure (the AudioBuffer helper only reads channel data).

/** Envelope values per second (10 ms windows). */
export const ENVELOPE_RATE = 100;

/** RMS of the mono mix of `channels` per window of `sampleRate / rate` samples (the last window may be short). */
export function rmsEnvelope(channels: readonly Float32Array[], sampleRate: number, rate = ENVELOPE_RATE): Float32Array {
  const length = channels.reduce((n, c) => Math.max(n, c.length), 0);
  const window = Math.max(1, Math.round(sampleRate / rate));
  const count = Math.ceil(length / window);
  const out = new Float32Array(count);
  const k = channels.length ? 1 / channels.length : 0;
  for (let w = 0; w < count; w++) {
    const a = w * window;
    const b = Math.min(length, a + window);
    let sum = 0;
    for (let i = a; i < b; i++) {
      let s = 0;
      for (const c of channels) s += c[i] ?? 0;
      s *= k;
      sum += s * s;
    }
    const rms = Math.sqrt(sum / Math.max(1, b - a));
    out[w] = Number.isFinite(rms) ? rms : 0;
  }
  return out;
}

/** The envelope of a decoded buffer (every channel). */
export function bufferEnvelope(buffer: Pick<AudioBuffer, 'numberOfChannels' | 'sampleRate' | 'getChannelData'>): Float32Array {
  const channels: Float32Array[] = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c));
  return rmsEnvelope(channels, buffer.sampleRate);
}

/** The project file of an envelope: `assets/voice/<first 16 hex of the audio hash>.env`. */
export function envelopePath(audioPath: string): string | null {
  const m = /^assets\/imported\/([0-9a-f]{8,64})\//.exec(audioPath);
  return m ? `assets/voice/${m[1]}.env` : null;
}

export const ENVELOPE_PATH = /^assets\/voice\/[0-9a-f]{8,64}\.env$/;

/** Little-endian Float32 bytes of an envelope. */
export function encodeEnvelope(env: Float32Array): Uint8Array {
  const bytes = new Uint8Array(env.length * 4);
  const view = new DataView(bytes.buffer);
  env.forEach((v, i) => view.setFloat32(i * 4, v, true));
  return bytes;
}

/** An envelope from its file bytes (non-finite or negative values read as 0). */
export function decodeEnvelope(bytes: Uint8Array): Float32Array {
  const count = Math.floor(bytes.length / 4);
  const view = new DataView(bytes.buffer, bytes.byteOffset, count * 4);
  const out = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const v = view.getFloat32(i * 4, true);
    out[i] = Number.isFinite(v) && v > 0 ? v : 0;
  }
  return out;
}
