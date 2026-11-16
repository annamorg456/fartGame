// The room shell in the viewport (SPEC §9): loads the shell GLB, applies the document's floor and wall surfaces,
// shows the window backdrop and hides walls/ceiling dollhouse-style every frame. Clicking the floor or a wall
// selects the room (its surfaces show in Properties). Room furniture are ordinary props (PropView). B16: an imported
// image can be the floor or a wallpaper (tiled at a real size; walls keep the SPEC §34.1 albedo cap). HOUSE1: a house
// shell gets its rooms (per-room surfaces, the house hiding rule) and a window view per side.
import { type ThreeEvent, useFrame } from '@react-three/fiber';
import { useEffect, useState } from 'react';
import type { Object3D } from 'three';
import { useAssets } from '../../app/assets.ts';
import { useDoc } from '../../app/editorStore.ts';
import { ROOM_SELECTION, selectRoom } from '../../app/roomActions.ts';
import { instantiate } from '../../assets/glbCache.ts';
import type { AssetEntry } from '../../assets/manifest.ts';
import type { AssetRegistry } from '../../assets/registry.ts';
import { loadSurfaceTextures, loadTexture } from '../../assets/textureCache.ts';
import type { RoomInstance, WallFinish } from '../../document/types.ts';
import { RoomRuntime, type SurfaceLook } from '../../rooms/roomRuntime.ts';
import { clampWallAlbedo, isWallSide, surfacesForCell, wallFinishFor } from '../../rooms/surfaces.ts';
import { IMAGE_SURFACE_TILE_M, imageSurfaceTextures, isImageImportId } from '../../import/imageTextures.ts';
import { openContextMenu } from '../contextMenu/ViewportContextMenu.tsx';
import { useViewportLighting } from '../lighting/lightingStore.ts';
import { registerRoot } from '../objects.ts';
import { useWalls } from './wallStore.ts';
import { cellCulling } from '../room/cellCulling.ts';

const CLICK_TOLERANCE = 2;

export function RoomView() {
  const room = useDoc((s) => s.doc.room);
  const registry = useAssets((s) => s.registry);
  const asset = room && registry ? registry.get(room.assetId) : undefined;
  const runtime = useRoomRuntime(asset, registry);

  useSurfaces(runtime, registry, room ?? null);

  // Window view tint per lighting preset (SPEC §9.4).
  const backdrop = useViewportLighting((s) => s.resolved?.backdrop);
  useEffect(() => {
    runtime?.setBackdropLook(backdrop?.tint ?? '#ffffff', backdrop?.brightness ?? 1);
  }, [runtime, backdrop]);

  useEffect(() => {
    runtime?.setCeilingForcedHidden(room?.hideCeiling ?? false);
  }, [runtime, room?.hideCeiling]);

  // Focus (F) frames the room when it is selected, and includes it when framing everything.
  useEffect(() => {
    if (!runtime) return;
    registerRoot(ROOM_SELECTION, runtime.root);
    return () => registerRoot(ROOM_SELECTION, null);
  }, [runtime]);

  // HOUSE3 (SPEC §47.4): a house's shell meshes per room, for cell culling.
  useEffect(() => {
    cellCulling.setShell(runtime?.cellMeshes() ?? null);
    return () => cellCulling.setShell(null);
  }, [runtime]);

  useEffect(() => {
    useWalls.setState({ planes: runtime?.wallPlanes() ?? [], hidden: runtime?.hiddenSides() ?? [] });
    return () => useWalls.setState({ planes: [], hidden: [] });
  }, [runtime]);

  useFrame(({ camera }) => {
    if (runtime?.updateVisibility([camera.position.x, camera.position.y, camera.position.z])) {
      useWalls.setState({ hidden: runtime.hiddenSides() });
    }
  });

  if (!runtime) return null;

  const onClick = (e: ThreeEvent<MouseEvent>): void => {
    e.stopPropagation();
    if (e.delta > CLICK_TOLERANCE) return;
    selectRoom(e.nativeEvent.shiftKey || e.nativeEvent.ctrlKey || e.nativeEvent.metaKey);
  };

  return <primitive object={runtime.root} onClick={onClick} onContextMenu={(e: ThreeEvent<MouseEvent>) => openContextMenu(e, null, 'room')} />;
}

function useRoomRuntime(asset: AssetEntry | undefined, registry: AssetRegistry | null): RoomRuntime | null {
  const [runtime, setRuntime] = useState<RoomRuntime | null>(null);
  const shellUrl = asset?.files.shell && registry ? registry.url(asset, 'shell') : null;
  // HOUSE1: a house has a window view per side ('backdrop.<side>'); a single room one 'backdrop'.
  const backdrops = asset && registry ? backdropUrls(asset, registry) : '';
  const cells = asset?.room?.cells ?? null;

  useEffect(() => {
    // No room: the previous effect's cleanup already cleared the runtime.
    if (!shellUrl) return;
    let alive = true;
    let created: RoomRuntime | null = null;
    instantiate(shellUrl).then(
      async (object: Object3D) => {
        if (!alive) return;
        created = new RoomRuntime(object, 'room', cells && cells.length > 0 ? cells : null);
        const entries = backdrops ? backdrops.split('|').map((pair) => pair.split('=') as [string, string]) : [];
        const textures = await Promise.all(entries.map(async ([side, url]) => [side, await loadTexture(url, true).catch(() => null)] as const));
        if (!alive) return;
        if (textures.length === 0) created.setBackdrop(null);
        for (const [side, texture] of textures) created.setBackdrop(texture, side === '*' ? undefined : side);
        setRuntime(created);
      },
      (error: unknown) => console.warn(`Could not load the room shell ${shellUrl}`, error),
    );
    return () => {
      alive = false;
      created?.dispose();
      setRuntime(null);
    };
  }, [shellUrl, backdrops, cells]);

  return runtime;
}

/** 'side=url' pairs joined by '|' (a stable effect dependency); '*' = every window (a single room's one view). */
function backdropUrls(asset: AssetEntry, registry: AssetRegistry): string {
  const pairs: string[] = [];
  if (asset.files.backdrop) pairs.push(`*=${registry.url(asset, 'backdrop')}`);
  for (const key of Object.keys(asset.files).sort()) {
    if (key.startsWith('backdrop.')) pairs.push(`${key.slice('backdrop.'.length)}=${registry.url(asset, key)}`);
  }
  return pairs.join('|');
}

/**
 * Applies floor and wall surfaces; the previous look stays until the new textures are loaded (no flash). HOUSE1: in a
 * house every room shows its own surfaces (`cellSurfaces` over the house default).
 */
function useSurfaces(runtime: RoomRuntime | null, registry: AssetRegistry | null, room: RoomInstance | null): void {
  const surfaces = room?.surfaces;
  const cellSurfaces = room?.cellSurfaces;

  useEffect(() => {
    if (!runtime || !registry || !surfaces) return;
    let alive = true;
    for (const [key, cell] of floorsOf(runtime)) {
      const floor = surfacesForCell({ surfaces, cellSurfaces }, cell).floor;
      void resolveLook(registry, floor.materialId, floor.color).then((look) => alive && look && runtime.setFloor(look, key));
    }
    return () => {
      alive = false;
    };
  }, [runtime, registry, surfaces, cellSurfaces]);

  useEffect(() => {
    if (!runtime || !registry || !surfaces) return;
    let alive = true;
    const apply = (key: string, finish: WallFinish): void => {
      if (finish.wallpaperId) {
        void resolveLook(registry, finish.wallpaperId, finish.wallpaperColor, true).then((look) => alive && look && runtime.setWall(key, look));
      } else {
        runtime.setWall(key, { textures: null, color: finish.paint, roughness: 0.92 });
      }
    };
    if (runtime.cells) {
      for (const cell of runtime.cells) {
        const walls = surfacesForCell({ surfaces, cellSurfaces }, cell.id).walls;
        for (const [key, side] of runtime.cellWalls(cell.id)) apply(key, isWallSide(side) ? wallFinishFor(walls, side) : walls);
      }
    } else {
      // SCN1: each wall shows its own finish (accent wall overrides); '' = a wall without side metadata.
      for (const side of [...runtime.wallSides(), '']) apply(side, isWallSide(side) ? wallFinishFor(surfaces.walls, side) : surfaces.walls);
    }
    return () => {
      alive = false;
    };
  }, [runtime, registry, surfaces, cellSurfaces]);
}

/** [floor material key, cell id] per floor: a house's rooms, or a single room's one floor (key '', default surfaces). */
function floorsOf(runtime: RoomRuntime): Array<[string, string | null]> {
  return runtime.cells ? runtime.cells.map((c) => [c.id, c.id]) : [['', null]];
}

/** `tintOnly`: the color applies only to tintable textures (wall finishes like brick keep their own colors). */
async function resolveLook(registry: AssetRegistry, textureId: string, color: string | undefined, tintOnly = false): Promise<SurfaceLook | null> {
  if (isImageImportId(textureId)) {
    // tintOnly marks walls: their image tiles wider, and a white tint is capped like wall paint.
    const textures = await imageSurfaceTextures(textureId, IMAGE_SURFACE_TILE_M[tintOnly ? 'wall' : 'floor']).catch(() => null);
    if (!textures) {
      console.warn(`Missing imported image ${textureId}`);
      return null;
    }
    const tint = color ?? '#ffffff';
    return { textures, color: tintOnly ? clampWallAlbedo(tint) : tint, roughness: tintOnly ? 0.9 : 0.6 };
  }
  const entry = registry.get(textureId);
  if (!entry?.texture) {
    console.warn(`Unknown surface texture ${textureId}`);
    return null;
  }
  try {
    const textures = await loadSurfaceTextures(entry);
    const tint = tintOnly && !entry.texture.tint ? undefined : color;
    return { textures, color: tint ?? entry.texture.defaultColor, roughness: entry.texture.roughness };
  } catch (error) {
    console.warn(`Could not load ${textureId}`, error);
    return null;
  }
}
