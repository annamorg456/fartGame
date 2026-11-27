// The request screen on show (GAME_LANES LA 6): one of the games, over a dimmed, held world.
import { ClinicScreen, DuelScreen } from './ClinicDuel.tsx';
import { RateScreen } from './RateScreen.tsx';
import { useRequest } from './requestStore.ts';
import { GuessScreen, HideScreen, RouletteScreen, SniffScreen, TodScreen } from './SmallGames.tsx';

export function RequestScreen() {
  const screen = useRequest((s) => s.screen);
  if (!screen) return null;
  const { setup, girl, done } = screen;
  let body;
  switch (setup.kind) {
    case 'rate': body = <RateScreen title={setup.title} farts={setup.farts} girls={setup.girls} judge={setup.judge} onDone={done} />; break;
    case 'guess': body = <GuessScreen setup={setup.setup} onDone={done} />; break;
    case 'sniff': body = <SniffScreen rounds={setup.rounds} onDone={done} />; break;
    case 'clinic': body = <ClinicScreen tolerance={setup.tolerance} meter={setup.meter} training={setup.training} onDone={done} />; break;
    case 'roulette': body = <RouletteScreen roulette={setup.roulette} girl={girl} onDone={done} />; break;
    case 'hide': body = <HideScreen girl={girl} onDone={done} />; break;
    case 'tod': body = <TodScreen girl={girl} onDone={done} />; break;
    case 'duel': body = <DuelScreen rival={setup.rival} farts={setup.farts} tolerance={setup.tolerance} training={setup.training} meter={setup.meter} onDone={done} />; break;
  }
  return <div className="la-screen" data-testid="request-screen">{body}</div>;
}
