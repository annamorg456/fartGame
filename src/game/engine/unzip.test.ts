import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { unzip } from './unzip.ts';

const buffer = (b: Uint8Array): ArrayBuffer => Uint8Array.from(b).buffer;

describe('unzip', () => {
  it('unpacks gzip and leaves anything else alone', async () => {
    const plain = new TextEncoder().encode('glTF'.repeat(50));
    expect(new Uint8Array(await unzip(buffer(gzipSync(plain))))).toEqual(plain);
    expect(new Uint8Array(await unzip(buffer(plain)))).toEqual(plain);
    expect((await unzip(new ArrayBuffer(0))).byteLength).toBe(0);
  });
});
