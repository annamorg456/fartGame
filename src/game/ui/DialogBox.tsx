// Talk (docs/GAME_PLAN.md §4.1): a dialog box with a portrait, typewriter text and 2 to 4 choices (click, or the
// number keys once the text is out; Space finishes the text, and Space or Enter takes a lone "Next"). Each dialog
// mounts its own box (keyed), so the typewriter starts from the beginning without resetting state in an effect.
import { useEffect, useState } from 'react';
import { type Dialog, useGame } from '../world/store.ts';
import { expressionFor, Portrait } from './Portrait.tsx';
import { castOf } from './talk.ts';

const CHARS_PER_SECOND = 45;

export function DialogBox() {
  const dialog = useGame((s) => s.dialog);
  if (!dialog) return null;
  return <Box key={`${dialog.speaker}:${dialog.text}`} dialog={dialog} />;
}

function pick(dialog: Dialog, id: string): void {
  useGame.setState({ dialog: null });
  dialog.onPick(id);
}

function Box({ dialog }: { dialog: Dialog }) {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const start = performance.now();
    const id = window.setInterval(() => {
      const n = Math.floor(((performance.now() - start) / 1000) * CHARS_PER_SECOND);
      setShown(Math.min(dialog.text.length, n));
      if (n >= dialog.text.length) window.clearInterval(id);
    }, 30);
    return () => window.clearInterval(id);
  }, [dialog]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.code === 'Space' || e.code === 'Enter') {
        e.preventDefault();
        if (shown < dialog.text.length) setShown(dialog.text.length);
        else if (dialog.choices.length === 1) pick(dialog, dialog.choices[0]!.id);
        return;
      }
      const n = Number(e.key);
      const choice = Number.isInteger(n) ? dialog.choices[n - 1] : undefined;
      if (choice && shown >= dialog.text.length) pick(dialog, choice.id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dialog, shown]);
  const done = shown >= dialog.text.length;
  const who = castOf(dialog.speaker);
  return (
    <div className="dialog" data-testid="dialog">
      <div className="dialog-portrait" aria-hidden>
        {who ? <Portrait id={who} expression={expressionFor(dialog.text, who)} /> : dialog.speaker.slice(0, 1)}
      </div>
      <div className="dialog-body">
        <div className="dialog-speaker">{dialog.speaker}</div>
        <div className="dialog-text">{dialog.text.slice(0, shown)}</div>
        <div className={`dialog-choices${done ? '' : ' is-waiting'}`}>
          {dialog.choices.map((c, i) => (
            <button key={c.id} type="button" className="dialog-choice" data-testid={`choice-${c.id}`} disabled={!done}
              onClick={() => pick(dialog, c.id)}>
              <span className="hud-key">{i + 1}</span> {c.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
