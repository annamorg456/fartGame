// Free roam's HUD (docs/GAME_PLAN.md §4.1): the clock and the time of day, his stink meter, each girl in the house with
// her gas tank and mood (the sister: mood only, she never farts), what he carries, the prompt (the big Sniff button, or
// what E does nearby), a toast, the key hints, and the day-end card (world/dayEnd.ts) when he sleeps.
import { useEffect, useState } from 'react';
import { clockText, dayText, timeOfDay } from '../core/clock.ts';
import { isFartGirl, type GirlId } from '../core/contracts.ts';
import { pending } from '../core/gas.ts';
import { FOODS } from '../data/foods.ts';
import { GIRL_LOOKS } from '../data/girlLooks.ts';
import { useDayEnd } from '../world/dayEndUi.ts';
import { input } from '../world/input.ts';
import { bridge } from '../world/bridge.ts';
import { canWait, leaveToTitle, openFreePlay, waitForGas } from '../world/freePlayUi.ts';
import { useGame } from '../world/store.ts';

const PERIOD_NAMES = { morning: 'Morning', day: 'Day', evening: 'Evening', night: 'Night' } as const;

function Meter({ label, value, kind, testId }: { label: string; value: number; kind: 'stink' | 'gas' | 'mood'; testId: string }) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <div className={`hud-meter hud-meter--${kind}`} data-testid={testId}>
      <span className="hud-meter-label">{label}</span>
      <div className="hud-meter-bar"><div style={{ width: `${v}%` }} /></div>
      <span className="hud-meter-value">{Math.round(v)}</span>
    </div>
  );
}

/** The girls in the house now (the world's list, polled: it changes as friends come and go). */
function useGirlsHome(): GirlId[] {
  const [ids, setIds] = useState<GirlId[]>(['sophie']);
  useEffect(() => {
    const read = (): void => {
      const now = bridge.get().home();
      setIds((prev) => (prev.join() === now.join() ? prev : now));
    };
    read();
    const t = window.setInterval(read, 500);
    return () => window.clearInterval(t);
  }, []);
  return ids;
}

function GirlRow({ id }: { id: GirlId }) {
  const s = useGame((g) => g.save?.girls[id]);
  if (!s) return null;
  const name = GIRL_LOOKS[id].name;
  const digesting = pending(s);
  return (
    <div className="hud-girl" data-testid={`hud-girl-${id}`}>
      <div className="hud-girl-name">{name}{s.flavour && isFartGirl(id) ? <span className="hud-girl-food"> · {FOODS[s.flavour].icon}</span> : null}
        {digesting.gas > 0 && isFartGirl(id) ? <span className="hud-girl-food"> · +{Math.round(digesting.gas)} coming</span> : null}</div>
      {isFartGirl(id) && <div className="hud-mini hud-mini--gas" title="gas"><div style={{ width: `${Math.min(100, s.gas)}%` }} /></div>}
      <div className="hud-mini hud-mini--mood" title="mood"><div style={{ width: `${Math.min(100, s.mood)}%` }} /></div>
    </div>
  );
}

export function Hud() {
  const save = useGame((s) => s.save);
  const prompt = useGame((s) => s.prompt);
  const toast = useGame((s) => s.toast);
  const carrying = useGame((s) => s.carrying);
  const camMode = useGame((s) => s.camMode);
  const freePlay = useGame((s) => s.freePlay);
  const fast = useGame((s) => s.fast);
  const girls = useGirlsHome();
  const card = useDayEnd((s) => s.card);
  // A toast goes when its time is up, also while the world holds (a request screen, the menu: its frame logic waits).
  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => {
      if (useGame.getState().toast === toast) useGame.setState({ toast: null });
    }, Math.max(0, toast.until * 1000 - performance.now()));
    return () => window.clearTimeout(id);
  }, [toast]);
  if (!save) return null;
  const sophie = save.girls.sophie;
  return (
    <div className="hud" data-testid="hud">
      <div className="hud-clock" data-testid="hud-clock">
        <div className="hud-time">{clockText(save.time)}</div>
        <div className="hud-day">{dayText(save.time)} · {PERIOD_NAMES[timeOfDay(save.time)]}</div>
      </div>
      <div className="hud-stats">
        <Meter label={`${save.him.name || 'You'} · stink`} value={save.meter} kind="stink" testId="hud-meter" />
        {/* S1's two meters stay for Sophie (the smoke check reads them). */}
        <Meter label="Sophie · gas" value={sophie.gas} kind="gas" testId="hud-gas" />
        <Meter label="Sophie · mood" value={sophie.mood} kind="mood" testId="hud-mood" />
        {girls.filter((id) => id !== 'sophie').map((id) => <GirlRow key={id} id={id} />)}
        {pending(sophie).gas > 0 && <div className="hud-note">Sophie digesting: +{Math.round(pending(sophie).gas)} gas on the way</div>}
      </div>
      {carrying && <div className="hud-carry">Carrying: {FOODS[carrying].icon} {FOODS[carrying].name}</div>}
      {prompt?.kind === 'sniff' && (
        <button type="button" className="hud-sniff" data-testid="sniff-button" onClick={() => input.press('KeyF')}>
          <span className="hud-key">F</span> SNIFF
        </button>
      )}
      {prompt?.kind === 'use' && (
        <div className="hud-use" data-testid="use-prompt"><span className="hud-key">E</span> {prompt.label}</div>
      )}
      {toast && <div className="hud-toast" data-testid="toast">{toast.text}</div>}
      {fast && <div className="hud-fast" data-testid="hud-fast">FAST-FORWARD x12</div>}
      {freePlay && (
        <div className="hud-freeplay" data-testid="hud-freeplay">
          FREE PLAY · no progress
          <button type="button" data-testid="fp-open" onClick={openFreePlay}>Scenarios</button>
          <button type="button" data-testid="fp-title" onClick={leaveToTitle}>Title</button>
        </div>
      )}
      {canWait() && prompt?.kind !== 'sniff' && (
        <button type="button" className="hud-wait" data-testid="wait-gas" onClick={waitForGas}>Wait for gas</button>
      )}
      <div className="hud-hints">WASD walk · Shift sneak · click + mouse look · V {camMode === 'pov' ? 'third person' : 'POV'} · E use · F sniff · hold T fast-forward</div>
      {card && (
        <div className={`hud-daycard${card.dark ? ' is-dark' : ''}`} data-testid="day-card">
          <div className="hud-daycard-title">{card.title}</div>
          {card.sub && <div className="hud-daycard-sub">{card.sub}</div>}
        </div>
      )}
    </div>
  );
}
