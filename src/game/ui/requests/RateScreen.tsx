// Contest training and the contest (docs/GAME_PLAN.md §8): for each fart, what he heard and smelled, then his rating
// (1 to 5 stars, number keys, and a word); at the end, his verdict (the stinkiest girl) and the score against the
// hidden truth (and, at the contest, the judge's own ratings next to his).
import { useMemo, useState } from 'react';
import type { FartGirlId, GuyId } from '../../core/contracts.ts';
import { agreement, judgeStars } from '../../core/duel.ts';
import { contestResult, type Rating, reactionFor, truthOf } from '../../core/requests/contest.ts';
import type { RequestFart } from '../../core/requests/farts.ts';
import { rand } from '../../core/random.ts';
import { GIRLS } from '../../data/girls.ts';
import { GUYS } from '../../data/guys.ts';
import { KIND_SOUND, RATING_WORDS, type RatingWord } from '../../data/requests/texts.ts';
import { Portrait } from '../Portrait.tsx';
import type { RequestResult } from './requestStore.ts';

const STARS = [1, 2, 3, 4, 5];

export function RateScreen({ title, farts, girls, judge, onDone }: { title: string; farts: RequestFart[]; girls: FartGirlId[]; judge?: GuyId; onDone: (r: RequestResult) => void }) {
  const [i, setI] = useState(0);
  const [stars, setStars] = useState<number | null>(null);
  const [ratings, setRatings] = useState<Rating[]>([]);
  const [verdict, setVerdict] = useState<FartGirlId | null>(null);
  const judged = useMemo(() => (judge ? farts.map((f, k) => judgeStars(judge, f, rand(k + 1))) : []), [farts, judge]);
  const reactions = useMemo(() => farts.map((f, k) => reactionFor(f, rand(k * 7 + 3))), [farts]);
  const f = farts[i];
  const rate = (word: RatingWord): void => {
    if (stars === null) return;
    setRatings([...ratings, { stars, word }]);
    setStars(null);
    setI(i + 1);
  };
  if (f) {
    return (
      <div className="la-card la-rate" data-testid="rate">
        <div className="la-title">{title}</div>
        <div className="la-sub">Fart {i + 1} of {farts.length}</div>
        <div className="la-rate-who">
          <Portrait id={f.girl} expression="smirk" size={64} />
          <div>
            <div className="la-rate-name">{GIRLS[f.girl].name}</div>
            <div className="la-rate-sound">{KIND_SOUND[f.kind]}</div>
            <div className="la-rate-react">{reactions[i]}</div>
          </div>
        </div>
        <div className="la-sub">The stars (how bad it smelled)</div>
        <div className="la-row">
          {STARS.map((s) => (
            <button key={s} type="button" className={`la-star${stars !== null && s <= stars ? ' is-on' : ''}`} data-testid={`star-${s}`} onClick={() => setStars(s)}>★</button>
          ))}
        </div>
        <div className="la-sub">The word (how it sounded)</div>
        <div className="la-row la-wrap">
          {RATING_WORDS.map((w) => (
            <button key={w} type="button" className="la-btn" disabled={stars === null} data-testid={`word-${w}`} onClick={() => rate(w)}>{w}</button>
          ))}
        </div>
      </div>
    );
  }
  if (!verdict) {
    return (
      <div className="la-card la-rate" data-testid="verdict">
        <div className="la-title">Your verdict</div>
        <div className="la-sub">Who was the stinkiest?</div>
        <div className="la-row la-wrap">
          {girls.map((g) => (
            <button key={g} type="button" className="la-pick" data-testid={`verdict-${g}`} onClick={() => setVerdict(g)}>
              <Portrait id={g} expression="smirk" size={72} />
              <span>{GIRLS[g].name}</span>
            </button>
          ))}
        </div>
      </div>
    );
  }
  const res = contestResult(farts, ratings, verdict);
  const agree = judge ? agreement(ratings.map((r) => r.stars), judged) : null;
  const score = agree === null ? res.score : Math.round((res.score + agree) / 2);
  return (
    <div className="la-card la-rate" data-testid="rate-result">
      <div className="la-title">{res.won ? 'Good nose.' : 'Needs more training.'}</div>
      <table className="la-table">
        <thead><tr><th>Girl</th><th>Truth</th><th>You</th>{judge && <th>{GUYS[judge].name}</th>}</tr></thead>
        <tbody>
          {farts.map((x, k) => (
            <tr key={k}>
              <td>{GIRLS[x.girl].name}</td>
              <td>{'★'.repeat(truthOf(x).stars)} {truthOf(x).word}</td>
              <td>{'★'.repeat(ratings[k]?.stars ?? 0)} {ratings[k]?.word}</td>
              {judge && <td>{'★'.repeat(judged[k] ?? 0)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="la-sub">
        The stinkiest was {res.winner ? GIRLS[res.winner].name : 'nobody'}{res.verdictRight ? ' (you called it).' : '.'} Score {score}/100
        {agree !== null && ` · you and ${GUYS[judge!].name} agree ${agree}%`}
      </div>
      <button type="button" className="game-button game-button--primary" data-testid="request-done"
        onClick={() => onDone({ won: score >= 60, score, mood: res.mood })}>Done</button>
    </div>
  );
}
