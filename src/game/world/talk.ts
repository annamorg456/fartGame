// Talking to a girl (docs/GAME_PLAN.md §4.1): a line that fits her gas, mood and personality (lane LA's line pools,
// data/lines/**: never the same line twice in a row), two to three choices; the answers are small (a mood lift once in
// a while, what she likes to eat). The sister talks too, never about gas.
import type { GirlId } from '../core/contracts.ts';
import { pickLine, type LineMemory, type LineVars } from '../core/director/lines.ts';
import { withGirl } from '../core/gas.ts';
import { rand, seedOf } from '../core/random.ts';
import { FOODS } from '../data/foods.ts';
import { GIRLS } from '../data/girls.ts';
import { game } from './store.ts';

const lastCompliment = new Map<GirlId, number>();

/** The world's line memory (talks, feeds, sniffs): no line twice in a row for the same case and girl. */
export const lineMemory: LineMemory = {};

let draws = 0;

/** A line from the pools for `girl` (a fallback when her personality has none for the case). */
export function lineFor(key: string, girl: GirlId, fallback: string, vars: LineVars = {}): string {
  const save = game.get().save;
  const r = rand(seedOf('line', key, girl, save?.time ?? 0, draws++));
  return pickLine(key, girl, r, lineMemory, { him: save?.him.name || 'you', ...vars }) ?? fallback;
}

function opener(id: GirlId, gas: number, mood: number): string {
  if (id === 'chiara') return lineFor(mood >= 65 ? 'talk' : 'greet', id, 'Hey.');
  if (gas >= 45) return lineFor('talk_gassy', id, 'Something is brewing. Stand back. Or don\'t.');
  if (mood >= 70) return lineFor('talk_happy', id, 'Good mood today.');
  if (gas < 20) return lineFor('talk_hungry', id, 'I\'m hungry.');
  return lineFor('greet', id, 'Hey you.');
}

/** Opens the talk with `id` (the dialog box). */
export function talkTo(id: GirlId): void {
  const save = game.get().save;
  if (!save) return;
  const s = save.girls[id];
  const name = GIRLS[id].name;
  const taste = GIRLS[id].taste;
  const likes = taste.favourites.map((f) => FOODS[f].name.toLowerCase()).join(' or ');
  game.set({
    dialog: {
      speaker: name,
      text: opener(id, s.gas, s.mood),
      choices: [
        { id: 'food', label: 'What do you feel like eating?' },
        { id: 'nice', label: id === 'chiara' ? 'Glad you’re staying with us.' : 'You look nice today.' },
        { id: 'bye', label: 'Later.' },
      ],
      onPick: (pick) => {
        if (pick === 'food') {
          game.set({
            dialog: {
              speaker: name, text: `${likes[0]!.toUpperCase()}${likes.slice(1)}. Never ${FOODS[taste.refuses].name.toLowerCase()}. The fridge is right there.`,
              choices: [{ id: 'ok', label: 'On it.' }], onPick: () => undefined,
            },
          });
        } else if (pick === 'nice') {
          const now = game.get().save?.time ?? 0;
          const lifted = now - (lastCompliment.get(id) ?? -999) > 120;
          if (lifted) {
            lastCompliment.set(id, now);
            const lift = GIRLS[id].mood.compliment;
            game.patchSave((v) => withGirl(v, id, (g) => ({ ...g, mood: Math.min(100, g.mood + lift) })));
          }
          const text = id === 'chiara'
            ? (lifted ? 'Aw. Okay, you’re not the worst brother.' : lineFor('compliment_again', id, 'You said that already. Still nice, though.'))
            : lineFor(lifted ? 'compliment' : 'compliment_again', id, lifted ? 'Smooth. Keep talking like that.' : 'You said that already. Still nice, though.');
          game.set({ dialog: { speaker: name, text, choices: [{ id: 'ok', label: 'Smirk back.' }], onPick: () => undefined } });
        }
      },
    },
  });
}
