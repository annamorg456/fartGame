// The lean runtime's dev/test hooks (window.passOut, the same shape as the studio runtime's src/game/dev/devHooks.ts,
// so tools/gameSmoke.mjs and tools/gamePerf.mjs drive both): start a game, press keys, read the state, force what is
// random (a fart), skip game time, the perf numbers, a frame capture. Dev server, or a production build with ?perf.
import type { ActivityId, FartGirlId, GirlId, SessionRequest } from '../core/contracts.ts';
import { advance } from '../core/gas.ts';
import { DEFAULT_LOOK, newSave } from '../core/save.ts';
import type { DressLevel, FoodId, ToleranceId } from '../core/types.ts';
import { ACTIVITIES } from '../data/activities.ts';
import { input } from '../world/input.ts';
import { setPlaySettings } from '../world/playSettings.ts';
import { useSessionUi } from '../world/sessionUi.ts';
import { game } from '../world/store.ts';
import { loadStats } from './assets.ts';
import { abortSession, enterRoam, playBedtime, roamNow, scenePlayer, sessionNow, startSession, startSniff } from './flow.ts';
import { leanHost } from './host.ts';
import { STAGED } from './sophie.ts';
import { leanWorld } from './world.ts';

let captureWanted: ((url: string) => void) | null = null;

/** Called by the world right after it drew a frame (the drawing buffer is still there in the same task). */
export function afterFrame(canvas: HTMLCanvasElement): void {
  if (!captureWanted) return;
  const done = captureWanted;
  captureWanted = null;
  done(canvas.toDataURL('image/png'));
}

export function installLeanDevHooks(): void {
  const api = {
    engine: 'lean' as const,
    game,
    input,
    host: leanHost,
    session: () => useSessionUi.getState(),
    /** The scene clock (the smoke check's cut scene marks): the cut scene's or the session's part. */
    playback: { get: () => ({ time: scenePlayer()?.t ?? 0, playing: !!scenePlayer() && !scenePlayer()!.paused }) },
    /** The cut scene's or session's player (probes pause it, set its time and look from their own camera). */
    cut: () => scenePlayer(),
    capture: (_scale = 1): Promise<string> => new Promise((resolve) => {
      captureWanted = resolve;
    }),
    /** E3C: who is drawn now (a name a character in the scene; twice the same name would be a leftover). */
    shown: (): string[] => (leanWorld()?.scene.children ?? []).filter((o) => o.visible && o.name.endsWith('-shadow')).map((o) => o.name.slice(0, -7)),
    perf: () => leanWorld()?.stats() ?? null,
    /** The frame work (ms) of the last `n` frames: logic + draw + the GPU's finish with ?benchSync (the perf gate). */
    frameWork: (n: number) => leanWorld()?.recentWork(n) ?? [],
    /** The lean world (debugging). */
    world: () => leanWorld(),
    /** Free roam (its camera, his storey: the screenshot tours). */
    roam: () => roamNow(),
    /** The compiled GPU programs (name and the start of their cache key). */
    programs: () => (leanWorld()?.renderer.gl.info.programs ?? []).map((pr) => `${pr.name} | ${String((pr as unknown as { cacheKey: string }).cacheKey).slice(0, 160)}`),
    loading: () => game.get().phase === 'loading' || loadStats.pending > 0,
    autoBar: (on: boolean) => setPlaySettings({ autoBar: on }),
    quickStart(o: { tolerance?: ToleranceId; dress?: DressLevel } = {}): Promise<void> {
      return enterRoam(newSave({ him: DEFAULT_LOOK, tolerance: o.tolerance ?? 'average', dress: o.dress ?? 'dressed', seed: 12345 }));
    },
    /**
     * Puts him at (x, z) facing `yaw` (degrees); `level` 1 upstairs, 0 the ground floor (default: where he is). Resolves
     * once that storey is loaded and he is there.
     */
    async teleport(x: number, z: number, yaw = 0, level?: 0 | 1): Promise<void> {
      const r = roamNow();
      if (!r) return;
      if (level !== undefined && level !== r.level) {
        await r.ensureLevel(level);
        r.toLevel(level);
      }
      const nav = leanWorld()?.house?.navOf(r.level);
      const p = nav?.nearestWalkable(x, z) ?? { x, z };
      r.player.x = p.x;
      r.player.z = p.z;
      r.player.yaw = (yaw * Math.PI) / 180;
      r.camera.yaw = r.player.yaw;
    },
    forceFart(girl: FartGirlId = 'sophie'): void {
      const r = roamNow();
      if (!r) return;
      if (girl === 'sophie') {
        r.fart('strong');
        return;
      }
      // E2A: another girl (seated: she gets up first).
      const g = r.girls.here(girl);
      if (g && !r.fartGirl(g, 'strong')) {
        const src = r.girls.source(g);
        if (src) r.release(src, 'strong');
      }
    },
    /** The Sniff cut scene of a staging straight away (tools/sniffCut.mjs): Sophie's stove, couch, couch_up, or a friend's `spot:<key>`. */
    async sniffCut(staging: string, answer: 'enjoy' | 'cough' = 'enjoy', girl: FartGirlId = 'kiki'): Promise<boolean> {
      const r = roamNow();
      if (!r) return false;
      const spot = staging.startsWith('spot:') ? staging.slice(5) : undefined;
      const id = spot ? girl : 'sophie';
      if (spot && !r.girls.here(girl)) await api.bringIn(girl, 'phone');
      r.lastFart = {
        girl: id, spot, at: performance.now() / 1000, activity: staging === 'stove' ? 'cook' : staging === 'fridge' ? 'fridge' : 'phone',
        x: r.player.x, z: r.player.z, yaw: 0, stood: staging === 'couch_up', kind: answer === 'cough' ? 'deadly' : 'strong',
      } as NonNullable<typeof r.lastFart>;
      await startSniff();
      return game.get().phase === 'cutscene';
    },
    stock(food: FoodId): void {
      game.patchSave((s) => (s.fridge.includes(food) ? s : { ...s, fridge: [...s.fridge, food] }));
    },
    skip(minutes: number): void {
      game.patchSave((s) => advance(s, minutes));
    },
    sophieTo(activity: ActivityId): void {
      const r = roamNow();
      if (r) r.sophie.goTo(activity, leanWorld()?.house?.nav ?? null, game.get().save?.time ?? 0);
    },
    girlTo(girl: GirlId, activity: ActivityId): void {
      if (girl === 'sophie') {
        api.sophieTo(activity);
        return;
      }
      const r = roamNow();
      r?.girls.here(girl)?.goTo(activity, r.girls.household.world());
    },
    /** Puts Sophie straight into an activity (no walk); null when the lean runtime has no staging for it (E1: 4). */
    girlPlace(girl: GirlId, activity: ActivityId): { x: number; z: number } | null {
      const r = roamNow();
      if (r && girl !== 'sophie') {
        // E2A: a girl in the house, straight into an activity at a free spot of it.
        const g = r.girls.here(girl);
        if (!g || !g.settle(r.girls.household.world(), activity, (game.get().save?.time ?? 0) + 60)) return null;
        return { x: g.x, z: g.z };
      }
      if (!r || girl !== 'sophie' || !STAGED.includes(activity)) return null;
      r.sophie.place(activity, game.get().save?.time ?? 0, 60);
      return { x: r.sophie.x, z: r.sophie.z };
    },
    /**
     * E3C: Sophie into an activity for a scripted step: a girl who holds her spot (the sister on that couch seat) is put
     * somewhere else first. Throws when she is not there after all.
     */
    sophieAt(activity: ActivityId): { x: number; z: number } {
      const r = roamNow();
      if (!r) throw new Error('sophieAt: not in free roam');
      const key = ACTIVITIES[activity].spots[0]?.key;
      const time = game.get().save?.time ?? 0;
      for (const g of r.girls.present()) {
        if (!key || g.spot?.key !== key) continue;
        const free = (['window', 'read', 'phone', 'tv'] as const).some((a) => a !== activity && g.settle(r.girls.household.world(), a, time + 120) && g.spot?.key !== key);
        if (!free) throw new Error(`sophieAt: ${g.id} holds ${key} and has nowhere else to go`);
      }
      const at = api.girlPlace('sophie', activity);
      if (!at || r.sophie.activity !== activity) throw new Error(`sophieAt: she is at ${r.sophie.activity}, not ${activity}`);
      return at;
    },
    /** E2A: a girl comes in through the front door (resolves at her first activity) or leaves. */
    visit: (girl: GirlId, arrive = true): Promise<void> => roamNow()?.girls.household.visit(girl, arrive) ?? Promise.resolve(),
    /** E2A: a girl in the house now, settled at once (no walk from the door). */
    async bringIn(girl: GirlId, activity: ActivityId): Promise<{ x: number; z: number } | null> {
      const r = roamNow();
      const g = r ? await r.girls.household.ensure(girl) : null;
      if (!r || !g || !g.settle(r.girls.household.world(), activity, (game.get().save?.time ?? 0) + 120)) return null;
      return { x: g.x, z: g.z };
    },
    clockTo(minuteOfDay: number): void {
      const s = game.get().save;
      if (!s) return;
      const now = ((s.time % 1440) + 1440) % 1440;
      api.skip((minuteOfDay - now + 1440) % 1440);
    },
    startSession: (req: SessionRequest) => startSession(req),
    /** Bedtime's scenes: one of the two nights straight away, or ('ask') from her question. */
    bedScene(which: 'ask' | 'charger' | 'pillow'): void {
      void playBedtime(which === 'ask' ? {} : { night: which });
    },
    sessionNow(req: SessionRequest): void {
      void startSession(req);
    },
    endSessionNow: abortSession,
    state() {
      const r = roamNow();
      const g = game.get();
      const sophie = r ? { x: r.sophie.x, z: r.sophie.z, state: r.sophie.mode, activity: r.sophie.activity } : null;
      return {
        phase: g.phase, camMode: g.camMode, prompt: g.prompt, dialog: g.dialog ? { speaker: g.dialog.speaker, text: g.dialog.text } : null,
        player: r ? { x: r.player.x, z: r.player.z, yaw: r.player.yaw, clip: r.player.clip, level: r.level, room: leanHost.view().him.room } : null,
        sophie, girls: [
          ...(sophie ? [{ id: 'sophie', ...sophie, spot: r?.sophie.spotKey ?? null }] : []),
          ...(r?.girls.present().map((g) => ({ id: g.id, x: g.x, z: g.z, state: g.mode, activity: g.activity, spot: g.spot?.key ?? null })) ?? []),
        ],
        save: g.save, carrying: g.carrying, fridgeOpen: g.fridgeOpen, error: g.error,
        time: scenePlayer()?.t ?? 0, playing: !!scenePlayer(), session: !!sessionNow(),
      };
    },
  };
  (window as unknown as { passOut: typeof api }).passOut = api;
}
