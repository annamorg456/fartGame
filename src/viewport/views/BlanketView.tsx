// One blanket in the viewport (SPEC §28.1–§28.3, BL1). The cloth lies in its bed's space and follows the bed every
// frame (keyed transforms included); its shape is the pure shape function at the playhead (keyed cover, fold, lifts
// and wrinkles), resting on the body proxy capsules of every character over the bed, plus fart bumps. BL3: it publishes
// the space under the cloth (coverVolumes.ts) that trapped farts' particles stay in (§38.2).
// Runs after the characters are posed (−1) and attachments placed (0). The bed's own duvet hides while a blanket lies
// on it (PropView). Clicking selects; the grips (BlanketHandles) show while it is the only selection.
// BLQ1 (§44.1): where the cloth is baked (viewport/cloth/*) it plays the baked frames instead of the parametric shape;
// while unbaked (or after an edit that can affect it, until the re-bake reaches the playhead) the parametric blanket
// stands in.
// PERF6 (SPEC §45.6): a baked frame already on the grid is not drawn again (same bake version and frame value), so a
// paused blanket costs nothing. With the editor profile (profile.blanket 'editor', never in a host's steps) the bake
// plays whole 30 Hz frames, its heightfield is skipped unless trapped gas or the grips read it, and the parametric
// stand-in rebuilds at a 2 mm tolerance and at most every 1/30 s of scene time while playing.
// §49.2 (follow-up #45): the bake covers its window (bake frame = (t − bakeFrom) × 30; the parametric blanket outside
// it), and the keyed cutaway (cutaway.ts) cuts the drawn cloth (baked or parametric) back from its side.
import { type ThreeEvent } from '@react-three/fiber';
import { memo, useEffect, useMemo, useRef } from 'react';
import type { Group } from 'three';
import { useAssets } from '../../app/assets.ts';
import { editor, useDoc, useEditor } from '../../app/editorStore.ts';
import { playback } from '../../app/playback.ts';
import { sceneAtPlayhead } from '../../app/timelineActions.ts';
import { loadSurfaceTextures, type SurfaceTextures } from '../../assets/textureCache.ts';
import { applyBlanketLook } from '../../blanket/BlanketMaterial.ts';
import { BlanketMesh } from '../../blanket/blanketMesh.ts';
import type { FieldCapsule } from '../../blanket/heightfield.ts';
import { fabricOf } from '../../blanket/fabrics.ts';
import { bedSupport, blanketSupport, DEFAULT_BLANKET_TEXTURE } from '../../blanket/model.ts';
import { cutawayOf, cutawayPlane } from '../../blanket/cutaway.ts';
import { bakeFrameOf } from '../../blanket/cloth/bakeWindow.ts';
import { coverVolumeRead, dropCoverVolume, publishCoverVolume } from './coverVolumes.ts';
import type { Id } from '../../document/types.ts';
import { openContextMenu } from '../contextMenu/ViewportContextMenu.tsx';
import { registerRoot, rootOf } from '../objects.ts';
import { BlanketHandles } from '../overlays/BlanketHandles.tsx';
import { SelectionBox } from '../SelectionBox.tsx';
import { blanketBumps } from './blanketBumps.ts';
import { clothFrameAt, clothGrid, clothStart, clothState, clothVersion } from '../cloth/clothBakes.ts';
import { currentQualitySettings } from '../lighting/quality.ts';
import { clothSampling } from '../cloth/clothSampler.ts';
import { type BedBody, bedCapsules, blanketTiming } from './blanketBodies.ts';
import { useTimedFrame } from '../perf/useTimedFrame.ts';

const CLICK_TOLERANCE = 2;
/** PERF6: the field's rebuild tolerance (BL1) and the editor's. */
const EXACT_TOLERANCE = 1e-5;
const EDITOR_TOLERANCE = 0.002;
/** PERF6: the editor rebuilds the field at most this often while playing (scene seconds), the bake's own rate. */
const FIELD_STEP = 1 / 30;
/** PERF6: a trapped fart that read the volume this recently (ms) keeps the editor's field current. */
const VOLUME_READ_MS = 500;

export const BlanketView = memo(function BlanketView({ id }: { id: Id }) {
  const raw = useDoc((s) => s.doc.entities[id]);
  const entity = raw?.kind === 'blanket' ? raw : undefined;
  const bedId = entity?.parentId ?? null;
  const bedAsset = useDoc((s) => {
    const bed = bedId ? s.doc.entities[bedId] : undefined;
    return bed?.kind === 'prop' ? bed.assetId : null;
  });
  const registry = useAssets((s) => s.registry);
  const asset = bedAsset ? registry?.get(bedAsset) : undefined;
  // BL2: a couch seat for throw blankets (§28.5), else the bed's mattress.
  const support = useMemo(() => (bedAsset ? (asset ? blanketSupport(asset) : null) ?? bedSupport(bedAsset, asset?.dimensions) : null), [bedAsset, asset]);
  const selected = useEditor((s) => s.selection.includes(id));
  const single = useEditor((s) => s.selection.length === 1);
  const blanket = useMemo(() => (support ? new BlanketMesh(support) : null), [support]);
  const group = useRef<Group>(null);
  const textures = useRef<SurfaceTextures | null>(null);
  const textureId = entity?.look.textureId ?? DEFAULT_BLANKET_TEXTURE;
  const bodies = useMemo<BedBody[]>(() => [], []);
  /** CLIP2: capsules of the bodies on top of the blanket (they press it down). */
  const above = useMemo<FieldCapsule[]>(() => [], []);
  /** BLQ1: scratch for the baked frame (sized for the largest bake grid). */
  const clothRef = useRef({ positions: new Float32Array(0), normals: new Float32Array(0), bounds: [0, 0, 0, 0, 0, 0] });
  /** PERF6: what the grid shows (bake version and frame value) and when the field was last rebuilt (scene time). */
  const shownRef = useRef({ cloth: false, version: -1, frame: Number.NaN, fieldAt: Number.NaN });

  useEffect(() => () => blanket?.dispose(), [blanket]);
  useEffect(() => () => dropCoverVolume(id), [id]);

  useEffect(() => {
    const entry = registry?.get(textureId);
    if (!entry?.texture) {
      textures.current = null;
      return;
    }
    let alive = true;
    loadSurfaceTextures(entry).then(
      (loaded) => { if (alive) textures.current = loaded; },
      (error: unknown) => console.warn(`Could not load ${textureId}`, error),
    );
    return () => {
      alive = false;
    };
  }, [registry, textureId]);

  useEffect(() => {
    registerRoot(id, group.current);
    return () => registerRoot(id, null);
  }, [id]);

  useTimedFrame('blankets', (state) => {
    const g = group.current;
    if (!blanket || !g || !support || !bedId) return;
    // BLQ1: the cloth sampler steps the scene without drawing; nothing to show.
    if (clothSampling.active) return;
    const start = performance.now();
    const scene = sceneAtPlayhead();
    const e = scene.entities[id];
    const bed = rootOf(bedId);
    if (e?.kind !== 'blanket' || !bed) {
      g.visible = false;
      return;
    }
    bed.updateWorldMatrix(true, false);
    g.matrix.copy(bed.matrixWorld);
    g.matrixWorldNeedsUpdate = true;
    g.visible = e.visible && (scene.entities[bedId]?.visible ?? false);
    if (!g.visible) return;
    g.updateMatrixWorld(true);
    const { time, playing } = playback.get();
    // PERF6: the editor's savings; renders, scans and Final use the exact path.
    const editorPath = currentQualitySettings().blanket === 'editor' && state.frameloop !== 'never';
    blanket.tolerance = editorPath ? EDITOR_TOLERANCE : EXACT_TOLERANCE;
    const grid = clothGrid(id);
    const cloth = clothRef.current;
    if (grid && cloth.positions.length !== (grid.na + 1) * (grid.nw + 1) * 3) {
      cloth.positions = new Float32Array((grid.na + 1) * (grid.nw + 1) * 3);
      cloth.normals = new Float32Array(cloth.positions.length);
    }
    const shown = shownRef.current;
    // §49.2: bake frames count from the bake window's start (on the 30 Hz grid, so rounding keeps whole frames).
    const raw = bakeFrameOf(time, clothStart(id));
    const frame = editorPath && playing ? Math.round(raw) : raw;
    const version = clothState.bypass ? -1 : clothVersion(id);
    let baked = false;
    if (grid && version >= 0 && shown.cloth && blanket.showsCloth && version === shown.version && frame === shown.frame) {
      baked = true;
    } else if (grid && clothFrameAt(id, frame, cloth.positions, cloth.normals, cloth.bounds)) {
      blanket.showCloth(grid.na, grid.nw, cloth.positions, cloth.normals, cloth.bounds);
      baked = true;
    }
    shown.cloth = baked;
    shown.version = version;
    shown.frame = frame;
    // The field shapes the parametric blanket, the trapped-gas volume and the grips.
    const wanted = !baked || !editorPath || (selected && single) || coverVolumeRead(id, VOLUME_READ_MS);
    const held = editorPath && playing && Math.abs(time - shown.fieldAt) < FIELD_STEP - 1e-9;
    if (wanted && !held) {
      const capsules = bedCapsules(bed, support, scene, bodies, above, e.overPile === true);
      const bumps = blanketBumps(scene, bodies, time);
      if (baked) blanket.updateField(e, capsules, bumps, above);
      else blanket.update(e, capsules, bumps, above);
      shown.fieldAt = time;
    }
    publishCoverVolume(id, blanket.field, g.matrixWorld, support, e.cover, e.leak);
    // §49.2: the cutaway (null plane at 0: the flag stays off).
    blanket.setCut(cutawayPlane(support, cutawayOf(e), e.cutawaySide));
    const entry = registry?.get(e.look.textureId ?? DEFAULT_BLANKET_TEXTURE);
    const fabric = fabricOf(e, support);
    blanket.setLook(fabric.look, e.sheet === true, fabric.sim.margin);
    applyBlanketLook(blanket.material, e.look.color, textures.current, e.wrinkle, entry?.texture?.roughness ?? 0.95, fabric.look);
    blanketTiming.report(state.gl.info.render.frame, performance.now() - start);
  }, 0.5);

  if (!entity || !blanket) return null;

  const clickable = !entity.locked && entity.visible;
  const onClick = (ev: ThreeEvent<MouseEvent>): void => {
    ev.stopPropagation();
    if (ev.delta > CLICK_TOLERANCE || editor.get().pick) return;
    if (ev.nativeEvent.shiftKey || ev.nativeEvent.ctrlKey || ev.nativeEvent.metaKey) editor.toggleSelected(id);
    else editor.select([id]);
  };

  return (
    <>
      <group ref={group} name={entity.name} userData={{ entityId: id, ssStyleRole: 'blanket' }} matrixAutoUpdate={false}>
        <primitive object={blanket.object}
          onClick={clickable ? onClick : undefined}
          onContextMenu={clickable ? (ev: ThreeEvent<MouseEvent>) => openContextMenu(ev, id, 'blanket') : undefined} />
      </group>
      {selected && entity.visible && <SelectionBox target={group} />}
      {selected && single && clickable && support && <BlanketHandles id={id} blanket={blanket} support={support} group={group} />}
    </>
  );
});
