// Farts inside hollow props (SPEC §37.3, follow-up #22). A character attached inside a hollow prop (Sit inside, Head
// through hole) farts into the box: the cloud stays in the box's inner volume and only faint wisps leak out of its
// openings (the top hole around the neck, the side hole), like the trapped gas under a blanket (§38.2). Pure: which
// characters are inside a box at a time, and the inner volume in the prop's local space (unscaled, origin at the
// bottom centre, as the manifest's dimensions and openings).
// Follow-up #37: a character lying in a lying prank box rests on a predefined anchor (no auto frame), and one sitting on
// the lid over a top hole farts into the box through it.
import type { AssetEntry } from '../../assets/manifest.ts';
import type { Attachment } from './model.ts';
import { sampleStep } from '../../animation/timeline/sample.ts';
import type { Id, SceneDoc, Vec3 } from '../../document/types.ts';
import { FACE_NORMALS } from './openings.ts';

/** Wall and lid thickness of the hollow boxes (BOX1), meters. */
export const CONTAINER_WALL = 0.025;
/**
 * Share of a contained fart's particles that leak out of the openings as wisps. Follow-up #42: none, the smell stays in
 * the box (it read as the cloud leaking through the walls).
 */
export const CONTAINER_LEAK = 0;
/**
 * Follow-up #37: the share that leaks when the farter sits on the hole the gas goes in through: none, her seat seals it
 * (3 % of a deadly cloud still drifted out as dark blots up the walls).
 */
export const PLUGGED_LEAK = 0;
/** How far outside an opening the wisps start (m, along its face normal). */
const LEAK_OUT = 0.03;
/** An attach frame this far or more below the rim counts as inside (Sit on rests on the lid, at the rim). */
const INSIDE_MARGIN = 0.05;
/** Follow-up #37: a seat on the lid this close to a top hole's edge (or nearer its center) sits over the hole (m). */
const OVER_HOLE = 0.06;

export interface ContainerVolume {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  /** Inner floor height (local y). */
  floor: number;
  /** Free height above the floor, up to the lid's underside. */
  ceiling: number;
  /** Where wisps leak out (local; at most two openings, top ones first). */
  leaks: Vec3[];
}

/** The inner volume of a hollow prop, or null when the asset is not a hollow container. */
export function containerVolume(asset: Pick<AssetEntry, 'hollow' | 'dimensions' | 'openings'>): ContainerVolume | null {
  const { hollow, dimensions } = asset;
  if (!hollow || !dimensions) return null;
  const halfX = dimensions[0] / 2 - CONTAINER_WALL;
  const halfZ = dimensions[2] / 2 - CONTAINER_WALL;
  const ceiling = hollow.rimHeight - CONTAINER_WALL - hollow.innerFloorHeight;
  if (halfX <= 0 || halfZ <= 0 || ceiling <= 0) return null;
  const openings = [...(asset.openings ?? [])].sort((a, b) => Number(b.face === 'top') - Number(a.face === 'top'));
  const leaks = openings.slice(0, 2).map((o): Vec3 => {
    const n = FACE_NORMALS[o.face];
    return [o.center[0] + n[0] * LEAK_OUT, o.center[1] + n[1] * LEAK_OUT, o.center[2] + n[2] * LEAK_OUT];
  });
  return { minX: -halfX, maxX: halfX, minZ: -halfZ, maxZ: halfZ, floor: hollow.innerFloorHeight, ceiling, leaks };
}

/**
 * Follow-up #35: the box a fart fills: the hollow prop it goes into through a hole (`event.into`), else the one its
 * character is inside at the fart's time, else (follow-up #37) the one whose top hole she sits on, or null. `plugged`:
 * she sits on the hole it goes in through, so nothing leaks out (PLUGGED_LEAK).
 */
export function fartBoxOf(
  doc: SceneDoc, characterId: Id, event: { t: number; into?: Id }, asset: (id: string) => AssetEntry | undefined,
): { propId: Id; volume: ContainerVolume; plugged?: true } | null {
  const over = seatedOverHole(doc, characterId, event.t, asset);
  if (event.into) {
    const prop = doc.entities[event.into];
    const entry = prop?.kind === 'prop' ? asset(prop.assetId) : undefined;
    const volume = entry ? containerVolume(entry) : null;
    if (!prop || !volume) return null;
    return over?.propId === prop.id ? { propId: prop.id, volume, plugged: true } : { propId: prop.id, volume };
  }
  return containerOf(doc, characterId, event.t, asset) ?? (over ? { ...over, plugged: true } : null);
}

interface Rest {
  propId: Id;
  entry: AssetEntry;
  volume: ContainerVolume;
  /** Where the attachment rests, in the prop's local space (unscaled). */
  point: Vec3;
}

/** Where a character rests on a hollow prop at scene time `t` (its auto frame, else its predefined anchor), or null. */
function restOn(doc: SceneDoc, characterId: Id, t: number, asset: (id: string) => AssetEntry | undefined): Rest | null {
  const character = doc.entities[characterId];
  if (character?.kind !== 'character') return null;
  const keyed = sampleStep(doc.timeline.tracks[characterId]?.attachKeys, t);
  const attachment: Attachment | null = keyed ? keyed.attachment : character.attachment;
  if (!attachment || attachment.target.type !== 'object') return null;
  const prop = doc.entities[attachment.target.id];
  if (prop?.kind !== 'prop') return null;
  const entry = asset(prop.assetId);
  const volume = entry ? containerVolume(entry) : null;
  if (!entry?.hollow || !volume) return null;
  const point = attachment.autoFrame?.position ?? entry.anchors?.find((a) => a.id === attachment.anchor)?.position;
  return point ? { propId: prop.id, entry, volume, point } : null;
}

/** The hollow prop a character is inside at scene time `t` (its attachment then), or null. */
export function containerOf(
  doc: SceneDoc, characterId: Id, t: number, asset: (id: string) => AssetEntry | undefined,
): { propId: Id; volume: ContainerVolume } | null {
  const rest = restOn(doc, characterId, t, asset);
  if (!rest?.entry.hollow || rest.point[1] > rest.entry.hollow.rimHeight - INSIDE_MARGIN) return null;
  return { propId: rest.propId, volume: rest.volume };
}

/** Follow-up #37: the hollow prop whose top hole a character sits over (on the lid) at scene time `t`, or null. */
export function seatedOverHole(
  doc: SceneDoc, characterId: Id, t: number, asset: (id: string) => AssetEntry | undefined,
): { propId: Id; volume: ContainerVolume } | null {
  const rest = restOn(doc, characterId, t, asset);
  if (!rest?.entry.hollow || rest.point[1] <= rest.entry.hollow.rimHeight - INSIDE_MARGIN) return null;
  const [x, , z] = rest.point;
  const over = (rest.entry.openings ?? []).some((o) => o.face === 'top' && Math.hypot(o.center[0] - x, o.center[2] - z) <= o.radius + OVER_HOLE);
  return over ? { propId: rest.propId, volume: rest.volume } : null;
}
