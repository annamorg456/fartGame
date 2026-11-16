// Bare top (BARE1, SPEC §6.6): the smooth-dome shapes of characters/<sex>/bare_chest.{json,bin} (blender/bare_chest.py).
// The bake is linear in the body shape, so a bare chest at any slider mix is the base shape `bare_chest_smooth` at 1
// plus each corrective `bare_chest_smooth.<morph>` at its morph's influence. They are on only when the top underlayer
// is taken off and nothing covers the upper body. Pure: no three.js.

export interface BareChestTarget {
  name: string;
  /** Body morph this corrective follows (its influence is the morph's); null for the base shape (influence 1). */
  morph: string | null;
}

/** characters/<sex>/bare_chest.json. */
export interface BareChestFile {
  version: 1;
  /** Rest positions of every touched vertex: `vertexCount` × 3 float32 at the start of the .bin. */
  vertexCount: number;
  /** Per target, in order: `vertexCount` × 3 float32 position deltas, then as many normal deltas (metres, glTF space). */
  targets: BareChestTarget[];
}

export interface DecodedBareChest {
  positions: Float32Array;
  targets: Array<BareChestTarget & { deltas: Float32Array; normals: Float32Array }>;
}

export function parseBareChestFile(value: unknown): BareChestFile {
  const file = value as Partial<BareChestFile> | null;
  if (!file || file.version !== 1 || !Array.isArray(file.targets) || !Number.isInteger(file.vertexCount)) {
    throw new Error('Bare chest shapes: unknown format');
  }
  for (const t of file.targets) {
    if (typeof t?.name !== 'string' || (t.morph !== null && typeof t.morph !== 'string')) throw new Error('Bare chest shapes: bad target');
  }
  return file as BareChestFile;
}

export function decodeBareChest(file: BareChestFile, bin: ArrayBuffer): DecodedBareChest {
  const n = file.vertexCount * 3;
  if (bin.byteLength < n * 4 * (1 + 2 * file.targets.length)) throw new Error('Bare chest data is truncated');
  const positions = new Float32Array(bin, 0, n);
  const targets = file.targets.map((t, i) => ({
    ...t,
    deltas: new Float32Array(bin, (1 + 2 * i) * n * 4, n),
    normals: new Float32Array(bin, (2 + 2 * i) * n * 4, n),
  }));
  return { positions, targets };
}

/** Influences of the shapes: off → all 0; on → the base shape 1, each corrective its morph's body influence. */
export function bareChestInfluences(targets: readonly BareChestTarget[], on: boolean, body: Readonly<Record<string, number>>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const t of targets) out[t.name] = on ? (t.morph === null ? 1 : body[t.morph] ?? 0) : 0;
  return out;
}
