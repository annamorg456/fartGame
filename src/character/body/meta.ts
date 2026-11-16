// body.meta.json written by the `bodies` pipeline stage (B5), plus the pure ground/height math that uses it.
import type { JointOffsets } from './jointOffsets.ts';

export interface BodyGarmentMeta {
  id: string;
  name: string;
  role: 'underlayer';
  /** Underlayer region: 'under_upper' | 'under_lower' (SPEC §6.1). */
  region: string;
  /** File name next to body.glb; the manifest key is `garment.<id>`. */
  file: string;
  color: string;
  hidesCells: number[];
  triangles: number;
  /** CLOTH1: UV units per metre (weave scale); absent in older builds. */
  uvDensity?: number;
  /** SWIM2: underlayer style id (outfit/underlayerStyles.ts); absent in older builds (only the default pieces). */
  style?: string;
}

export interface BodyMeta {
  skeleton: string;
  sex: 'female' | 'male';
  morphs: string[];
  jointOffsets: JointOffsets;
  /** Rest joint heads (glTF Y-up metres, skin space). */
  baseJoints: Record<string, [number, number, number]>;
  /** Lowest and highest body point at rest (metres). */
  bounds: { minY: number; maxY: number };
  /** Per morph at influence 1: [Δ minY, Δ maxY]. */
  boundsDeltas: Record<string, [number, number]>;
  body: { vertices: number; triangles: number; maskCells: number };
  parts: Record<string, number>;
  garments: BodyGarmentMeta[];
  /** B7: body mask cells hidden by each wave garment, keyed by manifest id ('garment.tshirt'). */
  maskGarments?: Record<string, number[]>;
  /** B6: morph names by group (body sliders, face presets, expressions). */
  morphGroups?: { body: string[]; face: string[]; expression: string[] };
  /** B6: eyebrow style meshes (eyebrows_1 …). */
  brows?: string[];
  /** Measured landmarks (rest, skin space): crotch, bust (one side). FLESH1 places the chest regions on the bust. */
  landmarks?: Record<string, [number, number, number]>;
  /** Contact marker sets: bit index in the body's `_marker` attribute (SPEC §8, B10/S1). */
  markers: Array<{ name: string; bit: number; vertices: number }>;
}

export function parseBodyMeta(raw: unknown): BodyMeta {
  const meta = raw as Partial<BodyMeta>;
  if (!meta || !Array.isArray(meta.morphs) || !meta.jointOffsets || !meta.bounds || !Array.isArray(meta.garments)) {
    throw new Error('Invalid body.meta.json');
  }
  return { boundsDeltas: {}, markers: [], ...meta } as BodyMeta;
}

function sumDeltas(meta: Pick<BodyMeta, 'boundsDeltas'>, influences: Record<string, number>): [number, number] {
  let min = 0;
  let max = 0;
  for (const [morph, w] of Object.entries(influences)) {
    const d = meta.boundsDeltas[morph];
    if (!d || !w) continue;
    min += d[0] * w;
    max += d[1] * w;
  }
  return [min, max];
}

/** Lowest body point for the given morph influences, in unscaled body space (linear in the influences). */
export function lowestPoint(meta: Pick<BodyMeta, 'bounds' | 'boundsDeltas'>, influences: Record<string, number>): number {
  return meta.bounds.minY + sumDeltas(meta, influences)[0];
}

/** Standing height in metres for the morph influences and the uniform height scale (SPEC §5.4). */
export function standingHeight(
  meta: Pick<BodyMeta, 'bounds' | 'boundsDeltas'>,
  influences: Record<string, number>,
  scale: number,
): number {
  const [dMin, dMax] = sumDeltas(meta, influences);
  return (meta.bounds.maxY + dMax - (meta.bounds.minY + dMin)) * scale;
}
