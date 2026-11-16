// Bare top (BARE1, SPEC §6.6): the smooth-dome shapes become relative morph targets (positions and normals) of the
// body's shared split geometry, matched by rest position like FLESH2's correctives (the split duplicates seam
// vertices), before SMOOTH1 fits the cage. Garments never get them: they are on only when nothing covers the chest.
// three.js only, no React.
import type { BufferGeometry } from 'three';
import { matchPositions } from '../softTissue/correctives.ts';
import { appendMorphs } from '../softTissue/correctiveMorphs.ts';
import { type BareChestTarget, decodeBareChest, type DecodedBareChest, parseBareChestFile } from './bareChest.ts';

export interface BareChestShapes {
  targets: BareChestTarget[];
  /** Vertices of the body geometry that matched the bake (diagnostics). */
  matched: number;
}

/** Fetches characters/<sex>/bare_chest.{json,bin} (decoded, not yet added to any geometry). */
export async function fetchBareChest(jsonUrl: string, binUrl: string): Promise<DecodedBareChest> {
  const [json, bin] = await Promise.all([fetch(jsonUrl), fetch(binUrl)]);
  if (!json.ok || !bin.ok) throw new Error(`Bare chest shapes: HTTP ${json.status}/${bin.status}`);
  return decodeBareChest(parseBareChestFile(await json.json()), await bin.arrayBuffer());
}

/** Adds the decoded shapes to the body geometry as morph targets named like the bake's targets. */
export function addBareChestMorphs(geometry: BufferGeometry, data: DecodedBareChest): BareChestShapes {
  const attr = geometry.getAttribute('position');
  const positions = new Float32Array(attr.count * 3);
  for (let i = 0; i < attr.count; i++) {
    positions[i * 3] = attr.getX(i);
    positions[i * 3 + 1] = attr.getY(i);
    positions[i * 3 + 2] = attr.getZ(i);
  }
  const matches = matchPositions(data.positions, positions);
  const matched = matches.reduce((n, m) => n + (m.length > 0 ? 1 : 0), 0);
  const total = data.positions.length / 3;
  if (matched < total) console.warn(`Bare chest shapes: only ${matched} of ${total} vertices matched the body (re-run the bare-chest stage)`);
  const spread = (values: Float32Array): Float32Array => {
    const out = new Float32Array(attr.count * 3);
    matches.forEach((hits, e) => {
      for (const v of hits) {
        out[v * 3] = values[e * 3]!;
        out[v * 3 + 1] = values[e * 3 + 1]!;
        out[v * 3 + 2] = values[e * 3 + 2]!;
      }
    });
    return out;
  };
  appendMorphs(geometry, data.targets.map((t) => t.name), data.targets.map((t) => spread(t.deltas)), data.targets.map((t) => spread(t.normals)));
  return { targets: data.targets.map(({ name, morph }) => ({ name, morph })), matched };
}
