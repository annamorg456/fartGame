// The tutorial's two cards (docs/work/W2-tutorial.md): "Play the tutorial first?" when New game finds no saved game
// (Yes by default), and the end card, "Tutorial done" (or skipped) with Start your game: the tutorial's world is thrown
// away and a brand new game starts from the creator's choices. With a saved game the end card says a new game replaces
// it and offers Back to the title; the Skip card also offers Back to the tutorial.
import './logic.css';
import './tutorial.css';
import { useEffect, useRef } from 'react';
import { type TutorialCard, tutorialActions } from '../world/tutorialUi.ts';

export function TutorialAsk({ onAnswer, onCancel }: { onAnswer: (yes: boolean) => void; onCancel: () => void }) {
  const yes = useRef<HTMLButtonElement>(null);
  useEffect(() => yes.current?.focus(), []);
  // Esc: back to the title (no answer).
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.code === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);
  return (
    <div className="la-screen tut-screen" data-testid="tutorial-ask">
      <div className="la-card tut-card">
        <div className="la-title">Play the tutorial first?</div>
        <p className="la-sub">
          A few minutes that show you what to press: looking around, walking, the fridge, feeding Sophie, the Sniff and a
          short session. Then your own game starts, fresh.
        </p>
        <div className="la-row la-wrap">
          <button ref={yes} type="button" className="game-button game-button--primary" data-testid="tutorial-yes" onClick={() => onAnswer(true)}>Yes, show me</button>
          <button type="button" className="game-button" data-testid="tutorial-no" onClick={() => onAnswer(false)}>No, start the game</button>
        </div>
      </div>
    </div>
  );
}

export function TutorialEndCard({ card }: { card: TutorialCard }) {
  const start = useRef<HTMLButtonElement>(null);
  useEffect(() => start.current?.focus(), []);
  const done = card.kind === 'done';
  return (
    <div className="la-screen tut-screen" data-testid="tutorial-card" data-kind={card.kind}>
      <div className="la-card tut-card">
        <div className="la-title">{done ? 'Tutorial done' : 'Tutorial skipped'}</div>
        <p className="la-sub">
          {done ? 'You know the keys now. ' : 'Straight to the real thing, then. '}
          Your own game starts fresh: a new house, day 1 at 08:00, with your look and {card.choice}. Nothing from the
          tutorial carries over.
        </p>
        {card.replaces && <p className="tut-warn" data-testid="tutorial-replaces">A new game replaces your saved game ({card.replaces}).</p>}
        <div className="la-row la-wrap">
          <button ref={start} type="button" className="game-button game-button--primary" data-testid="tutorial-start" onClick={() => tutorialActions.startGame()}>
            Start your game
          </button>
          {card.replaces && <button type="button" className="game-button" data-testid="tutorial-title" onClick={() => tutorialActions.toTitle()}>Back to the title</button>}
          {!done && <button type="button" className="game-button" data-testid="tutorial-resume" onClick={() => tutorialActions.resume()}>Back to the tutorial</button>}
        </div>
      </div>
    </div>
  );
}
