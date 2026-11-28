// The small request screens (docs/GAME_PLAN.md §8): guess what I ate, the sniff challenge, box and laundry roulette,
// hide and seek, truth or dare. Each ends with a result line and Done.
import { useMemo, useState } from 'react';
import type { FartGirlId } from '../../core/contracts.ts';
import { GUESS_REWARD, type GuessSetup, type Roulette, roulettePick, seekTurns, type SniffRound, sniffScore, type TodCard, todCard, TOD_ROUNDS } from '../../core/requests/games.ts';
import { rand } from '../../core/random.ts';
import type { FoodId } from '../../core/types.ts';
import { FOODS } from '../../data/foods.ts';
import { GIRLS } from '../../data/girls.ts';
import { HIDING_SPOTS } from '../../data/requests/texts.ts';
import { Portrait } from '../Portrait.tsx';
import type { RequestResult } from './requestStore.ts';

type Done = (r: RequestResult) => void;

function Result({ title, text, onDone, result }: { title: string; text: string; onDone: Done; result: RequestResult }) {
  return (
    <>
      <div className="la-title">{title}</div>
      <div className="la-sub">{text}</div>
      <button type="button" className="game-button game-button--primary" data-testid="request-done" onClick={() => onDone(result)}>Done</button>
    </>
  );
}

export function GuessScreen({ setup, onDone }: { setup: GuessSetup; onDone: Done }) {
  const [pick, setPick] = useState<FoodId | null>(null);
  const right = pick === setup.truth;
  return (
    <div className="la-card" data-testid="guess">
      <div className="la-rate-who">
        <Portrait id={setup.girl} expression="smirk" size={64} />
        <div>
          <div className="la-rate-name">{GIRLS[setup.girl].name}: "Guess what I ate."</div>
          <div className="la-rate-sound">You sniff. {setup.clue}</div>
        </div>
      </div>
      {!pick ? (
        <div className="la-row la-wrap">
          {setup.options.map((f) => (
            <button key={f} type="button" className="la-pick" data-testid={`guess-${f}`} onClick={() => setPick(f)}>
              <span className="la-pick-icon">{FOODS[f].icon}</span><span>{FOODS[f].name}</span>
            </button>
          ))}
        </div>
      ) : (
        <Result title={right ? 'Correct!' : 'Wrong.'} text={right ? `It was the ${FOODS[setup.truth].name.toLowerCase()}. She looks impressed.` : `It was the ${FOODS[setup.truth].name.toLowerCase()}. She smirks.`}
          onDone={onDone} result={{ won: right, score: right ? 100 : 0, mood: right ? GUESS_REWARD.right : GUESS_REWARD.wrong }} />
      )}
    </div>
  );
}

export function SniffScreen({ rounds, onDone }: { rounds: SniffRound[]; onDone: Done }) {
  const [picks, setPicks] = useState<FartGirlId[]>([]);
  const i = picks.length;
  const round = rounds[i];
  if (!round) {
    const s = sniffScore(rounds, picks);
    return (
      <div className="la-card" data-testid="sniff">
        <Result title={s.won ? 'What a nose.' : 'Blind luck ran out.'} text={`You named ${s.right} of ${rounds.length}. ${rounds.map((x, k) => `${k + 1}: ${GIRLS[x.truth].name}`).join(' · ')}`}
          onDone={onDone} result={{ won: s.won, score: s.score, mood: s.won ? 6 : 3 }} />
      </div>
    );
  }
  return (
    <div className="la-card" data-testid="sniff">
      <div className="la-title">Sniff challenge</div>
      <div className="la-sub">Blindfold on. Round {i + 1} of {rounds.length}. Somebody farted. Who?</div>
      <div className="la-row la-wrap">
        {round.options.map((g) => (
          <button key={g} type="button" className="la-pick" data-testid={`sniff-${g}`} onClick={() => setPicks([...picks, g])}>
            <Portrait id={g} expression="smirk" size={72} /><span>{GIRLS[g].name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function RouletteScreen({ roulette, girl, onDone }: { roulette: Roulette; girl: FartGirlId; onDone: Done }) {
  const [pick, setPick] = useState<number | null>(null);
  const res = useMemo(() => (pick === null ? null : roulettePick(roulette, pick, rand(pick + roulette.special * 7))), [pick, roulette]);
  const box = roulette.kind === 'box';
  return (
    <div className="la-card" data-testid="roulette">
      <div className="la-title">{box ? 'Box roulette' : 'Laundry roulette'}</div>
      <div className="la-sub">{box ? `${GIRLS[girl].name} sat on one of these. Put your head in one.` : 'One pile is fresh laundry. The others are... worn. Sniff one.'}</div>
      <div className="la-row">
        {Array.from({ length: roulette.size }, (_, k) => (
          <button key={k} type="button" className={`la-box${pick === k ? ' is-on' : ''}`} disabled={pick !== null} data-testid={`pick-${k}`} onClick={() => setPick(k)}>
            {box ? '📦' : '🧺'}<span>{k + 1}</span>
          </button>
        ))}
      </div>
      {res && (
        <Result title={res.won ? 'Lucky!' : box ? 'Loaded.' : 'Not the clean one.'}
          text={res.won ? `You win: ${res.food ? FOODS[res.food].name : 'nothing'}. Into the fridge.` : box ? 'A warm cloud right in the box. She smirks.' : 'Gym shorts. Definitely gym shorts.'}
          onDone={onDone} result={{ won: res.won, score: res.won ? 100 : 0, mood: res.mood, food: res.food, meterAdd: res.meter }} />
      )}
    </div>
  );
}

export function HideScreen({ girl, onDone }: { girl: FartGirlId; onDone: Done }) {
  const [spot, setSpot] = useState<string | null>(null);
  const turns = spot ? seekTurns(spot, rand(spot.length * 13)) : 0;
  return (
    <div className="la-card" data-testid="hide">
      <div className="la-title">Hide and seek</div>
      {!spot ? (
        <>
          <div className="la-sub">{GIRLS[girl].name} is counting. Badly. Where do you hide?</div>
          <div className="la-row la-wrap">
            {HIDING_SPOTS.map((s) => <button key={s.id} type="button" className="la-btn" data-testid={`spot-${s.id}`} onClick={() => setSpot(s.id)}>{s.label}</button>)}
          </div>
        </>
      ) : (
        <Result title="Found you." text={`She finds you after ${turns} ${turns === 1 ? 'look' : 'looks'}. "There you are. You know what happens now." She gets down on all fours.`}
          onDone={onDone} result={{ won: turns >= 2, score: turns * 33, mood: 5, spot }} />
      )}
    </div>
  );
}

export function TodScreen({ girl, onDone }: { girl: FartGirlId; onDone: Done }) {
  const [round, setRound] = useState(0);
  const [card, setCard] = useState<TodCard | null>(null);
  const [mood, setMood] = useState(0);
  const [flags, setFlags] = useState<string[]>([]);
  const [reply, setReply] = useState<string | null>(null);
  const last = card ? (card.kind === 'truth' ? card.truth.q : card.dare.text) : null;
  const draw = (kind: 'truth' | 'dare'): void => {
    setReply(null);
    setCard(todCard(kind, rand(round * 97 + (kind === 'dare' ? 5 : 1) + mood), last));
  };
  const next = (): void => {
    setCard(null);
    setRound(round + 1);
  };
  if (round >= TOD_ROUNDS) {
    return (
      <div className="la-card" data-testid="tod">
        <Result title="Game over." text={flags.length ? `Dares taken: ${flags.length}. New positions open.` : 'All truths. Safe. Boring. She smirks anyway.'}
          onDone={onDone} result={{ won: flags.length > 0, score: Math.min(100, 30 * flags.length + 10), mood: mood + 2, flags }} />
      </div>
    );
  }
  return (
    <div className="la-card" data-testid="tod">
      <div className="la-title">Truth or dare</div>
      <div className="la-sub">Round {round + 1} of {TOD_ROUNDS} · {GIRLS[girl].name} asks.</div>
      {!card && (
        <div className="la-row">
          <button type="button" className="la-btn" data-testid="tod-truth" onClick={() => draw('truth')}>Truth</button>
          <button type="button" className="la-btn" data-testid="tod-dare" onClick={() => draw('dare')}>Dare</button>
        </div>
      )}
      {card?.kind === 'truth' && !reply && (
        <>
          <div className="la-rate-sound">{card.truth.q}</div>
          <div className="la-row la-wrap">
            {card.truth.answers.map((a) => (
              <button key={a.label} type="button" className="la-btn" onClick={() => { setMood(mood + a.mood); setReply(a.reply); }}>{a.label}</button>
            ))}
          </div>
        </>
      )}
      {card?.kind === 'dare' && !reply && (
        <>
          <div className="la-rate-sound">{card.dare.text}</div>
          <div className="la-row">
            <button type="button" className="la-btn" data-testid="dare-yes" onClick={() => { setFlags([...flags, card.dare.unlock]); setMood(mood + 4); setReply('Done. She looks very pleased with herself.'); }}>Do it</button>
            <button type="button" className="la-btn" onClick={() => { setMood(mood - 1); setReply('Chicken. Noted.'); }}>Chicken out</button>
          </div>
        </>
      )}
      {reply && (
        <>
          <div className="la-rate-sound">{reply}</div>
          <button type="button" className="la-btn" data-testid="tod-next" onClick={next}>Next</button>
        </>
      )}
    </div>
  );
}
