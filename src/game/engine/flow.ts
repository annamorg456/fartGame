// The game's flow on the lean runtime (docs/GAME_PLAN.md §3, §4; GAME_BATCHES E1 steps 4–5): the creator's preview,
// free roam (the house and Sophie loaded behind the title, him from the creator's parts, every program warmed behind the
// loading screen), the Sniff cut scene (the baked staging of her activity, his answer by his meter, then "want more?"),
// the floor face-sit session and back to free roam. The same store, phases and screens as the studio runtime.
// W6: the session happens where they are (a Sniff at the stove or the fridge: the kitchen floor; at the couch: the rug;
// SessionRequest.room picks the place), opens with the lie-down cut scene (sessionIntro.ts), may turn Bare
// (bareQuestion.ts), and free roam picks up at the place's after spot.
// W3: a session plays its position's baked set (engine/positions: the couch real sit, dinner behind her chair; any other
// the floor face-sit), hides or lifts the baked pieces the position names, and free roam picks up at the set's place;
// her seated offers in free roam (seatedOffers.ts) start them.
// W5: a registered position (engine/positions/) plays its own library and props (positionSession.ts); the floor may
// switch to all fours; her box idea after a Sniff and hide and seek in free roam lead to them (offers.ts).
import { Vector3 } from 'three';
import type { FartGirlId, GirlId, RoomId, SessionHooks, SessionOutcome, SessionRequest } from '../core/contracts.ts';
import { povAllowed, type Stage } from '../core/dress.ts';
import { SNIFF_MOOD, sniffGain, wantsMore } from '../core/farts.ts';
import { restock, withGirl } from '../core/gas.ts';
import { asksNow, type BedNight } from '../core/bedScene.ts';
import { lightAt } from '../core/daylight.ts';
import type { DressLevel, HisLook, SaveState } from '../core/types.ts';
import type { CreatorResult } from '../ui/Creator.tsx';
import { playSettings } from '../world/playSettings.ts';
import { writeSlot } from '../world/saveSlot.ts';
import { mayStart, resetAttention, tickAttention, watchAttention } from '../world/attention.ts';
import { emitWorld } from '../world/events.ts';
import { spokeRecently } from '../world/spoke.ts';
import { useSessionUi } from '../world/sessionUi.ts';
import { game } from '../world/store.ts';
import { lineFor } from '../world/talk.ts';
import { GIRLS } from '../data/girls.ts';
import { loadPack } from './assets.ts';
import { preloadSounds } from './audio.ts';
import { floorPlaceOfRoom } from '../scene/stages/floorPlaces.ts';
import { preloadBare, setBareRider } from './bareQuestion.ts';
import { bedroomSpot } from './bedroomCall.ts';
import { askedThisNight, bedSceneOn, bedtimeScene, dropBedScene, type SceneStart } from './bedScene.ts';
import { bedSpot } from './bedtime.ts';
import { bareBaked, girlParts, himParts, himSets, sessionSet, sophieParts } from './cast.ts';
import { LeanCharacter } from './character.ts';
import { type ClipSet, clipOf, clipSet } from './clips.ts';
import { contactShift, fitKey, sniffWindow } from './contactFit.ts';
import { type Judge, judging, placeJudge } from './judge.ts';
import { afterOf, type AfterSession, leanPosition, type PositionStage } from './positions/index.ts';
import { installRoamOffers, offerBoxAfterSniff } from './offers.ts';
import { endPositionParts, followPositionParts, positionParts, sayStartLine } from './positionSession.ts';
import { LeanRoam } from './roam.ts';
import { type ScenePart, ScenePlayer } from './scenePlayer.ts';
import { LeanSessionRun } from './session.ts';
import { boardGirls, boardPosition, isBoard, setBoardGirls } from './boardGame.ts';
import { LeanBoardRun } from './boardSession.ts';
import { PositionIntro } from './positions/intro.ts';
import { WalkIn } from './positions/walkIn.ts';
import { SessionCancel } from './sessionCancel.ts';
import { applyChange, canChange } from './sessionChange.ts';
import { heldNow } from './host.ts';
import { sessionHooks } from './sessionHooks.ts';
import { hasIntro, SessionIntro } from './sessionIntro.ts';
import { offerFrame, resetOffers } from './seatedOffers.ts';
import { type Bench, makeBench } from './sessionTurns.ts';
import { type FrameHook, leanWorld } from './world.ts';

let roam: LeanRoam | null = null;
let player: ScenePlayer | null = null;
let run: LeanSessionRun | LeanBoardRun | null = null;
let hook: FrameHook | null = null;
let himKey = '';
let cut: { endAt: { x: number; z: number; yaw: number }; room: RoomId; girl: FartGirlId } | null = null;
/** E2A: the girl on him in this session when she is not Sophie (her character back in her roam dress after). */
let rider: { id: GirlId; c: LeanCharacter } | null = null;
let sessionDone: ((o: SessionOutcome) => void) | null = null;
let sessionStarted = 0;
/** A session is loading (free roam holds meanwhile). */
let starting = false;
/** W4: what the session's position set up in the house (undone at its end) and where free roam picks up. */
let stage: PositionStage | null = null;
/** E3A: the contest's judge, standing by. */
let judge: Judge | null = null;
let sessionAfter: AfterSession | null = null;
let offersOn = false;
/** E2A: every session's default hooks (lane LA's escalation questions), set through the bridge. */
let defaultHooks: ((req: SessionRequest) => SessionHooks) | null = null;
export function setDefaultHooks(fn: ((req: SessionRequest) => SessionHooks) | null): void {
  defaultHooks = fn;
}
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
  dropBedScene();
  if (roam) roam.active = false;
  setHook(null);
}
export const sessionNow = (): LeanSessionRun | LeanBoardRun | null => run;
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
  dropBedScene();
  resetAttention();
  game.set({ phase: 'loading', save, prompt: null, dialog: null, carrying: null, fridgeOpen: false });
  try {
    await w.loadHouse();
    // The light of the save's hour (the house loads behind the title, for another hour maybe).
    await w.house!.setLight(lightAt(save.time, playSettings().lighting));
    const [him, himSet] = await Promise.all([ensureHim(save.him, save.dress, 'roam'), clipSet(himSets(save.him).roam)]);
    // Sophie in the roam dress (E1: Dressed is baked; another level falls back to it).
    const pack = await loadPack();
    await w.sophie!.setParts(sophieParts(pack, save.dress, 'roam'));
    w.creator = false;
    w.house!.group.visible = true;
    w.house!.setMovable(true);
    w.sophie!.setVisible(true);
    him.setVisible(true);
    // The free roam before this one (another scenario, the tutorial, a game left for the title): its girls leave the scene.
    roam?.girls.dispose();
    roam = new LeanRoam(w, him, himSet, save);
    roam.onSniff = () => void startSniff();
    // E2A: the sister and any friend whose visit is on, settled into their activities (loaded behind the loading screen).
    await roam.girls.household.settleAll(save.time).catch((e: unknown) => console.warn('household', e));
    // W4: bedtime at the bed (her face-sit on it, or under the duvet with her).
    roam.spots.push(bedSpot((position) => void startSession({ situation: 'bedtime', position, girls: ['sophie'] }), () => void playBedtime()));
    // The bedroom at any hour: calling her, or a nap until she comes.
    roam.spots.push(bedroomSpot({ roam: () => roam, start: (req) => startSession(req) }));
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
    // Her seated offers (W3): a hook of their own, once, looking at whichever free roam is on.
    resetOffers();
    if (!offersOn) {
      offersOn = true;
      w.hooks.add(() => offerFrame(roam, (req) => void startSession(req)));
      w.hooks.add(bedtimeFrame);
      // Nothing overlaps: what is on now, every frame.
      watchAttention({ held: heldNow, carrying: () => !!game.get().carrying });
      w.hooks.add(tickAttention);
    }
    installRoamOffers(w, { roam: () => roam, start: (req) => void startSession(req) });
    game.set({ phase: 'roam', camMode: 'third' });
    void writeSlot(save);
    // His voices in the cut scenes and sessions, fetched and decoded in the background once play starts (not on the
    // first download, and not decoded in the middle of a scene).
    // The other baked lights in the background, so that the light changes without a wait (the day and night cycle).
    window.setTimeout(() => void w.loadLights(), 4000);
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
  w.rider = null;
  w.house!.setMovable(true);
  w.him!.setVisible(true);
  w.sophie!.clearFaces();
  w.him!.clearFaces();
  if (activity) roam.sophie.place(activity, save.time, 40);
  else roam.sophie.place(roam.sophie.activity, save.time, Math.max(5, roam.sophie.until - save.time));
  // A cut scene's end spot inside furniture left him stuck (the user, at the couch): the nearest walkable floor.
  const nav = w.house!.nav;
  if (nav && !nav.walkable(at.x, at.z)) {
    const free = nav.nearestWalkable(at.x, at.z, 2);
    if (free) at = { ...at, x: free.x, z: free.z };
  }
  roam.resume(at);
  roam.girls.household.thaw();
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
  // She let it go in her seat: she gets up for him first, the stink still on her hips.
  if (roam.riseForSniff(() => void startSniff())) return;
  // E2A: another girl's Sniff (her own baked part at her spot's staging).
  if (roam.lastFart.girl && roam.lastFart.girl !== 'sophie') {
    await startGirlSniff(roam.lastFart.girl);
    return;
  }
  try {
    const set = await clipSet(himSets(save.him).cut);
    const enjoy = roam.lastFart.kind !== 'deadly' && save.meter + sniffGain(save.girls.sophie, save.tolerance) < 55;
    // Got up from the couch to fart: the standing staging there (she is standing, not seated, when he comes over).
    const stoodAtCouch = roam.lastFart.stood && STAGING[roam.lastFart.activity] === 'couch' && set.clips.has('couch_up.enjoy/him');
    const staging = stoodAtCouch ? 'couch_up' : (STAGING[roam.lastFart.activity] ?? 'stove');
    const part = partOf(set, `${staging}.${enjoy ? 'enjoy' : 'cough'}`);
    const room: RoomId = staging === 'stove' || staging === 'fridge' ? 'kitchen' : 'living';
    // "Want more?" may start the session where they are: its set loads while the cut scene plays.
    void clipSet(sessionSet(save.him, floorPlaceOfRoom(room))).catch(() => undefined);
    roam.active = false;
    roam.girls.household.freeze();
    player = new ScenePlayer(w, w.him!, w.sophie!);
    player.fit = (her) => contactShift(`sniff:${staging}`, her, save.him.body);
    player.fitWhen = sniffWindow(part.meta);
    player.kneels = () => true;
    w.him!.setVisible(true);
    w.sophie!.setVisible(true);
    w.him!.clearFaces();
    w.sophie!.clearFaces();
    player.play(part, { silentFarts: true });
    cut = { endAt: (part.meta.endAt as { x: number; z: number; yaw: number } | undefined) ?? { x: roam.player.x, z: roam.player.z, yaw: 0 }, room, girl: 'sophie' };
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

/**
 * E2A: the Sniff with another girl where she farted: the staging of her spot (world/sniffSpots.ts), his part and the
 * camera from `cut-spots-<body>`, hers from `cut-her-<girl>` (her own body); the household holds (she stays, the others
 * and Sophie are out of the shot). A spot with no staging, or a set not baked: she shrugs it off.
 */
async function startGirlSniff(girl: FartGirlId): Promise<void> {
  const w = leanWorld();
  const save = game.get().save;
  const last = roam?.lastFart;
  const g = roam?.girls.here(girl) ?? null;
  if (!w || !roam || !save || !last || !g || !last.spot) {
    game.toast('She shrugs it off.');
    return;
  }
  try {
    const key = `spot:${last.spot}.${last.kind !== 'deadly' && save.meter + sniffGain(save.girls[girl], save.tolerance) < 55 ? 'enjoy' : 'cough'}`;
    const [his, hers] = await Promise.all([clipSet(`cut-spots-${save.him.body}`), clipSet(`cut-her-${girl}`)]);
    if (!his.clips.has(`${key}/him`) || !hers.clips.has(`${key}/her`)) throw new Error(`no Sniff staging ${key}`);
    const part: ScenePart = { name: key, him: clipOf(his, `${key}/him`), her: clipOf(hers, `${key}/her`), camera: clipOf(his, `${key}/camera`), pov: null, meta: his.meta[`${key}/him`]! };
    const room: RoomId = w.house?.roomAt(last.x, last.z, 0)?.id ?? 'living';
    void clipSet(sessionSet(save.him, floorPlaceOfRoom(room))).catch(() => undefined);
    roam.active = false;
    roam.girls.household.freeze([girl]);
    w.sophie!.setVisible(false);
    player = new ScenePlayer(w, w.him!, g.c);
    player.fit = (her) => contactShift(`sniff:spot:${last.spot ?? ''}`, her, save.him.body);
    player.fitWhen = sniffWindow(part.meta);
    player.kneels = () => true;
    w.him!.setVisible(true);
    g.c.setVisible(true);
    w.him!.clearFaces();
    g.c.clearFaces();
    player.play(part, { silentFarts: true });
    cut = { endAt: (part.meta.endAt as { x: number; z: number; yaw: number } | undefined) ?? { x: roam.player.x, z: roam.player.z, yaw: 0 }, room, girl };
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
  const room = cut?.room ?? 'living';
  const girl: FartGirlId = cut?.girl ?? 'sophie';
  const name = GIRLS[girl].name;
  cut = null;
  setHook(null);
  game.patchSave((s) => ({
    ...withGirl(s, girl, (g) => ({ ...g, mood: Math.min(100, g.mood + SNIFF_MOOD) })),
    meter: Math.min(99, s.meter + sniffGain(s.girls[girl], s.tolerance)),
    stats: { ...s.stats, sniffs: s.stats.sniffs + 1 },
  }));
  const save = game.get().save;
  if (!save || !wantsMore(save.girls[girl])) {
    game.toast(`${name}: "${lineFor('sniffed', girl, 'Enjoy it.')}"`, 3.5);
    resumeRoam(endAt);
    return;
  }
  // Sophie's idea only (W5's lines and its request are hers): another girl asks her own "want more?".
  if (girl === 'sophie' && offerBoxAfterSniff({ start: (req) => void startSession(req), no: () => resumeRoam(endAt) })) return;
  game.set({
    dialog: {
      speaker: name,
      text: lineFor('want_more', girl, 'Mm. You liked that. Want more?'),
      choices: [{ id: 'yes', label: 'Yes. Lie me down.' }, { id: 'no', label: 'Not now.' }],
      onPick: (id) => {
        if (id === 'yes') void startSession({ situation: 'want_more', position: 'floor_facesit', girls: [girl], room });
        else resumeRoam(endAt);
      },
    },
  });
}

// ---- The session -----------------------------------------------------------------------------------------------

/** The floor face-sit's clips where it happens; a place not baked yet falls back to the rug's (E1's set). */
async function sessionClips(save: { him: SaveState['him'] }, place: string): Promise<ClipSet> {
  try {
    return await clipSet(sessionSet(save.him, place));
  } catch (error) {
    if (place === 'rug') throw error;
    console.warn(`no ${place} session set, the rug's instead`, error);
    return clipSet(himSets(save.him).session);
  }
}

/**
 * A session on its baked stage, resolving when the card is closed: a position's own set from engine/positions (W3:
 * the couch real sit, dinner behind her chair; W4: the bed face-sit, the dutch oven), the floor face-sit where it happens
 * (W6: SessionRequest.room picks the rug or the kitchen floor), each opened by its intro cut scene when its set has one.
 */
export function startSession(req: SessionRequest, given: SessionHooks = {}, from: SceneStart | null = null): Promise<SessionOutcome> {
  const hooks = sessionHooks(req, given, defaultHooks);
  return new Promise((resolve) => {
    void (async () => {
      const w = leanWorld();
      const save = game.get().save;
      // One at a time: none over a session that is on or loading.
      const on = starting || (!!run && game.get().phase !== 'roam' && game.get().phase !== 'loading');
      if (on) console.warn('a session is on already', req);
      if (!w || !save || !roam || on) {
        resolve({ outcome: 'done', farts: 0, deadly: 0, longestRun: 0, seconds: 0, girls: req.girls, position: req.position });
        return;
      }
      starting = true;
      try {
        roam.active = false;
        const pack = await loadPack();
        // E2B: the board game on faces and the duel (another guy beside him) on their own stage (boardGame.ts).
        const board = isBoard(req);
        const pair = board ? boardGirls(req) : null;
        if (pair) setBoardGirls(pair);
        const pos = board ? boardPosition : leanPosition(req.position, req);
        // E2A: the girl on him (the request's first; never the sister). Another girl than Sophie plays Sophie's baked part
        // on her own body (D6 in the notes: the beat libraries are baked on Sophie; her contacts are kept).
        const lead = pair?.[0] ?? req.girls[0] ?? 'sophie';
        const other = lead !== 'sophie' ? await roam.girls.household.ensure(lead) : null;
        rider = other ? { id: lead, c: other.c } : null;
        const herChar = rider?.c ?? w.sophie!;
        // The board's second girl is the stage's own character: the household's copy of her is hidden with the others.
        roam.girls.household.freeze(board ? (rider ? [rider.id] : []) : req.girls.filter((g) => g !== 'sophie'));
        setBareRider(rider);
        const [set] = await Promise.all([
          !board && pos.id === 'floor_facesit' ? sessionClips(save, floorPlaceOfRoom(req.room)) : clipSet(pos.set(save.him, req)), ensureHim(save.him, save.dress, 'session'),
          herChar.setParts(rider ? girlParts(pack, rider.id, save.dress, 'session') : sophieParts(pack, save.dress, 'session')),
        ]);
        // W5: the position's props (the glass box, the closet's pieces) and the floor face-sit's all-fours question (one girl).
        const floor = !board && pos.id === 'floor_facesit';
        const parts = await positionParts(w, set, req, save.him, board || floor ? null : pos, floor && req.girls.length < 2);
        w.house!.setMovable(false);
        w.him!.setVisible(true);
        w.sophie!.setVisible(!rider || (!board && req.girls.includes('sophie')));
        herChar.setVisible(true);
        w.him!.clearFaces();
        herChar.clearFaces();
        player = new ScenePlayer(w, w.him!, herChar);
        // E2A: two girls taking turns (the other watches from the couch; engine/sessionTurns.ts).
        const p0 = player;
        // E3B: every girl's own fit to the position of the moment (the parts are baked on Sophie).
        if (!board) player.kneels = () => (run instanceof LeanSessionRun ? run.positionNow : pos.id) === 'hip_sniff';
        if (!board) player.fit = (girl) => run instanceof LeanSessionRun && run.together ? null : contactShift(fitKey(run instanceof LeanSessionRun ? run.positionNow : pos.id, req.room), girl, save.him.body);
        let bench: Bench | null = board ? null : await makeBench({
          girls: req.girls, roam, sophie: w.sophie!, pack, dress: save.dress, time: save.time, player: p0, bare: () => run?.bare ?? false, position: () => (run instanceof LeanSessionRun ? run.positionNow : pos.id),
        });
        // W4: what the house does for this position (the dutch oven's duvet, W3's couch pillows), where free roam picks up.
        if (from?.cloud) player.fartCloud = from.cloud;
        stage = from?.stage ?? (await pos.enter?.({ world: w, set, player })) ?? null;
        sessionAfter = afterOf(pos, set.meta['setup/him']);
        // Going bare (W6): her Bare outfit and this set's Bare camera coverage baked.
        const setup = set.meta['setup/him'];
        const canBare = bareBaked(pack, lead) && (setup?.bare === 'same' || setup?.bare === 'own');
        if (canBare && save.dress !== 'bare') void preloadBare().catch(() => undefined);
        const seed = (save.seed ^ Math.floor(save.time)) >>> 0;
        const solo = board ? null : new LeanSessionRun(player, set, { ...req, position: pos.id }, hooks, seed, { canBare, fours: parts.fours, canChange });
        const live = solo ?? new LeanBoardRun(player, set, { ...req, girls: boardGirls(req) }, hooks, seed);
        if (solo) {
          solo.onBare = () => bench?.goBare() ?? Promise.resolve();
          solo.onTurn = (id) => void bench?.turn(id).then(() => {
            rider = bench?.riderOther() ?? null;
          });
          // E3A: an escalation answer that is the world's: another position or room, a friend joining.
          solo.onChange = (change) => applyChange({
            w, roam: roam!, player: p0, pack, run: solo, req, look: save.him, dress: save.dress,
            stage: () => stage,
            setStage: (s) => {
              stage = s;
            },
            setAfter: (a) => {
              sessionAfter = a;
            },
            bench: () => bench,
            setBench: (b) => {
              bench = b;
            },
          }, change);
        }
        const focus = set.meta['setup/him']?.focus as number[] | undefined;
        if (judging(req) && focus) judge = await placeJudge(w, req.guys![0]!, save.him, focus).catch(() => null);
        sisterOut(roam, focus);
        run = live;
        starting = false;
        sessionDone = resolve;
        sessionStarted = performance.now();
        useSessionUi.setState({ result: null, passedOut: false, lastHit: null, povOff: false, phase: 'setup', canStop: !game.get().tutorial });
        // E2B: a rated round or a guess has its screen after it (the request's), not the result card.
        live.onDone = () => (live.modes.screenAfter ? endSession() : game.set({ phase: 'result' }));
        // C: stop it here? (the cut scene before it too).
        const cancel = new SessionCancel({
          girl: () => (run !== live ? null : live instanceof LeanSessionRun ? live.girlNow : lead),
          end: () => {
            if (run !== live) return;
            live.cancel();
            endSession();
          },
        });
        const begin = (spoken = false): void => {
          if (run !== live) return;
          from?.onBegin();
          game.set({ phase: 'session', prompt: null, dialog: null });
          live.start();
          if (!spoken) sayStartLine(parts, lead);
          // Free play's "at once": they all get on him as it starts.
          if (req.together && solo) void solo.onChange?.({ kind: 'together' });
          setHook((dt) => {
            if (cancel.frame()) return;
            run?.frame(dt);
            stage?.frame?.(dt);
            bench?.tick(dt);
            judge?.tick(dt);
            followPositionParts(w);
          });
        };
        // E3A: a set with no intro of its own: she walks in (positions/walkIn.ts).
        // Bedtime's scenes: it goes on from them.
        const walkIn = from || hasIntro(set) || board ? null : await WalkIn.load({ w, player, set, position: pos.id, girl: lead, povOk: povAllowed(save.dress, 'session') });
        if (walkIn) {
          game.set({ phase: 'cutscene', prompt: null, dialog: null });
          walkIn.start();
          setHook((dt) => {
            if (cancel.frame()) return;
            if (walkIn.frame(dt)) begin(true);
            else {
              stage?.frame?.(dt);
              bench?.tick(dt);
              followPositionParts(w);
            }
          });
        } else if (from || !hasIntro(set)) begin(!!from);
        else {
          // The intro cut scene first: the floor's lie-down with her line (W6 §3), the others' own (W4: the bed); his eyes
          // from its mark (Bare too).
          const intro = pos.id === 'floor_facesit' || pos.id === 'all_fours'
            ? new SessionIntro(player, set, req.girls[0] ?? 'sophie', povAllowed(save.dress, 'session'))
            : new PositionIntro(player, set, povAllowed(save.dress, 'session'), lead);
          game.set({ phase: 'cutscene', prompt: null, dialog: null });
          intro.start();
          setHook((dt) => {
            if (cancel.frame()) return;
            if (intro.frame(dt)) begin();
            stage?.frame?.(dt);
          });
        }
      } catch (error) {
        starting = false;
        stage?.leave();
        stage = null;
        endPositionParts();
        fail(error);
        resolve({ outcome: 'done', farts: 0, deadly: 0, longestRun: 0, seconds: 0, girls: req.girls, position: req.position });
      }
    })();
  });
}

/** Bedtime's scenes (engine/bedScene.ts): her question at night, then the night with her. */
export async function playBedtime(o: { auto?: boolean; night?: BedNight } = {}): Promise<void> {
  const w = leanWorld();
  const r = roam;
  if (!w || !r) return;
  await bedtimeScene({
    w, roam: r, setHook,
    setPlayer: (p) => {
      player = p;
    },
    dress: async (st) => {
      const save = game.get().save!;
      const [him] = await Promise.all([ensureHim(save.him, save.dress, st), w.sophie!.setParts(sophieParts(await loadPack(), save.dress, st))]);
      return him;
    },
    resume: resumeRoam,
    still: () => roam === r,
    start: (req, from) => startSession(req, {}, from),
  }, o);
}

/** She asks about bed by herself, once a night (every frame of free roam; not in the tutorial, not with events off). */
function bedtimeFrame(): void {
  const g = game.get();
  const r = roam;
  if (!r?.active || g.phase !== 'roam' || g.tutorial || g.freePlay || !g.save || bedSceneOn() || !mayStart()) return;
  if (!playSettings().events || r.calm || r.level !== 0 || !r.sophie.free || !asksNow(g.save.time, askedThisNight())) return;
  // Friends over (a sleepover): the night is theirs; he can still go to bed himself.
  if (r.girls.present().some((x) => x.id !== 'chiara')) return;
  void playBedtime({ auto: true });
}

/** The sister in the room where it starts says so and is gone (the household's freeze hides her), unless she just did. */
function sisterOut(r: LeanRoam | null, focus: readonly number[] | undefined): void {
  const sister = r?.girls.here('chiara');
  const house = leanWorld()?.house;
  if (!sister || !focus || !house || spokeRecently('chiara')) return;
  if (house.roomAt(sister.x, sister.z, 0)?.id === house.roomAt(focus[0]!, focus[2]!, 0)?.id) game.toast(`${GIRLS.chiara.name}: "Ugh. I'm out."`, 3);
}

/** The card's Continue (or a dropped session): back to free roam at where the position says (its set's after spot), her outfit back. */
export function endSession(): void {
  const r = run;
  run = null;
  const res = useSessionUi.getState().result;
  endPositionParts();
  judge?.leave();
  judge = null;
  useSessionUi.setState({ result: null, passedOut: false, povOff: false });
  const st = stage;
  stage = null;
  st?.leave(true);
  const after = sessionAfter ?? leanPosition('floor_facesit').after;
  sessionAfter = null;
  void (async () => {
    const w = leanWorld();
    const save = game.get().save;
    if (w && save) {
      const pack = await loadPack();
      const r2 = rider;
      await Promise.all([
        ensureHim(save.him, save.dress, 'roam'), w.sophie!.setParts(sophieParts(pack, save.dress, 'roam')),
        r2 ? r2.c.setParts(girlParts(pack, r2.id, save.dress, 'roam')) : Promise.resolve(),
      ]);
    }
    rider = null;
    setBareRider(null);
    resumeRoam(after.at, after.activity);
    const done = sessionDone;
    sessionDone = null;
    const girls = r instanceof LeanSessionRun ? r.girlIds : (r?.req.girls ?? ['sophie']);
    const position = r instanceof LeanSessionRun ? r.positionNow : (r?.req.position ?? 'floor_facesit');
    // E3A: the story counts a session that played (its situation, every position, every girl in it), as the studio's does.
    if (res && r) emitWorld({ kind: 'session', outcome: res.outcome, situation: r.req.situation, position, girls, positions: r instanceof LeanSessionRun ? [...r.positions] : [position] });
    done?.({
      outcome: res ? res.outcome : 'done', farts: res?.record.farts ?? 0, deadly: res?.record.deadly ?? 0, longestRun: res?.record.longestRun ?? 0,
      seconds: res?.record.faintAt ?? Math.round((performance.now() - sessionStarted) / 1000), girls, position,
      // E2B: the duel's result (the story's runDuel counts it instead of playing its screen).
      ...(res?.duel ? { duel: res.duel } : {}),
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
