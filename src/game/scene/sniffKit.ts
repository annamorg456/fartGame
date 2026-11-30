// Shared parts of the Sniff cut scene builders (scene/sniffScene.ts, sniffStanding.ts, sniffSeated.ts): the input and
// result types, the floor maths, the walk in, her activity look, and his sniff and answer.
import type { CameraEntity, CharacterEntity, SceneDoc, Vec3 } from '../../document/types.ts';
import { pose } from '../../../tools/boxFilmBuilder.ts';
import type { LongFilm } from '../../../tools/longFilms/kit.ts';
import type { FartGirlId, GirlId } from '../core/contracts.ts';
import type { DressLevel, HisLook } from '../core/types.ts';
import type { ActivitySpot } from '../data/activities.ts';
import type { LightingPreset } from './house.ts';

export interface SniffInput {
  him: HisLook;
  dress: DressLevel;
  preset: LightingPreset;
  /** The girl who farted (never the sister) and the spot of her activity. */
  girl: FartGirlId;
  spot: ActivitySpot;
  /** Her upper-body loop there (the clip she plays now), if any. */
  upper: string | null;
  /** Where he stands when he presses Sniff, and his facing (degrees). */
  himAt: { x: number; z: number; yaw: number };
  /** True: he likes it (an "mmm"); false: near his limit (a cough). */
  enjoy: boolean;
  seed: number;
  /** The room side of her (+1 her right, −1 her left): where the cameras stand (the world picks the open one). */
  side?: 1 | -1;
  /**
   * Standing stagings: how far round her (degrees, + toward her right) he kneels: 0 is straight behind her; the world
   * turns it where furniture is behind her (the kitchen island behind the sink, the counter behind a lean).
   */
  angle?: number;
  /**
   * She got up from her seat to fart (the couch: docs/GAME_FEEDBACK.md 3): the standing staging at her seat's stand
   * point, facing the seat (her back to the room), instead of the seated one.
   */
  stoodUp?: boolean;
  /** Standing stagings: her facing (degrees) when the world picked it (E2A: world/sniffSpots.ts), else the spot's. */
  herYaw?: number;
  /**
   * Standing, a step to her right (m, negative: her left) from the stand point: the couch's stand point has the coffee
   * table 0.3 m behind it (the user: "i get noclipped inside the table, and then i'm unable to move"); past the table's end
   * the floor behind her is open for his walk in, his kneel and his end spot.
   */
  aside?: number;
  /** The other girls in the house, standing by in their spots (static), unless they are where he goes. */
  others?: ReadonlyArray<{ id: GirlId; spot: ActivitySpot }>;
}

export interface SniffScene {
  doc: SceneDoc;
  duration: number;
  opening: CameraEntity;
  /** Where he stands at the end (free roam carries on from here). */
  endAt: { x: number; z: number; yaw: number };
  /** When he sniffs (s; the standing stagings): the probe measures his face there. */
  sniffAt?: number;
}

export type Cam = (name: string, eye: Vec3, target: Vec3, mm: number) => CameraEntity;
export type StageResult = Omit<SniffScene, 'doc'>;

const r3 = (v: number): number => Math.round(v * 1000) / 1000;
export const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [r3(a[0] + b[0] * k), r3(a[1] + b[1] * k), r3(a[2] + b[2] * k)];
export const up = (a: Vec3, y: number): Vec3 => [a[0], y, a[2]];
export const DEG = Math.PI / 180;

/** Her facing and her right (unit floor vectors) for a yaw in degrees. */
export function frame(yawDeg: number): { f: Vec3; right: Vec3; back: Vec3 } {
  const yaw = yawDeg * DEG;
  const f: Vec3 = [Math.sin(yaw), 0, Math.cos(yaw)];
  return { f, right: [-Math.cos(yaw), 0, Math.sin(yaw)], back: [-f[0], 0, -f[2]] };
}

/** His walk in: from where he stands, at most 2.4 m (a longer way starts nearer, under the opening cut). */
export function walkStart(from: Vec3, to: Vec3): Vec3 {
  const d = Math.hypot(to[0] - from[0], to[2] - from[2]);
  if (d <= 2.4) return from;
  const k = 2.4 / d;
  return [r3(to[0] + (from[0] - to[0]) * k), 0, r3(to[2] + (from[2] - to[2]) * k)];
}

/** Her activity's look in the scene: the upper loop and the hand prop. */
export function dressActivity(her: CharacterEntity, o: SniffInput): void {
  if (o.upper) her.pose.layers = { ...her.pose.layers, upper: { clipId: o.upper, weight: 1, speed: 1, offset: 0, loop: true } };
  if (o.spot.handProp) her.pose.handProp = o.spot.handProp;
}

/**
 * He stands where he is from the start: the first attach key holds backwards (without one at 0 he knelt or sat from second
 * 0 and walked in floating, his walk played on the kneel's frame).
 */
export function startStanding(t: LongFilm, man: CharacterEntity, o: SniffInput, from: Vec3, to: Vec3): void {
  const yaw = Math.hypot(to[0] - from[0], to[2] - from[2]) > 0.05 ? Math.atan2(to[0] - from[0], to[2] - from[2]) / DEG : o.himAt.yaw;
  t.attachAt(man, 0, null, pose(from, yaw), 'clip.idle_breathing');
}

/**
 * He sniffs first (the face and the sound), then reacts by his meter. `smell`: the sniff's body as a smell reaction (the
 * seated stagings); kneeling he plays its own clip (clip.kneel_sniff_in: the smell body's lean bends the neck down).
 */
export function sniffAndReact(t: LongFilm, man: CharacterEntity, sniff: number, react: number, enjoy: boolean, smell?: { family: 'kneel' | 'sit'; lean: number }): void {
  t.expression(man, 'expr_sniff', sniff, 1.6, 0.9);
  t.voice(man, 'sniff', sniff + 0.25, 0.8);
  const event = Object.values(t.doc.timeline.tracks).flatMap((tr) => tr.events ?? [])[0];
  if (event && smell) t.smellBody(man, 'sniff', sniff, event, { family: smell.family, scale: smell.lean, length: 1.8 });
  if (enjoy) {
    t.expression(man, 'expr_relief', react, 1.8, 0.8);
    t.voice(man, 'mmm', react + 0.2, 0.7);
  } else {
    t.expression(man, 'expr_disgusted', react, 1.9, 0.85);
    t.voice(man, 'cough', react + 0.3, 0.6);
  }
}
