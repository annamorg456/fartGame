// The chapter and its goals (docs/GAME_PLAN.md §9): what is done, what is left; in free play, the totals.
import { chapterGoals, chapterTitle } from '../../core/story/story.ts';
import { chapterById } from '../../data/story/chapters.ts';
import { useLogic } from '../logic/store.ts';

export function Goals() {
  const p = useLogic((s) => s.progress);
  if (!p) return <div className="la-goals">No story yet. Start or continue a game.</div>;
  const goals = chapterGoals(p);
  const ch = p.chapter === 'free' ? null : chapterById(p.chapter);
  return (
    <div className="la-goals" data-testid="goals">
      <div className="la-goals-title">{chapterTitle(p.chapter)}</div>
      <div className="la-goals-blurb">{ch?.blurb ?? 'Every girl, every room, every position. Random days, forever.'}</div>
      <ul>
        {goals.map(({ goal, done }) => (
          <li key={goal.id} className={done ? 'is-done' : ''}>{done ? '✔' : '○'} {goal.label}</li>
        ))}
      </ul>
      <div className="la-goals-foot">
        Faints {p.counts.faint ?? 0} · sniffs {p.counts.sniff ?? 0} · sessions {p.counts.session ?? 0}
        {p.training > 0 && <> · clinic training +{p.training}</>}
      </div>
    </div>
  );
}
