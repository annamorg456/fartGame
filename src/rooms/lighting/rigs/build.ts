// Rig builders (SPEC §34.3, LGT2): one click plans a group of light entities around a subject, plus the dimming of
// the other lights and the environment some rigs need. The frame comes from the caller: the subject point (a
// character's chest, or what the view looks at), the horizontal direction toward the camera, the ceiling height and,
// for TV glow, the TV. Values are tuned for the physical units of LGT1 (area nits, spot cd). Pure: ids come from
// the caller.
import type { Id, LightEntity, Vec3 } from '../../../document/types.ts';
import { defaultLightParams } from '../lightEntity.ts';
import { rotationToward } from '../presetsToEntities.ts';
import { type LightRig, RIG_CHEST_BONE, RIG_HAND_BONE, RIG_LABELS, type RigType, ROLE_LABELS, type RigSweep } from './model.ts';

export interface RigTv {
  position: Vec3;
  yawDeg: number;
  /** Asset dimensions (m): width, height, depth. */
  size: Vec3;
}

export interface RigContext {
  rigId: Id;
  newId: () => Id;
  /** World point the rig is built around (a character's chest, else the view target). */
  subject: Vec3;
  /** The character the rig follows / is held by (three-point, flashlight), or null. */
  characterId: Id | null;
  /** The character's yaw (deg; characters face +Z at 0). */
  characterYawDeg: number;
  /** Horizontal direction from the subject toward the camera (normalized here). */
  toCamera: Vec3;
  /** Where the camera (or the editor view) is: a static flashlight without a character sits there. */
  cameraPosition: Vec3;
  /** Ceiling height (m). */
  ceiling: number;
  floorY: number;
  tv: RigTv | null;
  /** Lights already in the document (dimming). */
  lights: readonly LightEntity[];
}

export interface RigPlan {
  add: LightEntity[];
  /** Other lights dimmed by this rig: id → brightness factor (0 = off). */
  dim: Record<Id, number>;
  /** Absolute environment intensity while the rig is in the scene, or null to keep the preset's. */
  environment: number | null;
  /** Why the rig could not be built (e.g. TV glow without a TV), or null. */
  error: string | null;
}

const DEG = Math.PI / 180;
const round = (v: number): number => {
  const r = Math.round(v * 1000) / 1000;
  return Object.is(r, -0) ? 0 : r;
};
const r3 = (v: Vec3): Vec3 => [round(v[0]), round(v[1]), round(v[2])];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];

function flat(dir: Vec3): Vec3 {
  const len = Math.hypot(dir[0], dir[2]);
  return len > 1e-6 ? [dir[0] / len, 0, dir[2] / len] : [0, 0, 1];
}

/** `dir` (horizontal) turned by `deg` about +Y (positive = counter-clockwise seen from above). */
function turn(dir: Vec3, deg: number): Vec3 {
  const a = deg * DEG;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [dir[0] * c + dir[2] * s, 0, -dir[0] * s + dir[2] * c];
}

/** Offset from the subject at an azimuth (relative to the camera direction), elevation and distance. */
function around(toCamera: Vec3, azimuthDeg: number, elevationDeg: number, distance: number): Vec3 {
  const h = turn(flat(toCamera), azimuthDeg);
  const e = elevationDeg * DEG;
  return [h[0] * Math.cos(e) * distance, Math.sin(e) * distance, h[2] * Math.cos(e) * distance];
}

type LightValues = Partial<LightEntity> & Pick<LightEntity, 'type'>;

function rigLight(ctx: RigContext, type: RigType, role: string, position: Vec3, aim: Vec3 | null, values: LightValues,
  extra: Partial<LightRig> = {}): LightEntity {
  const rig: LightRig = { id: ctx.rigId, type, role, ...extra };
  return {
    kind: 'light', id: ctx.newId(), name: `${ROLE_LABELS[role] ?? role} (${RIG_LABELS[type]})`,
    transform: { position: r3(position), rotationDeg: aim ? rotationToward(position, aim) : [0, 0, 0], scale: [1, 1, 1] },
    parentId: null, visible: true, locked: false, ...defaultLightParams(values.type), ...values, presetOwned: false, rig,
  };
}

/** The lights other than this rig's that a rig dims (`all`: every light; else the preset's lights and lamps). */
function dimOthers(ctx: RigContext, factor: number, all: boolean): Record<Id, number> {
  const out: Record<Id, number> = {};
  for (const l of ctx.lights) if (all || l.presetOwned) out[l.id] = factor;
  return out;
}

function threePoint(ctx: RigContext): RigPlan {
  const follow = ctx.characterId ? { follow: { targetId: ctx.characterId, bone: RIG_CHEST_BONE, mode: 'offset' as const } } : {};
  const at = (offset: Vec3): Vec3 => (ctx.characterId ? offset : add(ctx.subject, offset));
  const key = around(ctx.toCamera, 45, 30, 1.9);
  const fill = around(ctx.toCamera, -55, 15, 2.4);
  const rim = around(ctx.toCamera, 160, 50, 2.1);
  const lights = [
    rigLight(ctx, 'threePoint', 'key', at(key), null, {
      type: 'area', intensity: 14, color: { mode: 'kelvin', kelvin: 4300 }, size: 0.8, aspect: 1, castShadow: true,
    }, follow),
    // About 1:3 key-to-fill at the subject: fill luminance × area / d² is a third of the key's.
    rigLight(ctx, 'threePoint', 'fill', at(fill), null, {
      type: 'area', intensity: 2.4, color: { mode: 'kelvin', kelvin: 4800 }, size: 1.6, aspect: 0.75, castShadow: false,
    }, follow),
    rigLight(ctx, 'threePoint', 'rim', at(rim), null, {
      type: 'spot', intensity: 24, color: { mode: 'kelvin', kelvin: 5600 }, size: 0.05, castShadow: false,
      spot: { angleDeg: 22, penumbra: 0.6 },
    }, follow),
  ];
  // Static rigs aim at the subject; following rigs aim every frame (their rotation is unused).
  for (const l of lights) if (!ctx.characterId) l.transform.rotationDeg = rotationToward(l.transform.position, ctx.subject);
  return { add: lights, dim: {}, environment: null, error: null };
}

function tvGlow(ctx: RigContext): RigPlan {
  const tv = ctx.tv;
  if (!tv) return { add: [], dim: {}, environment: null, error: 'TV glow needs a TV in the scene' };
  const yaw = tv.yawDeg * DEG;
  const forward: Vec3 = [Math.sin(yaw), 0, Math.cos(yaw)];
  const [w, h, d] = tv.size;
  const center = add(tv.position, [0, h * 0.56, 0]);
  const position = add(center, scale(forward, d * 0.5 + 0.03));
  const screen = rigLight(ctx, 'tvGlow', 'screen', position, add(position, forward), {
    type: 'area', intensity: 12, color: { mode: 'kelvin', kelvin: 9000 }, size: round(w * 0.92), aspect: round((h * 0.72) / (w * 0.92)),
    castShadow: true, flicker: { amount: 0.45, speed: 5, seed: 7, hueK: 1200 },
  });
  return { add: [screen], dim: dimOthers(ctx, 0.05, false), environment: 0.03, error: null };
}

function sitcom(ctx: RigContext): RigPlan {
  const key = add(ctx.subject, around(ctx.toCamera, 35, 35, 2.6));
  const fill = add(ctx.subject, around(ctx.toCamera, -40, 25, 2.6));
  const back = scale(flat(ctx.toCamera), -1);
  const washAt: Vec3 = [ctx.subject[0] + back[0] * 0.4, Math.max(ctx.floorY + 1.8, ctx.ceiling - 0.2), ctx.subject[2] + back[2] * 0.4];
  const washAim = add([ctx.subject[0], ctx.floorY + 1.1, ctx.subject[2]], scale(back, 2.6));
  return {
    add: [
      rigLight(ctx, 'sitcom', 'key', key, ctx.subject, {
        type: 'area', intensity: 9, color: { mode: 'kelvin', kelvin: 4500 }, size: 1.8, aspect: 0.6, castShadow: true,
      }),
      rigLight(ctx, 'sitcom', 'fill', fill, ctx.subject, {
        type: 'area', intensity: 6, color: { mode: 'kelvin', kelvin: 4800 }, size: 1.8, aspect: 0.6, castShadow: false,
      }),
      rigLight(ctx, 'sitcom', 'wash', washAt, washAim, {
        type: 'area', intensity: 5, color: { mode: 'kelvin', kelvin: 4200 }, size: 3, aspect: 0.2, castShadow: false,
      }),
    ],
    dim: {},
    environment: null,
    error: null,
  };
}

function flashlight(ctx: RigContext): RigPlan {
  const values: LightValues = {
    type: 'spot', intensity: 160, color: { mode: 'kelvin', kelvin: 5200 }, size: 0.02, castShadow: true,
    spot: { angleDeg: 11, penumbra: 0.35 },
  };
  const beam = ctx.characterId
    ? rigLight(ctx, 'flashlight', 'beam', [0, 0, 0], null, values, { follow: { targetId: ctx.characterId, bone: RIG_HAND_BONE, mode: 'hand' } })
    : rigLight(ctx, 'flashlight', 'beam', ctx.cameraPosition, ctx.subject, values);
  return { add: [beam], dim: dimOthers(ctx, 0, true), environment: 0.02, error: null };
}

const PARTY_COLORS = ['#ff2a2a', '#2aff4a', '#2a5aff', '#ff2aff'] as const;
const PARTY_FREQ: ReadonlyArray<[number, number]> = [[0.13, 0.09], [0.11, 0.17], [0.07, 0.12], [0.16, 0.1]];

function party(ctx: RigContext): RigPlan {
  const y = Math.max(ctx.floorY + 2, ctx.ceiling - 0.12);
  const center: Vec3 = [ctx.subject[0], ctx.floorY, ctx.subject[2]];
  const base = flat(ctx.toCamera);
  const spots = PARTY_COLORS.map((hex, i) => {
    const dir = turn(base, 45 + i * 90);
    const position: Vec3 = [center[0] + dir[0] * 1.5, y, center[2] + dir[2] * 1.5];
    const sweep: RigSweep = { center, radius: [1.6, 1.3], freq: PARTY_FREQ[i] ?? [0.1, 0.1], phase: i * 1.9 };
    return rigLight(ctx, 'party', `spot${i + 1}`, position, center, {
      type: 'spot', intensity: 110, color: { mode: 'rgb', hex }, size: 0.04, castShadow: i < 2,
      spot: { angleDeg: 13, penumbra: 0.4 },
    }, { sweep });
  });
  return { add: spots, dim: dimOthers(ctx, 0.15, false), environment: 0.05, error: null };
}

const BUILDERS: Readonly<Record<RigType, (ctx: RigContext) => RigPlan>> = { threePoint, tvGlow, sitcom, flashlight, party };

export function buildRig(type: RigType, ctx: RigContext): RigPlan {
  return BUILDERS[type](ctx);
}
