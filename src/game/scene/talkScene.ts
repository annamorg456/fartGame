// A talk or story scene's set (SceneHost.playTalk, the contract's TalkScene; docs/GAME_PLAN.md §4.1 "Talk", §9): the
// people in it stand in a loose half circle in the room's open floor, facing its middle, idle; a wide on the group and
// a head-and-shoulders close-up for each one (the camera goes to whoever speaks). Free roam's dress (never Bare), the
// rest of the cast hidden outside. The lines and the choices are played by world/talkScene.ts in the dialog box.
import type { CameraEntity, CharacterEntity, SceneDoc, Vec3 } from '../../document/types.ts';
import { type CastId, GIRL_IDS, type GirlId, GUY_IDS, type GuyId, type RoomId } from '../core/contracts.ts';
import type { DressLevel, HisLook } from '../core/types.ts';
import { makeGirl, makeGuy, makeHim, parkOthers } from './cast.ts';
import { gameFilm, type LightingPreset, roamFurniture } from './house.ts';

/** Each room's open floor where a group stands (its middle) and how far round it (m). */
const MIDDLES: Readonly<Record<RoomId, { at: Vec3; r: number }>> = {
  living: { at: [-3.9, 0, 3.55], r: 0.85 },
  kitchen: { at: [-3.5, 0, -1.95], r: 0.8 },
  bedroom: { at: [2.5, 0, 3.0], r: 0.85 },
  gameroom: { at: [5.1, 0, -2.3], r: 0.85 },
  entrance: { at: [6.25, 0, 2.9], r: 0.8 },
  corridor: { at: [2.4, 0, 0], r: 0.55 },
  bathroom: { at: [1.45, 0, -2.0], r: 0.6 },
  // W1: the upper floor's rooms exist only on the lean runtime; here a talk set there stands in the room below it.
  landing: { at: [6.25, 0, 2.9], r: 0.8 },
  upper_hall: { at: [2.4, 0, 0], r: 0.55 },
  chiara_room: { at: [2.5, 0, 3.0], r: 0.85 },
  upper_bathroom: { at: [1.45, 0, -2.0], r: 0.6 },
  guest_room: { at: [5.1, 0, -2.3], r: 0.85 },
};

export interface TalkInput {
  him: HisLook;
  dress: DressLevel;
  preset: LightingPreset;
  room: RoomId;
  cast: readonly CastId[];
}

export interface TalkSet {
  doc: SceneDoc;
  wide: CameraEntity;
  /** Each one's close-up, by cast id. */
  closeUps: Partial<Record<CastId, CameraEntity>>;
  /** Each one's entity id, by cast id. */
  ids: Partial<Record<CastId, string>>;
  /** Where he stands (free roam resumes there) and his facing (degrees). */
  himAt: { x: number; z: number; yaw: number };
}

const r3 = (v: number): number => Math.round(v * 1000) / 1000;
const yawTo = (from: Vec3, to: Vec3): number => (Math.atan2(to[0] - from[0], to[2] - from[2]) * 180) / Math.PI;

export function buildTalkScene(o: TalkInput): TalkSet {
  const t = gameFilm('Pass Out · talk', o.preset, 60);
  roamFurniture(t);
  const cast: CastId[] = o.cast.includes('him') ? [...o.cast] : ['him', ...o.cast];
  const m = MIDDLES[o.room];
  // A half circle facing the room's middle, him first, the others round from his left.
  const n = cast.length;
  const spread = Math.min(Math.PI * 1.25, 0.9 * n);
  const entities = new Map<CastId, CharacterEntity>();
  const girls: GirlId[] = [];
  cast.forEach((id, i) => {
    const a = -spread / 2 + (n === 1 ? 0 : (spread * i) / (n - 1)) + Math.PI;
    const at: Vec3 = [r3(m.at[0] + Math.sin(a) * m.r), 0, r3(m.at[2] + Math.cos(a) * m.r)];
    const c = id === 'him' ? makeHim(t, o.him, o.dress, 'roam')
      : (GUY_IDS as readonly string[]).includes(id) ? makeGuy(t, id as GuyId, o.dress, 'roam')
        : makeGirl(t, id as GirlId, o.dress, 'roam');
    if ((GIRL_IDS as readonly string[]).includes(id)) girls.push(id as GirlId);
    c.attachment = null;
    c.transform.position = at;
    c.transform.rotationDeg = [0, r3(yawTo(at, m.at)), 0];
    c.pose.clipId = 'clip.idle_breathing';
    entities.set(id, c);
  });
  parkOthers(t, girls, o.dress);
  const cam = (name: string, eye: Vec3, target: Vec3, mm: number): CameraEntity => {
    const c = t.shotCamera(name, eye, target, mm);
    c.aspect = '16:9';
    return c;
  };
  // The wide from behind him, over his shoulder onto the group.
  const himAt = entities.get('him')!.transform.position;
  const back: Vec3 = [himAt[0] - m.at[0], 0, himAt[2] - m.at[2]];
  const bl = Math.hypot(back[0], back[2]) || 1;
  const wide = cam('Talk · the group', [r3(himAt[0] + (back[0] / bl) * 1.6), 1.65, r3(himAt[2] + (back[2] / bl) * 1.6)], [m.at[0], 1.15, m.at[2]], 24);
  const closeUps: Partial<Record<CastId, CameraEntity>> = {};
  const ids: Partial<Record<CastId, string>> = {};
  for (const [id, c] of entities) {
    ids[id] = c.id;
    const p = c.transform.position;
    // From in front of them, a little off to the side, about eye height: head and shoulders, the lens holding their eyes
    // a third from the top of the frame whatever their height (the dialog box covers the lower third of the screen).
    const toMid: Vec3 = [m.at[0] - p[0], 0, m.at[2] - p[2]];
    const l = Math.hypot(toMid[0], toMid[2]) || 1;
    const side: Vec3 = [-toMid[2] / l, 0, toMid[0] / l];
    const eyes = (GIRL_IDS as readonly string[]).includes(id) ? 1.62 : 1.7;
    const eye: Vec3 = [r3(p[0] + (toMid[0] / l) * 1.05 + side[0] * 0.25), eyes - 0.04, r3(p[2] + (toMid[2] / l) * 1.05 + side[2] * 0.25)];
    const close = cam(`Talk · ${c.name}`, eye, [p[0], eyes - 0.12, p[2]], 45);
    close.lookAt = { targetId: c.id, frame: [0, 0.32] };
    closeUps[id] = close;
  }
  t.cut(wide, 0, { force: true });
  t.cuts([{ camera: wide, at: 0 }]);
  // No automatic foley (re-derived for every character on every document change; the speakers' clips change per line).
  t.doc.foley = { ...(t.doc.foley ?? {}), enabled: false };
  const hisYaw = entities.get('him')!.transform.rotationDeg[1];
  return { doc: t.doc, wide, closeUps, ids, himAt: { x: himAt[0], z: himAt[2], yaw: hisYaw } };
}
