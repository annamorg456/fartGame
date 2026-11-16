// One light object in the viewport (SPEC §34.2, LGT1). The root group mirrors the document transform (the gizmo edits
// it; a lamp's practical light instead follows its lamp every frame) and carries the icon. The three.js lights are
// mounted once per type and shadow state; their animated values (on/off, intensity, color, flicker, aim) are applied
// every frame from the scene at the playhead, so keyed changes play without React renders. Off = intensity 0 (no
// shader recompiles at the switching frame). The scene's intensity and temperature adjustments apply on top.
// LGT2: rig lights move with their rig (rigMotion.ts: follow a character's chest or hand, sweep), a rig's dimming
// multiplies the other lights, TV glow drifts in Kelvin, and Solid mode mounts no three.js lights (icons only).
import { type ThreeEvent } from '@react-three/fiber';
import { memo, type RefObject, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import {
  type DirectionalLight, type Group, LinearSRGBColorSpace, type Light, Matrix4, type Object3D, type PointLight, Quaternion,
  type SpotLight, Vector3,
} from 'three';
import { useAssets } from '../../app/assets.ts';
import { editor, useDoc, useEditor } from '../../app/editorStore.ts';
import { playback } from '../../app/playback.ts';
import { sceneAtPlayhead } from '../../app/timelineActions.ts';
import type { Id, LightEntity, Vec3 } from '../../document/types.ts';
import { AREA_COMPANION_NAME, areaCompanion, flickerFactor, lightColorLinear, shadowRadius } from '../../rooms/lighting/lightEntity.ts';
import { fitShadowCamera, fitShadowCameraTo, roomBounds } from '../../rooms/lighting/resolve.ts';
import { cellsBounds, houseModel } from '../../rooms/visibility.ts';
import { cellCulling } from '../room/cellCulling.ts';
import { HIDDEN_LAYER } from '../../rooms/roomRuntime.ts';
import { captureState } from '../capture.ts';
import { openContextMenu } from '../contextMenu/ViewportContextMenu.tsx';
import { Gizmo } from '../Gizmo.tsx';
import { useViewportLighting } from '../lighting/lightingStore.ts';
import { currentQualitySettings, useQualitySettings } from '../lighting/quality.ts';
import { applyTransform, registerRoot, rootOf } from '../objects.ts';
import { sceneTargets } from '../views/cameraTargets.ts';
import { HELPER_COLORS, LightHelper, useLightHelpers } from './LightHelper.tsx';
import { placeRigLight, rigMoves } from './rigMotion.ts';
import { hueShiftK } from '../../rooms/lighting/rigs/model.ts';
import { useTimedFrame } from '../perf/useTimedFrame.ts';
import type { ShadowLight } from '../shadows/signature.ts';

const CLICK_TOLERANCE = 2;
const STUDIO_BOUNDS = { min: [-8, -0.1, -8] as Vec3, max: [8, 4, 8] as Vec3 };

/** Names the frame loop finds the three.js objects of a light by (inside its root or sun group). */
const MAIN = 'ss-light';
const COMPANION = AREA_COMPANION_NAME;
const TARGET = 'ss-light-target';

const local = new Matrix4();
const world = new Matrix4();
const quat = new Quaternion();
const fwd = new Vector3();
const tmp = new Vector3();
const ONE = new Vector3(1, 1, 1);

export const LightView = memo(function LightView({ id }: { id: Id }) {
  const raw = useDoc((s) => s.doc.entities[id]);
  const entity = raw?.kind === 'light' ? raw : undefined;
  const selected = useEditor((s) => s.selection.includes(id));
  const single = useEditor((s) => s.selection.length === 1);
  const tool = useEditor((s) => s.tool);
  const shadowed = useViewportLighting((s) => s.shadowed.includes(id));
  const casting = useViewportLighting((s) => s.casting.includes(id));
  const stable = useQualitySettings().stableLights;
  const over = useViewportLighting((s) => s.overBudget.includes(id));
  const base = useRef<Group>(null);
  const helper = useRef<Group>(null);
  const sunRoot = useRef<Group>(null);
  const realLights = useQualitySettings().lights;

  useLayoutEffect(() => {
    if (base.current && entity && !entity.practical) applyTransform(base.current, { ...entity.transform, scale: [1, 1, 1] });
  }, [entity]);

  useEffect(() => {
    registerRoot(id, base.current);
    return () => registerRoot(id, null);
  }, [id]);

  // After TimelineSync (−2) placed keyed roots and before the render.
  useTimedFrame('lights', () => {
    const group = base.current;
    const scene = sceneAtPlayhead();
    const e = scene.entities[id];
    if (!group || e?.kind !== 'light') return;
    let lampShown = true;
    if (e.practical) {
      const lamp = scene.entities[e.practical.propId];
      const lampRoot = rootOf(e.practical.propId);
      lampShown = lamp?.visible ?? false;
      if (lampRoot) {
        lampRoot.updateWorldMatrix(true, false);
        local.compose(tmp.set(...e.transform.position), quat.identity(), ONE);
        world.multiplyMatrices(lampRoot.matrixWorld, local);
        world.decompose(group.position, group.quaternion, group.scale);
      }
    }
    const holder = e.type === 'sun' ? sunRoot.current : group;
    const main = (holder?.getObjectByName(MAIN) as Light | undefined) ?? null;
    const companion = (group.getObjectByName(COMPANION) as SpotLight | undefined) ?? null;
    const t = playback.get().time;
    // PERF2: with the stable allocation a light keeps its shadow map outside the budget, at shadow intensity 0.
    const shadowNow = !currentQualitySettings().stableLights || useViewportLighting.getState().shadowed.includes(id) ? 1 : 0;
    for (const l of [main, companion] as Array<ShadowLight | null>) if (l?.shadow) l.shadow.intensity = shadowNow;
    const dim = e.rigDim?.factor ?? 1;
    const level = e.on && e.visible && lampShown ? e.intensity * scene.lighting.intensity * dim * flickerFactor(e.flicker, t) : 0;
    const hue = e.flicker?.hueK ? hueShiftK(e.flicker.hueK, e.flicker.speed, e.flicker.seed, t) : 0;
    const rgb = lightColorLinear(e.color, scene.lighting.temperatureShiftK + hue);
    for (const l of [main, companion]) if (l) l.color.setRGB(rgb[0], rgb[1], rgb[2], LinearSRGBColorSpace);
    if (main) {
      if (e.type === 'area' && companion && shadowNow > 0) {
        const c = areaCompanion(level, e.size, e.size * (e.aspect ?? 1));
        main.intensity = c.areaIntensity;
        companion.intensity = c.spotIntensity;
      } else {
        // An unshadowed area light carries all its light (a mounted companion outside the budget stays dark).
        main.intensity = level;
        if (companion) companion.intensity = 0;
      }
      if ((main as SpotLight).isSpotLight && e.spot) {
        (main as SpotLight).angle = (e.spot.angleDeg * Math.PI) / 180;
        (main as SpotLight).penumbra = e.spot.penumbra;
      }
    }
    if (helper.current) {
      helper.current.visible = e.visible && captureState.pending === 0 && !useLightHelpers.getState().hidden && currentQualitySettings().helpers;
    }
  }, -1);

  // LGT2: after characters (−1) and attachments (0) are posed, before the camera rig (0.5) and the render: rig lights
  // follow their target or sweep, then spots aim (LGT1's aim at an item or bone).
  useTimedFrame('lights', () => {
    const group = base.current;
    const e = sceneAtPlayhead().entities[id];
    if (!group || e?.kind !== 'light') return;
    if (rigMoves(e)) placeRigLight(group, e, playback.get().time);
    const target = e.type === 'spot' ? group.getObjectByName(TARGET) : undefined;
    if (!target) return;
    const aim = e.spot?.aimAt;
    const point = aim ? sceneTargets.point(aim.targetId, aim.bone, tmp) : null;
    group.updateWorldMatrix(true, false);
    // The target is a child of the root: aim points are converted into its space.
    if (point) target.position.copy(group.worldToLocal(point));
    else target.position.set(0, 0, -1);
    target.updateMatrixWorld();
  }, 0.45);

  if (!entity) return null;

  const clickable = !entity.locked && entity.visible;
  const onClick = (e: ThreeEvent<MouseEvent>): void => {
    e.stopPropagation();
    if (e.delta > CLICK_TOLERANCE || editor.get().pick) return;
    if (e.nativeEvent.shiftKey || e.nativeEvent.ctrlKey || e.nativeEvent.metaKey) editor.toggleSelected(id);
    else editor.select([id]);
  };
  const color = selected ? HELPER_COLORS.selected : over ? HELPER_COLORS.warning : entity.on ? HELPER_COLORS.on : HELPER_COLORS.off;
  const mode = tool === 'translate' || tool === 'rotate' ? tool : null;
  // A lamp's light moves with its lamp (its transform is an offset in the lamp's space); LGT2: a following rig light
  // with its target (its position is an offset, edited in Properties).
  const showGizmo = selected && single && clickable && mode !== null && !entity.practical && !entity.rig?.follow;
  // PERF2: the stable allocation keeps castShadow (and the light mounted while hidden: its level is 0) so switches never
  // change the number of lights or shadow maps.
  const castShadow = stable ? casting : shadowed && entity.castShadow;
  const mounted = stable || entity.visible;

  return (
    <>
      <group ref={base} name={entity.name} userData={{ entityId: id, ssStyleRole: 'helper' }} visible={mounted}>
        <group ref={helper}>
          <LightHelper type={entity.type} angleDeg={entity.spot?.angleDeg ?? 30} width={entity.size} height={entity.size * (entity.aspect ?? 1)}
            color={color} onClick={clickable ? onClick : undefined}
            onContextMenu={clickable ? (e) => openContextMenu(e, id, 'light') : undefined} />
        </group>
        {realLights && (entity.type === 'point' || entity.type === 'practical') && <PointRig entity={entity} castShadow={castShadow} />}
        {realLights && entity.type === 'spot' && <SpotRig entity={entity} castShadow={castShadow} />}
        {realLights && entity.type === 'area' && <AreaRig entity={entity} castShadow={castShadow} />}
      </group>
      <group ref={sunRoot}>
        {realLights && entity.type === 'sun' && mounted && <SunRig base={base} entity={entity} castShadow={castShadow} />}
      </group>
      {showGizmo && mode && <Gizmo id={id} target={base} mode={mode} />}
    </>
  );
});

type RigProps = { entity: LightEntity; castShadow: boolean };

/** Shadow camera on the dollhouse-hidden layer too, and a fresh map when the size changes. */
function setupShadow(l: DirectionalLight | SpotLight | PointLight | null, mapSize: number): void {
  if (!l) return;
  l.shadow.camera.layers.enable(HIDDEN_LAYER);
  l.shadow.mapSize.set(mapSize, mapSize);
  l.shadow.map?.dispose();
  l.shadow.map = null;
}

function PointRig({ entity, castShadow }: RigProps) {
  const light = useRef<PointLight>(null);
  // PERF2: the editor's cube maps are smaller (renders: LAMP_SHADOW_MAP).
  const mapSize = useQualitySettings().lampShadowMap;
  useLayoutEffect(() => setupShadow(light.current, mapSize), [mapSize, castShadow]);
  return (
    <pointLight ref={light} name={MAIN} intensity={0} decay={2} distance={entity.range} castShadow={castShadow}
      shadow-bias={-0.0005} shadow-normalBias={0.02} shadow-radius={shadowRadius(entity.type, entity.size)}
      shadow-camera-near={0.05} shadow-camera-far={entity.range > 0 ? entity.range : 10} />
  );
}

function SpotRig({ entity, castShadow }: RigProps) {
  const light = useRef<SpotLight>(null);
  const target = useRef<Object3D>(null);
  const mapSize = useQualitySettings().keyShadowMap;
  useLayoutEffect(() => setupShadow(light.current, mapSize), [mapSize, castShadow]);
  useLayoutEffect(() => {
    if (light.current && target.current) light.current.target = target.current;
  }, []);
  return (
    <>
      <object3D ref={target} name={TARGET} position={[0, 0, -1]} />
      <spotLight ref={light} name={MAIN} intensity={0} decay={2} distance={entity.range} castShadow={castShadow}
        shadow-bias={-0.0002} shadow-normalBias={0.02} shadow-radius={shadowRadius('spot', entity.size)}
        shadow-camera-near={0.2} shadow-camera-far={entity.range > 0 ? entity.range : 12} />
    </>
  );
}

/** RectAreaLight cannot cast shadows: with shadows on, a soft companion spot behind the panel carries ~30% and the shadow. */
function AreaRig({ entity, castShadow }: RigProps) {
  const spot = useRef<SpotLight>(null);
  const target = useRef<Object3D>(null);
  const width = entity.size;
  const height = entity.size * (entity.aspect ?? 1);
  const companion = areaCompanion(1, width, height);
  useLayoutEffect(() => {
    setupShadow(spot.current, 1024);
    if (spot.current && target.current) spot.current.target = target.current;
  }, [castShadow]);
  return (
    <>
      <rectAreaLight name={MAIN} width={width} height={height} intensity={0} />
      {castShadow && (
        <>
          <object3D ref={target} position={[0, 0, -1]} />
          <spotLight ref={spot} name={COMPANION} position={[0, 0, companion.back]} intensity={0} angle={companion.angleRad}
            penumbra={companion.penumbra} decay={2} distance={0} castShadow shadow-bias={-0.0003} shadow-normalBias={0.02}
            shadow-radius={companion.shadowRadius} shadow-camera-near={Math.max(0.05, companion.back * 0.5)} shadow-camera-far={12} />
        </>
      )}
    </>
  );
}

/**
 * A sun: a directional light along the entity's −Z with its shadow camera fitted to the room (SPEC §9.5), or to a
 * 16 m studio box without one. It lives in a group at the scene root; its icon stays where the entity is.
 * HOUSE3 (SPEC §47.4): in a house the fit covers the rooms the main view sees (cell culling's answer for the frame's
 * first render, refitted right there before the shadow maps render; deterministic per camera pose) with the whole
 * house in its depth range, so the map's resolution is a single room's.
 */
function SunRig({ base, entity, castShadow }: RigProps & { base: RefObject<Group | null> }) {
  const light = useRef<DirectionalLight>(null);
  const target = useRef<Object3D>(null);
  const roomId = useDoc((s) => s.doc.room?.assetId ?? null);
  const room = useAssets((s) => (roomId ? s.registry?.get(roomId)?.room : undefined));
  const bounds = useMemo(() => (room ? roomBounds(room) : STUDIO_BOUNDS), [room]);
  const house = useMemo(() => houseModel(room), [room]);
  const mapSize = useQualitySettings().sunShadowMap ?? 2048;
  const lastDir = useRef('');
  useLayoutEffect(() => setupShadow(light.current, mapSize), [mapSize, castShadow]);
  useLayoutEffect(() => {
    if (light.current && target.current) light.current.target = target.current;
    lastDir.current = '';
  }, [bounds]);

  const refit = (): void => {
    const l = light.current;
    const group = base.current;
    const t = target.current;
    if (!l || !group || !t) return;
    group.updateWorldMatrix(true, false);
    group.getWorldQuaternion(quat);
    fwd.set(0, 0, -1).applyQuaternion(quat);
    const visible = house ? cellCulling.visibleNow() : null;
    const fitted = house && visible ? cellsBounds(house, visible) : null;
    const key = `${fwd.x.toFixed(4)},${fwd.y.toFixed(4)},${fwd.z.toFixed(4)}|${fitted ? visible?.join(',') : ''}`;
    if (key === lastDir.current) return;
    lastDir.current = key;
    const direction: Vec3 = [-fwd.x, -fwd.y, -fwd.z];
    const fit = fitted ? fitShadowCameraTo(direction, fitted, bounds) : fitShadowCamera(direction, bounds);
    l.position.set(...fit.position);
    t.position.set(...fit.target);
    t.updateMatrixWorld();
    const cam = l.shadow.camera;
    cam.left = fit.left;
    cam.right = fit.right;
    cam.top = fit.top;
    cam.bottom = fit.bottom;
    cam.near = fit.near;
    cam.far = fit.far;
    cam.updateProjectionMatrix();
  };
  useTimedFrame('lights', refit, -0.5);
  const refitRef = useRef(refit);
  useLayoutEffect(() => {
    refitRef.current = refit;
  });
  useEffect(() => (house ? cellCulling.subscribe(() => refitRef.current()) : undefined), [house]);

  return (
    <>
      <object3D ref={target} />
      <directionalLight ref={light} name={MAIN} intensity={0} castShadow={castShadow} shadow-bias={-0.0002} shadow-normalBias={0.025}
        shadow-radius={shadowRadius('sun', entity.size)} />
    </>
  );
}
