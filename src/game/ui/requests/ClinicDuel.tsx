// The smell clinic (tolerance training) and the tolerance duel (docs/GAME_PLAN.md §8, §9 chapter 4): the clinic's
// three tests (breathe deep: more training, more meter; shallow: less of both), and the duel's two meters climbing
// fart by fart until one of the guys passes out.
import { useEffect, useState } from 'react';
import type { GuyId } from '../../core/contracts.ts';
import { duelFart, duelStart, rivalLine } from '../../core/duel.ts';
import type { RequestFart } from '../../core/requests/farts.ts';
import { type Breath, CLINIC_TESTS, clinicBreathe, clinicDone, clinicStart } from '../../core/requests/games.ts';
import { rand } from '../../core/random.ts';
import type { ToleranceId } from '../../core/types.ts';
import { GIRLS } from '../../data/girls.ts';
import { GUYS } from '../../data/guys.ts';
import { KIND_SOUND } from '../../data/requests/texts.ts';
import { castName } from '../talk.ts';
import type { RequestResult } from './requestStore.ts';

type Done = (r: RequestResult) => void;

function Bar({ label, value, kind }: { label: string; value: number; kind: string }) {
  return (
    <div className="la-meter">
      <span>{label}</span>
      <div className={`la-meter-bar la-meter-bar--${kind}`}><div style={{ width: `${Math.min(100, Math.max(0, value))}%` }} /></div>
      <span className="la-meter-v">{Math.round(value)}</span>
    </div>
  );
}

export function ClinicScreen({ tolerance, meter, training, onDone }: { tolerance: ToleranceId; meter: number; training: number; onDone: Done }) {
  const [s, setS] = useState(() => clinicStart(meter));
  const breathe = (b: Breath): void => setS(clinicBreathe(s, b, tolerance, training));
  const done = clinicDone(s);
  return (
    <div className="la-card" data-testid="clinic">
      <div className="la-title">The smell clinic</div>
      <div className="la-sub">"Breathe normally. Or deeply. Deeply is better for science." Test {Math.min(s.test + 1, CLINIC_TESTS.length)} of {CLINIC_TESTS.length}</div>
      <Bar label="Your meter" value={s.meter} kind="stink" />
      <div className="la-sub">Training this visit: +{s.training}</div>
      {!done ? (
        <div className="la-row">
          <button type="button" className="la-btn" data-testid="breathe-deep" onClick={() => breathe('deep')}>Breathe deep</button>
          <button type="button" className="la-btn" data-testid="breathe-shallow" onClick={() => breathe('shallow')}>Shallow breaths</button>
        </div>
      ) : (
        <>
          <div className="la-title">{s.fainted ? 'Out cold.' : 'Discharged.'}</div>
          <div className="la-sub">{s.fainted ? 'The nurses take notes while you nap. It still counts.' : 'Your nose is stronger. Longer sessions ahead.'}</div>
          <button type="button" className="game-button game-button--primary" data-testid="request-done"
            onClick={() => onDone({ won: !s.fainted, score: Math.min(100, s.training * 6), mood: 5, training: s.training, meter: s.fainted ? 20 : s.meter })}>Done</button>
        </>
      )}
    </div>
  );
}

export function DuelScreen({ rival, farts, tolerance, training, meter, onDone }: {
  rival: GuyId; farts: Array<{ him: RequestFart; rival: RequestFart }>; tolerance: ToleranceId; training: number; meter: number; onDone: Done;
}) {
  const [s, setS] = useState(() => duelStart(meter, 0));
  const [line, setLine] = useState('Same farts, same time. Go.');
  const step = farts[s.farts];
  useEffect(() => {
    if (s.result || !step) return;
    const id = window.setTimeout(() => {
      const next = duelFart(s, step.him.stink, step.rival.stink, { tolerance, training }, rival);
      setS(next);
      setLine(`${GIRLS[step.him.girl].name}: ${KIND_SOUND[step.him.kind]} ${rivalLine(rival, next.rival, rand(next.farts))}`);
    }, 900);
    return () => window.clearTimeout(id);
  }, [s, step, tolerance, training, rival]);
  const over = !!s.result || !step;
  const result = s.result ?? (s.him <= s.rival ? 'won' : 'lost');
  return (
    <div className="la-card" data-testid="duel">
      <div className="la-title">Tolerance duel: you vs {GUYS[rival].name}</div>
      <Bar label={castName('him')} value={s.him} kind="stink" />
      <Bar label={GUYS[rival].name} value={s.rival} kind="rival" />
      <div className="la-sub">Fart {s.farts} · {line}</div>
      {over && (
        <>
          <div className="la-title">{result === 'won' ? `${GUYS[rival].name} is out. You win.` : result === 'draw' ? 'Both out cold. A draw.' : 'You passed out first.'}</div>
          <button type="button" className="game-button game-button--primary" data-testid="request-done"
            onClick={() => onDone({ won: result === 'won', score: result === 'won' ? 100 : result === 'draw' ? 50 : 20, mood: 6, meter: result === 'won' ? Math.min(99, s.him) : 20 })}>Done</button>
        </>
      )}
      {!over && <div className="la-sub">Hold on…</div>}
    </div>
  );
}
