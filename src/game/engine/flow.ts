// The game's flow on the lean runtime (docs/GAME_PLAN.md §3, §4; GAME_BATCHES E1 steps 4–5): the creator's preview,
// free roam (the house and Sophie loaded behind the title, him from the creator's parts, every program warmed behind the
// loading screen), the Sniff cut scene (the baked staging of her activity, his answer by his meter, then "want more?"),
// the floor face-sit session and back to free roam. The same store, phases and screens as the studio runtime.
import { Vector3 } from 'three';
import type { SessionHooks, SessionOutcome, SessionRequest } from '../core/contracts.ts';
import { povAllowed, type Stage } from '../core/dress.ts';
import { SNIFF_MOOD, sniffGain, wantsMore } from '../core/farts.ts';
import { restock, withGirl } from '../core/gas.ts';
import type { DressLevel, HisLook, SaveState } from '../core/types.ts';
import type { CreatorResult } from '../ui/Creator.tsx';
import { writeSlot } from '../world/saveSlot.ts';
import { useSessionUi } from '../world/sessionUi.ts';
import { game } from '../world/store.ts';
import { lineFor } from '../world/talk.ts';
import { loadPack } from './assets.ts';
import { preloadSounds } from './audio.ts';
import { bedSpot } from './bedtime.ts';
import { himParts, himSets, sophieParts } from './cast.ts';
import { LeanCharacter } from './character.ts';
import { type ClipSet, clipOf, clipSet } from './clips.ts';
import { afterOf, type AfterSession, leanPosition, type PositionStage } from './positions/index.ts';
import { hasIntro, PositionIntro } from './positions/intro.ts';
import { LeanRoam } from './roam.ts';
import { type ScenePart, ScenePlayer } from './scenePlayer.ts';
import { LeanSessionRun } from './session.ts';
import { type FrameHook, leanWorld } from './world.ts';

let roam: LeanRoam | null = null;
let player: ScenePlayer | null = null;
let run: LeanSessionRun | null = null;
let hook: FrameHook | null = null;
let himKey = '';
let cut: { endAt: { x: number; z: number; yaw: number } } | null = null;
let sessionDone: ((o: SessionOutcome) => void) | null = null;
let sessionStarted = 0;
/** W4: what the session's position set up in the house (undone at its end) and where free roam picks up. */
let stage: PositionStage | null = null;
let sessionAfter: AfterSession | null = null;
let warmed = false;

function setHook(fn: FrameHook | null): void {
  const w = leanWorld();
  if (!w) return;
  if (hook) w.hooks.delete(hook);
  hook = fn;
  if (fn) w.hooks.add(fn);
}

function fail(error: unknown): void {
  console.error(error);
  game.set({ error: error instanceof Error ? error.message : String(error) });
}

/** Him from the creator's look for a dress level on a stage (parts swapped only when they change). */
async function ensureHim(look: HisLook, dress: DressLevel, stage: Stage): Promise<LeanCharacter> {
  const w = leanWorld()!;
  const pack = await loadPack();
  const parts = himParts(pack, look, dress, stage);
  const key = JSON.stringify(parts);
  if (!w.him) {
    w.him = await LeanCharacter.load('him', parts);
    w.scene.add(w.him.group, w.him.shadow);
  } else if (key !== himKey) await w.him.setParts(parts);
  himKey = key;
  return w.him;
}

export const roamNow = (): LeanRoam | null => roam;

/** Stops free roam's frame logic (back to the title from free play; the world keeps drawing). */
export function leaveRoam(): void {
  if (roam) roam.active = false;
  setHook(null);
}
export const sessionNow = (): LeanSessionRun | null => run;
export const scenePlayer = (): ScenePlayer | null => player;

// ---- The creator ----------------------------------------------------------------------------------------------

let creatorLook: CreatorResult | null = null;
let creatorAngle = 0.4;

export async function startCreator(initial: CreatorResult): Promise<void> {
  const w = leanWorld();
  if (!w) return;
  game.set({ phase: 'creator' });
  creatorLook = initial;
  w.creator = true;
  if (w.house) w.house.group.visible = false;
  w.sophie?.setVisible(false);
  try {
    const him = await ensureHim(initial.him, initial.dress, 'roam');
    const set = await clipSet(himSets(initial.him).roam);
    him.setVisible(true);
    him.group.position.set(0, 0, 0);
    him.group.rotation.set(0, 0, 0);
    him.play(clipOf(set, 'idle'), { fade: 0 });
    setHook((dt) => {
      if (game.get().phase !== 'creator') return;
      creatorAngle += dt * 0.25;
      const cam = w.camera;
      cam.fov = 35;
      cam.near = 0.05;
      cam.updateProjectionMatrix();
      cam.position.set(Math.sin(creatorAngle) * 3.4, 1.25, Math.cos(creatorAngle) * 3.4);
      cam.lookAt(0, 0.95, 0);
      w.focus.set(0, 1, 0);
      him.update(dt);
    });
  } catch (error) {
    fail(error);
  }
}

let creatorTimer = 0;

export function updateCreator(r: CreatorResult): void {
  creatorLook = r;
  window.clearTimeout(creatorTimer);
  creatorTimer = window.setTimeout(() => {
    const look = creatorLook;
    if (!look || game.get().phase !== 'creator') return;
    void ensureHim(look.him, look.dress, 'roam').catch(fail);
  }, 120);
}

// ---- Free roam ------------------------------------------------------------------------------------------------

/** The house for the save, him, Sophie in her activity, free roam (a new game or Continue). */
export async function enterRoam(start: SaveState): Promise<void> {
  const w = leanWorld();
  if (!w) return;
  const save = restock(start);
  game.set({ phase: 'loading', save, prompt: null, dialog: null, carrying: null, fridgeOpen: false });
  try {
    await w.loadHouse();
    const [him, himSet] = await Promise.all([ensureHim(save.him, save.dress, 'roam'), clipSet(himSets(save.him).roam)]);
    // Sophie in the roam dress (E1: Dressed is baked; another level falls back to it).
    const pack = await loadPack();
    await w.sophie!.setParts(sophieParts(pack, save.dress, 'roam'));
    w.creator = false;
    w.house!.group.visible = true;
    w.house!.setMovable(true);
    w.sophie!.setVisible(true);
    him.setVisible(true);
    roam = new LeanRoam(w, him, himSet, save);
    roam.onSniff = () => void startSniff();
    // W4: bedtime at the bed (her face-sit on it, or under the duvet with her).
    roam.spots.push(bedSpot((position) => void startSession({ situation: 'bedtime', position, girls: ['sophie'] })));
    roam.frame(0);
    if (!warmed) {
      // Every program the game draws, compiled behind the loading screen (the cut scene's and session's sets load too).
      void clipSet(himSets(save.him).cut);
      void clipSet(himSets(save.him).session);
      await w.warm();
      warmed = true;
    }
    roam.active = true;
    setHook((dt) => roam?.frame(dt));
    game.set({ phase: 'roam', camMode: 'third' });
    void writeSlot(save);
    // His voices in the cut scenes and sessions, fetched and decoded in the background once play starts (not on the
    // first download, and not decoded in the middle of a scene).
    window.setTimeout(() => void preloadSounds(['lib.mmm_m', 'lib.cough_m', 'lib.gag_m', 'lib.disgust_m', 'lib.gasp_m'], 1).catch(() => undefined), 1500);
  } catch (error) {
    fail(error);
  }
}

/** Back to free roam after a scene: him at `at`, Sophie into `activity`. */
function resumeRoam(at: { x: number; z: number; yaw: number }, activity?: 'tv' | 'cook' | 'fridge' | 'phone'): void {
  const w = leanWorld();
  const save = game.get().save;
  if (!w || !roam || !save) return;
  player = null;
  w.house!.setMovable(true);
  w.him!.setVisible(true);
  w.sophie!.clearFaces();
  w.him!.clearFaces();
  if (activity) roam.sophie.place(activity, save.time, 40);
  else roam.sophie.place(roam.sophie.activity, save.time, Math.max(5, roam.sophie.until - save.time));
  roam.resume(at);
  roam.active = true;
  setHook((dt) => roam?.frame(dt));
  game.set({ phase: 'roam', camMode: 'third', prompt: null });
  void writeSlot(save);
}

// ---- The Sniff cut scene ---------------------------------------------------------------------------------------

const STAGING: Record<string, string> = { cook: 'stove', fridge: 'fridge', tv: 'couch', phone: 'couch' };

function partOf(set: ClipSet, name: string): ScenePart {
  return {
    name, him: clipOf(set, `${name}/him`), her: clipOf(set, `${name}/her`), camera: clipOf(set, `${name}/camera`),
    pov: set.clips.get(`${name}/pov`) ?? null, meta: set.meta[`${name}/him`]!,
  };
}

export async function startSniff(): Promise<void> {
  const w = leanWorld();
  const save = game.get().save;
  if (!w || !roam || !save || !roam.lastFart) return;
  try {
    const set = await clipSet(himSets(save.him).cut);
    const enjoy = save.meter + sniffGain(save.girls.sophie, save.tolerance) < 55;
    // Got up from the couch to fart: the standing staging there (she is standing, not seated, when he comes over).
    const stoodAtCouch = roam.lastFart.stood && STAGING[roam.lastFart.activity] === 'couch' && set.clips.has('couch_up.enjoy/him');
    const staging = stoodAtCouch ? 'couch_up' : (STAGING[roam.lastFart.activity] ?? 'stove');
    const part = partOf(set, `${staging}.${enjoy ? 'enjoy' : 'cough'}`);
    roam.active = false;
    player = new ScenePlayer(w, w.him!, w.sophie!);
    w.him!.setVisible(true);
    w.sophie!.setVisible(true);
    w.him!.clearFaces();
    w.sophie!.clearFaces();
    player.play(part, { silentFarts: true });
    cut = { endAt: (part.meta.endAt as { x: number; z: number; yaw: number } | undefined) ?? { x: roam.player.x, z: roam.player.z, yaw: 0 } };
    game.set({ phase: 'cutscene', prompt: null });
    setHook((dt) => {
      if (!player) return;
      player.update(dt);
      if (player.done) afterSniff();
    });
  } catch (error) {
    console.error('sniff scene', error);
    game.toast('She shrugs it off.');
  }
}

function afterSniff(): void {
  const endAt = cut?.endAt ?? { x: -3.3, z: 1.7, yaw: 0 };
  cut = null;
  setHook(null);
  game.patchSave((s) => ({
    ...withGirl(s, 'sophie', (g) => ({ ...g, mood: Math.min(100, g.mood + SNIFF_MOOD) })),
    meter: Math.min(99, s.meter + sniffGain(s.girls.sophie, s.tolerance)),
    stats: { ...s.stats, sniffs: s.stats.sniffs + 1 },
  }));
  const save = game.get().save;
  if (!save || !wantsMore(save.girls.sophie)) {
    game.toast(`Sophie: "${lineFor('sniffed', 'sophie', 'Enjoy it.')}"`, 3.5);
    resumeRoam(endAt);
    return;
  }
  game.set({
    dialog: {
      speaker: 'Sophie',
      text: lineFor('want_more', 'sophie', 'Mm. You liked that. Want more?'),
      choices: [{ id: 'yes', label: 'Yes. Lie me down.' }, { id: 'no', label: 'Not now.' }],
      onPick: (id) => {
        if (id === 'yes') void startSession({ situation: 'want_more', position: 'floor_facesit', girls: ['sophie'] });
        else resumeRoam(endAt);
      },
    },
  });
}

// ---- The session -----------------------------------------------------------------------------------------------

/**
 * A session on its baked stage (E1: the floor face-sit; W4: the position's own from engine/positions, the bed face-sit
 * and the dutch oven); resolves when the card is closed.
 */
export function startSession(req: SessionRequest, hooks: SessionHooks = {}): Promise<SessionOutcome> {
  return new Promise((resolve) => {
    void (async () => {
      const w = leanWorld();
      const save = game.get().save;
      if (!w || !save || !roam) {
        resolve({ outcome: 'done', farts: 0, deadly: 0, longestRun: 0, seconds: 0, girls: req.girls, position: req.position });
        return;
      }
      try {
        roam.active = false;
        const pack = await loadPack();
        const pos = leanPosition(req.position);
        const [set] = await Promise.all([
          clipSet(pos.set(save.him)), ensureHim(save.him, save.dress, 'session'), w.sophie!.setParts(sophieParts(pack, save.dress, 'session')),
        ]);
        w.house!.setMovable(false);
        w.him!.setVisible(true);
        w.sophie!.setVisible(true);
        w.him!.clearFaces();
        w.sophie!.clearFaces();
        player = new ScenePlayer(w, w.him!, w.sophie!);
        // W4: what the house does for this position (the dutch oven's duvet), where free roam picks up after it.
        stage = (await pos.enter?.({ world: w, set, player })) ?? null;
        sessionAfter = afterOf(pos, set.meta['setup/him']);
        const live = new LeanSessionRun(player, set, { ...req, position: pos.id }, hooks, (save.seed ^ Math.floor(save.time)) >>> 0);
        run = live;
        sessionDone = resolve;
        sessionStarted = performance.now();
        useSessionUi.setState({ result: null, passedOut: false, lastHit: null });
        live.onDone = () => game.set({ phase: 'result' });
        const begin = (): void => {
          if (run !== live) return;
          game.set({ phase: 'session', prompt: null, dialog: null });
          live.start();
          setHook((dt) => {
            run?.frame(dt);
            stage?.frame?.(dt);
          });
        };
        // W4: the position's intro cut scene first when its set has one (the bed face-sit: she sits down onto him).
        if (!hasIntro(set)) begin();
        else {
          const intro = new PositionIntro(player, set, povAllowed(save.dress, 'session'));
          game.set({ phase: 'cutscene', prompt: null, dialog: null });
          intro.start();
          setHook((dt) => {
            if (intro.frame(dt)) begin();
            stage?.frame?.(dt);
          });
        }
      } catch (error) {
        stage?.leave();
        stage = null;
        fail(error);
        resolve({ outcome: 'done', farts: 0, deadly: 0, longestRun: 0, seconds: 0, girls: req.girls, position: req.position });
      }
    })();
  });
}

/** The card's Continue (or a dropped session): back to free roam where the position says (the rug: beside it, Sophie on the couch). */
export function endSession(): void {
  const r = run;
  run = null;
  const res = useSessionUi.getState().result;
  useSessionUi.setState({ result: null, passedOut: false });
  const st = stage;
  stage = null;
  st?.leave();
  const after = sessionAfter ?? leanPosition('floor_facesit').after;
  sessionAfter = null;
  void (async () => {
    const w = leanWorld();
    const save = game.get().save;
    if (w && save) {
      const pack = await loadPack();
      await Promise.all([ensureHim(save.him, save.dress, 'roam'), w.sophie!.setParts(sophieParts(pack, save.dress, 'roam'))]);
    }
    resumeRoam(after.at, after.activity);
    const done = sessionDone;
    sessionDone = null;
    done?.({
      outcome: res ? res.outcome : 'done', farts: res?.record.farts ?? 0, deadly: res?.record.deadly ?? 0, longestRun: res?.record.longestRun ?? 0,
      seconds: res?.record.faintAt ?? Math.round((performance.now() - sessionStarted) / 1000), girls: r?.req.girls ?? ['sophie'], position: r?.req.position ?? 'floor_facesit',
    });
  })();
}

/** The dev hooks' end: the session dropped at once. */
export function abortSession(): void {
  if (!run) return;
  run.finish('survived');
  endSession();
}

/** The card's replay of the best hit: its beat again, from the session's cameras (the card's button). */
export function replayBest(): Promise<void> {
  return run ? run.replayBest() : Promise.resolve();
}

void Vector3;
