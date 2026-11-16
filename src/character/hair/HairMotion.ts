// Hair motion of one character (HAIR1, SPEC §42): the guide chains of the worn style (chains.ts), their spring lag
// sampled from the pose at fixed scene times (springs.ts), and the per-frame solve: the rigid chain (skinned like the
// hair around each node) + lag + gravity + wind + fart gusts + templated moves, lengths kept from the root, nodes kept
// out of the own head, neck, chest, back and shoulders and out of the contact primitives (collide.ts); the result goes
// to the hair shader as per-bone rotations and translations (materials/hairMotionShader.ts). Short styles get a tip
// wobble instead. three.js only, no React.
//   hair.prepare(mesh, styleId, category, push)  // a new style: chains, attribute, patches, shadow materials
//   hair.writeNodes(out) / hair.sampleFrom(t, grid)  // springs from the shared pose ring (before posing the frame)
//   hair.write(frame)  // after attachments placed the root, before rendering
// Follow-up #62: gravity respects the body. While the torso leans forward under the hair (a face-sit, all fours,
// bending over), hair lying on the back is not pulled through it and the collision holds it where the skinned hair
// lies (bodySupport.ts); upright the solve is unchanged.
// PERF6 (SPEC §45.6): write() skips the solve when every number it reads equals the last solved frame's (a paused,
// settled character), and the chain solve runs on flat scratch arrays (collide.ts solveChainInto, bit-identical).
// PERF7 (SPEC §45.7): the spring samples come from the character's shared pose ring (springs/poseRing.ts, channel 1)
// and write() reuses its node buffer.
import { Float32BufferAttribute, type Material, Matrix3, Matrix4, type Object3D, type Skeleton, type SkinnedMesh, Vector3 } from 'three';
import type { ClipBlock } from '../../animation/timeline/model.ts';
import type { Capsule } from '../proxy/capsules.ts';
import type { ContactPrimitive } from '../softTissue/contacts.ts';
import { createHairUniforms, HAIR_INFO_TEXEL, HAIR_TEX_WIDTH, hairShadowMaterials, type HairMotionUniforms, patchHairMotion } from '../materials/hairMotionShader.ts';
import { buildHairRig, CHAIN_BONES, CHAIN_NODES, type ChainRest, HAIR_CHAIN_ATTRIBUTE, MAX_CHAINS, type Skull, wobbleAnchor } from './chains.ts';
import { bodySupport, hairObstacles, hangOf, supportedPulls } from './bodySupport.ts';
import { bodySkull, readArray } from './hairGeometry.ts';
import { solveChainInto } from './collide.ts';
import { addHairInputs, put4 } from './hairInputs.ts';
import { InputSignature } from './inputSignature.ts';
import { type ActiveMove, hairMovesAt, moveModifiers, movesOffset } from './moves.ts';
import type { GridChannel } from '../springs/poseRing.ts';
import { HairSprings, type SpringDyn } from './springs.ts';
import { clampHairMotion, DEFAULT_HAIR_MOTION, type HairStyleMotion, styleMotion } from './styleMotion.ts';
import { add, addScaled, arcQuat, clamp01, cross, length, normalize, rotate, scale, sub, type Vec3 } from './vec.ts';
import { windAt, windFlutter, type WindSource } from './wind.ts';

/** Tip travel (× chain length) per unit of wind strength and of gust. */
const K_WIND = 0.16;
const K_GUST = 0.75;

export interface HairFrame {
  /** Scene time (the clock the character was posed at). */
  t: number;
  wind: readonly WindSource[];
  /** Fart gust at this character's head (world, gusts.ts), summed over the events. */
  gust: Vec3;
  /** The character's own posed proxy capsules (world). */
  capsules: readonly Capsule[];
  /** Contact primitives (FLESH1's selection) and hair-only planes (the pillow), world. */
  contacts: readonly ContactPrimitive[];
}

interface SkinnedPoint {
  rest: Vector3;
  bones: number[];
  weights: number[];
}

interface Rig {
  key: string;
  motion: HairStyleMotion;
  mesh: SkinnedMesh;
  chains: ChainRest[];
  /** Chain-major nodes (chain × CHAIN_NODES + k), or the one wobble anchor. */
  points: SkinnedPoint[];
  /** Per chain: rest segment elevations (asin of the bind direction's y) and the total rest length. */
  elevations: number[][];
  lengths: number[];
  azimuths: number[];
  shadow: { depth: Material; distance: Material };
}

type RigData = { chains: ChainRest[]; attribute: Float32Array; wobble: { point: Vec3; anchor: number } | null };
const rigCache = new Map<string, RigData>();

const M = new Matrix4();
const ACC = new Matrix4();
const ROOT_INV = new Matrix4();
const P = new Vector3();
const R3 = new Matrix3();
const V = new Vector3();
const IDENTITY = new Matrix4();

const flex = (s: number, len: number): number => Math.pow(clamp01((s - (1 - len)) / Math.max(0.05, len)), 1.1);

export class HairMotion {
  readonly uniforms: HairMotionUniforms = createHairUniforms();
  private readonly springs = new HairSprings();
  private rig: Rig | null = null;
  private amount = DEFAULT_HAIR_MOTION;
  private moves: { blocks: readonly ClipBlock[]; fps: number } | null = null;
  private revision = 0;
  private offsets = new Float32Array(0);
  /** PERF7: this frame's node positions (world), reused. */
  private world = new Float32Array(0);
  private enabled = true;
  private readonly skull: Skull;
  private readonly head: number;
  private readonly headUpLocal = new Vector3(0, 1, 0);
  private readonly headFwdLocal = new Vector3(0, 0, 1);
  /** PERF6: what the last solve read, and a number per prepared style. */
  private readonly inputs = new InputSignature();
  private rigSerial = 0;
  private readonly flat = {
    rigid: new Float64Array(CHAIN_NODES * 3), targets: new Float64Array(CHAIN_NODES * 3), solved: new Float64Array(CHAIN_NODES * 3),
  };

  constructor(private readonly opts: { skeleton: Skeleton; body: SkinnedMesh; root: Object3D }) {
    const names = opts.skeleton.bones.map((b) => b.name);
    this.head = Math.max(0, names.indexOf('head'));
    const bindHead = new Matrix4().copy(opts.skeleton.boneInverses[this.head] ?? new Matrix4()).invert();
    const rot = new Matrix3().setFromMatrix4(bindHead).invert();
    this.headUpLocal.set(0, 1, 0).applyMatrix3(rot).normalize();
    this.headFwdLocal.set(0, 0, 1).applyMatrix3(rot).normalize();
    this.skull = bodySkull(opts.body, this.head, new Vector3().setFromMatrixPosition(bindHead));
  }

  get chainCount(): number {
    return this.rig?.chains.length ?? 0;
  }

  get rigKind(): HairStyleMotion['rig'] {
    return this.rig?.motion.rig ?? 'rigid';
  }

  /** A new hair mesh (style `styleId`): chains, attribute, the shader patch and the shadow materials. */
  prepare(mesh: SkinnedMesh, styleId: string, category: string | undefined, push: (m: Material) => void): void {
    const motion = styleMotion(styleId, category);
    this.clear();
    this.rigSerial++;
    if (motion.rig === 'rigid') return;
    const key = `${styleId}|${mesh.geometry.getAttribute('position').count}`;
    let data = rigCache.get(key);
    const positions = readArray(mesh, 'position', true) ?? new Float32Array(0);
    if (!mesh.geometry.getAttribute('_hairdist')) mesh.geometry.setAttribute('_hairdist', new Float32BufferAttribute(new Float32Array(positions.length / 3), 1));
    if (!data) {
      const rig = buildHairRig(positions, this.skull, motion);
      const dist = readArray(mesh, '_hairdist') ?? new Float32Array(positions.length / 3);
      data = { ...rig, wobble: motion.rig === 'wobble' ? wobbleAnchor(positions, dist, motion.ramp[0]) : null };
      rigCache.set(key, data);
    }
    if (!mesh.geometry.getAttribute(HAIR_CHAIN_ATTRIBUTE)) mesh.geometry.setAttribute(HAIR_CHAIN_ATTRIBUTE, new Float32BufferAttribute(data.attribute, 4));
    const skinIndex = readArray(mesh, 'skinIndex');
    const skinWeight = readArray(mesh, 'skinWeight');
    const skinned = (rest: Vec3, vertex: number): SkinnedPoint => ({
      rest: new Vector3(...rest),
      bones: skinIndex ? Array.from(skinIndex.subarray(vertex * 4, vertex * 4 + 4)) : [this.head],
      weights: skinWeight ? Array.from(skinWeight.subarray(vertex * 4, vertex * 4 + 4)) : [1],
    });
    const chains = data.chains.slice(0, MAX_CHAINS);
    const points = motion.rig === 'chains'
      ? chains.flatMap((c) => c.nodes.map((n, k) => skinned(n, c.anchors[k] ?? 0)))
      : data.wobble ? [skinned(data.wobble.point, data.wobble.anchor)] : [];
    const elevations = chains.map((c) => c.nodes.slice(1).map((n, k) => {
      const d = normalize(sub(n, c.nodes[k]!));
      return Math.asin(Math.max(-1, Math.min(1, d[1])));
    }));
    const lengths = chains.map((c) => c.nodes.slice(1).reduce((sum, n, k) => sum + length(sub(n, c.nodes[k]!)), 0));
    const azimuths = chains.map((c) => (c.sector * 2 * Math.PI) / Math.max(1, motion.sectors));
    patchHairMotion(mesh.material as Material, this.uniforms);
    const shadow = hairShadowMaterials(this.uniforms, push);
    mesh.customDepthMaterial = shadow.depth;
    mesh.customDistanceMaterial = shadow.distance;
    this.rig = { key, motion, mesh, chains, points, elevations, lengths, azimuths, shadow };
    this.offsets = new Float32Array(points.length * 3);
    this.world = new Float32Array(points.length * 3);
    this.springs.configure(this.dynamics());
    this.revision++;
  }

  /** The style is gone (none, a buzz cut, or a new one coming). */
  clear(): void {
    if (this.rig) {
      this.rig.shadow.depth.dispose();
      this.rig.shadow.distance.dispose();
    }
    this.rig = null;
    this.off();
  }

  dispose(): void {
    this.clear();
    this.uniforms.ssHairData.value.dispose();
  }

  /** Per-character Hair motion (0 = rigid, 1 = natural, up to 2; keyframeable). */
  setAmount(amount: number): void {
    const a = clampHairMotion(amount);
    if (a === this.amount) return;
    this.amount = a;
    this.springs.setGains(this.dynamics().map((d) => d.gain));
  }

  /** The character's Hair row (templated moves). */
  setMoves(blocks: readonly ClipBlock[] | undefined, fps: number): void {
    this.moves = blocks?.length ? { blocks, fps } : null;
  }

  /** QA A/B: off draws the hair as modelled. */
  setEnabled(on: boolean): void {
    this.enabled = on;
  }

  /** The posed motion can change (clip, timeline, body): cached samples are dropped. */
  invalidate(): void {
    this.revision++;
  }

  /** PERF7: floats per pose-ring record of this style's nodes (0 without a moving rig). */
  get nodeFloats(): number {
    return this.rig ? this.rig.points.length * 3 : 0;
  }

  /** PERF7: bumped when the cached spring samples are stale (a new style, a clip, timeline or body change). */
  get sampleRevision(): number {
    return this.revision;
  }

  /** PERF7: the nodes of the pose just set (root space; world matrices current) into a pose-ring record. */
  writeNodes(out: Float32Array): void {
    if (this.rig && out.length === this.rig.points.length * 3) this.points(out, true);
  }

  /** Spring offsets at scene time t from the shared pose ring; false while the window waits for samples (holds). */
  sampleFrom(t: number, grid: GridChannel): boolean {
    if (!this.rig || this.amount <= 0 || !this.enabled) return true;
    return this.springs.offsetsFrom(t, grid, this.offsets);
  }

  /** Solves this frame and uploads it. Call after the root is placed (world matrices current), before rendering. */
  write(frame: HairFrame): void {
    const rig = this.rig;
    const moves = this.moves ? hairMovesAt(this.moves.blocks, frame.t, this.moves.fps) : [];
    if (!rig || !this.enabled || (this.amount <= 0 && !moves.length)) {
      this.off();
      return;
    }
    if (this.world.length !== rig.points.length * 3) this.world = new Float32Array(rig.points.length * 3);
    const world = this.world;
    this.points(world, false);
    if (this.sameInputs(frame, world)) return;
    R3.setFromMatrix4(this.opts.root.matrixWorld);
    const lag = (i: number): Vec3 => {
      if (this.amount <= 0) return [0, 0, 0];
      V.set(this.offsets[i * 3] ?? 0, this.offsets[i * 3 + 1] ?? 0, this.offsets[i * 3 + 2] ?? 0).applyMatrix3(R3);
      return [V.x, V.y, V.z];
    };
    const headM = this.opts.skeleton.bones[this.head]?.matrixWorld ?? this.opts.root.matrixWorld;
    R3.setFromMatrix4(headM);
    const up = normalize(V.copy(this.headUpLocal).applyMatrix3(R3).toArray() as Vec3, [0, 1, 0]);
    const fwd = normalize(V.copy(this.headFwdLocal).applyMatrix3(R3).toArray() as Vec3, [0, 0, 1]);
    const side = normalize(cross(up, fwd), [1, 0, 0]);
    const mods = moveModifiers(moves);
    const skull = new Vector3(...this.skull.center).applyMatrix4(M.multiplyMatrices(headM, this.opts.skeleton.boneInverses[this.head] ?? IDENTITY));
    this.uniforms.ssHairPuff.value.set(skull.x, skull.y, skull.z, mods.puff);
    const at = (i: number): Vec3 => [world[i * 3]!, world[i * 3 + 1]!, world[i * 3 + 2]!];
    if (rig.motion.rig === 'wobble') {
      this.writeWobble(rig.motion, at(0), lag(0), frame, moves, { up, fwd, side });
      return;
    }
    const data = this.uniforms.ssHairData.value.image.data as Float32Array;
    data.fill(0);
    const m = rig.motion;
    const physical = Math.min(1.5, this.amount);
    const nodes = rig.chains.map((_, c) => Array.from({ length: CHAIN_NODES }, (_, k) => at(c * CHAIN_NODES + k)));
    const hang = nodes.map((R, c) => hangOf(R, rig.elevations[c], fwd));
    let pulls = nodes.map((R, c) => R.map((r, k) => scale(sub(hang[c]!.eq[k]!, r), m.gravity * Math.pow(flex(k / CHAIN_BONES, m.length), 0.7))));
    // Follow-up #62: with the torso leaning forward under the hair, the own torso carries it (bodySupport.ts).
    const { obstacles, supports, hold } = hairObstacles(frame.capsules, frame.contacts);
    if (hold > 0) pulls = supportedPulls(pulls, nodes, rig.chains.map((ch) => ch.sector), Math.round(m.sectors), supports, hold);
    rig.chains.forEach((chain, c) => {
      const R = nodes[c]!;
      const down = hang[c]!.down;
      const L = Math.max(0.02, rig.lengths[c] ?? chain.span);
      const phase = c * 0.37 + (rig.azimuths[c] ?? 0);
      const wind = windAt(frame.wind, R[2]!, frame.t, phase);
      const blow = add(add(scale(wind, K_WIND), scale(windFlutter(wind, frame.t, phase), K_WIND)), scale(frame.gust, K_GUST));
      const targets = R.map((r, k) => {
        const s = k / CHAIN_BONES;
        const f = flex(s, m.length);
        let p = add(r, lag(c * CHAIN_NODES + k));
        p = add(p, pulls[c]![k]!);
        p = addScaled(p, blow, m.wind * physical * f * L);
        const o = movesOffset(moves, s, rig.azimuths[c] ?? 0, c);
        p = addScaled(addScaled(addScaled(p, fwd, o[0] * L), up, o[1] * L), side, o[2] * L);
        if (mods.spread > 0) {
          const radial = normalize([r[0] - skull.x, 0, r[2] - skull.z], fwd);
          p = addScaled(p, radial, mods.spread * 0.35 * f * L);
        }
        if (mods.straighten > 0) p = add(p, scale(sub(down[k]!, p), mods.straighten * Math.sqrt(f)));
        return p;
      });
      const { rigid, targets: aims, solved } = this.flat;
      for (let k = 0; k < CHAIN_NODES; k++) {
        for (let e = 0; e < 3; e++) {
          rigid[k * 3 + e] = R[k]![e]!;
          aims[k * 3 + e] = targets[k]![e]!;
        }
      }
      solveChainInto(rigid, aims, CHAIN_NODES, obstacles, solved);
      const row = c * HAIR_TEX_WIDTH * 4;
      for (let k = 0; k < CHAIN_BONES; k++) {
        const s0 = k * 3;
        const s1 = s0 + 3;
        const q = arcQuat(sub(R[k + 1]!, R[k]!), [solved[s1]! - solved[s0]!, solved[s1 + 1]! - solved[s0 + 1]!, solved[s1 + 2]! - solved[s0 + 2]!]);
        const r = rotate(q, R[k]!);
        put4(data, row + k * 4, q[0], q[1], q[2], q[3]);
        put4(data, row + (CHAIN_BONES + k) * 4, solved[s0]! - r[0], solved[s0 + 1]! - r[1], solved[s0 + 2]! - r[2], 0);
      }
      put4(data, row + HAIR_INFO_TEXEL * 4, chain.span, 1, 0, 0);
    });
    this.uniforms.ssHairData.value.needsUpdate = true;
    this.uniforms.ssHairRamp.value.set(m.ramp[0], m.ramp[1], 1, 0);
    this.uniforms.ssHairWobble.value.set(0, 0, 0, 0);
  }

  private writeWobble(m: HairStyleMotion, anchor: Vec3, lag: Vec3, frame: HairFrame, moves: readonly ActiveMove[], f: { up: Vec3; fwd: Vec3; side: Vec3 }): void {
    const wind = windAt(frame.wind, anchor, frame.t, 0);
    const physical = Math.min(1.5, this.amount);
    let w = add(lag, scale(add(add(scale(wind, 0.004), scale(windFlutter(wind, frame.t, 0), 0.004)), scale(frame.gust, 0.012)), m.wind * physical));
    const o = movesOffset(moves, 1, 0, 0);
    w = addScaled(addScaled(addScaled(w, f.fwd, o[0] * 0.02), f.up, o[1] * 0.02), f.side, o[2] * 0.02);
    const max = m.maxWobble * Math.max(1, this.amount);
    const l = length(w);
    if (l > max) w = scale(w, max / l);
    this.uniforms.ssHairWobble.value.set(w[0], w[1], w[2], 1);
    this.uniforms.ssHairRamp.value.set(m.ramp[0], m.ramp[1], 0, 0);
  }

  /** PERF6: true when every number this solve reads equals the last solved frame's (hairInputs.ts). */
  private sameInputs(frame: HairFrame, world: Float32Array): boolean {
    const head = this.opts.skeleton.bones[this.head]?.matrixWorld ?? this.opts.root.matrixWorld;
    addHairInputs(this.inputs, {
      style: this.rigSerial * 2 + (bodySupport.on ? 1 : 0), amount: this.amount, moves: this.moves, offsets: this.offsets, root: this.opts.root.matrixWorld, head,
    }, frame, world);
    if (this.inputs.unchanged()) return true;
    this.inputs.commit();
    return false;
  }

  private dynamics(): SpringDyn[] {
    const rig = this.rig;
    if (!rig) return [];
    const m = rig.motion;
    if (m.rig === 'wobble') return rig.points.length ? [{ freq: m.stiffness, damping: m.damping, gain: m.gain * this.amount, max: m.maxWobble * 2 }] : [];
    return rig.chains.flatMap((chain) => chain.nodes.map((_, k) => {
      const s = k / CHAIN_BONES;
      const arc = chain.nodes.slice(1, k + 1).reduce((sum, n, i) => sum + length(sub(n, chain.nodes[i]!)), 0);
      return {
        freq: m.stiffness * (1 + (m.tipRatio - 1) * s), damping: m.damping, gain: m.gain * this.amount * flex(s, m.length), max: 0.01 + 0.6 * arc,
      };
    }));
  }

  /** Skinned node positions of the current pose (3 floats each): in the root's space or world. */
  private points(out: Float32Array, rootSpace: boolean): void {
    const rig = this.rig;
    if (!rig) return;
    const { mesh } = rig;
    const { skeleton, root } = this.opts;
    if (rootSpace) ROOT_INV.copy(root.matrixWorld).invert();
    rig.points.forEach((pt, i) => {
      ACC.set(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
      let total = 0;
      pt.weights.forEach((w, j) => {
        const b = pt.bones[j] ?? 0;
        const bone = skeleton.bones[b];
        const inverse = skeleton.boneInverses[b];
        if (!bone || !inverse || w <= 0) return;
        M.multiplyMatrices(bone.matrixWorld, inverse);
        for (let e = 0; e < 16; e++) ACC.elements[e]! += M.elements[e]! * w;
        total += w;
      });
      if (total <= 0) {
        ACC.copy(root.matrixWorld);
      } else {
        M.multiplyMatrices(mesh.matrixWorld, mesh.bindMatrixInverse).multiply(ACC);
        ACC.copy(M);
      }
      P.copy(pt.rest).applyMatrix4(ACC);
      if (rootSpace) P.applyMatrix4(ROOT_INV);
      out[i * 3] = P.x;
      out[i * 3 + 1] = P.y;
      out[i * 3 + 2] = P.z;
    });
  }

  private off(): void {
    this.inputs.reset();
    this.uniforms.ssHairRamp.value.z = 0;
    this.uniforms.ssHairWobble.value.w = 0;
    this.uniforms.ssHairPuff.value.w = 0;
  }
}
