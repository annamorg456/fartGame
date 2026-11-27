// Free roam's HUD (docs/GAME_PLAN.md §4.1): the clock, his stink meter, Sophie's gas tank and mood, what he carries,
// the prompt (the big Sniff button, or what E does nearby), a toast, the key hints.
import { clockText, dayText } from '../core/clock.ts';
import { pending } from '../core/gas.ts';
import { FOODS } from '../data/foods.ts';
import { input } from '../world/input.ts';
import { useGame } from '../world/store.ts';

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

export function Hud() {
  const save = useGame((s) => s.save);
  const prompt = useGame((s) => s.prompt);
  const toast = useGame((s) => s.toast);
  const carrying = useGame((s) => s.carrying);
  const camMode = useGame((s) => s.camMode);
  if (!save) return null;
  const digesting = pending(save.girls.sophie);
  return (
    <div className="hud" data-testid="hud">
      <div className="hud-clock" data-testid="hud-clock">
        <div className="hud-time">{clockText(save.time)}</div>
        <div className="hud-day">{dayText(save.time)}</div>
      </div>
      <div className="hud-stats">
        <Meter label={`${save.him.name || 'You'} · stink`} value={save.meter} kind="stink" testId="hud-meter" />
        <Meter label="Sophie · gas" value={save.girls.sophie.gas} kind="gas" testId="hud-gas" />
        <Meter label="Sophie · mood" value={save.girls.sophie.mood} kind="mood" testId="hud-mood" />
        {digesting.gas > 0 && <div className="hud-note">Digesting: +{Math.round(digesting.gas)} gas on the way</div>}
        {save.girls.sophie.flavour && <div className="hud-note">Her gas: {FOODS[save.girls.sophie.flavour].name.toLowerCase()}</div>}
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
      <div className="hud-hints">WASD walk · Shift sneak · click + mouse look · V {camMode === 'pov' ? 'third person' : 'POV'} · E use · F sniff</div>
    </div>
  );
}
