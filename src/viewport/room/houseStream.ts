// House streaming (HOUSE3, SPEC §47.4). When a house is loaded, its furniture loads room by room: behind the loading
// screen only the rooms the camera sees (picked by the loading screen's prepare hook, once the camera stands where it
// will be), so the first interactive frame comes sooner; after the screen has gone the other rooms follow one at a
// time in stream order (in view, adjacent, the rest), each once the previous one's loads settled, and each late
// piece compiles its materials (compileAsync) and uploads its textures in short slices before it shows, so no frame
// stalls. A room not loaded yet shows its shell (the shell is one GLB). Renders and exports wait for everything (the
// readiness check releases every room). Single rooms are 'off' (everything loads at once, as before). PropView asks
// `streamAllows` and reports its loads (`waiting` / `settled`).
import type { Camera, Material, Object3D, Texture } from 'three';
import { create } from 'zustand';
import { useAssets } from '../../app/assets.ts';
import { loadTracker } from '../../assets/loadTracker.ts';
import { docs } from '../../document/store.ts';
import type { Id } from '../../document/types.ts';
import { registerReadiness } from '../../export/readiness.ts';
import { isRenderSession } from '../../quality/index.ts';
import { houseModel, type HouseModel, streamOrder } from '../../rooms/visibility.ts';
import { addPrepareHook, sceneLoading, useSceneLoading, viewportState } from '../loading/sceneLoading.ts';
import { viewState } from '../objects.ts';
import { cellCulling, visibleCellsFor } from './cellCulling.ts';

export type StreamPhase = 'off' | 'deciding' | 'streaming' | 'done';

export interface HouseStreamState {
  /** The streamed house (null: no house, everything loads). */
  roomId: string | null;
  phase: StreamPhase;
  /** Rooms whose furniture may load. */
  released: ReadonlySet<string>;
  /** Rooms of the house, and those released with every piece loaded (perf HUD). */
  cells: number;
  loaded: number;
}

export const useHouseStream = create<HouseStreamState>()(() => ({ roomId: null, phase: 'off', released: new Set(), cells: 0, loaded: 0 }));

/** Rooms in a row with nothing loading before the next room is released. */
const QUIET_FRAMES = 2;
/** Frames without a loading screen before the stream decides on its own (a house that loaded without one). */
const DECIDE_FRAMES = 3;
/** Time per frame for a late piece's texture uploads. */
const UPLOAD_SLICE_MS = 6;

let model: HouseModel | null = null;
let syncedKey = '';
let generation = 0;
/** Pieces waiting for their room or loading, with their room. */
const pending = new Map<Id, string | null>();

const nextFrame = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()));
const set = (patch: Partial<HouseStreamState>): void => useHouseStream.setState(patch);

/** May a piece of room `cell` load now? */
export function streamAllows(state: HouseStreamState, cell: string | null | undefined): boolean {
  return state.phase === 'off' || state.phase === 'done' || !cell || state.released.has(cell);
}

/** A piece loads after the first frame (it prepares its materials and textures before it shows). */
export function streamIsLate(): boolean {
  const { phase } = useHouseStream.getState();
  return (phase === 'streaming' || phase === 'done') && model !== null && !useSceneLoading.getState().visible && !isRenderSession();
}

export const houseStream = {
  /** A piece of `cell` waits for its room or is loading. */
  waiting(id: Id, cell: string | null): void {
    pending.set(id, cell);
  },
  /** The piece loaded, failed or went away. */
  settled(id: Id): void {
    if (!pending.delete(id)) return;
    refreshLoaded();
  },
  /** Every room loads now (renders, exports). */
  releaseAll,
};

/** Resolves true once every room has loaded (at once outside a house), false after the timeout. */
export async function whenStreamed(timeoutMs = 600_000): Promise<boolean> {
  const started = performance.now();
  for (;;) {
    const { phase } = useHouseStream.getState();
    if (phase === 'off' || (phase === 'done' && pending.size === 0)) return true;
    if (performance.now() - started > timeoutMs) return false;
    await nextFrame();
  }
}

function releaseAll(): void {
  if (!model) return;
  set({ released: new Set(model.cells.map((c) => c.id)), phase: 'done' });
  refreshLoaded();
}

function refreshLoaded(): void {
  const { released, loaded } = useHouseStream.getState();
  const busy = new Set(pending.values());
  let n = 0;
  for (const cell of released) if (!busy.has(cell)) n++;
  if (n !== loaded) set({ loaded: n });
}

/** The loaded document's room: a house starts deciding (its pieces wait), anything else is 'off'. */
function sync(): void {
  const roomId = docs.store.getState().doc.room?.assetId ?? null;
  const registry = useAssets.getState().registry;
  const key = `${roomId ?? ''}|${registry ? 1 : 0}`;
  if (key === syncedKey) return;
  syncedKey = key;
  generation++;
  model = houseModel(roomId ? registry?.get(roomId)?.room : undefined);
  if (!model) {
    set({ roomId: null, phase: 'off', released: new Set(), cells: 0, loaded: 0 });
    return;
  }
  set({ roomId, phase: 'deciding', released: new Set(), cells: model.cells.length, loaded: 0 });
  // A preparation pass (with its prepare hook) behind the loading screen picks the rooms in view: the room change
  // starts one anyway; a house whose registry arrived later (the app's start) asks for one here.
  void sceneLoading.begin('Loading house', { auto: true });
  void run(generation);
}

/** The rooms in view from `camera` load first; the stream continues after the loading screen. */
function decide(camera: Camera | null): void {
  if (!model || useHouseStream.getState().phase !== 'deciding') return;
  if (!camera) {
    releaseAll();
    return;
  }
  camera.updateMatrixWorld();
  set({ phase: 'streaming', released: new Set(visibleCellsFor(model, camera)) });
  refreshLoaded();
}

function busy(released: ReadonlySet<string>): boolean {
  if (loadTracker.inFlight > 0) return true;
  for (const cell of pending.values()) if (cell === null || released.has(cell)) return true;
  return false;
}

async function run(gen: number): Promise<void> {
  let quiet = 0;
  while (gen === generation) {
    await nextFrame();
    if (gen !== generation || !model) return;
    const state = useHouseStream.getState();
    const screen = useSceneLoading.getState().visible;
    if (state.phase === 'deciding') {
      quiet = screen ? 0 : quiet + 1;
      if (quiet >= DECIDE_FRAMES) decide(viewState.camera);
      continue;
    }
    if (state.phase !== 'streaming') return;
    if (screen || busy(state.released)) {
      quiet = 0;
      continue;
    }
    if (++quiet < QUIET_FRAMES) continue;
    quiet = 0;
    const next = streamOrder(model, cellCulling.visibleNow() ?? [], state.released)[0];
    if (!next) {
      set({ phase: 'done' });
      return;
    }
    set({ released: new Set([...state.released, next]) });
    refreshLoaded();
  }
}

function texturesOf(object: Object3D): Texture[] {
  const seen = new Set<Texture>();
  object.traverse((o) => {
    const material = (o as Object3D & { material?: Material | Material[] }).material;
    for (const m of Array.isArray(material) ? material : material ? [material] : []) {
      for (const value of Object.values(m)) {
        if ((value as { isTexture?: boolean } | null)?.isTexture) seen.add(value as Texture);
      }
    }
  });
  return [...seen];
}

/**
 * A late piece before it shows: its materials compile for the scene's lights in parallel (no synchronous compile in
 * the frame that first draws it) and its textures upload a few per frame.
 */
export async function prepareLate(object: Object3D): Promise<void> {
  const state = viewportState();
  if (!state) return;
  try {
    await state.gl.compileAsync(object, state.camera, state.scene);
  } catch (error) {
    console.warn('House stream: compileAsync failed', error);
  }
  let end = performance.now() + UPLOAD_SLICE_MS;
  for (const texture of texturesOf(object)) {
    if (performance.now() > end) {
      await nextFrame();
      end = performance.now() + UPLOAD_SLICE_MS;
    }
    state.gl.initTexture(texture);
  }
}

docs.store.subscribe((state, prev) => {
  if (state.doc.room?.assetId !== prev.doc.room?.assetId) sync();
});
useAssets.subscribe((state, prev) => {
  if (state.registry !== prev.registry) sync();
});
sync();

addPrepareHook((state) => decide(state.camera));

// PERF10 (SPEC §45.10): renders and exports wait for every room; asking releases them all.
registerReadiness({
  id: 'house-stream',
  state: () => {
    if (useHouseStream.getState().phase === 'off') return null;
    if (useHouseStream.getState().phase !== 'done') releaseAll();
    return pending.size > 0 ? { wait: 'the house rooms are still loading' } : null;
  },
});
