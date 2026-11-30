// Nearness (the user, 2026-11-30: "nearness issues ... truly buried"): how far a scene's bodies are moved for this girl and
// this body of his, so that his nose is in her middle and pressed in (data/contactFit.ts, measured). Replaces E3B's
// girlFit. Pure.
import type { FartGirlId, PositionId, RoomId } from '../core/contracts.ts';
import type { HisLook } from '../core/types.ts';
import type { ClipMeta } from './assets.ts';
import { CONTACT_FIT } from '../data/contactFit.ts';

export interface ContactShift {
  who: 'her' | 'him';
  hands: boolean;
  /** Metres in her frame: to her left, up, ahead of her. */
  side: number;
  up: number;
  ahead: number;
  /** How far his trunk leans forward over the clip's (degrees). */
  lean: number;
  /** How far ahead his eyes may come, from her pelvis along her (m; negative: behind it): a sniff goes no deeper. */
  eyes: number | null;
}

/** The table's key of a session's set: its position, and the place where it has more than one. */
export function fitKey(position: PositionId, room?: RoomId | null): string {
  if (position === 'floor_facesit') return room === 'kitchen' ? 'floor_facesit:kitchen' : 'floor_facesit';
  if (position === 'all_fours') return room === 'living' || room === 'kitchen' ? `all_fours:${room}` : 'all_fours';
  return position;
}

/** When a Sniff's fit is whole: from just before his sniff, on his knees, until she is about to turn and glance back. */
export function sniffWindow(meta: ClipMeta): readonly [number, number] | null {
  const sniff = (meta.events ?? []).find((e) => e.kind === 'voice' && e.who === 'him' && e.sound === 'lib.sniff');
  return sniff ? [sniff.t - 0.6, sniff.t + 1.9] : null;
}

export function contactShift(key: string, girl: string, body: HisLook['body']): ContactShift | null {
  const e = CONTACT_FIT[key];
  const v = e?.cm[body]?.[girl as FartGirlId] ?? e?.cm.normal?.[girl as FartGirlId] ?? e?.cm[body]?.sophie;
  if (!e || !v) return null;
  return { who: e.who, hands: !!e.hands, side: (v[0] ?? 0) / 100, up: (v[1] ?? 0) / 100, ahead: (v[2] ?? 0) / 100, lean: v[3] ?? 0, eyes: v[4] === undefined ? null : v[4] / 100 };
}
