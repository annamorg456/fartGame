// The leash's per-frame runtime in the viewport (SPEC §49.4): places the handle at its sampled key (a hand's fist, a
// prop point, or free), puts a cuff on each of the wearer's wrists, and rebuilds the link rope between the cuffs' D-rings
// and the lead from the link's middle to the handle's snap (rope.ts on the hose solver: sag, kept length, pulled
// straight past it, resting on bodies except the wearer's hands and forearms and the holding hand, on furniture and
// the floor). Everything follows the handle's evaluated visibility (the `prop.visible` step key, §49.3). Rope and
// cuff strap take the handle's Strap colour, the D-rings its Metal colour. A hand holding the handle grips it
// (leashGrips.ts, registered here). Mounted by LeashView.tsx. No React.
import { Box3, MeshStandardMaterial, type Object3D, Quaternion, Vector3 } from 'three';
import { useAssets } from '../../app/assets.ts';
import { editor } from '../../app/editorStore.ts';
import { playback } from '../../app/playback.ts';
import { sceneAtPlayhead } from '../../app/timelineActions.ts';
import { docs } from '../../document/store.ts';
import type { CharacterEntity, Id, PropEntity, SceneDoc } from '../../document/types.ts';
import { proxyRadii } from '../../interaction/contacts/proxies.ts';
import { hoseCurve } from '../../interaction/pranks/gasMask/hose.ts';
import type { Vec3 } from '../../interaction/pranks/gasMask/model.ts';
import { holdingHands, sampleHandle } from '../../interaction/pranks/leash/model.ts';
import {
  cuffCenter, cuffRadius, cuffSide, hangingEnd, LEAD_POINTS, leashRope, ringPoint, ROPE_RADIUS,
} from '../../interaction/pranks/leash/rope.ts';
import { gizmo, rootOf } from '../objects.ts';
import { placeRoot } from './gasMaskFrames.ts';
import { HoseMesh, type HosePuff } from './hoseMesh.ts';
import { LeashCuff, toVec3 } from './leashCuffs.ts';
import { HANDLE_RING, HANDLE_RING_DIR, type HandlePull, handlePose, jointWorld } from './leashFrames.ts';
import { installLeashGrips } from './leashGrips.ts';
import { bodyCapsules, type CapsuleSkip, RopeWorld } from './ropeContext.ts';

installLeashGrips();

/** The wearer's own capsules the ropes may pass through (the cuffs sit on them). */
const WEARER_FREE = new Set(['hand_l', 'hand_r', 'forearm_l', 'forearm_r']);
const NO_PUFFS: readonly HosePuff[] = [];
const UP: Vec3 = [0, 1, 0];
const STRAP_FALLBACK = '#7a2430';
const METAL_FALLBACK = '#b9bdc3';
const ROPE = { radius: ROPE_RADIUS, ridge: 1, ringStep: 0.01, sides: 8, roughness: 0.85 };

const radiiCache = new WeakMap<object, Record<string, number>>();
function handRadius(character: CharacterEntity, side: 'l' | 'r'): number {
  let radii = radiiCache.get(character.body);
  if (!radii) {
    radii = proxyRadii(character.body, character.source.sex);
    radiiCache.set(character.body, radii);
  }
  return radii[`hand_${side}`] ?? 0.032;
}

/** A material slot's colour: the prop's override, else the asset's authored default. */
function slotColor(entity: PropEntity, slot: string, fallback: string): string {
  const own = entity.materials[slot]?.color;
  if (own) return own;
  return useAssets.getState().registry?.get(entity.assetId)?.materials?.find((m) => m.slot === slot)?.default ?? fallback;
}

const handleP = new Vector3();
const handleQ = new Quaternion();
const ringW = new Vector3();
const ringDir = new Vector3();
const worldQ = new Quaternion();
const nearV = new Vector3();
const pull: HandlePull = { point: new Vector3(), length: 1 };
const reach = new Box3();
const handL: Vec3 = [0, 0, 0];
const handR: Vec3 = [0, 0, 0];
const armL: Vec3 = [0, 0, 0];
const armR: Vec3 = [0, 0, 0];
const centerL: Vec3 = [0, 0, 0];
const centerR: Vec3 = [0, 0, 0];
const axisL: Vec3 = [0, 0, 0];
const axisR: Vec3 = [0, 0, 0];
const sideL: Vec3 = [0, 0, 0];
const sideR: Vec3 = [0, 0, 0];
const ringL: Vec3 = [0, 0, 0];
const ringR: Vec3 = [0, 0, 0];
const handleAt: Vec3 = [0, 0, 0];
const handleDir: Vec3 = [0, 0, 0];

export class LeashRuntime {
  readonly link = new HoseMesh({ ...ROPE, name: 'leash-link' });
  readonly lead = new HoseMesh({ ...ROPE, name: 'leash-lead' });
  private readonly strap = new MeshStandardMaterial({ color: STRAP_FALLBACK, roughness: 0.8, metalness: 0 });
  private readonly metal = new MeshStandardMaterial({ color: METAL_FALLBACK, roughness: 0.3, metalness: 1 });
  private readonly cuffL = new LeashCuff(this.strap, this.metal, 'leash-cuff-l');
  private readonly cuffR = new LeashCuff(this.strap, this.metal, 'leash-cuff-r');
  private readonly world = new RopeWorld();
  private readonly holding = new Set<string>();
  private wearerId: Id | null = null;
  private strapColor = '';
  private metalColor = '';
  /** Capsules the ropes pass through: the wearer's hands and forearms, the hands holding the handle now. */
  private readonly skip: CapsuleSkip = (characterId, proxyId) =>
    (characterId === this.wearerId && WEARER_FREE.has(proxyId)) || this.holding.has(`${characterId}:${proxyId}`);

  constructor(readonly id: Id) {}

  /** Objects to mount at the scene root. */
  get objects(): Object3D[] {
    return [this.link.mesh, this.lead.mesh, this.cuffL.group, this.cuffR.group];
  }

  dispose(): void {
    this.link.dispose();
    this.lead.dispose();
    this.cuffL.dispose();
    this.cuffR.dispose();
    this.strap.dispose();
    this.metal.dispose();
  }

  private hide(): void {
    this.link.mesh.visible = false;
    this.lead.mesh.visible = false;
    this.cuffL.group.visible = false;
    this.cuffR.group.visible = false;
  }

  private setColors(entity: PropEntity): void {
    const strap = slotColor(entity, 'main', STRAP_FALLBACK);
    if (strap !== this.strapColor) {
      this.strapColor = strap;
      this.strap.color.set(strap);
      this.link.setLook(strap, false);
      this.lead.setLook(strap, false);
    }
    const metal = slotColor(entity, 'accent', METAL_FALLBACK);
    if (metal !== this.metalColor) {
      this.metalColor = metal;
      this.metal.color.set(metal);
    }
  }

  /** The wearer's cuffs at the playhead (false when nobody wears it or the arm bones are missing). */
  private cuffs(doc: SceneDoc, scene: SceneDoc, entity: PropEntity): CharacterEntity | null {
    const holder = entity.prank?.holder;
    const wearer = holder?.socket === 'wrists' ? doc.entities[holder.characterId] : undefined;
    if (wearer?.kind !== 'character' || !(scene.entities[wearer.id]?.visible ?? wearer.visible)) return null;
    if (!jointWorld(wearer.id, 'hand_l', handL) || !jointWorld(wearer.id, 'lowerarm_l', armL)
      || !jointWorld(wearer.id, 'hand_r', handR) || !jointWorld(wearer.id, 'lowerarm_r', armR)) return null;
    cuffCenter(handL, armL, centerL, axisL);
    cuffCenter(handR, armR, centerR, axisR);
    cuffSide(centerL, axisL, centerR, sideL);
    cuffSide(centerR, axisR, centerL, sideR);
    const rl = cuffRadius(handRadius(wearer, 'l'));
    const rr = cuffRadius(handRadius(wearer, 'r'));
    ringPoint(centerL, sideL, rl, ringL);
    ringPoint(centerR, sideR, rr, ringR);
    this.cuffL.setRadius(rl);
    this.cuffR.setRadius(rr);
    this.cuffL.place(centerL, axisL, sideL);
    this.cuffR.place(centerR, axisR, sideR);
    return wearer;
  }

  frame(): void {
    const id = this.id;
    const doc = docs.store.getState().doc;
    const entity = doc.entities[id];
    const settings = entity?.kind === 'prop' && entity.prank?.kind === 'leash' ? entity.prank.leash : undefined;
    const root = rootOf(id);
    if (entity?.kind !== 'prop' || !settings || !root) return this.hide();
    const scene = sceneAtPlayhead();
    if (!(scene.entities[id]?.visible ?? entity.visible)) return this.hide();
    const t = playback.get().time;
    this.setColors(entity);

    // The cuffs, then the handle at its key (held, it swings toward the cuffs as the lead pulls taut; a dragged handle
    // is left to the gizmo).
    const wearer = this.cuffs(doc, scene, entity);
    this.wearerId = wearer?.id ?? null;
    pull.point.set((ringL[0] + ringR[0]) / 2, (ringL[1] + ringR[1]) / 2, (ringL[2] + ringR[2]) / 2);
    pull.length = settings.length;
    const sample = sampleHandle(settings.keys, t);
    const dragging = gizmo.hot && editor.get().selection.includes(id);
    if (!dragging && handlePose(sample, id, scene, handleP, handleQ, wearer ? pull : null)) placeRoot(root, handleP, handleQ);
    root.updateWorldMatrix(true, false);
    toVec3(ringW.copy(HANDLE_RING).applyMatrix4(root.matrixWorld), handleAt);
    toVec3(ringDir.copy(HANDLE_RING_DIR).applyQuaternion(root.getWorldQuaternion(worldQ)), handleDir);

    // What the ropes rest on.
    this.holding.clear();
    for (const hand of holdingHands(sample)) this.holding.add(hand);
    reach.makeEmpty().expandByPoint(ringW);
    if (wearer) reach.expandByPoint(nearV.set(centerL[0], centerL[1], centerL[2])).expandByPoint(nearV.set(centerR[0], centerR[1], centerR[2]));
    reach.expandByScalar(settings.length / 2 + ROPE_RADIUS + 0.05);
    this.world.update(doc, reach);
    const solids = this.world.solids(reach);
    reach.getCenter(nearV);
    const obstacles = bodyCapsules(doc, nearV, settings.length, this.skip);
    const rest = { obstacles, support: this.world.support, ...(solids ? { solids } : {}) };

    if (wearer) {
      const rope = leashRope({
        ringL, dirL: sideL, ringR, dirR: sideR, handle: handleAt, handleDir, length: settings.length, linkLength: settings.linkLength, ...rest,
      });
      this.link.update(rope.link.points, NO_PUFFS, false);
      this.lead.update(rope.lead.points, NO_PUFFS, false);
      this.cuffL.group.visible = true;
      this.cuffR.group.visible = true;
    } else {
      // Nobody wears it: the lead hangs from the handle onto the floor.
      const lead = hoseCurve({
        start: handleAt, startDir: handleDir, end: hangingEnd(handleAt, settings.length), endDir: UP, length: settings.length,
        radius: ROPE_RADIUS, points: LEAD_POINTS, ...rest,
      });
      this.lead.update(lead.points, NO_PUFFS, false);
      this.link.mesh.visible = false;
      this.cuffL.group.visible = false;
      this.cuffR.group.visible = false;
    }
  }
}
