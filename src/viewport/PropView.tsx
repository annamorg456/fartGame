// One prop in the viewport (SPEC §3.1/§4.5): instantiates the asset's GLB under a group that mirrors the
// entity's transform and applies its material overrides. Lamps carry their light. Clicking selects (Shift/Ctrl
// toggles); locked and hidden props ignore clicks entirely. B16 (SPEC §12): imported models load from the project's
// files (src/import/modelCache.ts); TVs and picture frames can show an imported image.
// HOUSE3 (SPEC §47.4): in a house a piece loads when its room is streamed in (houseStream.ts); a piece that loads after
// the first frame compiles its materials and uploads its textures before it shows.
import type { ThreeEvent } from '@react-three/fiber';
import { memo, type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Group, Material, Mesh, Object3D } from 'three';
import { useAssets } from '../app/assets.ts';
import { editor, useDoc, useEditor } from '../app/editorStore.ts';
import { dropCushion } from '../app/prankActions.ts';
import { dropHoseEnd } from '../app/gasMaskActions.ts';
import { dropLeashHandle } from '../app/leashActions.ts';
import { instantiate } from '../assets/glbCache.ts';
import type { AssetEntry } from '../assets/manifest.ts';
import { applyMaterialOverrides, type ResolvedTexture, slotTextureId } from '../assets/materialOverrides.ts';
import { applyGlassMode, type GlassMode, glassModeFor, profileThinGlass } from '../character/materials/glass.ts';
import type { AssetRegistry } from '../assets/registry.ts';
import { loadSurfaceTextures } from '../assets/textureCache.ts';
import type { Id, MaterialOverride, Vec3 } from '../document/types.ts';
import { HIDDEN_LAYER, setObjectLayer } from '../rooms/roomRuntime.ts';
import { wallOfPoint } from '../rooms/wallVisibility.ts';
import { openContextMenu } from './contextMenu/ViewportContextMenu.tsx';
import { assetFloorSnaps } from './floorSnap/floorSnap.ts';
import { Gizmo } from './Gizmo.tsx';
import { LampGlow } from './lighting/LampLight.tsx';
import { useProfileValue } from './lighting/quality.ts';
import { applyTransform, registerRoot } from './objects.ts';
import { SelectionBox } from './SelectionBox.tsx';
import { useWalls } from './views/wallStore.ts';
import { instantiateImported } from '../import/modelCache.ts';
import { resolveImageTexture, useImportedModel, usePropImage } from './importedProp.ts';
import { houseStream, prepareLate, streamAllows, streamIsLate, useHouseStream } from './room/houseStream.ts';
import { softAmountOf, softProfileFor } from '../rooms/soft/regions.ts';
import { registerSoftPiece, unregisterSoftPiece } from './soft/softPieces.ts';

/** Pointer travel (px) above which a click is treated as an orbit drag. */
const CLICK_TOLERANCE = 2;

export const PropView = memo(function PropView({ id }: { id: Id }) {
  const raw = useDoc((s) => s.doc.entities[id]);
  const entity = raw?.kind === 'prop' ? raw : undefined;
  const selected = useEditor((s) => s.selection.includes(id));
  const single = useEditor((s) => s.selection.length === 1);
  const tool = useEditor((s) => s.tool);
  const registry = useAssets((s) => s.registry);
  const group = useRef<Group>(null);
  const [model, setModel] = useState<Object3D | null>(null);
  const [failed, setFailed] = useState(false);

  const importFile = useImportedModel(entity?.assetId);
  const asset = entity ? registry?.get(entity.assetId) : undefined;
  const url = asset && registry && !importFile ? registry.url(asset) : null;
  const cellId = entity?.cellId ?? null;
  const streamed = useHouseStream((s) => streamAllows(s, cellId));

  useEffect(() => {
    if (!url && !importFile) return;
    houseStream.waiting(id, cellId);
    if (!streamed) return () => houseStream.settled(id);
    let alive = true;
    const late = streamIsLate();
    (importFile ? instantiateImported(importFile) : instantiate(url!)).then(
      async (object) => {
        if (!alive) return;
        if (late) await prepareLate(object);
        if (!alive) return;
        object.userData.entityId = id;
        setModel(object);
        setFailed(false);
        houseStream.settled(id);
      },
      (error: unknown) => {
        console.warn(`Could not load ${url ?? importFile?.name}`, error);
        if (alive) setFailed(true);
        houseStream.settled(id);
      },
    );
    return () => {
      alive = false;
      houseStream.settled(id);
    };
  }, [url, importFile, id, streamed, cellId]);

  useLayoutEffect(() => {
    if (group.current && entity) applyTransform(group.current, entity.transform);
  }, [entity]);

  // BOX1 (SPEC §37.2): glass is physical with real lights (Preview, Final, exports), cheap and transparent in Solid;
  // hollow props get thin glass so smoke trapped inside them shows (§37.3). PERF3: Preview draws thin glass too (no
  // transmission pre-pass in the editor).
  // P7: the gas mask's eye windows are thin glass too (the eyes and the gas inside show).
  const hollow = asset?.hollow !== undefined || entity?.prank?.kind === 'gasmask';
  const glassMode = useProfileValue((p) => glassModeFor(p.lights, hollow, p.transmission));
  useMaterialOverrides(model, asset, registry, entity?.materials, glassMode);
  useLayoutEffect(() => {
    if (!model) return;
    if (applyGlassMode(model, glassMode) && glassMode === 'thin' && !hollow) profileThinGlass.add(model);
    return () => {
      profileThinGlass.delete(model);
    };
  }, [model, glassMode, hollow]);
  usePropImage(model, entity?.image);
  // BL1 (SPEC §28.2): a blanket on this bed replaces its baked duvet.
  const hasBlanket = useDoc((s) => Object.values(s.doc.entities).some((e) => e.kind === 'blanket' && e.parentId === id));
  useHideDuvet(model, hasBlanket);
  // QR8 (SPEC §43.8): cushions, mattress, pillows and bean bags give way under bodies.
  useSoftFurniture(id, model, importFile ? undefined : asset?.id, entity ? softAmountOf(entity) > 0 : false);
  useHideWithWall(group, model, asset, entity?.transform.position);

  useEffect(() => {
    registerRoot(id, group.current);
    return () => registerRoot(id, null);
  }, [id]);

  if (!entity) return null;

  const onClick = (e: ThreeEvent<MouseEvent>): void => {
    e.stopPropagation();
    if (e.delta > CLICK_TOLERANCE) return;
    if (e.nativeEvent.shiftKey || e.nativeEvent.ctrlKey || e.nativeEvent.metaKey) editor.toggleSelected(id);
    else editor.select([id]);
  };

  const showGizmo = selected && single && !entity.locked && entity.visible && tool !== 'select';

  return (
    <>
      <group ref={group} name={entity.name} userData={{ entityId: id, ssStyleRole: entity.roomOwned ? 'furniture' : 'prop' }} visible={entity.visible}
        onClick={entity.locked || !entity.visible ? undefined : onClick}
        onContextMenu={entity.locked || !entity.visible ? undefined : (e) => openContextMenu(e, id, 'prop')}>
        {model && <primitive object={model} />}
        {model && asset?.light && <LampGlow id={id} model={model} light={asset.light} />}
        {(failed || (registry !== null && !asset)) && <MissingAsset />}
      </group>
      {selected && entity.visible && <SelectionBox target={group} />}
      {showGizmo && <Gizmo id={id} target={group} mode={tool} floorSnap={!entity.parentId && assetFloorSnaps(asset?.tags ?? [])}
        onDrop={entity.prank?.kind === 'cushion' ? () => dropCushion(id) : entity.prank?.kind === 'hoseend' ? () => dropHoseEnd(id)
          : entity.prank?.kind === 'leash' ? () => dropLeashHandle(id) : undefined} />}
    </>
  );
});

/**
 * Wall-mounted props (asset tag "wall": frames, clocks, mirrors) hide with the dollhouse wall they hang on, so they
 * never float in front of the room. Like the wall, they move to HIDDEN_LAYER: shadow cameras still see them.
 */
function useHideWithWall(group: RefObject<Group | null>, model: Object3D | null, asset: AssetEntry | undefined, position: Vec3 | undefined): void {
  const mounted = asset?.tags.includes('wall') ?? false;
  const planes = useWalls((s) => s.planes);
  const side = mounted && position ? wallOfPoint(planes, position) : null;
  const hidden = useWalls((s) => side !== null && s.hidden.includes(side));
  useLayoutEffect(() => {
    if (group.current) setObjectLayer(group.current, hidden ? HIDDEN_LAYER : 0);
  }, [group, model, hidden]);
}

/** QR8: registers the model's soft meshes (deformable copies) while the prop is soft; off puts the originals back. */
function useSoftFurniture(id: Id, model: Object3D | null, assetId: string | undefined, enabled: boolean): void {
  useLayoutEffect(() => {
    const profile = assetId ? softProfileFor(assetId) : null;
    if (!model || !assetId || !enabled || !profile) return;
    registerSoftPiece(id, model, assetId, profile);
    return () => unregisterSoftPiece(id);
  }, [id, model, assetId, enabled]);
}

/** Hides the bed's duvet meshes (material or node named "duvet…") while a blanket lies on the bed. */
function useHideDuvet(model: Object3D | null, hidden: boolean): void {
  useLayoutEffect(() => {
    model?.traverse((object) => {
      const mesh = object as Mesh;
      if (!mesh.isMesh) return;
      const materials: Material[] = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      if (mesh.name.startsWith('duvet') || materials.some((m) => m.name === 'duvet')) mesh.visible = !hidden;
    });
  }, [model, hidden]);
}

/** Stand-in for a prop whose asset is missing or failed to load, so it can still be selected and deleted. */
function MissingAsset() {
  return (
    <mesh position={[0, 0.25, 0]}>
      <boxGeometry args={[0.5, 0.5, 0.5]} />
      <meshStandardMaterial color="#ff6b6b" wireframe />
    </mesh>
  );
}

/** Re-applies the prop's material overrides when they (or the model) change; fabric textures load first. */
function useMaterialOverrides(
  model: Object3D | null,
  asset: AssetEntry | undefined,
  registry: AssetRegistry | null,
  overrides: Record<string, MaterialOverride> | undefined,
  glassMode: GlassMode,
): void {
  useEffect(() => {
    const slots = asset?.materials;
    if (!model || !slots || slots.length === 0 || !registry) return;
    let alive = true;
    const current = overrides ?? {};
    const ids = new Set(slots.map((slot) => slotTextureId(slot, current[slot.slot])).filter((id): id is string => id !== undefined));
    void Promise.all([...ids].map(async (id): Promise<[string, ResolvedTexture] | null> => {
      // B16: an imported image as the color map of a material.
      const image = await resolveImageTexture(id, asset).catch(() => null);
      if (image) return image;
      const entry = registry.get(id);
      if (!entry?.texture) return null;
      try {
        return [id, { textures: await loadSurfaceTextures(entry), roughness: entry.texture.roughness, sheen: entry.texture.sheen }];
      } catch (error) {
        console.warn(`Could not load ${id}`, error);
        return null;
      }
    })).then((loaded) => {
      if (!alive) return;
      const textures = new Map(loaded.filter((x): x is [string, ResolvedTexture] => x !== null));
      applyMaterialOverrides(model, slots, current, textures);
      // Overrides reset every mesh to its original material: put the glass back into the viewport's mode.
      applyGlassMode(model, glassMode);
    });
    return () => {
      alive = false;
    };
  }, [model, asset, registry, overrides, glassMode]);
}
