// The scene player (docs/EFFICIENCY_PLAN.md §4.3): plays a baked part of a beat library (game-pack anims: a cut scene,
// a session's setup or beat) on its own clock: both characters posed from their clips (the world placement in the
// clip), the lens on air from the camera clip (or his eyes from the POV clip), and the part's timed events fired once
// as the clock passes them: faces (expression envelopes), voices (his sniff first, then the answer), farts (the cloud at
// her hips and a deep recording; a cut scene's opening cloud is silent: the fart was heard in free roam). No React.
import { type AnimationClip, AnimationMixer, LoopOnce, Object3D, Vector3 } from 'three';
import { coughNod, type ReactionPlan, reactionPlan, REPLACED } from '../core/reaction.ts';
import type { Answer } from '../core/session.ts';
import type { ClipMeta } from './assets.ts';
import { playFart, playVoice } from './audio.ts';
import type { LeanCharacter } from './character.ts';
import { CLOUD_FRAME, type FartFrom, type FillBox } from './clouds.ts';
import type { ContactShift } from './contactFit.ts';
import { turnTo } from './lensFit.ts';
import { catchLimbs, ground } from './limbNet.ts';
import type { LeanWorld } from './world.ts';

export interface ScenePart {
  name: string;
  him: AnimationClip;
  her: AnimationClip;
  camera: AnimationClip;
  pov: AnimationClip | null;
  meta: ClipMeta;
  /** E2B: more people in the part by their set's key (the board game's `luca` and `girl2`), posed from these clips. */
  extras?: Record<string, AnimationClip>;
}

interface Lens {
  rig: Object3D;
  mixer: AnimationMixer;
  clip: AnimationClip | null;
}

function lens(name: string): Lens {
  const rig = new Object3D();
  rig.name = name;
  return { rig, mixer: new AnimationMixer(rig), clip: null };
}

function poseLens(l: Lens, clip: AnimationClip, t: number): void {
  if (l.clip !== clip) {
    l.mixer.stopAllAction();
    const a = l.mixer.clipAction(clip);
    a.setLoop(LoopOnce, 1);
    a.clampWhenFinished = true;
    a.play();
    l.clip = clip;
  }
  const a = l.mixer.clipAction(clip);
  a.time = Math.min(t, clip.duration);
  l.mixer.update(0);
}

const hips = new Vector3();
const back = new Vector3();
const eyes = new Vector3();
/** How far his eyes go for a degree of his trunk (m), and the most it leans back at once (degrees). */
const METRES_A_DEGREE = 0.0085;
const HOLD_MOST = 18;

export class ScenePlayer {
  part: ScenePart | null = null;
  t = 0;
  speed = 1;
  paused = false;
  /** His eyes instead of the film cameras (V; never with Bare). */
  pov = false;
  /** E3A: she is moved by someone else (a walk-in on her own clips); the part poses only him and the lens. */
  herFree = false;
  /** E3A: a fixed lens instead of the part's camera (not over his eyes). */
  lens: { eye: Vector3; target: Vector3; fov: number } | null = null;
  /** The safety net under the poses (the checker turns it off to see them bare). */
  net = true;
  /** He kneels on the floor in this (put on it by his knees). */
  kneels: () => boolean = () => false;
  /** Farts in this part make no sound (the cut scene's opening cloud). */
  silentFarts = false;
  /** The beat's fart kind (the cloud's tint and the recording's length). */
  kind = 'puff';
  /** A position's own fart cloud (W4: the dutch oven's duvet puffs and leaks at its hems), else the cloud at her hips. */
  fartCloud: ((kind: string, size: number) => void) | null = null;
  run = 1;
  /** His answer in this beat (a cough, or a gag and its cough, over the baked reaction: core/reaction.ts), or null. */
  answer: Answer | null = null;
  private plan: ReactionPlan | null = null;
  private victim = 'him';
  private spoken = new Set<number>();
  /** How her body (or his) is moved so that they meet (engine/contactFit.ts), by her name. */
  fit: ((girl: string) => ContactShift | null) | null = null;
  /** When in the part the fit is whole (a cut he walks into and out of again): from, to (s); it comes and goes over a second. */
  fitWhen: readonly [number, number] | null = null;
  private fired = new Set<number>();
  /** Several girls at once (engine/together.ts): each one's fart kind by her key, and who has none to give. */
  private kinds: Readonly<Record<string, string>> = {};
  private mute: ReadonlySet<string> = new Set();
  /** E2B: the extra people of the parts by key (the board game's Luca and second girl), posed and their events fired. */
  readonly cast = new Map<string, LeanCharacter>();
  private readonly cam = lens('__camera');
  private readonly eyes = lens('__pov');

  constructor(private readonly w: LeanWorld, private readonly him: LeanCharacter, private her: LeanCharacter) {}

  /** The girl in the part now. */
  get herNow(): LeanCharacter {
    return this.her;
  }

  /** E2A: another girl takes the part (two girls taking turns: she plays the same baked part from here). */
  setHer(c: LeanCharacter): void {
    this.her = c;
  }

  play(part: ScenePart, o: { from?: number; silentFarts?: boolean; kind?: string; run?: number; answer?: Answer | null; victim?: string; kinds?: Record<string, string>; mute?: ReadonlySet<string> } = {}): void {
    // W1: every staged scene is on the ground floor (he may have been upstairs when it started).
    this.w.house?.setLevel(0);
    this.part = part;
    this.t = o.from ?? 0;
    this.fired = new Set();
    this.silentFarts = o.silentFarts ?? false;
    this.kind = o.kind ?? (part.meta.kind as string | undefined) ?? 'puff';
    this.run = o.run ?? 1;
    this.kinds = o.kinds ?? {};
    this.mute = o.mute ?? new Set();
    this.paused = false;
    this.answer = o.answer ?? null;
    this.victim = o.victim ?? 'him';
    // His coughs come after his first sniff (he always sniffs first).
    const sniffs = (part.meta.events ?? []).filter((e) => e.kind === 'voice' && e.who === this.victim && e.sound === 'lib.sniff').map((e) => e.t);
    this.plan = this.answer ? reactionPlan(this.answer, sniffs.length ? Math.min(...sniffs) : Number(part.meta.reachAt ?? 2.9)) : null;
    this.spoken = new Set(this.plan?.voices.flatMap((v, i) => (v.t < this.t ? [i] : [])) ?? []);
    // Events before the start are skipped (a replay from the middle).
    (part.meta.events ?? []).forEach((e, i) => {
      if (e.t < this.t - 1e-3) this.fired.add(i);
    });
    this.apply();
  }

  get duration(): number {
    return this.part ? this.part.meta.duration : 0;
  }

  get done(): boolean {
    return !!this.part && this.t >= this.part.meta.duration - 1e-3;
  }

  update(dt: number): void {
    if (!this.part) return;
    if (!this.paused) this.t = Math.min(this.part.meta.duration, this.t + dt * this.speed);
    this.events();
    this.apply();
    // Faces and blinks run on their own clock (frozen with the frame).
    this.him.update(this.paused ? 0 : dt, false);
    this.her.update(this.paused ? 0 : dt, this.herFree);
    for (const c of this.cast.values()) c.update(this.paused ? 0 : dt, false);
  }

  private apply(): void {
    const p = this.part!;
    this.w.rider = this.her;
    this.w.others = [...this.cast.values()];
    this.fitHim();
    this.him.poseAt(p.him, this.t);
    if (!this.herFree) {
      this.fitHer(1);
      this.her.poseAt(p.her, this.t);
    }
    for (const [key, clip] of Object.entries(p.extras ?? {})) {
      const c = this.cast.get(key);
      if (!c) continue;
      if (this.fit && key.startsWith('girl')) this.fitTo(c, 1);
      c.poseAt(clip, this.t);
    }
    if (this.net && this.kneels()) ground(this.him, 0);
    this.holdBack();
    // The limbs put right where the pose has them in the floor or in the other (engine/limbNet.ts).
    if (this.net) catchLimbs(this.him, this.herFree ? [] : [this.her, ...[...this.cast].filter(([k]) => k.startsWith('girl')).map(([, c]) => c)], 0, !this.fit?.(this.her.name));
    if (this.plan) (this.cast.get(this.victim) ?? this.him).jolt(coughNod(this.t, this.plan.coughs));
    const usePov = this.pov && p.pov;
    CLOUD_FRAME.pov.value = usePov ? 1 : 0;
    const l = usePov ? this.eyes : this.cam;
    poseLens(l, usePov ? p.pov! : p.camera, this.t);
    const cam = this.w.camera;
    const fixed = usePov ? null : this.lens;
    cam.position.copy(fixed ? fixed.eye : l.rig.position);
    if (fixed) cam.lookAt(fixed.target);
    else cam.quaternion.copy(l.rig.quaternion);
    const fov = fixed ? fixed.fov : Math.max(10, Math.min(100, l.rig.scale.x * 50));
    // The lenses were baked with the bodies where the clips have them (engine/lensFit.ts).
    if (usePov && !this.herFree) cam.position.add(this.her.shift);
    else if (!fixed && this.him.tracked && this.him.eyePosition(eyes)) turnTo(cam.quaternion, cam.position, fov, this.him.eyesWere, eyes);
    if (Math.abs(cam.fov - fov) > 0.01 || cam.near !== 0.03) {
      cam.fov = fov;
      cam.near = 0.03;
      cam.updateProjectionMatrix();
    }
    cam.updateMatrixWorld();
    // The light: the room of the stage (her hips).
    this.her.hipsPosition(hips);
    this.w.focus.copy(hips);
    // W1: only the rooms the lens sees through the openings (from its room and from the stage's).
    this.w.house?.cullScene(cam, hips);
    // His body hides behind his own eyes (not in his view over his head: the all fours' `povBody`, his hair in the frame).
    this.him.setVisible(!usePov || p.meta.povBody === true);
  }

  /** Her fit to the position (E3B), `k` of it (a walk-in's sit-down brings it in with the blend). */
  fitHer(k: number): void {
    this.fitTo(this.her, k);
  }

  private fitTo(c: LeanCharacter, k: number): void {
    const fit = this.fit?.(c.name) ?? null;
    if (fit?.who === 'her') this.inHerFrame(fit, c, k);
    else back.set(0, 0, 0);
    c.plant.hands = !!fit?.hands;
    c.shift.copy(back);
  }

  /** A shift of her frame (to her left, up, ahead of her) into `back`, in the world. */
  private inHerFrame(f: ContactShift, her: LeanCharacter, k: number): void {
    const ahead = new Vector3(0, 0, 1).applyQuaternion(her.group.quaternion).setY(0).normalize();
    back.set(ahead.z, 0, -ahead.x).multiplyScalar(f.side * k).addScaledVector(ahead, f.ahead * k);
    back.y += f.up * k;
  }

  /** His sniff pushes his face no deeper into her than it is buried: his trunk leans less (his knees stay). */
  private holdBack(): void {
    const limit = this.herFree ? null : this.fit?.(this.her.name)?.eyes ?? null;
    if (limit === null) return;
    const ahead = new Vector3(0, 0, 1).applyQuaternion(this.her.group.quaternion).setY(0).normalize();
    this.her.group.updateMatrixWorld(true);
    this.her.hipsPosition(hips);
    for (let i = 0; i < 3; i++) {
      this.him.group.updateMatrixWorld(true);
      if (!this.him.eyePosition(eyes)) return;
      const over = eyes.sub(hips).dot(ahead) - limit;
      if (over < 0.004) return;
      this.him.leanBy(-Math.min(HOLD_MOST, over / METRES_A_DEGREE));
    }
  }

  /** He is moved instead where a chair or her feet hold her. */
  private fitHim(): void {
    const fit = this.herFree ? null : this.fit?.(this.her.name) ?? null;
    const when = this.fitWhen;
    const ramp = (x: number): number => x * x * (3 - 2 * x);
    const k = when ? Math.min(ramp(Math.max(0, Math.min(1, this.t - when[0] + 1))), ramp(Math.max(0, Math.min(1, when[1] + 1 - this.t)))) : 1;
    this.him.lean = fit?.who === 'him' ? fit.lean * k : 0;
    if (fit?.who === 'him') this.inHerFrame(fit, this.her, k);
    else back.set(0, 0, 0);
    this.him.plant.feet = false;
    this.him.tracked = fit?.who === 'him' || this.kneels();
    this.him.shift.copy(back);
  }

  /** A run's follow-up: a quick short fart  seconds from now (its cloud at her hips, a short recording). */
  extraFart(delay: number, who?: string): void {
    void playFart(false, 1, delay);
    // W5: in a box (the part's farts fill one), the follow-up fills it too.
    const into = (this.part?.meta.events ?? []).find((e) => e.kind === 'fart' && e.into)?.into as FillBox | undefined;
    window.setTimeout(() => {
      if (this.fartCloud) {
        this.fartCloud('puff', 0.7);
        return;
      }
      // E2B: `who`, one of the extras (the board game's second girl), else her.
      const girl = (who ? this.cast.get(who) : undefined) ?? this.her;
      girl.hipsPosition(hips);
      if (into) {
        this.w.clouds.fill(hips, into, 'puff', 0.7);
        return;
      }
      this.w.clouds.fart(this.fartFrom(girl), 'puff', 0.7);
    }, delay * 1000);
  }

  /** Where a girl's fart comes out, the face of the man it is for (his, or the one beside him's), his own lens. */
  private fartFrom(girl: LeanCharacter): FartFrom {
    const f: FartFrom = { at: new Vector3(), dir: new Vector3(), side: new Vector3() };
    girl.buttPosition(f.at, f.dir, f.side);
    for (const man of [this.him, this.cast.get('luca')]) {
      const eyes = man?.eyePosition(new Vector3());
      if (eyes && (!f.face || eyes.distanceTo(f.at) < f.face.distanceTo(f.at))) {
        f.face = eyes;
        f.lens = man === this.him && this.pov && this.part?.pov ? this.w.camera : null;
      }
    }
    return f;
  }

  private events(): void {
    const events = this.part!.meta.events ?? [];
    this.plan?.voices.forEach((v, i) => {
      if (this.spoken.has(i) || v.t > this.t) return;
      this.spoken.add(i);
      playVoice(v.sound);
    });
    events.forEach((e, i) => {
      if (this.fired.has(i) || e.t > this.t) return;
      this.fired.add(i);
      // A girl of the part who is not in this session (two at once out of three).
      if (String(e.who ?? '').startsWith('girl') && !this.cast.has(String(e.who))) return;
      const who = e.who === 'him' ? this.him : (this.cast.get(String(e.who ?? '')) ?? this.her);
      if (e.kind === 'face') who.addFaces([{ expr: String(e.expr), start: 0, length: Number(e.length ?? 1), weight: Number(e.weight ?? 0.8) }]);
      else if (e.kind === 'voice' && e.sound) {
        if (!this.plan || e.who !== this.victim || !REPLACED.has(String(e.sound))) playVoice(String(e.sound));
      }
      else if (e.kind === 'fart') {
        // The girl who farts (E2B: the board game's second girl is one of the extras); one with no gas left does not.
        const key = e.who === 'sophie' ? 'her' : String(e.who ?? 'her');
        if (this.mute.has(key)) return;
        who.hipsPosition(hips);
        const kind = this.silentFarts ? 'silent' : (this.kinds[key] ?? this.kind);
        const big = kind === 'deadly' || kind === 'long';
        if (this.fartCloud) this.fartCloud(kind, Number(e.size ?? 1) * (big ? 1.4 : 1));
        // W5: a fart into a box (the glass box, the closet) fills it.
        else if (e.into) this.w.clouds.fill(hips, e.into as FillBox, kind, Number(e.size ?? 1) * (big ? 1.3 : 1));
        else {
          this.w.clouds.fart(this.fartFrom(who), kind, Number(e.size ?? 1) * (big ? 1.4 : 1));
          // Her hips smell on (clouds.ts): the line of stink he sniffs at.
          this.w.clouds.stink(`scene-${who.name}`, (at, dir) => {
            if (!who.group.visible) return false;
            who.buttPosition(at, dir);
            return true;
          }, kind, 12);
        }
        if (!this.silentFarts) void playFart(big, this.run);
      }
    });
  }
}
