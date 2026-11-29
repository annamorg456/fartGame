// The baked assets of the release build (E3C): only the files public/game/pack.json names, each GLB packed
// (glbPack.ts), an image several GLBs hold written once (game/tex/), and whatever gzip still shrinks stored gzipped (the
// loader unpacks it: src/game/engine/unzip.ts; a static host does not compress a GLB by itself). Packed files are kept
// in a cache in the system temp folder, so a rebuild only packs what changed.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { gzipSync } from 'node:zlib';
import { imagesOf, packGlb } from './glbPack.ts';

/** Raised when the packing changes (the cache of the older one is not used). */
const VERSION = 1;
const CACHE = join(tmpdir(), 'pass-out-build-cache');

/** Every file a pack names (strings like `chars/him/skin.glb`). */
export function filesOfPack(pack: unknown): string[] {
  const out = new Set<string>();
  const walk = (v: unknown): void => {
    if (typeof v === 'string') {
      if (/^[\w-]+\/[\w./-]*\.(glb|ktx2|ogg|webp|json)$/.test(v)) out.add(v);
    } else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(pack);
  return [...out].sort();
}

/** Gzipped when that saves at least 3 %, else as it is. */
export function zipped(b: Uint8Array): Uint8Array {
  const z = gzipSync(b, { level: 9 });
  return z.length < b.length * 0.97 ? z : b;
}

async function cached(key: string, make: () => Promise<Uint8Array>): Promise<Uint8Array> {
  const file = join(CACHE, key);
  if (existsSync(file)) return readFileSync(file);
  const b = await make();
  mkdirSync(CACHE, { recursive: true });
  writeFileSync(file, b);
  return b;
}

export interface GameAssetReport {
  files: number;
  /** Bytes of the files as baked and as shipped. */
  from: number;
  to: number;
  /** Images several GLBs hold, written once. */
  shared: number;
}

/** Writes the game's assets of `source` (public/game) into `target` (dist/game). */
export async function writeGameAssets(source: string, target: string): Promise<GameAssetReport> {
  const packText = readFileSync(join(source, 'pack.json'), 'utf8');
  const pack: unknown = JSON.parse(packText);
  const files = filesOfPack(pack);
  const missing = files.filter((f) => !existsSync(join(source, f)));
  if (missing.length) throw new Error(`pack.json names ${missing.length} files that are not baked: ${missing.slice(0, 5).join(', ')}`);
  const report: GameAssetReport = { files: 0, from: 0, to: 0, shared: 0 };
  const put = (file: string, b: Uint8Array): void => {
    const path = join(target, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, b);
    report.files++;
    report.to += b.length;
  };
  // The images more than one GLB holds.
  const count = new Map<string, number>();
  const images = new Map<string, Uint8Array>();
  for (const f of files.filter((x) => x.endsWith('.glb'))) {
    for (const [file, bytes] of new Map(imagesOf(readFileSync(join(source, f))).map((x) => [x.file, x.bytes] as const))) {
      count.set(file, (count.get(file) ?? 0) + 1);
      images.set(file, bytes);
    }
  }
  const shared = new Set([...count].filter(([, n]) => n > 1).map(([f]) => f));
  for (const f of [...shared].sort()) {
    put(`tex/${f}`, images.get(f)!);
    report.shared++;
  }
  for (const f of files) {
    const raw = readFileSync(join(source, f));
    report.from += raw.length;
    if (!f.endsWith('.glb')) {
      put(f, raw);
      continue;
    }
    const up = posix.relative(posix.dirname(f), 'tex');
    const own = imagesOf(raw).map((i) => i.file).filter((x) => shared.has(x));
    const key = createHash('sha256').update(`${VERSION}:${up}:${own.join(',')}:`).update(raw).digest('hex').slice(0, 32);
    put(f, await cached(key, async () => zipped(await packGlb(raw, shared, (x) => `${up}/${x}`))));
  }
  put('pack.json', zipped(new TextEncoder().encode(JSON.stringify(pack))));
  report.from += packText.length;
  return report;
}
