// Timeline row registry (SPEC §26.1, §26.3). Every row type registers what it shows (keys, blocks or a disabled
// placeholder), which entities have it, its items at their times (for drawing and hit-testing) and how its items are
// addressed by the timeline commands. Later batches register their rows here (camera track C3, events P2, audio P3,
// stack S3, voice V1, light tracks LGT1). No React: the panel draws items generically by kind.
import type { Entity } from '../../document/types.ts';
import type { AudioClip, ClipBlock, EntityTracks, Keyframe, SceneEvent, StackEvent, TimelineLayer, VoiceSlot } from './model.ts';
import { TIMELINE_LAYER_LABELS, TIMELINE_LAYERS } from './model.ts';
import { paramsOf, timelineParam } from './params.ts';
import { defaultEmitterRows } from './rows/emitterRows.ts';

export type RowKind = 'keys' | 'blocks' | 'events' | 'stack' | 'voice' | 'audio' | 'cameraTrack' | 'timeRemap' | 'disabled';

export interface RowItem {
  kind: 'key' | 'block' | 'marker';
  /** Key: its time (keys are addressed by row + time). Block, marker (event): its id. */
  id: string;
  t: number;
  /** Blocks only. */
  length?: number;
  label?: string;
  easing?: Keyframe<unknown>['easing'];
  /** Blocks only: blend in/out (seconds) for the ramps drawn on the block. */
  fadeIn?: number;
  fadeOut?: number;
}

export interface RowDef {
  /** 'transform', 'attach', 'param:<id>', 'layer:<layer>', or a placeholder id. */
  id: string;
  label: string;
  kind: RowKind;
  /** Placeholder rows: the batch that brings them. */
  arrives?: string;
  items: (tracks: EntityTracks | undefined) => RowItem[];
}

const keyItems = <T>(keys: readonly Keyframe<T>[] | undefined): RowItem[] =>
  (keys ?? []).map((k) => ({ kind: 'key', id: String(k.t), t: k.t, easing: k.easing }));

const blockItems = (blocks: readonly ClipBlock[] | undefined, clipName: (id: string) => string): RowItem[] =>
  (blocks ?? []).map((b) => ({
    kind: 'block', id: b.id, t: b.start, length: b.length, label: clipName(b.clipId), fadeIn: b.blendIn, fadeOut: b.blendOut,
  }));

const eventItems = (events: readonly SceneEvent[] | undefined): RowItem[] =>
  (events ?? []).map((e) => ({ kind: 'marker', id: e.id, t: e.t, label: e.presetId }));

/** S3: join / leave markers on the Stack row. */
const stackItems = (events: readonly StackEvent[] | undefined): RowItem[] =>
  (events ?? []).map((e) => ({ kind: 'marker', id: e.id, t: e.t, length: e.duration, label: e.kind === 'join' ? 'Join' : e.kind === 'fall' ? 'Fall' : 'Leave' }));

/** V1: voice lines as blocks in the summary lane (lengths from `voiceLength`, which knows the imported files). */
const voiceItems = (voice: readonly AudioClip[] | undefined, voiceLength: (clip: AudioClip) => number): RowItem[] =>
  (voice ?? []).map((c) => ({ kind: 'block', id: c.id, t: c.start, length: voiceLength(c), label: 'Voice', fadeIn: c.fadeIn, fadeOut: c.fadeOut }));

/** T2: empty voice slots in the summary lane. */
const slotItems = (slots: readonly VoiceSlot[] | undefined): RowItem[] =>
  (slots ?? []).map((s) => ({ kind: 'block', id: s.id, t: s.start, length: s.length, label: s.label ? `Voice slot: ${s.label}` : 'Voice slot' }));

/** Row id helpers. */
export const paramRow = (paramId: string): string => `param:${paramId}`;
export const layerRow = (layer: TimelineLayer): string => `layer:${layer}`;

export function rowLayer(rowId: string): TimelineLayer | null {
  const layer = rowId.startsWith('layer:') ? rowId.slice(6) : '';
  return (TIMELINE_LAYERS as readonly string[]).includes(layer) ? (layer as TimelineLayer) : null;
}

export function rowParam(rowId: string): string | null {
  return rowId.startsWith('param:') ? rowId.slice(6) : null;
}

/** The sub-rows of an entity group, in UI order (§26.1: transform, params, layers, placement, events, stack, voice). */
export function entityRows(entity: Entity, tracks: EntityTracks | undefined, clipName: (id: string) => string,
  voiceLength: (clip: AudioClip) => number = () => 1): RowDef[] {
  const rows: RowDef[] = [];
  const attached = entity.kind === 'character' && entity.attachment !== null;
  // BL1: a blanket follows its bed; it has no transform of its own.
  if ((!attached && entity.kind !== 'blanket') || tracks?.transformKeys?.length) {
    rows.push({ id: 'transform', label: 'Transform', kind: 'keys', items: (tr) => keyItems(tr?.transformKeys) });
  }
  const params = new Map(paramsOf(entity).map((p) => [p.id, p]));
  for (const id of Object.keys(tracks?.params ?? {})) {
    const p = timelineParam(id);
    if (p && p.entity === entity.kind && (tracks?.params?.[id]?.length ?? 0) > 0) params.set(id, p);
  }
  // P1: emitters list their keyed params plus a short default set (they have many params). Follow-up #45 (§49.3): a
  // prop shows its Visible row once it has keys (every prop has the param; keying it via Auto key adds the row).
  const shownEmitter = new Set(defaultEmitterRows(entity));
  const keyed = (id: string): boolean => (tracks?.params?.[id]?.length ?? 0) > 0;
  const ownParams = [...params.values()].filter((p) => p.entity === 'camera' || p.entity === 'light' || p.entity === 'blanket'
    || (p.entity === 'emitter' && (shownEmitter.has(p.id) || keyed(p.id))) || (p.entity === 'prop' && keyed(p.id)));
  for (const p of ownParams) {
    rows.push({ id: paramRow(p.id), label: p.label, kind: 'keys', items: (tr) => keyItems(tr?.params?.[p.id]) });
  }
  if (entity.kind === 'character') {
    for (const layer of TIMELINE_LAYERS) {
      rows.push({
        id: layerRow(layer), label: TIMELINE_LAYER_LABELS[layer], kind: 'blocks',
        items: (tr) => blockItems(tr?.layers?.[layer], clipName),
      });
    }
    for (const p of params.values()) {
      if (p.entity !== 'character') continue;
      rows.push({ id: paramRow(p.id), label: p.label, kind: 'keys', items: (tr) => keyItems(tr?.params?.[p.id]) });
    }
    rows.push({ id: 'attach', label: 'Attachment', kind: 'keys', items: (tr) => keyItems(tr?.attachKeys) });
    rows.push({ id: 'events', label: 'Events', kind: 'events', items: (tr) => eventItems(tr?.events) });
    rows.push({ id: 'stack', label: 'Stack', kind: 'stack', items: (tr) => stackItems(tr?.stackEvents) });
    rows.push({ id: 'voice', label: 'Voice', kind: 'voice', items: (tr) => [...voiceItems(tr?.voice, voiceLength), ...slotItems(tr?.voiceSlots)] });
  }
  // BL3: a blanket's Events row holds manual releases of its trapped gas (derived releases show as ghosts).
  if (entity.kind === 'blanket') {
    rows.push({ id: 'events', label: 'Events', kind: 'events', items: (tr) => eventItems(tr?.events) });
  }
  // P4: prank props are fired by markers on their own Events row (the cushion also shows its derived triggers as ghosts).
  if (entity.kind === 'prop' && entity.prank && entity.prank.kind !== 'clothespin') {
    rows.push({ id: 'events', label: 'Events', kind: 'events', items: (tr) => eventItems(tr?.events) });
  }
  return rows;
}

/**
 * PERF8: everything entityRows reads from the entity, as one string: the timeline rebuilds an entity's rows only when
 * it changes (a body slider changes the entity every frame, never its rows).
 */
export function entityRowsKey(entity: Entity): string {
  const attached = entity.kind === 'character' && entity.attachment !== null;
  const prank = entity.kind === 'prop' ? entity.prank?.kind ?? '' : '';
  return `${entity.kind}|${attached ? 1 : 0}|${prank}|${paramsOf(entity).map((p) => p.id).join(',')}|${defaultEmitterRows(entity).join(',')}`;
}

/** Every item of every row of an entity, for the collapsed summary lane. */
export function summaryItems(rows: readonly RowDef[], tracks: EntityTracks | undefined): RowItem[] {
  return rows.flatMap((r) => r.items(tracks));
}

/** Global rows around the entity groups (§26.1): the camera track and time remap (C3) on top, audio (P3) at the bottom. */
export const GLOBAL_ROWS: Readonly<{ top: RowDef[]; bottom: RowDef[] }> = {
  top: [
    { id: 'cameraTrack', label: 'Camera track', kind: 'cameraTrack', items: () => [] },
    { id: 'timeRemap', label: 'Time remap', kind: 'timeRemap', items: () => [] },
  ],
  bottom: [{ id: 'audio', label: 'Audio', kind: 'audio', items: () => [] }],
};

/**
 * Hit-testing in time: the key (or event marker) nearest to `t` within `tolerance` seconds wins over a block under `t`; the topmost
 * (last) block wins among overlapping ones.
 */
export function hitTest(items: readonly RowItem[], t: number, tolerance: number): RowItem | null {
  let best: RowItem | null = null;
  let bestDist = tolerance;
  for (const item of items) {
    if (item.kind === 'block') continue;
    const d = Math.abs(item.t - t);
    if (d <= bestDist) {
      best = item;
      bestDist = d;
    }
  }
  if (best) return best;
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]!;
    if (item.kind === 'block' && t >= item.t && t <= item.t + (item.length ?? 0)) return item;
  }
  return null;
}
