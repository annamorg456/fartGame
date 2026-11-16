// Humanoid detection for imported rigs (SPEC §12, B17): bone names are scored against the built-in conventions
// (maps/*), the best one maps automatically when its score clears the threshold and every core role is found;
// otherwise the bone mapping dialog opens, prefilled with this file's guesses (keywords, sides and the spine chain
// between the hips and the neck). Pure: plain names and parents in, a role map out (unit-tested).
import { RIG_CONVENTIONS } from './maps/index.ts';
import { CORE_ROLES, missingCore, REQUIRED_ROLES, type RoleMap } from './roles.ts';

export interface RigBone {
  name: string;
  parent: string | null;
}

export interface HumanoidDetection {
  /** Convention id ('mixamo', 'unreal', …) or 'guess' when no convention matched well. */
  rig: string;
  /** Share of the 20 required roles the convention found by name (0–1). */
  score: number;
  /** Role → bone: the convention's matches, then guesses for the roles it missed. */
  map: RoleMap;
  /** True when the map applies without the dialog. */
  auto: boolean;
  /** Core roles still missing (the character cannot be retargeted until they are mapped). */
  missing: string[];
}

/** A convention must find this share of the required roles to map automatically. */
export const AUTO_THRESHOLD = 0.75;
/** Skinned models with at least this many bones import as characters (the dialog can turn them back into props). */
export const MIN_HUMANOID_BONES = 15;

/** Lower case, namespaces (`mixamorig:`, `Character1_`) and every separator removed. */
export function normalizeBoneName(name: string): string {
  const cut = Math.max(name.lastIndexOf(':'), name.lastIndexOf('|'));
  return (cut >= 0 ? name.slice(cut + 1) : name).toLowerCase().replace(/[^a-z0-9]/g, '').replace(/^(mixamorig\d*|character\d+)/, '');
}

interface Match {
  map: RoleMap;
  required: number;
}

function matchConvention(roles: Readonly<Record<string, readonly string[]>>, byKey: ReadonlyMap<string, string>): Match {
  const map: RoleMap = {};
  const used = new Set<string>();
  let required = 0;
  for (const [role, candidates] of Object.entries(roles)) {
    for (const candidate of candidates) {
      const bone = byKey.get(normalizeBoneName(candidate));
      if (!bone || used.has(bone)) continue;
      map[role] = bone;
      used.add(bone);
      if (REQUIRED_ROLES.includes(role)) required++;
      break;
    }
  }
  return { map, required };
}

/** Splits a name into lower-case words (camel case, digits and separators). */
export function nameTokens(name: string): string[] {
  const cut = Math.max(name.lastIndexOf(':'), name.lastIndexOf('|'));
  const base = (cut >= 0 ? name.slice(cut + 1) : name).replace(/^mixamorig\d*/i, '');
  return base
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((t) => t.toLowerCase());
}

const SKIP = new Set(['twist', 'roll', 'ik', 'fk', 'pole', 'target', 'helper', 'end', 'nub', 'mch', 'ctrl', 'ctl', 'tip', 'socket', 'prop', 'weapon', 'null', 'jnt0']);
const FINGER_WORDS = /thumb|index|middle|ring|pinky|little|finger/;

function sideOf(tokens: readonly string[]): 'l' | 'r' | null {
  for (const t of tokens) {
    if (t === 'l' || t === 'left' || t === 'lf' || t === 'lft') return 'l';
    if (t === 'r' || t === 'right' || t === 'rt' || t === 'rgt') return 'r';
  }
  return null;
}

/** The limb role of a sided bone name, or null. */
function limbPart(body: string): string | null {
  if (FINGER_WORDS.test(body)) return null;
  if (/toe|ball/.test(body)) return 'ball';
  if (/foot|ankle/.test(body)) return 'foot';
  if (/forearm|lowerarm|elbow/.test(body)) return 'lowerarm';
  if (/clavicle|shoulder|collar/.test(body)) return 'clavicle';
  if (/thigh|upleg|upperleg|hip/.test(body)) return 'thigh';
  if (/calf|shin|knee|lowerleg|leg/.test(body)) return 'calf';
  if (/upperarm|uparm|arm/.test(body)) return 'upperarm';
  if (/hand|wrist|palm|fist/.test(body)) return 'hand';
  return null;
}

/** The centre role of an unsided bone name ('spine' for any spine, chest, abdomen or torso bone), or null. */
function centrePart(body: string): string | null {
  if (FINGER_WORDS.test(body)) return null;
  if (/head/.test(body) && !/headtop|headend|headnub/.test(body)) return 'head';
  if (/neck/.test(body)) return 'neck_01';
  if (/pelvis|hips|hip/.test(body)) return 'pelvis';
  if (/spine|chest|abdomen|torso|back|belly|stomach/.test(body)) return 'spine';
  return null;
}

/** Name-based guesses for every required role (and toes), using the hierarchy to pick among several candidates. */
export function guessRoles(bones: readonly RigBone[]): RoleMap {
  const parent = new Map(bones.map((b) => [b.name, b.parent]));
  const depth = (name: string): number => {
    let d = 0;
    for (let p = parent.get(name); p && d < 512; p = parent.get(p)) d++;
    return d;
  };
  const candidates = new Map<string, string[]>();
  const add = (role: string, bone: string): void => {
    candidates.set(role, [...(candidates.get(role) ?? []), bone]);
  };
  for (const bone of bones) {
    const tokens = nameTokens(bone.name);
    if (tokens.some((t) => SKIP.has(t))) continue;
    const side = sideOf(tokens);
    const body = tokens.filter((t) => !['l', 'r', 'left', 'right', 'lf', 'rt', 'lft', 'rgt'].includes(t)).join('');
    if (side) {
      const part = limbPart(body);
      if (part) add(`${part}_${side}`, bone.name);
    } else {
      const part = centrePart(body);
      if (part) add(part, bone.name);
    }
  }
  const map: RoleMap = {};
  const used = new Set<string>();
  const take = (role: string, bone: string | undefined): void => {
    if (!bone || used.has(bone) || map[role]) return;
    map[role] = bone;
    used.add(bone);
  };
  // The shallowest candidate wins (twist and helper bones sit deeper than the joint they follow).
  const shallowest = (role: string): string | undefined => [...(candidates.get(role) ?? [])].sort((a, b) => depth(a) - depth(b))[0];
  for (const role of ['pelvis', 'neck_01', 'head', ...REQUIRED_ROLES.filter((r) => /_[lr]$/.test(r)), 'ball_l', 'ball_r']) take(role, shallowest(role));
  // Fallbacks from the hierarchy: the hips are the thighs' parent, the neck the head's parent.
  if (!map.pelvis && map.thigh_l) take('pelvis', parent.get(map.thigh_l) ?? undefined);
  if (!map.neck_01 && map.head) take('neck_01', parent.get(map.head) ?? undefined);
  // The spine chain between the hips and the neck (or the shoulders): first, middle and last bone.
  const top = map.neck_01 ?? map.clavicle_l ?? map.upperarm_l;
  if (map.pelvis && top) {
    const chain: string[] = [];
    for (let p = parent.get(top); p && p !== map.pelvis && chain.length < 64; p = parent.get(p)) chain.unshift(p);
    if (chain.length > 0 && chain[0] && parent.get(chain[0]) === map.pelvis) {
      take('spine_01', chain[0]);
      if (chain.length >= 3) take('spine_03', chain[chain.length - 1]);
      if (chain.length >= 2) take('spine_02', chain[chain.length >= 3 ? Math.round((chain.length - 1) / 2) : 1]);
    }
  }
  if (!map.spine_01) take('spine_01', shallowest('spine'));
  return map;
}

/** Scores the rig against every convention and returns the best mapping. */
export function detectHumanoid(bones: readonly RigBone[]): HumanoidDetection {
  const byKey = new Map<string, string>();
  for (const bone of bones) {
    const key = normalizeBoneName(bone.name);
    if (key && !byKey.has(key)) byKey.set(key, bone.name);
  }
  let best: { id: string; match: Match } | null = null;
  for (const convention of RIG_CONVENTIONS) {
    const match = matchConvention(convention.roles, byKey);
    if (!best || match.required > best.match.required) best = { id: convention.id, match };
  }
  const score = best ? best.match.required / REQUIRED_ROLES.length : 0;
  const map: RoleMap = { ...(best?.match.map ?? {}) };
  const used = new Set(Object.values(map));
  for (const [role, bone] of Object.entries(guessRoles(bones))) {
    if (map[role] || used.has(bone)) continue;
    map[role] = bone;
    used.add(bone);
  }
  const missing = missingCore(map);
  const rig = best && score >= 0.3 ? best.id : 'guess';
  return { rig, score: Math.round(score * 1000) / 1000, map, auto: score >= AUTO_THRESHOLD && missing.length === 0, missing };
}

/** True when a skinned model's skeleton is big enough to be treated as a character. */
export function looksLikeCharacterRig(boneCount: number): boolean {
  return boneCount >= MIN_HUMANOID_BONES;
}

export { CORE_ROLES };
