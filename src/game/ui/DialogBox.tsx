// Talk (docs/GAME_PLAN.md §4.1): a dialog box with a portrait, typewriter text and 2 to 4 choices (click, or the
// number keys once the text is out; Space finishes the text).
import { useEffect, useState } from 'react';
import { useGame } from '../world/store.ts';

const CHARS_PER_SECOND = 45;

export function DialogBox() {
  const dialog = useGame((s) => s.dialog);
  const [shown, setShown] = useState(0);
  useEffect(() => {
    setShown(0);
    if (!dialog) return;
    const start = performance.now();
    const id = window.setInterval(() => {
      const n = Math.floor(((performance.now() - start) / 1000) * CHARS_PER_SECOND);
      setShown(n);
      if (n >= dialog.text.length) window.clearInterval(id);
    }, 30);
    return () => window.clearInterval(id);
  }, [dialog]);
  useEffect(() => {
    if (!dialog) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.code === 'Space' || e.code === 'Enter') {
        setShown(dialog.text.length);
        e.preventDefault();
        return;
      }
      const n = Number(e.key);
      const choice = Number.isInteger(n) ? dialog.choices[n - 1] : undefined;
      if (choice && shown >= dialog.text.length) {
        useGame.setState({ dialog: null });
        dialog.onPick(choice.id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dialog, shown]);
  if (!dialog) return null;
  const done = shown >= dialog.text.length;
  return (
    <div className="dialog" data-testid="dialog">
      <div className="dialog-portrait" aria-hidden>{dialog.speaker.slice(0, 1)}</div>
      <div className="dialog-body">
        <div className="dialog-speaker">{dialog.speaker}</div>
        <div className="dialog-text">{dialog.text.slice(0, shown)}</div>
        <div className={`dialog-choices${done ? '' : ' is-waiting'}`}>
          {dialog.choices.map((c, i) => (
            <button key={c.id} type="button" className="dialog-choice" data-testid={`choice-${c.id}`} disabled={!done}
              onClick={() => {
                useGame.setState({ dialog: null });
                dialog.onPick(c.id);
              }}>
              <span className="hud-key">{i + 1}</span> {c.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
