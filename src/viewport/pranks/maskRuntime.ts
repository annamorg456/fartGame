// The gas mask's per-frame runtime in the viewport (SPEC §23.8, P7): owns the hose mesh, the eye fog, the canister
// wisp and the release burst of one mask, and places the mask and its hose end each frame (see GasMaskView.tsx).
// Follow-up #45 (SPEC §49.3): a mask with a put-on time is carried until then and only worn from it (`wornIn`).
// three.js only, no React.
import { Box3, Color, Group, Matrix4, type Mesh, type Object3D, Quaternion, Vector3 } from 'three';
import { useAssets } from '../../app/assets.ts';
import { editor } from '../../app/editorStore.ts';
import { decisionFor, gasMaskState, recordDecision } from '../../app/gasMaskState.ts';
import { playback } from '../../app/playback.ts';
import { sceneAtPlayhead } from '../../app/timelineActions.ts';
import { docs } from '../../document/store.ts';
import type { Id, PropEntity, SceneDoc } from '../../document/types.ts';
import { captureTest, fartEvents, type MaskRef } from '../../interaction/pranks/gasMask/capture.ts';
import { type Capture, fillAt, releaseAmount, transitPuffs, wornIn } from '../../interaction/pranks/gasMask/fill.ts';
import { hoseCurve } from '../../interaction/pranks/gasMask/hose.ts';
import { carriedAt, type GasMaskSettings, ON_MOVE, sampleEnd, type Vec3 } from '../../interaction/pranks/gasMask/model.ts';
import { PROP_VISIBLE_PARAM } from '../../animation/timeline/rows/propRows.ts';
import { createFartEvent, eventAttach, eventSpec } from '../../particles/events.ts';
import { customPalette, paletteColor, palettePair } from '../../particles/palettes.ts';
import { MAX_ACTIVE_TOTAL } from '../../particles/params.ts';
import { createFrame, type PathFrame } from '../../particles/path.ts';
import { WISP_PRESET_ID } from '../../particles/presets/lingeringWisp.ts';
import { gizmo, rootOf } from '../objects.ts';
import { EmitterRuntime, particleBudget } from '../particles/emitterRuntime.ts';
import { boneFrame, sceneParticleTint } from '../particles/frames.ts';
import { EyeFog } from './eyeFog.ts';
import { carryPose, END_HOSE_AT, END_HOSE_DIR, endPose, faceMatrix, maskSockets, type MaskSockets, placeRoot } from './gasMaskFrames.ts';
import { HOSE_RADIUS, HoseMesh, type HosePuff } from './hoseMesh.ts';
import { solidPusher } from './hoseSolids.ts';
import { heldFrame } from './prankFrames.ts';
import { bodyCapsules, furnitureRoots, supportSampler } from './ropeContext.ts';

/** Seconds the mask takes from the face to the hand when it comes off. */
const OFF_MOVE = 0.45;
/** A fart measured this close to its time (s) is a live decision. */
const LIVE_WINDOW = 0.06;

const face = new Matrix4();
const hand = createFrame();
const tmpP = new Vector3();
const tmpQ = new Quaternion();
const tmpS = new Vector3();
const faceP = new Vector3();
const faceQ = new Quaternion();
const faceS = new Vector3();
const endP = new Vector3();
const endQ = new Quaternion();
const port = new Vector3();
const portDir = new Vector3();
const hoseEnd = new Vector3();
const hoseDir = new Vector3();
const HAND_TILT = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -1.1);
const FLIP = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI);
const reach = new Box3();
const v3 = (v: Vector3): Vec3 => [v.x, v.y, v.z];

/** Hides the wearer's glasses (outfit) while the mask is on (they are restored when it comes off). */
function hideGlasses(characterId: Id, hidden: boolean, memo: Set<Object3D>): void {
  const root = rootOf(characterId);
  if (!root) return;
  if (hidden) {
    root.traverse((o) => {
      if ((o as Mesh).isMesh && /(^|\.)glasses$/.test(o.name) && o.visible) {
        o.visible = false;
        memo.add(o);
      }
    });
  } else if (memo.size) {
    for (const o of memo) o.visible = true;
    memo.clear();
  }
}

/** The gas colors (linear) mixed by each capture's share. */
function gasColors(captures: readonly Capture[], weights: readonly number[], a: Color, b: Color): void {
  a.setRGB(0, 0, 0);
  b.setRGB(0, 0, 0);
  const ca: Vec3 = [0, 0, 0];
  const cb: Vec3 = [0, 0, 0];
  captures.forEach((c, i) => {
    const w = weights[i] ?? 0;
    if (w <= 0) return;
    const [pal] = c.colors ? [customPalette(c.colors[0], c.colors[1])] : palettePair(c.palette);
    paletteColor(pal, 0.15, ca);
    paletteColor(pal, 0.7, cb);
    a.r += ca[0] * w; a.g += ca[1] * w; a.b += ca[2] * w;
    b.r += cb[0] * w; b.g += cb[1] * w; b.b += cb[2] * w;
  });
}


export class MaskRuntime {
  readonly hose = new HoseMesh();
  /** The eye windows' gas, rebuilt when the style (asset) changes: each style has its own windows. */
  private sockets: MaskSockets = maskSockets(undefined);
  private fog = new EyeFog(this.sockets.eyes, this.sockets.eyeRadius);
  readonly fogRoot = new Group();
  readonly release = new EmitterRuntime();
  readonly wisp = new EmitterRuntime();
  private readonly hidden = new Set<Object3D>();
  private readonly colors = { a: new Color(), b: new Color(), tint: new Vector3() };
  private readonly releaseKey: string;
  private readonly wispKey: string;
  /** Follow-up #45: the hose end's visibility follows this mask's keyed visibility. */
  private endSynced = false;

  constructor(readonly id: Id) {
    this.fogRoot.matrixAutoUpdate = false;
    this.fogRoot.add(this.fog.group);
    this.releaseKey = `gasmask-release:${id}`;
    this.wispKey = `gasmask-wisp:${id}`;
  }

  /** Objects to mount at the scene root. */
  get objects(): Object3D[] {
    return [this.hose.mesh, this.fogRoot, this.release.group, this.wisp.group];
  }

  dispose(): void {
    this.hose.dispose();
    this.fog.dispose();
    this.release.dispose();
    this.wisp.dispose();
    particleBudget.report(this.releaseKey, 0);
    particleBudget.report(this.wispKey, 0);
    for (const o of this.hidden) o.visible = true;
    this.hidden.clear();
  }

  /**
   * Follow-up #45 (SPEC §49.3): before `onAt` the mask is where its carry keys put it (a hand holds it in its grip and
   * turns it with the wrist); from `onAt` it moves onto the face over ON_MOVE (the mirror of taking it off).
   */
  private placeCarried(root: Object3D, settings: GasMaskSettings, entity: PropEntity, scene: SceneDoc, t: number, onFace: boolean): void {
    if (!carryPose(sampleEnd(settings.carry ?? [], t), this.id, scene, tmpP, tmpQ)) return;
    tmpS.setScalar(settings.fit.scale * entity.transform.scale[0]);
    const onAt = settings.onAt ?? 0;
    if (!onFace || t < onAt) {
      placeRoot(root, tmpP, tmpQ, tmpS);
      return;
    }
    const k = Math.min(1, (t - onAt) / ON_MOVE);
    const s = k * k * (3 - 2 * k);
    placeRoot(root, tmpP.lerp(faceP, s), tmpQ.slerp(faceQ, s), tmpS.lerp(faceS, s));
  }

  frame(): void {
    const id = this.id;
    const doc = docs.store.getState().doc;
    const entity = doc.entities[id];
    const settings = entity?.kind === 'prop' ? entity.prank?.mask : undefined;
    const root = rootOf(id);
    if (entity?.kind !== 'prop' || !settings || !root) {
      this.hose.mesh.visible = false;
      this.fogRoot.visible = false;
      return;
    }
    const sockets = maskSockets(useAssets.getState().registry?.get(entity.assetId)?.mask);
    if (sockets !== this.sockets) {
      this.fogRoot.remove(this.fog.group);
      this.fog.dispose();
      this.sockets = sockets;
      this.fog = new EyeFog(sockets.eyes, sockets.eyeRadius);
      this.fogRoot.add(this.fog.group);
    }
    const t = playback.get().time;
    const scene = sceneAtPlayhead();
    const dragging = gizmo.hot ? new Set(editor.get().selection) : null;
    const holder = entity.prank?.holder;
    const wearer = holder?.socket === 'face' && doc.entities[holder.characterId]?.kind === 'character' ? doc.entities[holder.characterId] : undefined;
    // Follow-up #45 (SPEC §49.3): worn from its put-on time; carried (or on its way to the face) before that.
    const worn = wornIn(settings, t);
    const carried = carriedAt(settings, t);
    const visible = scene.entities[id]?.visible ?? entity.visible;

    // The mask on the face (or coming off into the right hand).
    let onFace = false;
    if (wearer?.kind === 'character' && faceMatrix(wearer, settings.fit, entity.transform.scale[0], face)) {
      face.decompose(faceP, faceQ, faceS);
      onFace = true;
      if (!dragging?.has(id) && !carried) {
        if (worn) placeRoot(root, faceP, faceQ, faceS);
        else {
          const k = Math.min(1, (t - (settings.offAt ?? t)) / OFF_MOVE);
          const s = k * k * (3 - 2 * k);
          if (heldFrame(wearer.id, 'hand_r', hand)) {
            tmpP.set(...hand.position);
            tmpQ.set(...hand.quaternion).multiply(HAND_TILT);
            placeRoot(root, tmpP.lerp(faceP, 1 - s), faceQ.clone().slerp(tmpQ, s), faceS);
          } else placeRoot(root, faceP, faceQ, faceS);
        }
      }
      hideGlasses(wearer.id, worn && visible, this.hidden);
      // The clothespin comes off the nose while the mask is on (follow-up #45: a mask keyed hidden leaves it on).
      const masking = worn && (visible || !entity.visible);
      for (const other of Object.values(doc.entities)) {
        if (other.kind !== 'prop' || other.prank?.kind !== 'clothespin' || other.prank.holder?.characterId !== wearer.id) continue;
        const pin = rootOf(other.id);
        if (pin) pin.visible = (scene.entities[other.id]?.visible ?? other.visible) && !masking;
      }
    }
    if (carried && !dragging?.has(id)) this.placeCarried(root, settings, entity, scene, t, onFace);

    // The free end.
    const ref: MaskRef | undefined = gasMaskState(doc).masks.find((m) => m.maskId === id);
    const endId = settings.endId;
    const endEntity: PropEntity | undefined = endId && doc.entities[endId]?.kind === 'prop' ? doc.entities[endId] as PropEntity : undefined;
    const endRoot = endId ? rootOf(endId) : undefined;
    if (endId && endEntity?.prank?.hose && endRoot && !dragging?.has(endId)) {
      if (endPose(sampleEnd(endEntity.prank.hose.keys, t), endId, scene, endP, endQ)) placeRoot(endRoot, endP, endQ);
    }
    // Follow-up #45: the end hides with a mask whose visibility is keyed (its own keys still apply), and goes back after.
    if (endId && endEntity && endRoot) {
      const endShown = scene.entities[endId]?.visible ?? endEntity.visible;
      if (doc.timeline.tracks[id]?.params?.[PROP_VISIBLE_PARAM]?.length) {
        endRoot.visible = visible && endShown;
        this.endSynced = true;
      } else if (this.endSynced) {
        endRoot.visible = endShown;
        this.endSynced = false;
      }
    }

    // The hose.
    root.updateWorldMatrix(true, false);
    port.copy(sockets.port).applyMatrix4(root.matrixWorld);
    root.getWorldQuaternion(tmpQ);
    portDir.copy(sockets.portDir).applyQuaternion(tmpQ);
    if (endRoot) {
      endRoot.updateWorldMatrix(true, false);
      hoseEnd.copy(END_HOSE_AT).applyMatrix4(endRoot.matrixWorld);
      endRoot.getWorldQuaternion(tmpQ);
      hoseDir.copy(END_HOSE_DIR).applyQuaternion(tmpQ);
    } else {
      // No end: the hose hangs from the port.
      hoseEnd.copy(port).addScaledVector(portDir, 0.1);
      hoseEnd.y = Math.max(0.02, port.y - settings.hoseLength * 0.8);
      hoseDir.set(0, 1, 0);
    }
    const exclude = new Set<Id>([id, ...(endId ? [endId] : [])]);
    const furniture = furnitureRoots(doc, exclude);
    // Follow-up #32: the hose stays out of the furniture it can reach (half its length around each end).
    reach.makeEmpty().expandByPoint(port).expandByPoint(hoseEnd).expandByScalar(settings.hoseLength / 2 + HOSE_RADIUS);
    const curve = hoseCurve({
      start: v3(port), startDir: v3(portDir), end: v3(hoseEnd), endDir: v3(hoseDir), length: settings.hoseLength, radius: HOSE_RADIUS,
      // The wearer's head and neck are left out: the hose starts on the face (rope helpers shared with the leash, §49.4).
      obstacles: bodyCapsules(doc, port, settings.hoseLength, (cid, pid) => cid === wearer?.id && (pid === 'head' || pid === 'neck')),
      support: supportSampler(furniture),
      ...(furniture.length ? { solids: solidPusher(furniture, reach) ?? undefined } : {}),
    });

    // Captures: measure the distance decisions (live at the fart's time, else provisional from now).
    if (ref && ref.wearerId && endRoot) {
      for (const fart of fartEvents(doc)) {
        if (!wornIn(settings, fart.event.t)) continue;
        const live = Math.abs(t - fart.event.t) <= LIVE_WINDOW;
        const known = decisionFor(doc, ref, fart);
        if (known && (known.live || !live)) continue;
        const attach = eventAttach(fart.event);
        const src = createFrame();
        if (!boneFrame(fart.characterId, attach.bone, attach.offset, src)) continue;
        const opening = endRoot.getWorldPosition(tmpS);
        recordDecision(doc, ref, fart, captureTest({ onHips: false, source: [...src.position], opening: v3(opening) }), live);
      }
    }
    const captures = gasMaskState(doc).byMask.get(id) ?? [];

    // Puffs along the hose and the gas in the windows.
    const fill = fillAt(captures, t, settings.offAt);
    gasColors(captures, fill.weights, this.colors.a, this.colors.b);
    const puffs: HosePuff[] = transitPuffs(captures, t).map((pf) => {
      const c = captures[pf.capture];
      const col = new Color();
      if (c) {
        const [pal] = c.colors ? [customPalette(c.colors[0], c.colors[1])] : palettePair(c.palette);
        const rgb = paletteColor(pal, 0.4);
        col.setRGB(rgb[0], rgb[1], rgb[2]);
      }
      return { s: 1 - pf.u, strength: pf.strength, color: col };
    });
    this.hose.setLook(entity.materials.main?.color ?? '#2f3a2c', settings.translucent);
    this.hose.update(curve.points, puffs, settings.translucent);
    this.hose.mesh.visible = visible;

    this.fogRoot.matrix.copy(root.matrixWorld);
    this.fogRoot.matrixWorldNeedsUpdate = true;
    this.fogRoot.visible = visible && worn;
    const tint = sceneParticleTint(scene);
    this.colors.tint.set(tint[0], tint[1], tint[2]);
    this.fog.update({ time: t, level: worn ? fill.level : 0, swirl: fill.swirl, colorA: this.colors.a, colorB: this.colors.b, tint: this.colors.tint });

    // The filter canister's wisp while there is gas inside.
    const first = captures[0];
    const last = captures[captures.length - 1];
    if (first && last) {
      const wispEvent = createFartEvent(`gm-wisp~${id}`, first.arrive + 0.6, { presetId: WISP_PRESET_ID, palette: first.palette, sizeScale: 0.4, seed: first.seed + 5, linger: false });
      const spec = eventSpec(wispEvent);
      if (spec.mode.type === 'continuous') spec.mode = { ...spec.mode, duration: Math.max(1, last.arrive + 9 - wispEvent.t) };
      spec.params = { ...spec.params, opacity: spec.params.opacity * 0.5 };
      const canister = (out: PathFrame): boolean => {
        tmpP.copy(sockets.canister).applyMatrix4(root.matrixWorld);
        root.getWorldQuaternion(tmpQ);
        out.position[0] = tmpP.x; out.position[1] = tmpP.y; out.position[2] = tmpP.z;
        out.quaternion[0] = tmpQ.x; out.quaternion[1] = tmpQ.y; out.quaternion[2] = tmpQ.z; out.quaternion[3] = tmpQ.w;
        return true;
      };
      this.wisp.invalidate([entity, captures]);
      particleBudget.report(this.wispKey, this.wisp.update(spec, { t, tint, visible: visible && worn, frame: canister, cap: particleBudget.capFor(this.wispKey, MAX_ACTIVE_TOTAL) }));
    } else {
      this.wisp.dispose();
      particleBudget.report(this.wispKey, 0);
    }

    // Taking the mask off lets the rest out at the face.
    const amount = releaseAmount(captures, settings.offAt);
    if (amount > 0 && settings.offAt !== null && onFace && first) {
      const burst = createFartEvent(`gm-release~${id}`, settings.offAt + 0.05, {
        presetId: 'fart-puff', palette: first.palette, sizeScale: Math.min(2, Math.max(0.4, 0.5 + 0.45 * amount)), seed: entity.prank?.seed ?? 1, linger: false,
      });
      const spec = eventSpec(burst);
      const atFace = (out: PathFrame): boolean => {
        if (!wearer || wearer.kind !== 'character' || !faceMatrix(wearer, settings.fit, entity.transform.scale[0], face)) return false;
        face.decompose(tmpP, tmpQ, tmpS);
        tmpQ.multiply(FLIP);
        out.position[0] = tmpP.x; out.position[1] = tmpP.y; out.position[2] = tmpP.z;
        out.quaternion[0] = tmpQ.x; out.quaternion[1] = tmpQ.y; out.quaternion[2] = tmpQ.z; out.quaternion[3] = tmpQ.w;
        return true;
      };
      this.release.invalidate([entity, captures]);
      particleBudget.report(this.releaseKey, this.release.update(spec, { t, tint, visible, frame: atFace, cap: particleBudget.capFor(this.releaseKey, MAX_ACTIVE_TOTAL) }));
    } else {
      this.release.dispose();
      particleBudget.report(this.releaseKey, 0);
    }
  }
}
