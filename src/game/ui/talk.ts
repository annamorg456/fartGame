// Talk scenes in the dialog box (docs/GAME_PLAN.md §4.1): each line in turn (portrait, typewriter text, "Next"), the
// last one with the scene's choices; resolves with the picked choice id (null without choices). The stub host and the
// requests use it; LB's playTalk places the cast in the room and can reuse it for the lines. Not React: it drives the
// game store's dialog, which ui/DialogBox.tsx shows.
import type { CastId, TalkScene } from '../core/contracts.ts';
import { GIRLS } from '../data/girls.ts';
import { GUYS } from '../data/guys.ts';
import { game } from '../world/store.ts';

/** A cast member's display name ({him}: the save's name). */
export function castName(id: CastId): string {
  if (id === 'him') return game.get().save?.him.name || 'You';
  if (id in GIRLS) return GIRLS[id as keyof typeof GIRLS].name;
  return GUYS[id as keyof typeof GUYS]?.name ?? id;
}

/** The cast id a dialog's speaker name belongs to (portraits). */
export function castOf(speaker: string): CastId | null {
  for (const g of Object.values(GIRLS)) if (g.name === speaker) return g.id;
  for (const g of Object.values(GUYS)) if (g.name === speaker) return g.id;
  return speaker === (game.get().save?.him.name || 'You') ? 'him' : null;
}

let playing = 0;

/** A talk scene is on screen (the director waits). */
export const talkPlaying = (): boolean => playing > 0;

/** Plays the scene's lines in the dialog box; resolves with the picked choice (or null). */
export function playTalkInDialog(scene: TalkScene): Promise<string | null> {
  playing++;
  return new Promise((resolve) => {
    const done = (id: string | null): void => {
      playing--;
      resolve(id);
    };
    const show = (i: number): void => {
      const line = scene.lines[i];
      if (!line) {
        done(null);
        return;
      }
      const last = i === scene.lines.length - 1;
      const choices = last && scene.choices?.length ? scene.choices : [{ id: '__next', label: last ? 'Okay.' : 'Next' }];
      game.set({
        dialog: {
          speaker: castName(line.who), text: line.text, choices,
          onPick: (id) => {
            if (!last) show(i + 1);
            else done(id === '__next' ? null : id);
          },
        },
      });
    };
    show(0);
  });
}
