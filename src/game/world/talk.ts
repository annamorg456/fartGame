// Talking to a girl (docs/GAME_PLAN.md §4.1; docs/GAME_FEEDBACK.md 2 and 8): a short cycle in the dialog box. Her
// opener fits her gas, mood and personality (the line pools, data/lines/**: never the same line twice in a row); his
// replies fit what she said (data/lines/replies.ts, three of a set, varied); her answer follows the reply he picked;
// then, with gas, "I have a storm coming" and his answer ("Don't worry, I won't get mad at a bit of gas", ...), her last
// word, and she gets up and farts (the runtime's talk-fart hook: she stands, turns her back to him, farts, the Sniff
// prompt shows). Without gas she says she is empty (feed her). The sister talks too, never about gas, never farts.
import type { GirlId } from '../core/contracts.ts';
import { pickLine, type LineMemory, type LineVars } from '../core/director/lines.ts';
import { withGirl } from '../core/gas.ts';
import { rand, seedOf, type Rand } from '../core/random.ts';
import { endsInStorm, openerKey, pickReplies, STORM_GAS, topicFor, type ReplyNext, type ReplyOption, type TalkTopic } from '../core/talk.ts';
import { FOODS } from '../data/foods.ts';
import { GIRLS } from '../data/girls.ts';
import { REPLIES } from '../data/lines/replies.ts';
import { startErrand } from './attention.ts';
import { game } from './store.ts';

const lastLift = new Map<GirlId, number>();
/** Game minute of each girl's last talk storm (core/talk.ts STORM_COOLDOWN). */
const lastStorm = new Map<GirlId, number>();
/** Game minutes between two mood lifts from talking to the same girl (no farming compliments). */
const LIFT_COOLDOWN = 120;

/** The world's line memory (talks, feeds, sniffs): no line twice in a row for the same case and girl. */
export const lineMemory: LineMemory = {};

let draws = 0;

/** A line from the pools for `girl` (a fallback when her personality has none for the case). */
export function lineFor(key: string, girl: GirlId, fallback: string, vars: LineVars = {}): string {
  const save = game.get().save;
  const r = rand(seedOf('line', key, girl, save?.time ?? 0, draws++));
  return pickLine(key, girl, r, lineMemory, { him: save?.him.name || 'you', ...vars }) ?? fallback;
}

/** The runtime's "she gets up and farts now" at the end of a talk; returns false when it cannot (then nothing happens). */
export type TalkFartHook = (girl: GirlId) => boolean;
let talkFartHook: TalkFartHook | null = null;

/** Set by the runtime that can stage the talk's fart (the lean free roam); null clears it. */
export function setTalkFartHook(hook: TalkFartHook | null): void {
  talkFartHook = hook;
}

function talkRand(id: GirlId): Rand {
  return rand(seedOf('talk', id, game.get().save?.time ?? 0, draws++));
}

const OPENER_FALLBACK: Record<TalkTopic, string> = {
  greet: 'Hey you.', hungry: 'I\'m hungry.', happy: 'Good mood today.', gassy: 'Something is brewing. Stand back. Or don\'t.',
  sister: 'Hey.',
};

/** Shows her line with his replies; `then` gets the picked reply. */
function say(id: GirlId, text: string, replies: ReplyOption[], then: (reply: ReplyOption) => void): void {
  game.set({
    dialog: {
      speaker: GIRLS[id].name,
      text,
      choices: replies.map((o, i) => ({ id: String(i), label: o.label })),
      onPick: (pick) => {
        const reply = replies[Number(pick)];
        if (reply) then(reply);
      },
    },
  });
}

/** A small mood lift, at most once per LIFT_COOLDOWN game minutes per girl; true when it lifted. */
function lift(id: GirlId, amount: number): boolean {
  const now = game.get().save?.time ?? 0;
  if (now - (lastLift.get(id) ?? -999) <= LIFT_COOLDOWN) return false;
  lastLift.set(id, now);
  game.patchSave((v) => withGirl(v, id, (g) => ({ ...g, mood: Math.min(100, g.mood + amount) })));
  return true;
}

/** Her answer to his reply (day, compliment, tease, food). */
function answerTo(id: GirlId, next: ReplyNext): string {
  switch (next) {
    case 'compliment': {
      const lifted = lift(id, GIRLS[id].mood.compliment);
      if (id === 'chiara') return lifted ? 'Aw. Okay, you\'re not the worst brother.' : 'You said that already. Still nice, though.';
      return lineFor(lifted ? 'compliment' : 'compliment_again', id, lifted ? 'Smooth. Keep talking like that.' : 'You said that already. Still nice, though.');
    }
    case 'tease':
      return lineFor('talk_tease_back', id, 'Careful.');
    case 'food': {
      const taste = GIRLS[id].taste;
      const likes = taste.favourites.map((f) => FOODS[f].name.toLowerCase()).join(' or ');
      const line = lineFor('talk_food', id, `${likes}.`, { food: likes });
      return `${line.charAt(0).toUpperCase()}${line.slice(1)} Never ${FOODS[taste.refuses].name.toLowerCase()}.`;
    }
    default:
      return lineFor('talk_day', id, 'Not bad.');
  }
}

/** The storm: her warning, his replies, her last word, then she gets up and farts. `before` is her line ahead of it. */
function storm(id: GirlId, before = ''): void {
  const warning = lineFor('storm', id, 'I have a storm coming.');
  say(id, before ? `${before}\n${warning}` : warning, pickReplies(REPLIES.storm!, talkRand(id)), (reply) => {
    if (reply.next === 'storm_hold') {
      // He asked her to hold it: she does (no fart now; the gas stays in her).
      game.set({ dialog: null });
      game.toast(`${GIRLS[id].name}: "${lineFor('storm_hold', id, 'Fine. Later.')}"`, 3.5);
      return;
    }
    const dare = reply.next === 'storm_dare';
    lastStorm.set(id, game.get().save?.time ?? 0);
    if (!dare) lift(id, Math.max(1, Math.round(GIRLS[id].mood.compliment / 2)));
    const last = lineFor(dare ? 'storm_dare' : 'storm_ok', id, dare ? 'You asked for it.' : 'Good. Here it comes.');
    game.set({ dialog: null });
    game.toast(`${GIRLS[id].name}: "${last}"`, 3.5);
    talkFartHook?.(id);
  });
}

/** The end without a storm: her answer (and, with no gas, that she is empty), then his closing reply. */
function close(id: GirlId, answer: string): void {
  // "Feed me" only when she really is low (with gas and no storm this time, the talk just ends).
  const gas = game.get().save?.girls[id].gas ?? 0;
  const low = id === 'chiara' || gas >= STORM_GAS ? '' : lineFor('talk_low', id, 'Feed me and come back later.');
  if (low) startErrand(id);
  say(id, low ? `${answer}\n${low}` : answer, pickReplies(REPLIES.close!, talkRand(id), 2), () => {
    game.set({ dialog: null });
    if (id === 'chiara') game.toast(`Chiara: "${lineFor('talk_bye', id, 'Later.')}"`, 3);
  });
}

/** Opens the talk with `id` (the dialog box): the whole cycle. */
export function talkTo(id: GirlId): void {
  const save = game.get().save;
  if (!save) return;
  const s = save.girls[id];
  const topic = topicFor(id, s.gas, s.mood);
  const opener = lineFor(openerKey(topic, s.mood), id, OPENER_FALLBACK[topic]);
  say(id, opener, pickReplies(REPLIES[topic]!, talkRand(id)), (reply) => {
    if (reply.next === 'storm') {
      storm(id);
      return;
    }
    const answer = answerTo(id, reply.next);
    // "I'll get you something": nothing else starts while he does.
    if (reply.next === 'food') startErrand(id);
    const now = game.get().save;
    const gas = now?.girls[id].gas ?? 0;
    // A storm by chance only (a fuller tank makes it likelier), never right after the last one.
    // (The tutorial's coach promises it: there it is no chance; the Sniff comes next.)
    const promised = game.get().tutorial && id !== 'chiara' && gas >= STORM_GAS;
    if (promised || endsInStorm(id, gas, (now?.time ?? 0) - (lastStorm.get(id) ?? -9999), talkRand(id)())) storm(id, answer);
    else close(id, answer);
  });
}

/** A new world (the tutorial's end, engine/tutorial.ts): no mood-lift or storm cooldown and no line memory carried over. */
export function forgetTalks(): void {
  lastLift.clear();
  lastStorm.clear();
  for (const key of Object.keys(lineMemory)) delete lineMemory[key];
}
