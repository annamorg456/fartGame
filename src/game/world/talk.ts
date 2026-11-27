// Talking to a girl (docs/GAME_PLAN.md §4.1): a line that fits her gas, mood and personality, two to three choices;
// the answers are small (a mood lift once in a while, what she likes to eat). Lane LB's stand-in: lane LA's line pools
// (data/lines/**) and dialog replace these lines at the merge. The sister talks too, never about gas.
import type { GirlId } from '../core/contracts.ts';
import { withGirl } from '../core/gas.ts';
import { FOODS, tasteOf } from '../data/foods.ts';
import { GIRL_LOOKS } from '../data/girlLooks.ts';
import { game } from './store.ts';

const lastCompliment = new Map<GirlId, number>();

function opener(id: GirlId, gas: number, mood: number): string {
  if (id === 'chiara') {
    return mood >= 65 ? 'Hey. Your girlfriend is fun. My friends would like her.' : "I'm just here for the wifi. And the fridge. Don't mind me.";
  }
  if (gas >= 45) {
    return {
      sophie: "I'm so full. Something's brewing in there... don't look at me like that.",
      kiki: 'I ate something weird and now my stomach is doing a drum solo. Stand back. Or don’t.',
      elena: 'I could end you right now. I’m serious. I had a lot of eggs.',
      maya: 'Um. I should maybe sit somewhere far from people for a bit...',
    }[id];
  }
  if (mood >= 70) {
    return {
      sophie: 'Hey you. Feed me something good and maybe I will make it worth your while.',
      kiki: 'You again! Hi! What are we doing? Something dumb? Say yes.',
      elena: 'You look like someone who can’t take a hit. Want to find out?',
      maya: 'Oh, hi. I like it here. It’s cozy.',
    }[id];
  }
  return {
    sophie: "I'm a bit bored. And hungry. Mostly hungry.",
    kiki: 'Bored bored bored. Is there snacks?',
    elena: 'Your fridge is a disgrace. Fix it.',
    maya: 'I’m okay. Just a bit hungry, I think.',
  }[id];
}

/** Opens the talk with `id` (the dialog box). */
export function talkTo(id: GirlId): void {
  const save = game.get().save;
  if (!save) return;
  const s = save.girls[id];
  const name = GIRL_LOOKS[id].name;
  const taste = tasteOf(id);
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
            game.patchSave((v) => withGirl(v, id, (g) => ({ ...g, mood: Math.min(100, g.mood + 4) })));
          }
          game.set({
            dialog: {
              speaker: name, text: lifted ? (id === 'chiara' ? 'Aw. Okay, you’re not the worst brother.' : 'Smooth. Keep talking like that.') : 'You said that already. Still nice, though.',
              choices: [{ id: 'ok', label: 'Smirk back.' }], onPick: () => undefined,
            },
          });
        }
      },
    },
  });
}

/** S1's talk (the screens' hook). */
export function talkToSophie(): void {
  talkTo('sophie');
}
