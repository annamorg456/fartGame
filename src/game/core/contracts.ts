// The contract between the parallel lanes (docs/GAME_LANES.md): the ids and interfaces that lane LA (logic and
// screens) and lane LB (3D scenes) build against at the same time, so neither waits for the other. Pure types and a
// few constants; no logic, no React. LA calls the SceneHost and reads WorldView; LB implements them.
//
// Changing it: additive only (a new union member, a new optional field), inside your lane's block at the end of this
// file, and written down in your notes under "Contract changes". Never rename or remove what is here. Lane LC
// reconciles the two at the merge.
import type { FoodId } from './types.ts';

// ---- People (docs/GAME_PLAN.md §2, §9) ----

/** Every girl. Chiara is the sister: story only, never in a session, a sniff, a fart or a fart cut scene. */
export type GirlId = 'sophie' | 'chiara' | 'kiki' | 'elena' | 'maya';
export const GIRL_IDS: readonly GirlId[] = ['sophie', 'chiara', 'kiki', 'elena', 'maya'];
/** The girls who fart, get sniffed and are in sessions: everyone but the sister. */
export type FartGirlId = Exclude<GirlId, 'chiara'>;
export const FART_GIRL_IDS: readonly FartGirlId[] = ['sophie', 'kiki', 'elena', 'maya'];
export const SISTER = 'chiara' as const;
export const isFartGirl = (id: GirlId): id is FartGirlId => id !== SISTER;

/** The other guys (chapters 3 to 5): fellow victims, rivals, judges. They never fart. */
export type GuyId = 'luca' | 'marco';
export const GUY_IDS: readonly GuyId[] = ['luca', 'marco'];
/** Anyone who can stand in a scene or speak a line. */
export type CastId = GirlId | GuyId | 'him';

export type Personality = 'teaser' | 'competitive' | 'shy' | 'chaotic' | 'sister';

// ---- Time and places ----

export type TimeOfDay = 'morning' | 'day' | 'evening' | 'night';
/** Minute of the day each period starts (night runs past midnight to 06:00). */
export const TIME_OF_DAY_START: Readonly<Record<TimeOfDay, number>> = { morning: 360, day: 660, evening: 1020, night: 1320 };

/**
 * The house's rooms (the cells of `public/assets/rooms/house`, src/rooms/cells.ts) and, since W1, the upper floor's
 * (the cells of `room.house_upper`: data/upstairs.ts; only the lean runtime has them).
 */
export type RoomId = 'living' | 'kitchen' | 'bedroom' | 'bathroom' | 'gameroom' | 'corridor' | 'entrance'
  | 'landing' | 'upper_hall' | 'chiara_room' | 'upper_bathroom' | 'guest_room';

/** Everything a girl can be doing in free roam (S1 built cook, tv, phone, fridge; LB adds the rest). */
export type ActivityId =
  | 'cook' | 'tv' | 'phone' | 'fridge' | 'eat' | 'wash_up' | 'game_desk' | 'read' | 'stretch' | 'laundry' | 'call'
  | 'mirror' | 'window' | 'bed_phone' | 'sleep' | 'away';

/** Where a Sniff cut scene is staged (at least six by the end of LB). */
export type SniffStaging = 'stove' | 'fridge' | 'couch' | 'desk' | 'bed' | 'window' | 'table' | 'sink' | 'mirror' | 'laundry';

// ---- Sessions (§5, §7.1) ----

/** How a session starts (§5). */
export type SituationId =
  | 'want_more' | 'passing_fart' | 'floor_rest' | 'dinner' | 'movie_night' | 'gaming' | 'bedtime' | 'hide_seek'
  | 'board_game' | 'dare' | 'contest' | 'clinic' | 'duel' | 'finale';

/** His position in a session; each has its film camera set and a POV (off with Bare). */
export type PositionId =
  | 'floor_facesit' | 'real_sit' | 'couch_sit' | 'bed_facesit' | 'all_fours' | 'behind_chair' | 'hip_sniff' | 'seat_box'
  | 'dutch_oven' | 'fart_box' | 'gas_mask' | 'passing'
  // Bedtime, both lying flat: his face on her butt as a pillow; the same under the duvet.
  | 'bed_pillow' | 'dutch_flat';

export const POSITION_LABEL: Readonly<Record<PositionId, string>> = {
  floor_facesit: 'face-sit on the floor', real_sit: 'the full sit', couch_sit: 'sitting on him on the couch',
  bed_facesit: 'face-sit on the bed', all_fours: 'on all fours', behind_chair: 'behind the chair', hip_sniff: 'the hip sniff',
  seat_box: 'the seat box', dutch_oven: 'the dutch oven', fart_box: 'the fart box', gas_mask: 'the gas mask', passing: 'a passing one',
  bed_pillow: 'her butt as his pillow', dutch_flat: 'the dutch oven, flat on their stomachs',
};

/** What a session is for: the normal faint, or a request's own goal (§8). */
export type SessionMode = 'faint' | 'rate' | 'guess' | 'duel';

export type HitZoneId = 'dud' | 'weak' | 'normal' | 'strong' | 'deadly';

/** A live change inside a running session (the escalation answers, §5). */
export type SessionChange =
  | { kind: 'position'; to: PositionId }
  | { kind: 'join'; girl: FartGirlId }
  | { kind: 'turns' }
  // All the session's girls on him at the same time (engine/together.ts).
  | { kind: 'together' }
  | { kind: 'break'; seconds: number }
  | { kind: 'room'; to: RoomId; position: PositionId };

/** What the escalation logic sees of a running session. */
export interface SessionView {
  situation: SituationId;
  position: PositionId;
  mode: SessionMode;
  girls: { id: FartGirlId; gas: number; mood: number }[];
  /** His meter 0–100. */
  meter: number;
  farts: number;
  seconds: number;
  /** Question ids already asked in this session. */
  asked: readonly string[];
}

export interface EscalationChoice {
  id: string;
  label: string;
  /** null: nothing changes ("keep going"). */
  change: SessionChange | null;
  /** Mood change for the girl who asked. */
  mood?: number;
}

export interface EscalationQuestion {
  id: string;
  speaker: FartGirlId;
  text: string;
  choices: EscalationChoice[];
}

/** A session to start. The scene sets it up (she walks over, he lies down, the box comes out) and runs it. */
export interface SessionRequest {
  situation: SituationId;
  position: PositionId;
  girls: FartGirlId[];
  guys?: GuyId[];
  room?: RoomId;
  mode?: SessionMode;
  /** All its girls on him at once from the start (free play; in a session: the 'together' change). */
  together?: true;
}

/** Hooks the logic gives a running session. */
export interface SessionHooks {
  /** Called between farts; a question pauses the session until it is answered. */
  ask?(view: SessionView): EscalationQuestion | null;
  /** Every fart as it lands (the rating and guessing games use these). */
  onFart?(fart: { girl: FartGirlId; zone: HitZoneId; kind: string; stink: number; food: FoodId | null }): void;
}

export interface SessionOutcome {
  outcome: 'fainted' | 'survived' | 'done';
  farts: number;
  deadly: number;
  longestRun: number;
  seconds: number;
  girls: FartGirlId[];
  position: PositionId;
}

// ---- The world as the director sees it (§9.1) ----

export interface GirlView {
  id: GirlId;
  /** In the house now (Sophie and Chiara live there; the friends drop by). */
  home: boolean;
  activity: ActivityId | null;
  room: RoomId | null;
  gas: number;
  mood: number;
  flavour: FoodId | null;
}

export type ChapterId = 1 | 2 | 3 | 4 | 5 | 'free';

export interface WorldView {
  /** Game minutes since day 1, 00:00. */
  time: number;
  day: number;
  /** 0 = Monday … 6 = Sunday. */
  weekday: number;
  timeOfDay: TimeOfDay;
  chapter: ChapterId;
  girls: GirlView[];
  him: { room: RoomId | null; meter: number; asleep: boolean };
  /** Story and unlock flags (LA's progress). */
  flags: readonly string[];
}

// ---- The director's output (§9.1) ----

export type RequestId =
  | 'contest_training' | 'guess_food' | 'sniff_challenge' | 'smell_clinic' | 'box_roulette' | 'laundry_roulette'
  | 'hide_seek' | 'truth_dare';

/** One drawn event. `card` is the deck card's id (cooldowns, the variety simulation). */
export type GameEvent =
  | { card: string; kind: 'roam_fart'; girl: FartGirlId }
  | { card: string; kind: 'situation'; request: SessionRequest; /** she asks first (a dialog), else it just starts */ ask: boolean }
  | { card: string; kind: 'request'; request: RequestId; girl: FartGirlId }
  | { card: string; kind: 'visit'; girl: GirlId; arrive: boolean }
  | { card: string; kind: 'talk'; scene: TalkScene }
  | { card: string; kind: 'story'; beat: string }
  | { card: string; kind: 'rare'; rare: string };

/** A short talk or story scene: who stands where, the lines (shown in the dialog box), an optional last choice. */
export interface TalkScene {
  room: RoomId;
  cast: CastId[];
  lines: { who: CastId; text: string }[];
  choices?: { id: string; label: string }[];
}

// ---- The scene side (LB implements it; LA's director calls it) ----

export interface SceneHost {
  /** The world now. */
  view(): WorldView;
  /** A cut scene, a session or a talk scene is playing (the director waits). */
  busy(): boolean;
  /** She farts now during her activity; the Sniff prompt and its cut scene follow. */
  roamFart(girl: FartGirlId): void;
  /** Sets up the situation and runs the session to its end (the result card included). */
  startSession(req: SessionRequest, hooks?: SessionHooks): Promise<SessionOutcome>;
  /** Plays a talk or story scene; resolves with the picked choice id (or null). */
  playTalk(scene: TalkScene): Promise<string | null>;
  /** A girl arrives at the front door or leaves through it. */
  visit(girl: GirlId, arrive: boolean): Promise<void>;
}

// ---- LA additions (additive only; note each in game-runner/notes/LA.md) ----

// ---- LB additions (additive only; note each in game-runner/notes/LB.md) ----

// ---- LC additions (additive only; note each in game-runner/notes/LC.md) ----

/** The tolerance duel's result (mode 'duel'; merged into SessionOutcome above): the rival out first, him, or a draw. */
export interface SessionOutcome {
  duel?: 'won' | 'lost' | 'draw';
}
