// Mounts cell culling (HOUSE3, SPEC §47.4; cellCulling.ts) in the viewport: wraps the renderer once, follows the loaded
// house (none for single rooms: no cost) and the entities that cull with their rooms, and starts each frame.
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import { useAssets } from '../../app/assets.ts';
import { useDoc } from '../../app/editorStore.ts';
import { docs } from '../../document/store.ts';
import type { Id, SceneDoc } from '../../document/types.ts';
import { houseModel } from '../../rooms/visibility.ts';
import { cellCulling, cellCullingStats, type CulledKind, installCellCulling } from './cellCulling.ts';
import { useHouseStream } from './houseStream.ts';
import { characterRuntimes } from '../views/characterRuntimes.ts';

let listed: { entities: SceneDoc['entities'] | null; list: Array<readonly [Id, CulledKind]> } = { entities: null, list: [] };

/** Props, characters and blankets of the document (rebuilt when the entities change). */
function culledEntities(): ReadonlyArray<readonly [Id, CulledKind]> {
  const doc = docs.store.getState().doc;
  if (listed.entities === doc.entities) return listed.list;
  const list: Array<readonly [Id, CulledKind]> = [];
  for (const id of doc.order) {
    const kind = doc.entities[id]?.kind;
    if (kind === 'prop' || kind === 'character' || kind === 'blanket') list.push([id, kind]);
  }
  listed = { entities: doc.entities, list };
  return list;
}

export function CellCulling() {
  const gl = useThree((s) => s.gl);
  const get = useThree((s) => s.get);
  const roomId = useDoc((s) => s.doc.room?.assetId ?? null);
  const room = useAssets((s) => (roomId ? s.registry?.get(roomId)?.room : undefined));
  const model = useMemo(() => houseModel(room), [room]);

  useEffect(() => {
    installCellCulling(gl, () => get().scene);
    cellCulling.setEntities(culledEntities);
    // QA and bench (any build): what the main view draws and what has streamed in.
    (window as unknown as { ssRooms?: unknown }).ssRooms = {
      stats: () => ({ ...cellCullingStats }), visible: () => cellCulling.visibleNow(), house: () => cellCulling.house !== null,
      camera: () => get().camera.position.toArray(),
      characters: () => [...characterRuntimes.entries()].map(([id, runtime]) => ({
        id, position: runtime.root.getWorldPosition(runtime.root.position.clone()).toArray(), culled: cellCulling.characterCulledNow(id),
      })),
      setEnabled: (on: boolean) => {
        cellCulling.enabled = on;
        get().invalidate();
      },
      stream: () => {
        const s = useHouseStream.getState();
        return { ...s, released: [...s.released] };
      },
    };
  }, [gl, get]);

  useEffect(() => {
    cellCulling.setHouse(model);
    return () => cellCulling.setHouse(null);
  }, [model]);

  // Before every other frame callback (ShadowPass counts its frames at -1001).
  useFrame(() => cellCulling.beginFrame(), -1002);
  return null;
}
