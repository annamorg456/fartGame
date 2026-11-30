// The running 3D world's services for the screens and the logic both runtimes share (E1: the studio runtime and the
// lean engine, src/game/engine): who is home (the HUD, the fridge), the best hit's replay (the result card), the audio
// bus for the game's own sounds (music, UI); E2A (E2's design): the scene host lane LA's director runs on, the default
// session hooks (the escalation questions), holding the playback (the pause menu, a request screen), dropping a
// half-played session (Save and quit), the volume and the quality. Each runtime fills it in when it starts; the screens
// and LA's runtime never import a runtime. No React.
import type { ChapterId, GirlId, SceneHost, SessionHooks, SessionRequest } from '../core/contracts.ts';
import type { QualityLevel } from '../core/settings.ts';

/** What the scene host cannot know (lane LA's progress): the chapter and the story flags. */
export interface StoryState {
  chapter: () => ChapterId;
  flags: () => readonly string[];
}

/** The game's host: the contract's SceneHost plus who drives the friends' visits. */
export interface GameSceneHost extends SceneHost {
  /** On: the director brings and sends the friends (the local visit plan stays off); off: the local plan runs. */
  driveVisits(on: boolean): void;
  /** Resolves true once he is settled (world/attention.ts), false when the game was left or `seconds` passed first. */
  settled?(seconds?: number): Promise<boolean>;
}

export interface RuntimeBridge {
  /** The girls in the house now. */
  home(): GirlId[];
  /** Replays the session's best hit (its time on the session's clock); null: no replay. */
  replay: ((bestAt: number) => Promise<void>) | null;
  /** The audio context and the bus to play into (null before the first gesture or without Web Audio). */
  audio(): { ctx: AudioContext; out: AudioNode } | null;
  /** The scene host for LA's director (with the story's chapter and flags); null: no 3D world. */
  createHost: ((story: StoryState) => GameSceneHost) | null;
  /** Every session's default hooks (the escalation questions), or null. */
  setDefaultSessionHooks(fn: ((req: SessionRequest) => SessionHooks) | null): void;
  /** Holds (`true`) or releases the scene's playback; returns whether it was playing when held. */
  holdPlayback(on: boolean): boolean;
  /** Drops a session left half way (Save and quit from the pause menu). */
  dropSession(): void;
  /** The master volume (0–1). */
  setVolume(v: number): void;
  /** The settings' quality level. */
  setQuality(q: QualityLevel): void;
}

let current: RuntimeBridge = {
  home: () => [], replay: null, audio: () => null, createHost: null, setDefaultSessionHooks: () => undefined,
  holdPlayback: () => false, dropSession: () => undefined, setVolume: () => undefined, setQuality: () => undefined,
};

export const bridge = {
  get: (): RuntimeBridge => current,
  set(patch: Partial<RuntimeBridge>): void {
    current = { ...current, ...patch };
  },
};
