// The viewport's shadow pass (PERF2, SPEC §45.2): one wrapper around the renderer's shadow-map render, installed for
// as long as the viewport lives (the perf HUD's timers may wrap it again; both orders work).
// - Exact path (renders, Final: profile.shadowCaching off): every light renders its map on every scene render, as
//   three does by default; the casters are the views and nothing is culled.
// - Editor (Preview): the first shadow render of a frame renders only the maps cache.ts picks (a caster or the light
//   moved, the profile, the document or the playhead changed); camera-only frames render none. Later scene renders
//   of the same frame (N8AO, the particle prepass, a crossfade) render no shadows: the maps are already current.
//   Shadow renders draw the characters' level-0 cages, culled by their bone bounds (casters.ts).
// - PERF3 (SPEC §45.3): the exact path renders the maps once per frame too: the first main-scene render of a frame
//   (the crossfade's after the subdivision passes, else the composer's) renders every map, later ones in the same
//   frame keep them (nothing that casts moves in between, so the pixels are the same). N8AO's transparency renders
//   still render theirs (they hide the opaque casters, so their maps differ).
// - PERF5 (SPEC §45.5): maps that still settle request the next frame of the demand loop; the interaction tier's
//   shadowFreeze follows only the dragged (selected) entities' casters until the release.
// - HOUSE3 (SPEC §47.4): what cell culling hid from the render in progress is shown again around the shadow render
//   (and the caster tracking), so culled rooms still cast their shadows.
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import type { Camera, Object3D, PointLight, Scene, WebGLRenderer } from 'three';
import { playback } from '../../app/playback.ts';
import { docs } from '../../document/store.ts';
import { type QualityProfile, resolveProfile } from '../../quality/index.ts';
import { ShadowCacheState, type ShadowLightState } from './cache.ts';
import { beginShadowCasters, casterStats } from './casters.ts';
import { CasterTracker, casterSignatureParts, lightVersion, type ShadowLight as Light } from './signature.ts';
import { shadowPassStats, zeroShadowStats } from './stats.ts';
import { aoTransparencyRender } from '../postfx/aoTransparency.ts';
import { editor } from '../../app/editorStore.ts';
import { rootOf } from '../objects.ts';
import { requestFrame } from '../frames/activity.ts';
import { cellCulling } from '../room/cellCulling.ts';

let current = zeroShadowStats();

const cache = new ShadowCacheState<Light>();
const casterTracker = new CasterTracker();
/** PERF5: the dragged entities' casters while the interaction tier freezes the shadows. */
const frozenTracker = new CasterTracker();
/** PERF5: the plan's caster value when the freeze began and the frozen tracker's version then (null: not frozen). */
let freeze: { base: number; version: number } | null = null;
let lastPlanCasters = 0;
/** Lights whose shadow.autoUpdate the cache turned off (restored on the exact path). */
const touched = new Set<Light>();
let frame = 0;
let planned = -1;
/** PERF3: the frame the exact path last rendered every map in (once per frame). */
let exactDrawn = -1;
let epoch = 0;
/** The last plan's caster version before the epoch is mixed in (report). */
let lastCasters = 0;
let seen: { profile: QualityProfile | null; doc: object | null; time: number; unkeyed: object | null } = {
  profile: null, doc: null, time: NaN, unkeyed: null,
};

/** Perf report and debugging (window.ssShadows with ?perf or in dev): why each map rendered in the last plan. */
export function shadowCacheReport(): {
  epoch: number; frame: number; casters: number; lights: Array<{ name: string; type: string; reason: string }>;
  pass: { cages: number; bounded: number; subdivided: number };
} {
  return {
    epoch, frame, casters: lastCasters, pass: { ...casterStats },
    lights: [...cache.reasons].map(([light, reason]) => ({ name: light.name, type: light.type, reason })),
  };
}

/** Every map renders again on the next frame (an edit the signatures cannot see, e.g. a blanket bake). */
export function invalidateShadows(): void {
  epoch++;
}

/** Bumps the epoch when the profile, the document or the playhead changed since the last plan. */
function trackEpoch(profile: QualityProfile): void {
  const doc = docs.store.getState().doc;
  const { time, unkeyed } = playback.get();
  if (seen.profile !== profile || seen.doc !== doc || seen.time !== time || seen.unkeyed !== unkeyed) {
    epoch++;
    seen = { profile, doc, time, unkeyed };
  }
}

/** The roots of the dragged (selected) entities: the only casters a frozen plan follows. */
function draggedRoots(): Object3D[] {
  const out: Object3D[] = [];
  for (const id of editor.get().selection) {
    const root = rootOf(id);
    if (root) out.push(root);
  }
  return out;
}

/**
 * The casters' value for this frame's plan. PERF5: while the profile freezes the shadows (interaction tier), only the
 * dragged entities' casters count and the epoch is left alone, so the maps keep what they had when the drag began
 * until those casters move; the first unfrozen plan sees the profile change (epoch) and refreshes every map.
 */
function planCasters(profile: QualityProfile, scene: Object3D, layers: number): number {
  let casters: number;
  if (profile.shadowFreeze) {
    const version = frozenTracker.updateRoots(draggedRoots(), layers);
    if (!freeze) freeze = { base: lastPlanCasters, version };
    casters = version === freeze.version ? freeze.base : freeze.base ^ Math.imul(version, 0x85ebca6b) ^ 1;
  } else {
    freeze = null;
    trackEpoch(profile);
    lastCasters = casterTracker.update(scene, layers);
    casters = lastCasters ^ Math.imul(epoch, 0x9e3779b1);
  }
  lastPlanCasters = casters;
  return casters;
}

function lightState(light: Light): ShadowLightState<Light> {
  const shadow = light.shadow!;
  return {
    key: light, signature: lightVersion(light), cube: (light as PointLight).isPointLight === true, hasMap: shadow.map !== null,
    on: shadow.intensity > 0,
  };
}

/** The exact path: every light updates its map on every shadow render (three's default). */
function restoreAutoUpdate(): void {
  for (const light of touched) if (light.shadow) light.shadow.autoUpdate = true;
  touched.clear();
}

const installed = new WeakSet<WebGLRenderer>();
let mainScene: () => Scene | null = () => null;

type ShadowRender = WebGLRenderer['shadowMap']['render'];

function install(renderer: WebGLRenderer): void {
  if (installed.has(renderer)) return;
  installed.add(renderer);
  const shadowMap = renderer.shadowMap;
  const original: ShadowRender = shadowMap.render.bind(shadowMap);
  const draw = (profile: QualityProfile, lights: Light[], scene: Object3D, camera: Camera): void => {
    const end = beginShadowCasters(profile);
    try {
      original(lights, scene as Scene, camera);
    } finally {
      end();
    }
  };
  shadowMap.render = ((lights: Light[], scene: Object3D, camera: Camera) => {
    const reHide = cellCulling.showForShadows(renderer);
    try {
      renderShadows(lights, scene, camera);
    } finally {
      reHide();
    }
  }) as ShadowRender;
  const renderShadows = (lights: Light[], scene: Object3D, camera: Camera): void => {
    if (!shadowMap.enabled || (!shadowMap.autoUpdate && !shadowMap.needsUpdate) || lights.length === 0) {
      original(lights, scene as Scene, camera);
      return;
    }
    const profile = resolveProfile();
    if (!profile.shadowCaching || scene !== mainScene()) {
      restoreAutoUpdate();
      epoch++;
      const main = scene === mainScene() && !aoTransparencyRender.active;
      if (main && exactDrawn === frame && lights.every((l) => !l.shadow || l.shadow.map !== null)) {
        current.skipped++;
        return;
      }
      if (main) exactDrawn = frame;
      draw(profile, lights, scene, camera);
      return;
    }
    let update: Light[];
    if (planned !== frame) {
      planned = frame;
      const casters = planCasters(profile, scene, camera.layers.mask);
      update = cache.plan(lights.filter((l) => l.shadow).map(lightState), {
        frame, casters, playing: playback.get().playing, cubeEvery: profile.cubeUpdateEvery,
      });
      cache.prune((light) => lights.includes(light));
      current.lights = lights.length;
      current.updated = update.length;
      current.cached = lights.length - update.length;
      // PERF5: the demand loop keeps drawing while a map still settles (or waits for its cube turn).
      for (const reason of cache.reasons.values()) {
        if (reason === 'kept' || reason === 'off') continue;
        requestFrame();
        break;
      }
    } else {
      update = lights.filter((l) => l.shadow?.map === null);
      if (update.length === 0) current.skipped++;
    }
    for (const light of lights) {
      const shadow = light.shadow;
      if (!shadow) continue;
      shadow.autoUpdate = false;
      shadow.needsUpdate = update.includes(light);
      touched.add(light);
    }
    if (update.length > 0) draw(profile, lights, scene, camera);
  };
}

/** Mounts the shadow pass on the viewport's renderer and counts frames for it. */
export function ShadowPass() {
  const gl = useThree((s) => s.gl);
  const get = useThree((s) => s.get);
  useEffect(() => {
    mainScene = () => get().scene;
    install(gl);
    (window as unknown as { ssShadows?: unknown }).ssShadows = {
      report: shadowCacheReport, invalidate: invalidateShadows, parts: () => Object.fromEntries(casterSignatureParts(get().scene)),
      scene: () => get().scene,
    };
    return () => {
      restoreAutoUpdate();
      cache.invalidate();
    };
  }, [gl, get]);
  // First of every frame: a new frame for the cache (renders and the exact path restore three's default).
  useFrame(() => {
    frame++;
    Object.assign(shadowPassStats, current);
    current = zeroShadowStats();
    if (!resolveProfile().shadowCaching) restoreAutoUpdate();
  }, -1001);
  return null;
}
