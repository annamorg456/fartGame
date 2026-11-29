// The tutorial's coach on screen (docs/work/W2-tutorial.md): a card with the step, big key caps (the HUD's key style)
// and what to do, a highlight and an arrow on the part of the screen it is about (the stink meter, her gas bar, the
// Sniff button, the bar...) or an arrow over the place in the house (the floor marker, the fridge, Sophie; an edge arrow
// when it is off screen), Next on the info beats (or Enter), and Skip tutorial always on screen. The card's spot comes
// from coachLayout.ts: never over its target, the dialog box, the bar, the fridge or the result card. Reads
// world/tutorialUi.ts (written by the lean runtime's engine/tutorial.ts).
import './logic.css';
import './tutorial.css';
import { useEffect, useRef, useState } from 'react';
import { usePauseUi } from '../world/pauseUi.ts';
import { useGame } from '../world/store.ts';
import { type CoachView, type ScreenPoint, tutorialActions, useTutorialUi } from '../world/tutorialUi.ts';
import { type Arrow, arrowFor, arrowRect, edgeArrow, inflate, placeCoach, pointRect, type Rect } from './coachLayout.ts';
import { TutorialEndCard } from './TutorialCards.tsx';

/** What the coach card keeps clear of (besides its own target). */
const AVOID = [
  '[data-testid="dialog"]', '[data-testid="fart-bar"]', '[data-testid="fridge"]', '[data-testid="result-card"]', '[data-testid="use-prompt"]',
  '[data-testid="sniff-button"]', '[data-testid="toast"]', '[data-testid="wait-gas"]', '.hud-stats', '.session-stats', '.hud-clock', '.hud-carry',
  '.hud-hints', '.tut-skip',
];
const PLAYING = ['roam', 'cutscene', 'session', 'result'];

function rectOf(selector: string): Rect | null {
  const el = document.querySelector(selector);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? { x: r.left, y: r.top, w: r.width, h: r.height } : null;
}

interface Layout {
  x: number;
  y: number;
  ring: Rect | null;
  arrow: Arrow | null;
}

const sameLayout = (a: Layout | null, b: Layout): boolean => !!a && a.x === b.x && a.y === b.y && JSON.stringify([a.ring, a.arrow]) === JSON.stringify([b.ring, b.arrow]);
const px = (r: Rect | null): Rect | null => (r ? { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) } : null);

function Keys({ keys }: { keys: readonly string[] }) {
  if (!keys.length) return null;
  return (
    <div className="tut-keys">
      {keys.map((k, i) => (['+', '/', 'or'].includes(k) ? <span key={i} className="tut-join">{k}</span> : <kbd key={i} className="tut-key">{k}</kbd>))}
    </div>
  );
}

function WorldArrow({ point, label }: { point: ScreenPoint; label: string }) {
  if (point.visible) {
    return (
      <div className="tut-world" style={{ left: point.x, top: point.y }} data-testid="tutorial-world-arrow">
        <span className="tut-world-label">{label}</span>
        <span className="tut-arrow tut-arrow--down tut-arrow--bounce" />
      </div>
    );
  }
  const e = edgeArrow(point, { w: window.innerWidth, h: window.innerHeight });
  return (
    <div className="tut-edge" style={{ left: e.x, top: e.y }} data-testid="tutorial-edge-arrow">
      <span className="tut-edge-pointer" style={{ transform: `rotate(${e.angle}rad)` }}><span className="tut-arrow tut-arrow--right" /></span>
      <span className="tut-world-label">{label}</span>
    </div>
  );
}

function Coach({ coach }: { coach: CoachView }) {
  const ref = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<Layout | null>(null);
  const point = useTutorialUi((s) => s.point);
  useEffect(() => {
    let raf = 0;
    let last = 0;
    const tick = (now: number): void => {
      raf = requestAnimationFrame(tick);
      const el = ref.current;
      if (!el || now - last < 60) return;
      last = now;
      const view = { w: window.innerWidth, h: window.innerHeight };
      const target = coach.target.kind === 'hud' ? px(rectOf(`[data-testid="${coach.target.id}"]`)) : null;
      const ring = target ? inflate(target, 6) : null;
      const arrow = target ? arrowFor(inflate(target, 6), view) : null;
      const keep: Rect[] = AVOID.map(rectOf).filter((r): r is Rect => !!r).map((r) => inflate(r, 8));
      if (ring) keep.push(inflate(ring, 10));
      if (arrow) keep.push(arrowRect(arrow));
      const p = useTutorialUi.getState().point;
      if (p) keep.push(p.visible ? pointRect(p) : inflate({ ...edgeArrow(p, view), w: 0, h: 0 }, 60));
      const spot = placeCoach(view, { w: el.offsetWidth, h: el.offsetHeight }, keep);
      const next: Layout = { x: Math.round(spot.x), y: Math.round(spot.y), ring, arrow };
      setLayout((prev) => (sameLayout(prev, next) ? prev : next));
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [coach.target]);
  // Enter takes Next on the info beats (never over a dialog, the fridge or a card).
  useEffect(() => {
    if (!coach.next) return;
    const onKey = (e: KeyboardEvent): void => {
      const g = useGame.getState();
      if (e.code !== 'Enter' || e.repeat || g.dialog || g.fridgeOpen || usePauseUi.getState().open) return;
      e.preventDefault();
      tutorialActions.next();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [coach.next, coach.beat]);
  const label = coach.target.kind === 'world' ? coach.target.label : '';
  return (
    <>
      {layout?.ring && <div className="tut-ring" style={{ left: layout.ring.x, top: layout.ring.y, width: layout.ring.w, height: layout.ring.h }} data-testid="tutorial-ring" />}
      {layout?.arrow && <div className="tut-pointer" style={{ left: layout.arrow.x, top: layout.arrow.y }}><span className={`tut-arrow tut-arrow--${layout.arrow.dir} tut-arrow--bounce`} /></div>}
      {point && coach.target.kind === 'world' && <WorldArrow point={point} label={label} />}
      <div ref={ref} className="tut-coach" data-testid="tutorial-coach" data-beat={coach.beat}
        style={{ left: layout?.x ?? 20, top: layout?.y ?? 150, visibility: layout ? 'visible' : 'hidden' }}>
        <div className="tut-step">Tutorial · step {coach.step} of {coach.of} · {coach.title}</div>
        <Keys keys={coach.keys} />
        <div className="tut-text">{coach.text}</div>
        {coach.progress !== null && <div className="tut-progress"><div style={{ width: `${Math.round(coach.progress * 100)}%` }} /></div>}
        {coach.next && (
          <button type="button" className="game-button game-button--primary tut-next" data-testid="tutorial-next" onClick={() => tutorialActions.next()}>
            Next <kbd className="tut-key tut-key--small">Enter</kbd>
          </button>
        )}
      </div>
    </>
  );
}

export function TutorialCoach() {
  const active = useTutorialUi((s) => s.active);
  const coach = useTutorialUi((s) => s.coach);
  const card = useTutorialUi((s) => s.card);
  const phase = useGame((s) => s.phase);
  const menu = usePauseUi((s) => s.open);
  if (!active) return null;
  const playing = PLAYING.includes(phase);
  return (
    <>
      {playing && !card && (
        <button type="button" className="tut-skip" data-testid="tutorial-skip" onClick={() => tutorialActions.skip()}>Skip tutorial</button>
      )}
      {playing && coach && !card && !menu && <Coach key={coach.beat} coach={coach} />}
      {card && <TutorialEndCard card={card} />}
    </>
  );
}
