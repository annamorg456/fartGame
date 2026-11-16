// Lamps are props whose asset declares a light (SPEC §9.4). Pure helpers: where each lamp's light is and whether
// it is on, so the viewport can pick the one shadowed lamp and the Lighting panel can list the toggles.
import type { AssetEntry } from '../../assets/manifest.ts';
import type { LightingSettings, PropEntity, SceneDoc, Vec3 } from '../../document/types.ts';
import { lampOn, type LampState } from './resolve.ts';

export interface LampInfo extends LampState {
  name: string;
  entity: PropEntity;
  light: NonNullable<AssetEntry['light']>;
}

/** World position of a lamp's light: the prop position plus its light offset (yaw and scale applied). */
export function lampLightPosition(entity: PropEntity, offset: Vec3): Vec3 {
  const { position, rotationDeg, scale } = entity.transform;
  const yaw = (rotationDeg[1] * Math.PI) / 180;
  const x = offset[0] * scale[0];
  const y = offset[1] * scale[1];
  const z = offset[2] * scale[2];
  return [position[0] + x * Math.cos(yaw) + z * Math.sin(yaw), position[1] + y, position[2] - x * Math.sin(yaw) + z * Math.cos(yaw)];
}

/** Every visible lamp of the document (top-level props; parented lamps use their local position as-is). */
export function collectLamps(
  doc: Pick<SceneDoc, 'entities' | 'order'>,
  lookup: (assetId: string) => AssetEntry | undefined,
  settings: LightingSettings,
  presetDefault: boolean,
): LampInfo[] {
  const lamps: LampInfo[] = [];
  for (const id of doc.order) {
    const entity = doc.entities[id];
    if (!entity || entity.kind !== 'prop' || !entity.visible) continue;
    const light = lookup(entity.assetId)?.light;
    if (!light) continue;
    lamps.push({
      id, name: entity.name, entity, light,
      position: lampLightPosition(entity, light.position),
      on: lampOn(settings, id, presetDefault),
    });
  }
  return lamps;
}
