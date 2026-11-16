// The style swap (ANIME2, SPEC §46.2, §46.4): right before the first scene render of a frame every styled mesh gets
// its style's variant and the practical lights are scaled (and their shadows dropped); right after the composer's
// render the sources and the lights come back. So every other system (Properties, overrides, glass mode, the shadow
// cache, picking) only ever sees source materials, and a frame in Standard touches nothing. The offline host steps
// the same frame callbacks, so exports match. Pure three.js, no React.
import type { Light, Material, Mesh, Object3D, Scene } from 'three';
import { styleDefinition, type StyleId, UNSTYLED_ROLES } from '../../style/registry.ts';
import { type AnimeSettings, resolveAnimeSettings } from '../../style/anime/settings.ts';
import { practicalFactor } from '../../style/anime/keyLight.ts';
import { styleRoleOf } from './roles.ts';
import { syncVariant, variantFor } from './variants.ts';
import { setToonSettings } from './toonShader.ts';
import { applyHulls, prepareOutlineNormals, restoreHulls } from './hulls.ts';
import { docs } from '../../document/store.ts';

/** userData flag of the anime rig's own lights (never scaled as practicals). */
export const ANIME_RIG = 'ssAnimeRig';

interface Swapped {
  mesh: Mesh;
  material: Material | Material[];
}

interface ScaledLight {
  light: Light;
  intensity: number;
  shadowIntensity: number | null;
}

const swapped: Swapped[] = [];
const scaled: ScaledLight[] = [];

/** What the meshes show now ('standard' outside an applied frame); read by the render probe. */
export const styleSwapState = { applied: 'standard' as StyleId, meshes: 0 };

let settingsFrom: unknown = Symbol('none');
let settings: AnimeSettings = resolveAnimeSettings(undefined);

/** The anime settings of a stored value (parsed once per value: the document keeps its objects between edits). */
export function animeSettingsFor(stored: unknown): AnimeSettings {
  if (stored !== settingsFrom) {
    settingsFrom = stored;
    settings = resolveAnimeSettings(stored);
  }
  return settings;
}

const isMesh = (o: Object3D): o is Mesh => (o as Mesh).isMesh === true;
const isLight = (o: Object3D): o is Light => (o as Light).isLight === true;

function variantOf(mesh: Mesh, source: Material, surfaceDetail: boolean): Material {
  const role = styleRoleOf(mesh, source);
  if (UNSTYLED_ROLES.has(role)) return source;
  const variant = variantFor(source, 'toon', role, surfaceDetail);
  if (!variant) return source;
  syncVariant(variant, source);
  return variant;
}

/** Assigns `style`'s variants and light changes (no-op for Standard or when already applied). */
export function applyStyle(scene: Scene, style: StyleId, stored: unknown): void {
  if (styleSwapState.applied !== 'standard') restoreStyle();
  const definition = styleDefinition(style);
  if (definition.variant === 'standard') return;
  const anime = animeSettingsFor(stored);
  setToonSettings(anime);
  const detail = anime.shading.surfaceDetail;
  const factor = practicalFactor(anime.light.practicals, anime.light.practicalAmount);
  scene.traverse((o) => {
    if (isMesh(o)) {
      if (o.userData.subdivView) return; // smooth views follow their source (SubdivDriver syncs the material)
      const material = o.material;
      if (Array.isArray(material)) {
        let changed = false;
        const next = material.map((m) => {
          const v = variantOf(o, m, detail);
          if (v !== m) changed = true;
          return v;
        });
        if (changed) {
          swapped.push({ mesh: o, material });
          o.material = next;
        }
      } else if (material) {
        const v = variantOf(o, material, detail);
        if (v !== material) {
          swapped.push({ mesh: o, material });
          o.material = v;
        }
      }
    } else if (isLight(o) && definition.lightRig === 'anime' && !o.userData[ANIME_RIG]) {
      const shadow = (o as Light & { shadow?: { intensity: number } }).shadow;
      scaled.push({ light: o, intensity: o.intensity, shadowIntensity: shadow ? shadow.intensity : null });
      o.intensity *= factor;
      if (shadow) shadow.intensity = 0;
    }
  });
  styleSwapState.applied = style;
  styleSwapState.meshes = swapped.length;
}

/** Puts the sources and the lights back (idempotent). */
export function restoreStyle(): void {
  for (let i = swapped.length - 1; i >= 0; i--) {
    const { mesh, material } = swapped[i]!;
    mesh.material = material;
  }
  swapped.length = 0;
  for (let i = scaled.length - 1; i >= 0; i--) {
    const { light, intensity, shadowIntensity } = scaled[i]!;
    light.intensity = intensity;
    const shadow = (light as Light & { shadow?: { intensity: number } }).shadow;
    if (shadow && shadowIntensity !== null) shadow.intensity = shadowIntensity;
  }
  scaled.length = 0;
  styleSwapState.applied = 'standard';
}

/**
 * Runs `fn` with the style applied (loading-screen and render compiles: the variants compile, not the sources).
 * ANIME4: a style with outlines first computes the outline normals (time-sliced, before anything is swapped: frames
 * keep running meanwhile) and adds every hull it may draw ('all'), so the outline programs compile here too.
 */
export async function withStyleApplied<T>(scene: Scene, style: StyleId, stored: unknown, fn: () => Promise<T>): Promise<T> {
  const outlines = styleDefinition(style).outlines;
  if (outlines) await prepareOutlineNormals(scene);
  applyStyle(scene, style, stored);
  if (outlines) applyHulls(scene, { outline: animeSettingsFor(stored).outline, scope: 'all', entities: docs.store.getState().doc.entities });
  try {
    return await fn();
  } finally {
    restoreHulls();
    restoreStyle();
  }
}
