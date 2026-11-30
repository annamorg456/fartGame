// A character on the lean runtime (docs/EFFICIENCY_PLAN.md §4.1, §4.3): the baked parts (skin, eyes, cards, clothes:
// game-pack chars) on one skeleton, three's AnimationMixer playing the baked clips (game-pack anims: bone tracks,
// `__root` for the runtime root, `__group` for the world placement in scene clips), the expressions as morph weights
// with envelopes, idle blinks, the outfit's mask cells hidden on the skin, a blob shadow. No React.
import {
  AnimationMixer, type AnimationAction, type AnimationClip, CanvasTexture, Color, Group, LoopOnce, LoopRepeat, Mesh, MeshBasicMaterial,
  Matrix4, type Object3D, PlaneGeometry, Quaternion, Skeleton, SkinnedMesh, SRGBColorSpace, Vector3, type Bone, type ShaderMaterial, type Texture, type Vector4,
} from 'three';
import { loadGlb } from './assets.ts';
import { charMaterial, type CharKind, maskTexture } from './materials.ts';
import { BodyContact, type Capsule, fleshUniforms, markSoft } from './press.ts';

export interface CharacterParts {
  skin: string;
  eyes: string;
  cards: string;
  clothes: string;
  hiddenCells: readonly number[];
  scale: number;
  lift: number;
  /** The hair's colour (the hair cards are baked as plain grey strands: E3B, the girls' too). */
  hairTint?: string;
  /** The skin's saturation (the men's baked skin is warmer than the women's: materials.ts SKIN_SATURATION read tanned). */
  skinSat?: number;
  /** The clothes atlas holds the top in its right half (game-pack chars, the girls). */
  layered?: boolean;
  /** His underwear colour (the clothes baked white). */
  clothesTint?: string;
}

export interface FaceEnvelope {
  expr: string;
  start: number;
  length: number;
  weight: number;
}

let blobTexture: CanvasTexture | null = null;
function blob(): CanvasTexture {
  if (blobTexture) return blobTexture;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 2, 32, 32, 31);
  grad.addColorStop(0, 'rgba(0,0,0,0.55)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  blobTexture = new CanvasTexture(c);
  // The same colour space as the window views' maps: one program for every unlit map.
  blobTexture.colorSpace = SRGBColorSpace;
  return blobTexture;
}

/** How far a part's depth comes toward the lens (m): the clothes over the skin under them, the hair over the clothes. */
/** How much more the top comes toward the lens than the shorts under it (m). */
const LAYER = 0.012;
const PULL: Record<string, number> = { clothes: 0.006, cards: 0.02 };

const KINDS: Record<string, CharKind> = { skin: 'skin', cards: 'cards', clothes: 'cloth', eyes: 'cloth' };
const tmp = new Vector3();
const ball = new Vector3();
const cheek = new Vector3();

export type LimbId = 'leg_l' | 'leg_r' | 'arm_l' | 'arm_r';

/** Every character made (the soft contacts look at the ones in the scene: world.ts). */
export const CHARACTERS = new Set<LeanCharacter>();

export class LeanCharacter {
  /** The mixer root and the world placement (scene clips animate it). */
  readonly group = new Group();
  /** The runtime root: height scale, floor lift (clips animate it). */
  readonly root = new Group();
  readonly mixer: AnimationMixer;
  readonly meshes: SkinnedMesh[] = [];
  readonly shadow: Mesh;
  private skeleton: Skeleton | null = null;
  private action: AnimationAction | null = null;
  private clip: AnimationClip | null = null;
  /** The playing clip places the character itself (a `__group` track: seated activities, transitions, scene clips). */
  private clipPlaced = false;
  private readonly morphMeshes: SkinnedMesh[] = [];
  private readonly jolted: Array<{ bone: Bone; rest: Quaternion }> = [];
  private faces: FaceEnvelope[] = [];
  private faceClock = 0;
  private nextBlink = 2 + Math.random() * 3;
  private blinkT = -1;
  private head: Bone | null = null;
  private eyes: Bone[] = [];
  private hips: Bone | null = null;
  /** The skin's rearmost point of each side of the bottom (the skin mesh, its vertices): where farts come out between. */
  private butt: { mesh: SkinnedMesh; left: number; right: number } | null = null;
  private chest: Bone | null = null;
  /** Hand-set expression weights (0–1) on top of the envelopes. */
  readonly held: Record<string, number> = {};
  /** Soft contact (engine/press.ts): this body's pressed flesh, and its own outline and capsules. */
  readonly flesh = fleshUniforms();
  contact: BodyContact | null = null;
  /** E2B: the group's world matrix when the parts were bound (the bind space of the skeleton's inverses). */
  readonly bindFrame = new Matrix4();
  /** The floor under him (W1: the upper floor's height upstairs): where the blob shadow lies. */
  floorY = 0;

  private constructor(readonly name: string) {
    this.group.name = '__group';
    this.root.name = '__root';
    this.group.add(this.root);
    this.mixer = new AnimationMixer(this.group);
    const shadow = new Mesh(new PlaneGeometry(0.9, 0.9), new MeshBasicMaterial({ map: blob(), transparent: true, depthWrite: false }));
    shadow.rotation.x = -Math.PI / 2;
    shadow.renderOrder = 1;
    shadow.name = `${name}-shadow`;
    this.shadow = shadow;
  }

  /** Loads the parts and builds the character (skin's skeleton shared by every part). */
  static async load(name: string, parts: CharacterParts): Promise<LeanCharacter> {
    const c = new LeanCharacter(name);
    CHARACTERS.add(c);
    await c.setParts(parts);
    return c;
  }

  /** Swaps the parts (the creator: another face, body, cut or outfit). */
  async setParts(parts: CharacterParts): Promise<void> {
    const [skin, eyes, cards, clothes] = await Promise.all([parts.skin, parts.eyes, parts.cards, parts.clothes].map((p) => loadGlb(p)));
    for (const m of this.meshes) m.parent?.remove(m);
    this.meshes.length = 0;
    this.morphMeshes.length = 0;
    this.root.clear();
    this.root.scale.setScalar(parts.scale);
    this.root.position.y = parts.lift;
    const rig = skin!.scene.clone(true);
    this.root.add(rig);
    let skeleton: Skeleton | null = null;
    rig.traverse((o) => {
      if ((o as SkinnedMesh).isSkinnedMesh) skeleton = (o as SkinnedMesh).skeleton;
    });
    if (!skeleton) throw new Error(`${this.name}: the skin has no skeleton`);
    const sk: Skeleton = skeleton;
    // Clones share the skeleton object with the cached GLB: give this character its own (same bones, cloned graph).
    const bones = sk.bones.map((b) => rig.getObjectByName(b.name) as Bone);
    this.skeleton = new Skeleton(bones, sk.boneInverses.map((m) => m.clone()));
    const mask = maskTexture(parts.hiddenCells);
    const attach = (scene: Object3D, kind: string, tint?: string): void => {
      scene.traverse((o) => {
        const src = o as SkinnedMesh;
        if (!src.isSkinnedMesh) return;
        const mesh = new SkinnedMesh(src.geometry, charMaterial(KINDS[kind] ?? 'cloth', (src.material as { map?: never }).map ?? null, { mask, tint: tint ? new Color(tint) : undefined, pull: PULL[kind] ?? 0, layer: kind === 'clothes' && parts.layered ? LAYER : 0, skinSat: parts.skinSat, flesh: kind === 'skin' || kind === 'clothes' ? this.flesh : undefined }));
        mesh.name = kind;
        mesh.frustumCulled = false;
        if (src.morphTargetDictionary) {
          mesh.morphTargetDictionary = { ...src.morphTargetDictionary };
          mesh.morphTargetInfluences = new Array(Object.keys(src.morphTargetDictionary).length).fill(0);
          this.morphMeshes.push(mesh);
        }
        rig.add(mesh);
        mesh.position.copy(src.position);
        mesh.quaternion.copy(src.quaternion);
        mesh.scale.copy(src.scale);
        this.meshes.push(mesh);
      });
    };
    // The skin's own mesh is replaced too (one material set), then the other parts on the same skeleton.
    const own: SkinnedMesh[] = [];
    rig.traverse((o) => {
      if ((o as SkinnedMesh).isSkinnedMesh) own.push(o as SkinnedMesh);
    });
    for (const m of own) m.parent?.remove(m);
    const holder = new Group();
    for (const m of own) holder.add(m);
    attach(holder, 'skin');
    attach(eyes!.scene, 'eyes');
    attach(cards!.scene, 'cards', parts.hairTint);
    attach(clothes!.scene, 'clothes', parts.clothesTint);
    // Bound at the rest pose of the fresh clone (three's attached mode: inverse bone matrices from the bones' world
    // matrices now, wherever the character stands).
    this.group.updateMatrixWorld(true);
    for (const m of this.meshes) m.bind(this.skeleton);
    // E2B: where the character stood when bound (a worn prop maps bind-space points through it: positions/gasMask.ts).
    this.bindFrame.copy(this.group.matrixWorld);
    const of = (kind: string): SkinnedMesh[] => this.meshes.filter((m) => m.name === kind);
    for (const m of [...of('skin'), ...of('clothes')]) markSoft(m, this.skeleton);
    this.contact = new BodyContact(this.skeleton, of('skin'), of('cards'), of('eyes'), this.bindFrame, true);
    // The mixer's cached bindings point at the old bones.
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.group);
    this.action = null;
    this.head = bones.find((b) => b.name === 'head') ?? null;
    this.eyes = bones.filter((b) => /^eye/.test(b.name));
    this.chest = bones.find((b) => b.name === 'spine_03') ?? null;
    this.hips = bones.find((b) => b.name === 'pelvis') ?? bones[0] ?? null;
    this.butt = this.findButt();
    const clip = this.clip;
    this.clip = null;
    if (clip) this.play(clip, { fade: 0 });
  }

  /** Plays a clip (crossfading `fade` seconds from the current one). */
  play(clip: AnimationClip, o: { fade?: number; loop?: boolean; speed?: number; time?: number } = {}): AnimationAction {
    this.unjolt();
    if (this.clip === clip && this.action && o.time === undefined) {
      this.action.timeScale = o.speed ?? 1;
      return this.action;
    }
    this.unbend();
    // Free roam and the cut scenes place her themselves.
    this.shift.set(0, 0, 0);
    this.shifted.set(0, 0, 0);
    const next = this.mixer.clipAction(clip);
    next.reset();
    next.setLoop(o.loop === false ? LoopOnce : LoopRepeat, Infinity);
    next.clampWhenFinished = o.loop === false;
    next.timeScale = o.speed ?? 1;
    if (o.time !== undefined) next.time = o.time;
    next.play();
    const fade = o.fade ?? 0.25;
    if (this.action && this.action !== next && fade > 0) next.crossFadeFrom(this.action, fade, false);
    else if (this.action && this.action !== next) this.action.stop();
    this.action = next;
    this.clip = clip;
    this.clipPlaced = placesItself(clip);
    return next;
  }

  /** Where a scene's clip is moved to meet the other (world metres; engine/contactFit.ts), and what is applied of it. */
  readonly shift = new Vector3();
  /** Moved, the feet (and the hands) stay where the clip has them: the legs and arms bend. */
  readonly plant = { feet: true, hands: false };
  private readonly bent: Array<{ bone: Bone; rest: Quaternion }> = [];
  private readonly shifted = new Vector3();

  /** The clip at a given time (scene player: the scene's clock drives every character). */
  poseAt(clip: AnimationClip, time: number): void {
    this.unjolt();
    this.unbend();
    // Off before the mixer (it writes a track only when its value changed), on again after it.
    this.group.position.sub(this.shifted);
    this.poseClip(clip, time);
    this.shifted.copy(this.shift);
    this.group.position.add(this.shifted);
    if (this.shifted.lengthSq() > 1e-6) this.plantLimbs(this.shifted);
  }

  /** The limbs bent back to where the clip had their ends before the body was moved (two bones; the foot keeps its turn). */
  private plantLimbs(shift: Vector3): void {
    if (!this.skeleton) return;
    this.group.updateMatrixWorld(true);
    for (const s of ['l', 'r'] as const) {
      for (const limb of [this.plant.feet ? `leg_${s}` as const : null, this.plant.hands ? `arm_${s}` as const : null]) {
        const end = limb && this.limbEnd(limb);
        if (limb && end) this.bendLimb(limb, end.sub(shift));
      }
    }
  }

  private limbBones(limb: LimbId): [Bone, Bone, Bone] | null {
    const s = limb.slice(-1);
    const names = limb.startsWith('leg') ? [`thigh_${s}`, `calf_${s}`, `foot_${s}`] : [`upperarm_${s}`, `lowerarm_${s}`, `hand_${s}`];
    const found = names.map((n) => this.skeleton?.bones.find((b) => b.name === n));
    return found.every(Boolean) ? (found as [Bone, Bone, Bone]) : null;
  }

  /** Where a limb's end (the ankle, the wrist) is in the world. */
  limbEnd(limb: LimbId): Vector3 | null {
    return this.limbBones(limb)?.[2].getWorldPosition(new Vector3()) ?? null;
  }

  /** A capsule of one limb now (engine/press.ts; after contact.update()). */
  limbCapsule(limb: LimbId, part: Capsule['part']): Capsule | null {
    return this.contact?.capsules.find((c) => c.part === part && c.side === limb.slice(-1)) ?? null;
  }

  /** A limb bent so that its end is at `goal` (two bones; the foot or hand keeps its turn). Its capsules follow. */
  bendLimb(limb: LimbId, goal: Vector3): void {
    const bones = this.limbBones(limb);
    if (!bones) return;
    this.bendTo(...bones, goal);
    this.contact?.update();
  }

  /** The limb's root (the hip joint, the shoulder) in the world. */
  limbRoot(limb: LimbId): Vector3 | null {
    return this.limbBones(limb)?.[0].getWorldPosition(new Vector3()) ?? null;
  }

  /** A whole limb turned about its root. */
  turnLimb(limb: LimbId, q: Quaternion): void {
    const bones = this.limbBones(limb);
    if (!bones) return;
    this.setWorldTurn(bones[0], q.clone().multiply(bones[0].getWorldQuaternion(new Quaternion())));
    this.contact?.update();
  }

  /** An arm turned about the shoulder so that its elbow moves by `push`. */
  swingArm(limb: LimbId, push: Vector3): void {
    const bones = this.limbBones(limb);
    if (!bones) return;
    const [a, b] = bones;
    const H = a.getWorldPosition(new Vector3());
    const K = b.getWorldPosition(new Vector3()).sub(H);
    const q = new Quaternion().setFromUnitVectors(K.clone().normalize(), K.clone().add(push).normalize());
    this.setWorldTurn(a, q.multiply(a.getWorldQuaternion(new Quaternion())));
    this.contact?.update();
  }

  private bendTo(a: Bone, b: Bone, c: Bone, goal: Vector3): void {
    const H = a.getWorldPosition(new Vector3());
    const K = b.getWorldPosition(new Vector3());
    const A = c.getWorldPosition(new Vector3());
    const turn = c.getWorldQuaternion(new Quaternion());
    const l1 = K.distanceTo(H);
    const l2 = A.distanceTo(K);
    const dir = goal.clone().sub(H);
    const d = Math.max(Math.abs(l1 - l2) + 1e-3, Math.min(l1 + l2 - 1e-3, dir.length()));
    dir.normalize();
    const out = K.clone().sub(H);
    out.addScaledVector(dir, -out.dot(dir));
    if (out.lengthSq() < 1e-8) return;
    out.normalize();
    const cos = Math.max(-1, Math.min(1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d)));
    const knee = H.clone().addScaledVector(dir, l1 * cos).addScaledVector(out, l1 * Math.sqrt(1 - cos * cos));
    const swing = (bone: Bone, from: Vector3, to: Vector3): void => {
      this.setWorldTurn(bone, new Quaternion().setFromUnitVectors(from.normalize(), to.normalize()).multiply(bone.getWorldQuaternion(new Quaternion())));
    };
    swing(a, K.clone().sub(H), knee.clone().sub(H));
    const A2 = c.getWorldPosition(new Vector3());
    const K2 = b.getWorldPosition(new Vector3());
    swing(b, A2.sub(K2), H.clone().addScaledVector(dir, d).sub(K2));
    this.setWorldTurn(c, turn);
  }

  private setWorldTurn(bone: Bone, world: Quaternion): void {
    this.bent.push({ bone, rest: bone.quaternion.clone() });
    bone.quaternion.copy(bone.parent!.getWorldQuaternion(new Quaternion()).invert().multiply(world));
    bone.updateMatrixWorld(true);
  }

  private unbend(): void {
    for (let i = this.bent.length - 1; i >= 0; i--) this.bent[i]!.bone.quaternion.copy(this.bent[i]!.rest);
    this.bent.length = 0;
  }

  private poseClip(clip: AnimationClip, time: number): void {
    if (this.clip !== clip || !this.action) {
      this.mixer.stopAllAction();
      this.action = this.mixer.clipAction(clip);
      this.action.setLoop(LoopOnce, 1);
      this.action.clampWhenFinished = true;
      this.action.play();
      this.clip = clip;
      this.clipPlaced = placesItself(clip);
    }
    this.action.time = Math.min(time, clip.duration);
    this.action.paused = false;
    this.mixer.update(0);
  }

  get playing(): AnimationClip | null {
    return this.clip;
  }

  /** The playing clip places the character in the world itself (its `__group` track); otherwise the game does. */
  get placed(): boolean {
    return this.clipPlaced;
  }

  /** A clip played once (`loop: false`) has reached its end (it holds its last frame). */
  get finished(): boolean {
    const a = this.action;
    return !!a && !!this.clip && a.loop === LoopOnce && a.time >= this.clip.duration - 1e-3;
  }

  /** Every texture this character draws with (uploaded ahead of time when she comes in: no hitch on screen). */
  textures(): Texture[] {
    const out: Texture[] = [];
    for (const m of this.materials) for (const u of Object.values(m.uniforms)) if ((u.value as Texture | null)?.isTexture) out.push(u.value as Texture);
    return out;
  }

  /** Face envelopes from now on (seconds from now). */
  addFaces(faces: readonly FaceEnvelope[]): void {
    for (const f of faces) this.faces.push({ ...f, start: this.faceClock + f.start });
  }

  clearFaces(): void {
    this.faces = [];
  }

  /** One frame: the mixer (free-running clips), expressions and blinks, the shadow under the hips. */
  update(dt: number, mixer = true): void {
    if (mixer) {
      this.unbend();
      // (A walk-in's sit-down: the fit comes in while the mixer still places her.)
      this.group.position.sub(this.shifted);
      this.mixer.update(dt);
      this.shifted.copy(this.shift);
      this.group.position.add(this.shifted);
    }
    this.faceClock += dt;
    const w: Record<string, number> = { ...this.held };
    const now = this.faceClock;
    this.faces = this.faces.filter((f) => now < f.start + f.length + 0.5);
    for (const f of this.faces) {
      if (now < f.start) continue;
      const k = Math.min(1, (now - f.start) / 0.2, (f.start + f.length + 0.4 - now) / 0.4);
      const name = EXPR_OF[f.expr] ?? f.expr;
      w[name] = Math.max(w[name] ?? 0, Math.max(0, k) * f.weight);
    }
    // Idle blinks (eyes closed for 0.15 s every 2 to 6 s).
    this.nextBlink -= dt;
    if (this.nextBlink <= 0) {
      this.blinkT = 0;
      this.nextBlink = 2 + Math.random() * 4;
    }
    if (this.blinkT >= 0) {
      this.blinkT += dt;
      const b = this.blinkT < 0.07 ? this.blinkT / 0.07 : Math.max(0, 1 - (this.blinkT - 0.07) / 0.1);
      w.eyesClosed = Math.max(w.eyesClosed ?? 0, b);
      if (this.blinkT > 0.2) this.blinkT = -1;
    }
    for (const m of this.morphMeshes) {
      const dict = m.morphTargetDictionary!;
      const inf = m.morphTargetInfluences!;
      for (const [name, i] of Object.entries(dict)) inf[i] = Math.min(1, w[name] ?? 0);
    }
    if (this.hips) {
      this.hips.getWorldPosition(tmp);
      this.shadow.position.set(tmp.x, this.floorY + 0.012, tmp.z);
    }
  }

  /** His eyes in the world (POV), or null. */
  /** The body as the clouds see it (clouds.ts): 0 the head, 1 the chest, 2 the hips. */
  cloudBall(i: number, out: Vector4): boolean {
    if (i === 0) {
      if (!this.eyePosition(ball) || !this.head) return false;
      // The middle of the skull: between its bone and the eyes.
      ball.lerp(this.head.getWorldPosition(tmp), 0.45);
      out.set(ball.x, ball.y + 0.02, ball.z, 0.15);
      return true;
    }
    const bone = i === 1 ? this.chest : this.hips;
    if (!bone) return false;
    bone.getWorldPosition(ball);
    out.set(ball.x, ball.y, ball.z, 0.17);
    return true;
  }

  eyePosition(out: Vector3): Vector3 | null {
    if (this.eyes.length >= 2) {
      this.eyes[0]!.getWorldPosition(out);
      this.eyes[1]!.getWorldPosition(tmp);
      return out.add(tmp).multiplyScalar(0.5);
    }
    if (!this.head) return null;
    this.head.getWorldPosition(out);
    out.y += 0.08;
    return out;
  }

  /** The bones a cough moved, back where the clip had them (the mixer writes a bone only when its track's value changes). */
  private unjolt(): void {
    for (const j of this.jolted) j.bone.quaternion.copy(j.rest);
    this.jolted.length = 0;
  }

  /** A cough over the pose just set (`k` 0 to 1): his head and neck nod a few degrees about the line through his eyes. */
  jolt(k: number): void {
    this.unjolt();
    if (k <= 0 || !this.head || this.eyes.length < 2) return;
    const l = this.eyes.find((b) => b.name.endsWith('_l')) ?? this.eyes[0]!;
    const r = this.eyes.find((b) => b !== l)!;
    this.group.updateMatrixWorld(true);
    const axis = l.getWorldPosition(new Vector3()).sub(r.getWorldPosition(tmp)).normalize();
    for (const [bone, deg] of [[this.head.parent, 2], [this.head, 3.5]] as const) {
      if (!bone?.parent) continue;
      const parent = bone.parent.getWorldQuaternion(new Quaternion());
      this.jolted.push({ bone: bone as Bone, rest: bone.quaternion.clone() });
      const turn = new Quaternion().setFromAxisAngle(axis, (deg * k * Math.PI) / 180);
      bone.quaternion.premultiply(parent.clone().invert().multiply(turn).multiply(parent));
      bone.updateMatrixWorld(true);
    }
  }

  /** E2B: a bone by name and its inverse bind matrix (a worn prop follows it), or null. */
  boneOf(name: string): { bone: Bone; inverse: Matrix4 } | null {
    const sk = this.skeleton;
    const i = sk ? sk.bones.findIndex((b) => b.name === name) : -1;
    return sk && i >= 0 ? { bone: sk.bones[i]!, inverse: sk.boneInverses[i]! } : null;
  }

  /** The hips in the world (clouds, sniff targets). */
  hipsPosition(out: Vector3): Vector3 {
    if (this.hips) this.hips.getWorldPosition(out);
    else out.copy(this.group.position);
    return out;
  }

  /** The rearmost skin point each side of the pelvis, in its own frame at the bind pose (x to her left, y up, z ahead). */
  private findButt(): { mesh: SkinnedMesh; left: number; right: number } | null {
    const mesh = this.meshes[0];
    const i = this.hips ? this.skeleton!.bones.indexOf(this.hips) : -1;
    if (!mesh || i < 0) return null;
    const pos = mesh.geometry.attributes.position!;
    const into = new Matrix4().multiplyMatrices(this.skeleton!.boneInverses[i]!, mesh.bindMatrix);
    const best = [0, 0];
    const at = [-1, -1];
    for (let v = 0; v < pos.count; v++) {
      tmp.fromBufferAttribute(pos, v).applyMatrix4(into);
      const x = Math.abs(tmp.x);
      if (x < 0.03 || x > 0.11 || tmp.y > 0.04 || tmp.y < -0.14) continue;
      const s = tmp.x > 0 ? 0 : 1;
      if (tmp.z < best[s]!) {
        best[s] = tmp.z;
        at[s] = v;
      }
    }
    return at[0]! < 0 || at[1]! < 0 ? null : { mesh, left: at[0]!, right: at[1]! };
  }

  /**
   * Where her farts come out and which way (the user, 2026-11-30: the cloud "starts too far back"): between the two sides
   * of her bottom, on the skin as it is posed now (standing, squatting, lying on her stomach), and her left-right axis for
   * what is pressed out at the sides.
   */
  buttPosition(at: Vector3, dir = new Vector3(), side = new Vector3()): Vector3 {
    this.hipsPosition(at);
    if (!this.butt) {
      dir.set(0, 0, -1).applyQuaternion(this.group.quaternion);
      side.set(1, 0, 0).applyQuaternion(this.group.quaternion);
      return at;
    }
    const { mesh, left, right } = this.butt;
    mesh.getVertexPosition(left, cheek).applyMatrix4(mesh.matrixWorld);
    mesh.getVertexPosition(right, side).applyMatrix4(mesh.matrixWorld);
    dir.copy(at).negate();
    at.addVectors(cheek, side).multiplyScalar(0.5);
    dir.add(at).normalize();
    side.subVectors(cheek, side).normalize();
    return at;
  }

  get materials(): ShaderMaterial[] {
    return this.meshes.map((m) => m.material as ShaderMaterial);
  }

  setVisible(on: boolean): void {
    this.group.visible = on;
    this.shadow.visible = on;
  }
}

/** Whether a clip places the character itself (a `__group` track). */
const placesItself = (clip: AnimationClip): boolean => clip.tracks.some((t) => t.name.startsWith('__group.'));

/** The studio's face presets (timeline blocks) as the baked expression targets. */
const EXPR_OF: Record<string, string> = {
  expr_smirk: 'smirk', expr_smile: 'smile', expr_disgusted: 'disgust', expr_sniff: 'sniff', expr_stink_shut: 'stink',
  expr_strain: 'strain', expr_surprised: 'surprise', expr_eyes_closed: 'eyesClosed', expr_relief: 'relief', expr_laugh: 'smile',
  expr_hold_laugh: 'smirk', expr_angry: 'disgust', expr_scared: 'surprise', expr_sad: 'relief', expr_hold_breath: 'strain',
  expr_embarrassed: 'smile',
};
