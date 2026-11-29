// Lane LA's overlays on top of the game (GAME_LANES LA 5, 6, 8): the tutorial hint, the chapter banner, an escalation
// question inside a session, the pause menu (goals, settings, keys), the phone's delivery app, a request screen.
import { useEffect, useState } from 'react';
import { useGame } from '../world/store.ts';
import { PauseMenu } from './menus/PauseMenu.tsx';
import { PhoneApp } from './menus/PhoneApp.tsx';
import { castName } from './talk.ts';
import { Portrait } from './Portrait.tsx';
import { RequestScreen } from './requests/RequestScreen.tsx';
import { useRequest } from './requests/requestStore.ts';
import { useLogic } from './logic/store.ts';

function HintBar() {
  const hint = useLogic((s) => s.hint);
  const dialog = useGame((s) => s.dialog);
  const covered = useLogic((s) => s.overlay !== null || s.paused !== null);
  const request = useRequest((s) => s.screen !== null);
  if (!hint || dialog || covered || request) return null;
  return (
    <div className="la-hint" data-testid="hint" key={hint.id}>
      <span className="la-hint-tag">TIP</span> {hint.text}
    </div>
  );
}

function ChapterBanner() {
  const banner = useLogic((s) => s.banner);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!banner) return;
    const id = window.setTimeout(() => {
      useLogic.setState({ banner: null });
      tick((n) => n + 1);
    }, Math.max(0, banner.until - performance.now()));
    return () => window.clearTimeout(id);
  }, [banner]);
  if (!banner) return null;
  return (
    <div className="la-banner" data-testid="chapter-banner">
      <div className="la-banner-title">{banner.title}</div>
      <div className="la-banner-blurb">{banner.blurb}</div>
    </div>
  );
}

/** The escalation question: her portrait, the question, his answers (number keys or click). */
function EscalationBox() {
  const question = useLogic((s) => s.question);
  useEffect(() => {
    if (!question) return;
    const onKey = (e: KeyboardEvent): void => {
      const c = question.q.choices[Number(e.key) - 1];
      if (c) question.answer(c);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [question]);
  if (!question) return null;
  const { q } = question;
  return (
    <div className="la-question" data-testid="escalation">
      <Portrait id={q.speaker} expression="smirk" size={72} />
      <div className="la-question-body">
        <div className="la-question-who">{castName(q.speaker)}</div>
        <div className="la-question-text">{q.text}</div>
        <div className="la-question-choices">
          {q.choices.map((c, i) => (
            <button key={c.id} type="button" className="la-btn" data-testid={`esc-${c.id}`} onClick={() => question.answer(c)}>
              <span className="hud-key">{i + 1}</span> {c.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/** `pause: false` (the lean page): its own Esc menu (ui/menus/LeanPause.tsx) instead of LA's. */
export function LogicOverlays({ pause = true }: { pause?: boolean } = {}) {
  const phase = useGame((s) => s.phase);
  const inGame = phase !== 'boot' && phase !== 'title' && phase !== 'creator';
  return (
    <>
      {inGame && <HintBar />}
      {inGame && <ChapterBanner />}
      <EscalationBox />
      {pause && <PauseMenu />}
      <PhoneApp />
      <RequestScreen />
    </>
  );
}
