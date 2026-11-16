// Trapped gas and releases of every blanket (SPEC §38.2, BL3), derived from the document and the manifest and cached per
// document version: the trapped farts (their clouds are confined below the cloth until the next release), the releases
// (derived ghost markers and manual events on the blanket's Events row) with their bursts, and who lifted. The viewport
// (EventEmitters, ReleaseEmitters), the Events row and the blanket panel share it; rendering uses the same state, so
// scrubbing and rendering agree.
// T1 (follow-up #6, "Bedtime prank"): a whoopee cushion on the bed under the cover traps its triggers' gas too (manual
// and derived triggers; bed space from the cushion's place on the bed), so its cloud only comes out at a release.
// §49.2 (follow-up #45): with a baked cloth, the value openings still count outside the bake's window.
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { evaluateEntity } from '../animation/timeline/evaluate.ts';
import type { SceneEvent } from '../animation/timeline/model.ts';
import type { AssetRegistry } from '../assets/registry.ts';
import { bedStateAt, blanketValueAt, linkedBedBlocks, type LinkedBedBlock, overlayCharacter } from '../blanket/bedOverlay.ts';
import { coverClip, KNEEL_FOOT_ANCHOR } from '../blanket/coverClips.ts';
import { type HipsAnchor, hipsEstimate } from '../blanket/hipsEstimate.ts';
import { type BedSupport, bedSupport, blanketSupport } from '../blanket/model.ts';
import {
  clothCandidates, mergeOpenings, placeOnCloth, type Release, type ReleaseCandidate, type ReleaseSide, resolveReleases,
  upwardCrossings, valueOpenings, valueOpeningsOutside,
} from '../blanket/release.ts';
import { clothOpeningsOf, clothOpeningsVersion, clothRangeOf } from './clothOpenings.ts';
import { type CoverState, type FartSource, type Hips, type TrappedFart, trappedFarts } from '../blanket/trappedGas.ts';
import { docs } from '../document/store.ts';
import type { BlanketEntity, CharacterEntity, Id, SceneDoc } from '../document/types.ts';
import { cushionOnAnchor } from '../interaction/pranks/cushion.ts';
import { attachIntervals, prankEvent } from '../interaction/pranks/derivedEvents.ts';
import { useAssets } from './assets.ts';
import { prankState } from './prankActions.ts';

export interface BlanketGas {
  blanketId: Id;
  bedId: Id;
  support: BedSupport;
  farts: TrappedFart[];
  releases: Release[];
}

export interface CoverGasState {
  blankets: Map<Id, BlanketGas>;
  /** Trapped fart events: their blanket and the release that lets them out (Infinity: never). */
  trapped: Map<Id, { blanketId: Id; until: number }>;
  /** Every release of every blanket, by time. */
  releases: Release[];
}

const EMPTY: CoverGasState = { blankets: new Map(), trapped: new Map(), releases: [] };

/** Manual release events store their opening side in the preset id ('release:l' | 'release:r' | 'release:head' | 'release:foot'). */
export const RELEASE_PRESET = 'release';
export const releaseSideOf = (event: Pick<SceneEvent, 'presetId'>): ReleaseSide => {
  const side = event.presetId.split(':')[1];
  return side === 'l' || side === 'r' || side === 'foot' ? side : 'head';
};

function supportOf(registry: AssetRegistry | null, bedAsset: string): BedSupport {
  const asset = registry?.get(bedAsset);
  return (asset ? blanketSupport(asset) : null) ?? bedSupport(bedAsset, asset?.dimensions);
}

function anchorsOf(registry: AssetRegistry | null, bedAsset: string): HipsAnchor[] {
  return (registry?.get(bedAsset)?.anchors ?? []).map((a) => ({
    id: a.id, type: a.type, position: [...a.position] as [number, number, number], rotationYDeg: a.rotationYDeg,
    surfaceHeight: a.surfaceHeight, families: a.families,
  }));
}

/** The blanket's evaluated cover values at t (its keys plus bed actions and cover clips). */
function coverSampler(doc: SceneDoc, blanket: BlanketEntity, entries: readonly LinkedBedBlock[]): (t: number) => CoverState {
  const ctx = { blanket, tracks: doc.timeline.tracks[blanket.id], entries };
  const cache = new Map<number, CoverState>();
  return (t) => {
    const k = Math.round(t * 1e4);
    let v = cache.get(k);
    if (!v) {
      v = { cover: blanketValueAt(ctx, 'cover', t), sideLiftL: blanketValueAt(ctx, 'sideLiftL', t), sideLiftR: blanketValueAt(ctx, 'sideLiftR', t) };
      cache.set(k, v);
    }
    return v;
  };
}

/** A character's estimated bed-space hips at t on one bed (null when it is not on it). */
function hipsSampler(doc: SceneDoc, bedId: Id, anchors: readonly HipsAnchor[], entries: readonly LinkedBedBlock[]): (id: Id, t: number) => Hips | null {
  return (id, t) => {
    const entity = doc.entities[id];
    if (entity?.kind !== 'character') return null;
    const tracks = doc.timeline.tracks[id];
    const shown = evaluateEntity(entity, tracks, t);
    if (shown.kind !== 'character') return null;
    const evaluated = overlayCharacter(shown, tracks, entries, t);
    const state = bedStateAt(doc, id, t);
    return hipsEstimate(evaluated, bedId, anchors, state ? { action: state.entry.action, local: state.local, during: state.during } : null);
  };
}

/** Openings that know their lifter: get out / jump out, cover clips with a release time, kneeling in at the foot. */
function explicitOpenings(doc: SceneDoc, blanketId: Id, bedId: Id, entries: readonly LinkedBedBlock[], state: (t: number) => CoverState): ReleaseCandidate[] {
  const out: ReleaseCandidate[] = [];
  for (const e of entries) {
    if (e.blanketId !== blanketId) continue;
    const end = e.block.start + e.block.length;
    if (e.action.kind === 'get_out' || e.action.kind === 'jump_out') {
      const param = e.action.side === 'l' ? 'sideLiftL' : 'sideLiftR';
      const t = upwardCrossings((x) => state(x)[param], e.block.start, end)[0] ?? e.block.start + 0.5;
      out.push({ t, cause: 'action', side: e.action.side, lifterId: e.characterId });
    }
  }
  for (const [characterId, tracks] of Object.entries(doc.timeline.tracks)) {
    if (doc.entities[characterId]?.kind !== 'character') continue;
    for (const block of tracks.layers?.base ?? []) {
      const clip = coverClip(block.clipId)?.release;
      if (!clip) continue;
      // Blocks of the foot clips count wherever they play; the yank needs this blanket.
      if (clip.cause === 'yank' && block.linked?.blanketId !== blanketId) continue;
      const local = (clip.t - block.offset) / Math.max(1e-3, block.speed);
      if (local < 0 || local > block.length) continue;
      out.push({ t: block.start + local, cause: clip.cause, side: clip.cause === 'foot' ? 'foot' : 'head', lifterId: characterId });
    }
    const character = doc.entities[characterId] as CharacterEntity;
    for (const interval of attachIntervals(doc, character)) {
      if (interval.targetId === bedId && interval.anchor === KNEEL_FOOT_ANCHOR && interval.from > 0) {
        out.push({ t: interval.from, cause: 'foot', side: 'foot', lifterId: characterId });
      }
    }
  }
  return out;
}

function blanketGas(doc: SceneDoc, registry: AssetRegistry | null, blanket: BlanketEntity, entries: readonly LinkedBedBlock[]): BlanketGas | null {
  const bedId = blanket.parentId;
  const bed = bedId ? doc.entities[bedId] : undefined;
  if (!bedId || bed?.kind !== 'prop') return null;
  const support = supportOf(registry, bed.assetId);
  const anchors = anchorsOf(registry, bed.assetId);
  const state = coverSampler(doc, blanket, entries);
  const hipsAt = hipsSampler(doc, bedId, anchors, entries);
  const sources: FartSource[] = [];
  for (const [characterId, tracks] of Object.entries(doc.timeline.tracks)) {
    if (doc.entities[characterId]?.kind !== 'character') continue;
    for (const event of tracks.events ?? []) if (event.kind === 'fart') sources.push({ characterId, event });
  }
  const cushions = cushionSources(doc, registry, bedId);
  sources.push(...cushions.sources);
  const farts = trappedFarts(support, sources, (id, t) => cushions.at(id, t) ?? hipsAt(id, t), state);
  const manual: ReleaseCandidate[] = (doc.timeline.tracks[blanket.id]?.events ?? [])
    .filter((e) => e.kind === 'release')
    .map((e) => ({ t: e.t, cause: 'manual', side: releaseSideOf(e), lifterId: null, eventId: e.id }));
  // BLQ2: where the cloth is baked, the gas comes out where it actually opens (derived openings otherwise). §49.2:
  // the derived (value) openings still apply outside the bake's window (before bakeFrom, after its two minutes).
  const cloth = clothOpeningsOf(blanket.id);
  const range = cloth ? clothRangeOf(blanket.id) : null;
  const explicit = explicitOpenings(doc, blanket.id, bedId, entries, state);
  const candidates = !(farts.length || manual.length) ? []
    : cloth
      ? [...clothCandidates(support, cloth), ...placeOnCloth(explicit, support, cloth), ...manual,
        ...(range ? valueOpeningsOutside(state, range, doc.timeline.duration) : [])]
      : [...valueOpenings(state, 0, doc.timeline.duration), ...explicit, ...manual];
  const releases = resolveReleases(blanket.id, support, farts, mergeOpenings(candidates), state, blanket.seed);
  // Unknown lifters: the body on this bed nearest to the opening.
  for (const r of releases) {
    if (r.lifterId) continue;
    let best = Infinity;
    for (const id of doc.order) {
      const hips = hipsAt(id, r.t);
      if (!hips) continue;
      const d = Math.hypot(hips.x - r.origin[0], hips.z - r.origin[2]);
      if (d < best) {
        best = d;
        r.lifterId = id;
      }
    }
  }
  return { blanketId: blanket.id, bedId, support, farts, releases };
}

const DEG = Math.PI / 180;

/** A prop's world matrix at t (its keys sampled; props on the bed are not parented, so this is world). */
function propMatrix(doc: SceneDoc, id: Id, t: number): Matrix4 | null {
  const raw = doc.entities[id];
  if (!raw) return null;
  const { position, rotationDeg, scale } = evaluateEntity(raw, doc.timeline.tracks[id], t).transform;
  const q = new Quaternion().setFromEuler(new Euler(rotationDeg[0] * DEG, rotationDeg[1] * DEG, rotationDeg[2] * DEG));
  return new Matrix4().compose(new Vector3(...position), q, new Vector3(...scale));
}

/**
 * T1: the triggers of whoopee cushions on this bed (in one of its under slots, or lying free on it), as fart sources
 * with their bed-space place. Derived triggers use the ids the viewport gives them (`derived:<id>`).
 */
function cushionSources(doc: SceneDoc, registry: AssetRegistry | null, bedId: Id): { sources: FartSource[]; at: (id: Id, t: number) => Hips | null } {
  const sources: FartSource[] = [];
  const places = new Map<Id, (t: number) => Hips | null>();
  const bed = doc.entities[bedId];
  if (bed?.kind !== 'prop') return { sources, at: () => null };
  const derived = prankState(doc).derived;
  for (const id of doc.order) {
    const e = doc.entities[id];
    if (e?.kind !== 'prop' || e.prank?.kind !== 'cushion' || e.prank.holder) continue;
    const prank = e.prank;
    const seat = prank.seat;
    if (seat) {
      if (seat.targetId !== bedId) continue;
      const anchor = registry?.get(bed.assetId)?.anchors?.find((a) => a.id === seat.anchor);
      if (!anchor) continue;
      const [x, y, z] = cushionOnAnchor(anchor, prank.hidden).position;
      places.set(id, () => ({ x, y, z }));
    } else {
      places.set(id, (t) => {
        const bedM = propMatrix(doc, bedId, t);
        const own = propMatrix(doc, id, t);
        if (!bedM || !own) return null;
        const p = new Vector3().setFromMatrixPosition(own).applyMatrix4(bedM.invert());
        return { x: p.x, y: p.y, z: p.z };
      });
    }
    for (const event of doc.timeline.tracks[id]?.events ?? []) if (event.kind === 'prop-trigger') sources.push({ characterId: id, event });
    for (const d of derived) if (d.cushionId === id) sources.push({ characterId: id, event: prankEvent(`derived:${d.id}`, d.t, prank, d.seed) });
  }
  return { sources, at: (id, t) => places.get(id)?.(t) ?? null };
}

let cache: { doc: SceneDoc; registry: AssetRegistry | null; cloth: number; state: CoverGasState } | null = null;

/** The trapped gas and releases of a document (cached per document and registry). */
export function coverGas(d: SceneDoc = docs.store.getState().doc): CoverGasState {
  const registry = useAssets.getState().registry;
  const cloth = clothOpeningsVersion();
  if (cache && cache.doc === d && cache.registry === registry && cache.cloth === cloth) return cache.state;
  const blankets = Object.values(d.entities).filter((e): e is BlanketEntity => e.kind === 'blanket');
  let state = EMPTY;
  if (blankets.length) {
    const entries = linkedBedBlocks(d);
    const map = new Map<Id, BlanketGas>();
    const trapped = new Map<Id, { blanketId: Id; until: number }>();
    const releases: Release[] = [];
    for (const blanket of blankets) {
      const gas = blanketGas(d, registry, blanket, entries);
      if (!gas) continue;
      map.set(blanket.id, gas);
      releases.push(...gas.releases);
      for (const f of gas.farts) {
        const until = gas.releases.find((r) => r.t >= f.t - 1e-6)?.t ?? Infinity;
        if (!trapped.has(f.eventId)) trapped.set(f.eventId, { blanketId: blanket.id, until });
      }
    }
    releases.sort((a, b) => a.t - b.t || a.id.localeCompare(b.id));
    state = { blankets: map, trapped, releases };
  }
  cache = { doc: d, registry, cloth, state };
  return state;
}
