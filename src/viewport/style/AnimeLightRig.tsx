// The anime light rig (ANIME2, SPEC §46.4, D3), mounted only while the resolved style uses it: one directional key
// light (the only shadow caster in Anime) and a hemisphere ambient. The key's direction follows the shot camera
// (Camera mode: the camera looked through, else the scene camera at the playhead; orbiting the free editor view does
// not move it), stays fixed (World) or follows the brightest preset light (Scene). Its shadow camera is fitted to the
// characters' posed-bone bounds plus 1 m; its map size comes from the profile (`animeKeyShadowMap`). The scene's
// lights stay mounted as practicals: swap.ts scales them right before the render and restores them after.
// ANIME3 (§46.4): the key's direction goes to the toon shader (`ssToonKeyDir`: it tells the key from practicals), its
// shadow bias follows the shadow texel size (normal bias: no acne on hard bands), and "Match background" takes the
// ambient's sky, ground and strength from the room's lighting preset (Day/Night follow it).
import { useFrame } from '@react-three/fiber';
import { useEffect, useState } from 'react';
import { Color, type DirectionalLight as DirectionalLightType, DirectionalLight, Euler, HemisphereLight, type Light, type Object3D, Quaternion, Sphere, Vector3 } from 'three';
import { docs } from '../../document/store.ts';
import { sceneAtPlayhead } from '../../app/timelineActions.ts';
import { sceneCameraAt } from '../../app/cameraActions.ts';
import { editor } from '../../app/editorStore.ts';
import { playback } from '../../app/playback.ts';
import { kelvinToLinear } from '../../rooms/lighting/kelvin.ts';
import { keyDirection, type V3 } from '../../style/anime/keyLight.ts';
import { matchedAmbient, toonShadowBias } from '../../style/anime/toon.ts';
import { useViewportLighting } from '../lighting/lightingStore.ts';
import { setToonKeyDirection } from './toonShader.ts';
import { characterParts, characterSphere } from '../culling/characterBounds.ts';
import { characterRuntimes } from '../views/characterRuntimes.ts';
import { currentQualitySettings, useProfileValue } from '../lighting/quality.ts';
import { ANIME_RIG, animeSettingsFor } from './swap.ts';

/** Three's Lambert divides by π: a key of intensity 1 lights a white surface to about KEY_SCALE. */
const KEY_SCALE = 0.55 * Math.PI;
const AMBIENT_SCALE = 0.85 * Math.PI;
/** Padding around the characters' bounds (§46.4) and the fallback bounds without characters. */
const FIT_PADDING = 1;
const FALLBACK = new Sphere(new Vector3(0, 1, 0), 4);

const forward = new Vector3();
const euler = new Euler();
const quaternion = new Quaternion();
const bounds = new Sphere();
const one = new Sphere();
const dir = new Vector3();
const targetPos = new Vector3();
const tint = new Color();

/** The shot camera's view direction (world), or null in World mode / without a camera. */
function shotForward(camera: Object3D): V3 | null {
  const ed = editor.get();
  if (ed.lookThrough) {
    camera.getWorldDirection(forward);
    return [forward.x, forward.y, forward.z];
  }
  const scene = sceneAtPlayhead();
  const id = sceneCameraAt(scene, playback.get().time) ?? scene.activeCameraId;
  const entity = id ? scene.entities[id] : undefined;
  if (entity?.kind !== 'camera') return null;
  const r = entity.transform.rotationDeg;
  euler.set(r[0] * Math.PI / 180, r[1] * Math.PI / 180, r[2] * Math.PI / 180, 'XYZ');
  forward.set(0, 0, -1).applyQuaternion(quaternion.setFromEuler(euler));
  return [forward.x, forward.y, forward.z];
}

/** Toward the brightest directional light of the scene (the preset's sun or moon), or null. */
function sceneLightDirection(root: Object3D): V3 | null {
  let best: DirectionalLightType | null = null;
  root.traverse((o) => {
    const light = o as DirectionalLightType;
    if (light.isDirectionalLight && !light.userData[ANIME_RIG] && (!best || light.intensity > best.intensity)) best = light;
  });
  const found = best as DirectionalLightType | null;
  if (!found) return null;
  found.updateMatrixWorld();
  found.target.updateMatrixWorld();
  dir.setFromMatrixPosition(found.matrixWorld).sub(targetPos.setFromMatrixPosition(found.target.matrixWorld));
  return [dir.x, dir.y, dir.z];
}

/** The world sphere around every character's posed bones, padded (null without characters). */
function characterBoundsNow(into: Sphere): Sphere | null {
  let any = false;
  for (const [, runtime] of characterRuntimes.entries()) {
    const parts = characterParts(runtime);
    if (parts.bones.length === 0) continue;
    characterSphere(parts.bones, one);
    if (one.isEmpty()) continue;
    if (!any) into.copy(one);
    else into.union(one);
    any = true;
  }
  if (!any) return null;
  into.radius += FIT_PADDING;
  return into;
}

interface Rig {
  key: DirectionalLight;
  hemi: HemisphereLight;
}

function createRig(): Rig {
  const key = new DirectionalLight(0xffffff, KEY_SCALE);
  key.name = 'anime-key';
  key.userData[ANIME_RIG] = true;
  key.castShadow = true;
  key.shadow.bias = -0.0002;
  key.shadow.normalBias = 0.02;
  key.shadow.radius = 1.5;
  const hemi = new HemisphereLight(0xffffff, 0xffffff, AMBIENT_SCALE);
  hemi.name = 'anime-ambient';
  hemi.userData[ANIME_RIG] = true;
  return { key, hemi };
}

function setMapSize({ key }: Rig, size: number): void {
  if (key.shadow.mapSize.x === size) return;
  key.shadow.mapSize.set(size, size);
  key.shadow.map?.dispose();
  key.shadow.map = null;
}

function disposeRig({ key, hemi }: Rig): void {
  key.shadow.map?.dispose();
  key.dispose();
  hemi.dispose();
}

/** The key's direction (toward the light) at this frame for the settings' mode (the gizmo reads it too). */
export function currentKeyDirection(camera: Object3D, scene: Object3D): [number, number, number] {
  const anime = animeSettingsFor(docs.store.getState().doc.render.anime).light;
  return keyDirection(anime.keyMode, anime.azimuthDeg, anime.elevationDeg,
    anime.keyMode === 'world' ? null : shotForward(camera), anime.keyMode === 'scene' ? sceneLightDirection(scene) : null);
}

/** The camera forward the Camera key mode is relative to (null without a shot camera). */
export function keyCameraForward(camera: Object3D): V3 | null {
  return shotForward(camera);
}

/** Where the rig aims (the characters' bounds centre, else the fallback): the gizmo sits there. */
export function keyCentre(into: Vector3): Vector3 {
  return into.copy((characterBoundsNow(bounds) ?? FALLBACK).center);
}

/** Colour, intensity, direction and the fitted shadow camera at this frame. */
function updateRig({ key, hemi }: Rig, camera: Object3D, scene: Object3D): void {
  const anime = animeSettingsFor(docs.store.getState().doc.render.anime).light;
  const [r, g, b] = kelvinToLinear(anime.kelvin);
  key.color.setRGB(r, g, b).multiply(tint.set(anime.tint));
  key.intensity = KEY_SCALE * anime.intensity;
  key.castShadow = true;
  // A key without shadows keeps its map (no recompile); its shadow simply shows nothing.
  key.shadow.intensity = anime.castShadows ? 1 : 0;
  const ambient = matchedAmbient(anime.ambient.match, anime.ambient.sky, anime.ambient.ground,
    useViewportLighting.getState().resolved?.backdrop ?? null);
  hemi.color.set(ambient.sky);
  hemi.groundColor.set(ambient.ground);
  hemi.intensity = AMBIENT_SCALE * anime.ambient.strength * ambient.strength;
  const d = currentKeyDirection(camera, scene);
  setToonKeyDirection(d[0], d[1], d[2]);
  const fit = characterBoundsNow(bounds) ?? FALLBACK;
  const reach = fit.radius + 5;
  key.position.set(fit.center.x + d[0] * reach, fit.center.y + d[1] * reach, fit.center.z + d[2] * reach);
  key.target.position.copy(fit.center);
  key.updateMatrixWorld();
  key.target.updateMatrixWorld();
  const cam = key.shadow.camera;
  const half = fit.radius;
  const bias = toonShadowBias(half, key.shadow.mapSize.x);
  key.shadow.bias = bias.bias;
  key.shadow.normalBias = bias.normalBias;
  if (cam.right !== half || cam.far !== reach + half) {
    cam.left = -half;
    cam.right = half;
    cam.top = half;
    cam.bottom = -half;
    cam.near = Math.max(0.05, reach - half);
    cam.far = reach + half;
    cam.updateProjectionMatrix();
  }
}

export function AnimeLightRig() {
  const mapSize = useProfileValue((p) => p.animeKeyShadowMap);
  const [rig] = useState(createRig);

  useEffect(() => setMapSize(rig, mapSize), [rig, mapSize]);
  useEffect(() => () => disposeRig(rig), [rig]);

  // Before the style swap (0.848) and the shadow render inside the composer.
  useFrame(({ camera, scene }) => {
    if (currentQualitySettings().style === 'anime') updateRig(rig, camera, scene);
  }, 0.846);

  return (
    <>
      <primitive object={rig.key} />
      <primitive object={rig.key.target} />
      <primitive object={rig.hemi} />
    </>
  );
}

/** Lights of the rig (tests, probes). */
export const isRigLight = (light: Light): boolean => light.userData[ANIME_RIG] === true;
