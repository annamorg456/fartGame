// Style roles (ANIME2, SPEC §46.2): what a styled mesh is (`userData.ssStyleRole`), set by the views that build it
// (character parts, outfit slots, hair, props, the room, the blanket, emitters, helpers). A mesh without a tag takes
// its nearest tagged ancestor's role, else the role its material's shader patches name (skin, eye, hair, garment…),
// else 'prop'. Editor helpers (EDITOR_HELPER) are never styled.
import type { Material, Object3D } from 'three';
import { patchesOf } from '../../character/materials/shaderPatch.ts';
import { type StyleRole, STYLE_ROLES } from '../../style/registry.ts';
import { EDITOR_HELPER } from '../offline/renderState.ts';

const ROLE_KEY = 'ssStyleRole';

/** Tags an object (and so its untagged descendants) with a style role. */
export function setStyleRole(object: Object3D | null | undefined, role: StyleRole): void {
  if (object) object.userData[ROLE_KEY] = role;
}

const isRole = (value: unknown): value is StyleRole => typeof value === 'string' && (STYLE_ROLES as readonly string[]).includes(value);

/** Pure: the role a material's patch keys name (null = no telling patch). */
export function roleFromPatches(keys: Iterable<string>): StyleRole | null {
  let found: StyleRole | null = null;
  for (const key of keys) {
    if (key === 'ss-skin' || key === 'ss-skin-tint') return 'skin';
    if (key === 'ss-iris' || key === 'ss-eye-detail' || key === 'ss-eye-gaze') found = 'eye';
    else if (key === 'ss-mouth-interior') found ??= 'mouth';
    else if (key === 'ss-card-roots' || key === 'ss-hair-motion' || key === 'ss-hair-push') found ??= 'hair';
    else if (key === 'ss-card') found ??= 'brow';
    else if (key.startsWith('ss-garment') || key.startsWith('ss-fabric-') || key === 'ss-wrinkle') found ??= 'garment';
    else if (key.startsWith('ss-blanket')) found ??= 'blanket';
  }
  return found;
}

/** The role of a mesh drawn with `material` (tag, ancestor tag, patches, glass, else 'prop'). */
export function styleRoleOf(mesh: Object3D, material: Material): StyleRole {
  for (let o: Object3D | null = mesh; o; o = o.parent) {
    const tag: unknown = o.userData[ROLE_KEY];
    if (isRole(tag)) return tag;
    if (o.userData[EDITOR_HELPER]) return 'helper';
  }
  const fromPatches = roleFromPatches(patchesOf(material).keys());
  if (fromPatches) return fromPatches;
  if (((material as Material & { transmission?: number }).transmission ?? 0) > 0) return 'glass';
  return 'prop';
}
