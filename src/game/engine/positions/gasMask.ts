// The gas mask with the hose (E2B; scene/stages/gasMask.ts, the "Game night" finale): he sits on the bed's south edge,
// wrists tied, the gas mask on his face; she stands in front of him with her back to him, bent with her hips back, the
// hose's free end on her hips: her farts go up the see-through hose into his mask. Its beat library
// `session-gas_mask-<body>` (tools/gamePack/positionSets.ts) with the mask and the hose end baked as the set's props
// (propsBake.ts). On the lean runtime: the mask rides his head every frame (the studio's faceMatrix: the head's skinning
// times the eye point of the bind pose, a few millimetres in front), the hose end her hips (the studio's hipsTarget:
// the pelvis plus an offset, turned like her), the hose a tube between the mask's port and the end that sags with its
// slack (hoseTube.ts), each fart a bulge running up it (length / speed) and a puff at the mask's valve when it arrives;
// a small cloud stays at her hips (most of it goes into the hose). No React.
import { Box3, Matrix4, Quaternion, type SkinnedMesh, Vector3 } from 'three';
import type { LeanCharacter } from '../character.ts';
import { CLOUD_FRAME } from '../clouds.ts';
import type { ScenePlayer } from '../scenePlayer.ts';
import type { LeanWorld } from '../world.ts';
import { HoseTube } from './hoseTube.ts';
import { StageProps } from './props.ts';
import type { LeanPosition, PositionStage } from './types.ts';

export interface MaskMeta {
  glb: string;
  mask: string;
  end: string;
  port: number[];
  portDir: number[];
  hoseLength: number;
  speed: number;
  scale: number;
  hips: number[];
  clearance: number;
}

/** The hose leaves the end's connector here (end-local) and this way (the studio's END_HOSE_AT, END_HOSE_DIR). */
const END_AT = new Vector3(0, 0, -0.05);
const END_DIR = new Vector3(0, 0, -1);
/** The eye point from the head joint when his eyes mesh is missing (the studio's EYE_OFFSET, bind space). */
const EYE_OFFSET = new Vector3(0, 0.078, 0.064);

const m4 = new Matrix4();
const local = new Matrix4();
const p = new Vector3();
const q = new Quaternion();
const s = new Vector3();

/** His face's frame for the mask: the bind-space eye point and the bind frame's turn (computed once per body). */
export function faceFrame(him: LeanCharacter, clearance: number, scale: number): Matrix4 | null {
  const head = him.boneOf('head');
  if (!head) return null;
  const eyes = him.meshes.find((m) => m.name === 'eyes') as SkinnedMesh | undefined;
  const eye = new Vector3();
  if (eyes) {
    eyes.geometry.computeBoundingBox();
    (eyes.geometry.boundingBox ?? new Box3()).getCenter(eye).applyMatrix4(eyes.bindMatrix);
  } else {
    // The head joint at bind, plus the offset turned like the character then.
    eye.setFromMatrixPosition(m4.copy(head.inverse).invert());
    eye.add(EYE_OFFSET.clone().applyQuaternion(q.setFromRotationMatrix(him.bindFrame)));
  }
  q.setFromRotationMatrix(m4.extractRotation(him.bindFrame));
  const out = new Matrix4().compose(eye, q, s.setScalar(scale));
  return out.multiply(local.makeTranslation(0, 0, clearance));
}

export class GasMaskRig {
  private readonly tube: HoseTube;
  private readonly face: Matrix4 | null;
  private readonly port: Vector3;
  private readonly portDir: Vector3;
  private readonly hips: Vector3;
  private readonly timers: number[] = [];

  constructor(private readonly world: LeanWorld, private readonly props: StageProps, private readonly him: LeanCharacter, private readonly player: ScenePlayer, readonly meta: MaskMeta) {
    this.face = faceFrame(him, meta.clearance, meta.scale);
    this.port = new Vector3(...(meta.port as [number, number, number]));
    this.portDir = new Vector3(...(meta.portDir as [number, number, number])).normalize();
    this.hips = new Vector3(...(meta.hips as [number, number, number]));
    this.tube = new HoseTube(meta.hoseLength);
    world.scene.add(this.tube.mesh);
  }

  /** Seconds the gas takes up the hose. */
  get transit(): number {
    return Math.max(0.4, this.meta.hoseLength / Math.max(0.2, this.meta.speed));
  }

  /** Every frame after the characters are posed: the mask on his face, the end on her hips, the hose between. */
  frame(dt: number): void {
    const mask = this.props.bone(this.meta.mask);
    const end = this.props.bone(this.meta.end);
    const head = this.him.boneOf('head');
    if (!mask || !end || !head || !this.face) return;
    head.bone.updateWorldMatrix(true, false);
    m4.multiplyMatrices(head.bone.matrixWorld, head.inverse).multiply(this.face);
    m4.decompose(mask.position, mask.quaternion, mask.scale);
    mask.updateMatrixWorld(true);
    // The end: her pelvis plus the offset, turned like her.
    // (The girl on now: taking turns, the end goes on the next one's hips.)
    const her = this.player.herNow;
    const pelvis = her.boneOf('pelvis');
    her.root.getWorldQuaternion(q);
    if (pelvis) pelvis.bone.getWorldPosition(p);
    else her.hipsPosition(p);
    end.position.copy(p).add(s.copy(this.hips).applyQuaternion(q));
    end.quaternion.copy(q);
    end.updateMatrixWorld(true);
    const from = this.port.clone().applyMatrix4(mask.matrixWorld);
    const fromDir = this.portDir.clone().transformDirection(mask.matrixWorld);
    const to = END_AT.clone().applyMatrix4(end.matrixWorld);
    const toDir = END_DIR.clone().transformDirection(end.matrixWorld);
    this.tube.update(from, fromDir, to, toDir, dt);
  }

  /** Her fart: a small cloud at her hips, a bulge up the hose, a puff at the mask's port as it arrives. */
  fart(kind: string, size: number): void {
    const big = kind === 'deadly' || kind === 'long';
    const dir = new Vector3();
    const side = new Vector3();
    this.player.herNow.buttPosition(p, dir, side);
    this.world.clouds.fart({ at: p.clone(), dir, side }, kind, size * 0.35);
    if (kind === 'silent') return;
    this.tube.pulse(this.transit, big ? 1.6 : 1.2);
    this.timers.push(window.setTimeout(() => {
      const mask = this.props.bone(this.meta.mask);
      if (!mask) return;
      const at = this.port.clone().applyMatrix4(mask.matrixWorld);
      const out = this.portDir.clone().transformDirection(mask.matrixWorld);
      this.world.clouds.burst(at, out, kind, big ? 0.35 : 0.22);
      // In his own view: what came up the hose is at his eyes.
      if (CLOUD_FRAME.pov.value > 0) this.world.clouds.atLens(at, this.world.camera, kind, big ? 1 : 0.6);
    }, this.transit * 1000));
  }

  remove(): void {
    for (const t of this.timers) window.clearTimeout(t);
    this.timers.length = 0;
    this.world.scene.remove(this.tube.mesh);
    this.tube.dispose();
  }
}

export const gasMask: LeanPosition = {
  id: 'gas_mask',
  set: (look) => `session-gas_mask-${look.body}`,
  after: { at: { x: 0.9, z: 4.0, yaw: -90 }, activity: 'phone' },
  async enter({ world, set, player }): Promise<PositionStage | null> {
    const meta = set.meta['setup/him']?.mask as MaskMeta | undefined;
    if (!meta || !world.him) {
      console.warn(`${set.name}: no gas mask baked (npm run pipeline -- game-pack anims --only session:gas_mask)`);
      return null;
    }
    const props = await StageProps.load(world, meta.glb);
    const rig = new GasMaskRig(world, props, world.him, player, meta);
    player.fartCloud = (kind, size) => rig.fart(kind, size);
    rig.frame(0);
    return {
      frame: (dt) => rig.frame(dt),
      leave: () => {
        player.fartCloud = null;
        rig.remove();
        props.remove();
      },
    };
  },
};
