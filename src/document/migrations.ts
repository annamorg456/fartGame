// Forward migrations for project files. Each entry upgrades version N to N+1. Version 1 is the first schema;
// version 2 (B4) adds the lighting overrides (intensity, temperature shift, lamp toggles); version 3 (ATT1) replaces
// `CharacterEntity.anchor` with `attachment` (SPEC §33.1); version 4 (LGT1) adds light entities: older files get
// `lighting.presetLights: false`, and the app instantiates their preset and lamp lights once it has the preset file and
// the manifest (app/presetLightSync.ts; the pure plan is src/rooms/lighting/presetsToEntities.ts).
import { familyFromClipId } from '../interaction/attachment/model.ts';
import { CURRENT_SCHEMA_VERSION } from './types.ts';

export type Migration = (doc: Record<string, unknown>) => Record<string, unknown>;

/** migrations[n] upgrades a version-n document to version n+1. */
export const migrations: Readonly<Record<number, Migration>> = {
  1: (doc) => {
    const lighting = (doc.lighting ?? {}) as { presetId?: unknown };
    return {
      ...doc,
      lighting: { presetId: typeof lighting.presetId === 'string' ? lighting.presetId : null, intensity: 1, temperatureShiftK: 0, lamps: {} },
    };
  },
  2: (doc) => {
    const entities = (doc.entities ?? {}) as Record<string, Record<string, unknown>>;
    const next: Record<string, Record<string, unknown>> = {};
    for (const [id, entity] of Object.entries(entities)) {
      if (entity?.kind !== 'character') {
        next[id] = entity;
        continue;
      }
      const { anchor, ...rest } = entity;
      next[id] = { ...rest, attachment: anchorToAttachment(anchor, rest.pose) };
    }
    return { ...doc, entities: next };
  },
  3: (doc) => {
    const lighting = (doc.lighting ?? {}) as Record<string, unknown>;
    return { ...doc, lighting: { ...lighting, presetLights: false } };
  },
};

/**
 * An old anchor (§4.3 `{ furnitureId, anchorId }`, or the Part II `{ targetType, targetId, anchorId }`) as an
 * attachment on the same predefined anchor, with zero placement. The pose family follows the character's clip.
 */
export function anchorToAttachment(anchor: unknown, pose: unknown): Record<string, unknown> | null {
  if (!anchor || typeof anchor !== 'object') return null;
  const a = anchor as { furnitureId?: unknown; targetType?: unknown; targetId?: unknown; anchorId?: unknown };
  const targetId = typeof a.targetId === 'string' ? a.targetId : typeof a.furnitureId === 'string' ? a.furnitureId : null;
  if (!targetId) return null;
  const type = a.targetType === 'character' ? 'character' : 'object';
  const clipId = (pose as { clipId?: unknown } | undefined)?.clipId;
  return {
    target: { type, id: targetId },
    anchor: typeof a.anchorId === 'string' && a.anchorId ? a.anchorId : 'auto',
    pose: familyFromClipId(typeof clipId === 'string' ? clipId : undefined),
    offset: [0, 0, 0],
    rotationDeg: { yaw: 0, pitch: 0, roll: 0 },
    followTarget: true,
  };
}

export function migrate(
  raw: Record<string, unknown>,
  target: number = CURRENT_SCHEMA_VERSION,
  steps: Readonly<Record<number, Migration>> = migrations,
): Record<string, unknown> {
  let doc = raw;
  let version = typeof doc.schemaVersion === 'number' ? doc.schemaVersion : NaN;
  if (!Number.isInteger(version) || version < 1) throw new Error('The file has no valid schemaVersion');
  if (version > target) {
    throw new Error(`The file was made by a newer Scene Studio (format ${version}; this app reads up to ${target})`);
  }
  while (version < target) {
    const step = steps[version];
    if (!step) throw new Error(`No migration from format ${version}`);
    doc = { ...step(doc), schemaVersion: version + 1 };
    version += 1;
  }
  return doc;
}
