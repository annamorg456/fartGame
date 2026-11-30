// The intro cut scene of the positions whose set has none baked (E3A; the user, docs/work/W6-session-place-and-bare.md §3:
// "there has to be the cutscene ... then, before her sitting, the camera switches to pov, and she sits, wait two
// seconds"): the couch, dinner, the real sit, the fart box, the seat box, the gas mask, the hip sniff. He is in place (the
// set's setup loop, as it will play); she stands a step or two off on her own roam clips (any girl's), her head and
// shoulders while she says her line; she walks up, the lens behind her; before she sits the camera is on his eyes and she
// turns and sits down into the setup's own pose (a blend from where she stands: it ends exactly where the session
// starts); two seconds on that view. In the closet and on all fours on the floor there is no room to walk in: her line,
// a dip to black, and she is there, on his eyes for two seconds. Nothing is baked: it follows the set as it is. Every
// lens is at her face or behind her (the Bare camera rule). No React.
import { Quaternion, Vector3 } from 'three';
import type { FartGirlId, PositionId } from '../../core/contracts.ts';
import { GIRL_LOOKS } from '../../data/girlLooks.ts';
import { input } from '../../world/input.ts';
import { turnDelta } from '../../world/player.ts';
import { game } from '../../world/store.ts';
import { lineFor } from '../../world/talk.ts';
import { say } from '../bareQuestion.ts';
import { roamSetOf } from '../cast.ts';
import type { LeanCharacter } from '../character.ts';
import { type ClipSet, clipOf, clipSet } from '../clips.ts';
import { fadeTo } from '../fade.ts';
import type { ScenePart, ScenePlayer } from '../scenePlayer.ts';
import type { LeanWorld } from '../world.ts';
import { planWalk, standSpot, type WalkPlan } from './walkInPlan.ts';

interface IntroLine {
  key: string;
  fallback: string;
  /** No room to walk in: her line, then a dip to black. */
  dip?: true;
}

const INTROS: Partial<Record<PositionId, IntroLine>> = {
  couch_sit: { key: 'couch_in', fallback: 'Comfy? Good. You\'re my cushion now.' },
  behind_chair: { key: 'dinner_in', fallback: 'Stay right there behind me. Dinner time.' },
  real_sit: { key: 'real_in', fallback: 'Full weight this time. Ready?' },
  fart_box: { key: 'box_start', fallback: 'Head in. I\'ll sit on the lid.' },
  seat_box: { key: 'seat_in', fallback: 'Game on. You\'re the seat.' },
  gas_mask: { key: 'mask_in', fallback: 'Mask on? Breathe deep.' },
  hip_sniff: { key: 'hip_in', fallback: 'On your knees. Closer.' },
  all_fours: { key: 'hide_found', fallback: 'Found you. Don\'t move.', dip: true },
};

/** Seconds: her line, the sit-down's blend, the view after it; the turn's speed (rad/s) and the walk's share of her pace. */
/** The nearest the lens behind her may stand (m). */
const LENS_ROOM = 0.95;
const LINE = 2.5;
const SIT = 1.25;
const HOLD = 2.0;
const TURN = 4;
const PACE = 0.85;
/** Past this she sits whatever happens (a blocked walk never holds the session). */
const LONGEST = 14;

type Stage = 'line' | 'walk' | 'turn' | 'sit' | 'dip';

const v = new Vector3();

export class WalkIn {
  private stage: Stage = 'line';
  private t = 0;
  private total = 0;
  private x = 0;
  private z = 0;
  private yaw = 0;
  private finished = false;
  private readonly setup: ScenePart;

  private constructor(
    private readonly w: LeanWorld, private readonly player: ScenePlayer, private readonly lib: ClipSet, private readonly roam: ClipSet,
    private readonly line: IntroLine, private readonly girl: FartGirlId, private readonly povOk: boolean, private readonly plan: WalkPlan,
  ) {
    this.setup = setupPart(lib);
  }

  /** The intro of a position's set, or null (its set has its own, or it has none). */
  static async load(o: { w: LeanWorld; player: ScenePlayer; set: ClipSet; position: PositionId; girl: FartGirlId; povOk: boolean }): Promise<WalkIn | null> {
    const line = INTROS[o.position];
    if (!line) return null;
    const roam = await clipSet(roamSetOf(o.girl)).catch(() => null);
    if (!roam?.clips.has('walk') || !roam.clips.has('idle')) return null;
    const closet = o.set.name.startsWith('session-closet');
    const l: IntroLine = o.position === 'all_fours' && !closet ? { ...line, key: 'fours_yes', fallback: 'Stay right there.' } : line;
    const plan = planFor(o.player.herNow, clipOf(o.set, 'setup/her'), o.w);
    return new WalkIn(o.w, o.player, o.set, roam, l, o.girl, o.povOk, plan);
  }

  private get her(): LeanCharacter {
    return this.player.herNow;
  }

  start(): void {
    const p = this.plan;
    this.x = p.from.x;
    this.z = p.from.z;
    this.yaw = this.toward(p.stand) ?? p.facing;
    this.player.pov = false;
    this.player.herFree = true;
    this.her.play(clipOf(this.roam, 'idle'), { fade: 0 });
    this.place();
    this.her.addFaces([{ expr: 'expr_smirk', start: 0.2, length: 2.8, weight: 0.85 }]);
    this.player.lens = this.faceLens();
    this.player.play(this.setup);
    say(GIRL_LOOKS[this.girl].name, lineFor(this.line.key, this.girl, this.line.fallback), LINE - 0.2);
  }

  /** One frame; true once the intro is over (the session takes over). */
  frame(dt: number): boolean {
    if (game.get().paused) {
      input.endFrame();
      return false;
    }
    this.t += dt;
    this.total += dt;
    switch (this.stage) {
      case 'line':
        if (this.t < LINE) break;
        if (this.line.dip) this.dip();
        else {
          const lens = this.backLens();
          // No room behind or beside her (the bed's north side): his eyes already; with Bare they would see her front as she
          // comes (the camera rule), so she is there under a dip instead.
          if (!lens && game.get().save?.dress === 'bare') {
            this.dip();
            break;
          }
          this.to('walk');
          this.player.lens = lens;
          if (!lens) this.player.pov = this.povOk && !!this.setup.pov;
          if (this.toward(this.plan.stand) !== null) this.her.play(clipOf(this.roam, 'walk'), { fade: 0.25, speed: PACE });
        }
        break;
      case 'walk':
        if (this.step(dt) || this.total > LONGEST) {
          // Before she turns and sits: his eyes (none on this set: the setup's own lens).
          this.player.lens = null;
          this.player.pov = this.povOk && !!this.setup.pov;
          this.her.play(clipOf(this.roam, 'idle'), { fade: 0.25 });
          this.to('turn');
        }
        break;
      case 'turn': {
        const d = turnDelta(this.yaw, this.plan.facing);
        this.yaw += Math.sign(d) * Math.min(Math.abs(d), TURN * dt);
        if (Math.abs(d) > 0.05 && this.total < LONGEST) break;
        this.sit(SIT);
        break;
      }
      case 'sit':
        this.player.fitHer(Math.min(1, this.t / SIT));
        this.finished = this.t >= SIT + HOLD;
        break;
      case 'dip':
        this.finished = this.t >= HOLD && this.player.pov;
        break;
    }
    if (this.stage === 'line' || this.stage === 'walk' || this.stage === 'turn') this.place();
    // The setup loops under it (him, his eyes).
    if (this.player.done) this.player.play(this.setup, { from: 0.3 });
    this.player.update(dt);
    input.endFrame();
    if (!this.finished) return false;
    this.player.herFree = false;
    this.player.lens = null;
    this.player.pov = false;
    return true;
  }

  private to(stage: Stage): void {
    this.stage = stage;
    this.t = 0;
  }

  private place(): void {
    const g = this.her.group;
    g.position.set(this.x, 0, this.z);
    g.rotation.set(0, this.yaw, 0);
  }

  /** The way to a point (rad), or null when she is there. */
  private toward(at: { x: number; z: number }): number | null {
    const [dx, dz] = [at.x - this.x, at.z - this.z];
    return Math.hypot(dx, dz) > 0.02 ? Math.atan2(dx, dz) : null;
  }

  /** A step toward the stand spot; true when she is there. */
  private step(dt: number): boolean {
    const want = this.toward(this.plan.stand);
    if (want === null) return true;
    const turn = turnDelta(this.yaw, want);
    this.yaw += Math.sign(turn) * Math.min(Math.abs(turn), 6 * dt);
    const { x, z } = this.plan.stand;
    const left = Math.hypot(x - this.x, z - this.z);
    const go = Math.min(left, ((this.roam.meta.walk?.speed as number | undefined) ?? 1.5) * PACE * dt);
    this.x += ((x - this.x) / left) * go;
    this.z += ((z - this.z) / left) * go;
    return left - go < 0.02;
  }

  /** Into the setup's own pose from where she stands (the mixer blends her place too). */
  private sit(blend: number): void {
    this.place();
    this.her.play(clipOf(this.lib, 'setup/her'), { fade: blend });
    this.her.addFaces([{ expr: 'expr_smirk', start: 0.5, length: 2.4, weight: 0.8 }]);
    this.to('sit');
  }

  /** No room to walk in: under a dip to black she is there, the camera on his eyes. */
  private dip(): void {
    this.to('dip');
    this.t = -10;
    void fadeTo(1, 0.4).then(async () => {
      // (The session was dropped meanwhile.)
      if (game.get().phase !== 'cutscene') {
        await fadeTo(0, 0.2);
        return;
      }
      this.her.play(clipOf(this.lib, 'setup/her'), { fade: 0 });
      this.player.fitHer(1);
      this.player.lens = null;
      this.player.pov = this.povOk && !!this.setup.pov;
      this.t = 0;
      if (!this.player.pov) this.finished = true;
      await fadeTo(0, 0.4);
    });
  }

  /** Her head and shoulders from in front of her (no lower than her collarbones: the Bare camera rule). */
  private faceLens(): NonNullable<ScenePlayer['lens']> {
    const eyes = new Vector3();
    this.her.group.updateMatrixWorld(true);
    this.her.update(0);
    if (!this.her.eyePosition(eyes)) eyes.set(this.x, 1.65, this.z);
    const f = { x: Math.sin(this.yaw), z: Math.cos(this.yaw) };
    for (const side of [0.36, -0.36]) {
      const eye = new Vector3(eyes.x + f.x * 0.86 - f.z * side, eyes.y - 0.02, eyes.z + f.z * 0.86 + f.x * side);
      if (side < 0 || !this.w.house?.roomAround(eye, 0.12)) return { eye, target: new Vector3(eyes.x, eyes.y - 0.04, eyes.z), fov: 25 };
    }
    throw new Error('unreachable');
  }

  /** From behind her as she walks up to him (null: no room for it). */
  private backLens(): ScenePlayer['lens'] {
    const p = this.plan;
    const d = this.toward(p.stand) ?? p.facing + Math.PI;
    const f = { x: Math.sin(d), z: Math.cos(d) };
    const from = new Vector3(this.x, 1.5, this.z);
    let best: { eye: Vector3; room: number } | null = null;
    // Straight behind her first; a wall there: round to her side (never past it).
    for (const turn of [0.35, -0.35, 0.75, -0.75, 1.15, -1.15, 1.5, -1.5]) {
      const eye = new Vector3(this.x - Math.sin(d + turn) * 2.1, 1.7, this.z - Math.cos(d + turn) * 2.1);
      const len = v.copy(eye).sub(from).length();
      const clear = this.w.house?.clearDistance(from, eye) ?? len;
      const room = Math.min(len, Math.max(0.35, clear - 0.18));
      eye.copy(from).addScaledVector(v.copy(eye).sub(from).normalize(), room);
      if (!best || room > best.room + 0.35) best = { eye, room };
    }
    // Closer than this the lens is in her back (the real sit on the bed: a wall 0.6 m behind her, 0.7 s inside her top).
    if (!best || best.room < LENS_ROOM) return null;
    return { eye: best.eye, target: new Vector3(p.stand.x + f.x * 0.2, 0.8, p.stand.z + f.z * 0.2), fov: 52 };
  }
}

function setupPart(s: ClipSet): ScenePart {
  return {
    name: 'setup', him: clipOf(s, 'setup/him'), her: clipOf(s, 'setup/her'), camera: clipOf(s, 'setup/camera'),
    pov: s.clips.get('setup/pov') ?? null, meta: s.meta['setup/him']!,
  };
}

/** Her stand spot and walk from her feet in the setup's first frame. */
function planFor(her: LeanCharacter, setup: Parameters<LeanCharacter['poseAt']>[0], w: LeanWorld): WalkPlan {
  her.poseAt(setup, 0);
  her.group.updateMatrixWorld(true);
  const at = (name: string): Vector3 | null => her.boneOf(name)?.bone.getWorldPosition(new Vector3()) ?? null;
  const [fl, fr, bl, br] = [at('foot_l'), at('foot_r'), at('ball_l'), at('ball_r')];
  const hips = her.hipsPosition(new Vector3());
  const q = her.group.getWorldQuaternion(new Quaternion());
  const ahead = v.set(0, 0, 1).applyQuaternion(q);
  let facing = Math.atan2(ahead.x, ahead.z);
  if (fl && fr && bl && br) facing = Math.atan2(bl.x - fl.x + br.x - fr.x, bl.z - fl.z + br.z - fr.z);
  const nav = w.house?.navOf(0) ?? null;
  // Her feet on the floor: between (or beside) them; else in front of her hips.
  const stand = fl && fr && Math.max(fl.y, fr.y) < 0.3 ? standSpot(fl, fr, facing) : { x: hips.x + Math.sin(facing) * 0.4, z: hips.z + Math.cos(facing) * 0.4 };
  return planWalk(nav, stand, facing);
}
