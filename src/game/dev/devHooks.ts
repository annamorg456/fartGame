// Dev/test hook (window.passOut) for the smoke check and console poking: start a game, press keys, read the state,
// force what is random (a fart), skip game time. Not shipped (main.tsx imports it only in dev).
import { editor } from '../../app/editorStore.ts';
import { playback } from '../../app/playback.ts';
import { docs } from '../../document/store.ts';
import { DEFAULT_LOOK, newSave } from '../core/save.ts';
import type { ActivityId, FartGirlId, GirlId } from '../core/contracts.ts';
import type { DressLevel, FoodId, ToleranceId } from '../core/types.ts';
import { loadKit } from '../kit/loadKit.ts';
import { enterRoam, registryReady, skipMinutes } from '../world/flow.ts';
import { input } from '../world/input.ts';
import { roamWorld } from '../world/roam.ts';
import { abortSession, changeSession, startSession } from '../world/sessionFlow.ts';
import { sceneHost } from '../world/sceneHost.ts';
import { useSessionUi } from '../world/sessionRun.ts';
import { game } from '../world/store.ts';
import { captureFrame } from './capture.tsx';
import { useSceneLoading } from '../../viewport/loading/sceneLoading.ts';
import { setPlaySettings } from '../world/playSettings.ts';

interface ProbeState { calls: number; triangles: number; programs: number; memory: { textureBytes: number; geometryBytes: number } | null }

/** The studio's perf probe numbers (window.ssPerf, mounted with ?perf) in the perf gate's shape (tools/gamePerf.mjs). */
function perfNumbers(): { calls: number; triangles: number; programs: number; textureBytes: number; geometryBytes: number } | null {
  const probe = (window as unknown as { ssPerf?: { state: ProbeState } }).ssPerf;
  if (!probe) return null;
  const s = probe.state;
  return { calls: s.calls, triangles: s.triangles, programs: s.programs, textureBytes: s.memory?.textureBytes ?? 0, geometryBytes: s.memory?.geometryBytes ?? 0 };
}

export function installGameDevHooks(): void {
  const api = {
    game,
    input,
    playback,
    docs,
    roam: roamWorld,
    capture: captureFrame,
    session: () => useSessionUi.getState(),
    /** The runtime of this page ('studio': the films' engine; the lean runtime installs hooks of the same shape). */
    engine: 'studio' as const,
    /** Draw calls, triangles, GPU programs and memory (the perf gate, tools/gamePerf.mjs). */
    perf: perfNumbers,
    /** A loading screen is up. */
    loading: () => useSceneLoading.getState().visible,
    /** Auto timing for the bar on or off (the perf gate plays its session with it). */
    autoBar: (on: boolean) => setPlaySettings({ autoBar: on }),
    /** A new game with the default look, straight into free roam. */
    quickStart(o: { tolerance?: ToleranceId; dress?: DressLevel } = {}): Promise<void> {
      return enterRoam(newSave({ him: DEFAULT_LOOK, tolerance: o.tolerance ?? 'average', dress: o.dress ?? 'dressed', seed: 12345 }));
    },
    /** Puts him somewhere (free roam, the nearest walkable spot), facing `yaw` degrees. */
    teleport(x: number, z: number, yaw = 0): void {
      const w = roamWorld();
      if (!w) return;
      const p = w.nav?.nearestWalkable(x, z) ?? { x, z };
      w.player.x = p.x;
      w.player.z = p.z;
      w.player.yaw = (yaw * Math.PI) / 180;
      w.camera.yaw = w.player.yaw;
    },
    /** A girl (Sophie by default) farts now (free roam), with the Sniff prompt. */
    forceFart(girl: FartGirlId = 'sophie'): void {
      roamWorld()?.day.fart(girl, 'strong');
    },
    /** Makes sure today's fridge holds `food`. */
    stock(food: FoodId): void {
      game.patchSave((s) => (s.fridge.includes(food) ? s : { ...s, fridge: [...s.fridge, food] }));
    },
    skip: skipMinutes,
    /** Sends Sophie to an activity now (she walks there). */
    sophieTo(activity: ActivityId): void {
      const w = roamWorld();
      if (w) w.sophie.goTo(activity, w.ctx());
    },
    /** Sends any girl to an activity now. */
    girlTo(girl: GirlId, activity: ActivityId, minutes = 30): void {
      const w = roamWorld();
      if (w) w.household.get(girl).goTo(activity, w.ctx(), minutes);
    },
    /** Puts a girl straight into an activity (no walk): her spot, pose and props at once. Returns her stand spot. */
    girlPlace(girl: GirlId, activity: ActivityId): { x: number; z: number } | null {
      const w = roamWorld();
      if (!w) return null;
      const g = w.household.get(girl);
      if (!g.present) return null;
      const save = game.get().save;
      const ok = g.settle(w.ctx(), activity, (save?.time ?? 0) + 60);
      return ok ? { x: g.x, z: g.z } : null;
    },
    /** A girl comes in through the front door (or leaves). */
    visit(girl: GirlId, arrive = true): Promise<void> | undefined {
      return roamWorld()?.household.visit(girl, arrive);
    },
    /** Moves the clock to a minute of the day (forward; digestion and the restock run). */
    clockTo(minuteOfDay: number): void {
      const s = game.get().save;
      if (!s) return;
      const now = ((s.time % 1440) + 1440) % 1440;
      skipMinutes((minuteOfDay - now + 1440) % 1440);
    },
    /** The current document's cameras (a session's or a cut scene's). */
    cameras(): Array<{ id: string; name: string }> {
      const doc = docs.store.getState().doc;
      return doc.order.map((id) => doc.entities[id]).filter((e) => e?.kind === 'camera').map((e) => ({ id: e!.id, name: e!.name }));
    },
    /** Looks through one camera and holds it (null: back to the camera track). */
    look(cameraId: string | null): void {
      if (cameraId) editor.set({ sceneView: false, lookThrough: cameraId });
      else editor.set({ sceneView: true });
    },
    startSession,
    /** Starts a session without waiting for its end (a request: situation, position, girls, guys). */
    sessionNow(req: Parameters<typeof startSession>[0]): void {
      void startSession(req);
    },
    /** The scene host (lane LA's director's view of the scenes): view, busy, roamFart, startSession, playTalk, visit. */
    host: sceneHost,
    /** Ends the running session at once (back to the house). */
    endSessionNow: abortSession,
    /** Applies a live change to the running session (position, join, turns, break, room). */
    changeSession,
    /** The 12.3 spike: a session document that keeps growing while it plays (beats written ahead of the playhead). */
    async spike() {
      const registry = await registryReady();
      const kit = await loadKit(registry);
      const live = new kit.LiveSession({ him: DEFAULT_LOOK, dress: 'underwear', preset: 'day', seed: 99 });
      playback.pause();
      docs.load(live.doc);
      playback.seek(0);
      editor.set({ sceneView: true, lookThrough: live.opening.id });
      game.set({ phase: 'session' });
      playback.play();
      (window as unknown as { passOutLive: unknown }).passOutLive = live;
      return { audio: docs.store.getState().doc.timeline.audio.length, cuts: docs.store.getState().doc.timeline.cameraTrack.length };
    },
    state() {
      const w = roamWorld();
      const g = game.get();
      return {
        phase: g.phase, camMode: g.camMode, prompt: g.prompt, dialog: g.dialog ? { speaker: g.dialog.speaker, text: g.dialog.text } : null,
        player: w ? { x: w.player.x, z: w.player.z, yaw: w.player.yaw, clip: w.player.clip } : null,
        sophie: w ? { x: w.sophie.x, z: w.sophie.z, state: w.sophie.mode, activity: w.sophie.activity } : null,
        girls: w ? w.household.present().map((g) => ({ id: g.id, x: g.x, z: g.z, state: g.mode, activity: g.activity, spot: g.spot?.key ?? null })) : [],
        save: g.save, carrying: g.carrying, fridgeOpen: g.fridgeOpen, error: g.error,
        time: playback.get().time, playing: playback.get().playing,
      };
    },
  };
  (window as unknown as { passOut: typeof api }).passOut = api;
}
