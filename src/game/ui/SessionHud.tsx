// The session's screen (docs/GAME_PLAN.md §7): the fart bar across the bottom (dud | weak | normal | STRONG | DEADLY |
// STRONG | normal | weak | dud; her gas widens the middle) with its sweeping cursor, the quick bar of a run, the timing
// ring (wait past 8 s and he recovers), his meter and her gas; the faint's freeze-frame (a crash zoom on the 3D view
// and a big PASSED OUT), and the result card.
import { useEffect } from 'react';
import type { BarZones } from '../core/bar.ts';
import { POSITION_LABEL } from '../core/contracts.ts';
import { HITS } from '../core/stink.ts';
import { GIRL_LOOKS } from '../data/girlLooks.ts';
import { input } from '../world/input.ts';
import { useSessionUi } from '../world/sessionUi.ts';
import { useGame } from '../world/store.ts';

/** The bar's segments, left to right, as [from, to, zone] in 0–1. */
function segments(z: BarZones): Array<[number, number, string]> {
  const c = 0.5;
  const edges: Array<[number, string]> = [[z.weak, 'weak'], [z.normal, 'normal'], [z.strong, 'strong'], [z.deadly, 'deadly']];
  const out: Array<[number, number, string]> = [[0, c - z.weak, 'dud']];
  for (let i = 0; i < edges.length - 1; i++) out.push([c - edges[i]![0], c - edges[i + 1]![0], edges[i]![1]]);
  out.push([c - z.deadly, c + z.deadly, 'deadly']);
  for (let i = edges.length - 2; i >= 0; i--) out.push([c + edges[i + 1]![0], c + edges[i]![0], edges[i]![1]]);
  out.push([c + z.weak, 1, 'dud']);
  return out;
}

export function SessionHud() {
  const ui = useSessionUi();
  const name = useGame((s) => s.save?.him.name || 'You');
  const aiming = ui.phase === 'aim' || ui.phase === 'run';
  return (
    <div className="session" data-testid="session-hud">
      <div className="session-stats">
        <div className="hud-meter hud-meter--stink" data-testid="session-meter">
          <span className="hud-meter-label">{name} · stink</span>
          <div className="hud-meter-bar"><div style={{ width: `${Math.min(100, ui.meter)}%` }} /></div>
          <span className="hud-meter-value">{Math.round(ui.meter)}</span>
        </div>
        {ui.rival && (
          <div className="hud-meter hud-meter--rival" data-testid="session-rival">
            <span className="hud-meter-label">{ui.rival.name} · stink (the duel)</span>
            <div className="hud-meter-bar"><div style={{ width: `${Math.min(100, ui.rival.meter)}%` }} /></div>
            <span className="hud-meter-value">{Math.round(ui.rival.meter)}</span>
          </div>
        )}
        <div className="hud-meter hud-meter--gas" data-testid="session-gas">
          <span className="hud-meter-label">{GIRL_LOOKS[ui.girl].name} · gas</span>
          <div className="hud-meter-bar"><div style={{ width: `${Math.min(100, ui.gas)}%` }} /></div>
          <span className="hud-meter-value">{Math.round(ui.gas)}</span>
        </div>
        {ui.girls.filter((g) => g.id !== ui.girl).map((g) => (
          <div key={g.id} className="hud-girl" data-testid={`session-girl-${g.id}`}>
            <div className="hud-girl-name">{GIRL_LOOKS[g.id].name}{ui.together ? ' · on you too' : ' · next'}</div>
            <div className="hud-mini hud-mini--gas"><div style={{ width: `${Math.min(100, g.gas)}%` }} /></div>
          </div>
        ))}
        {ui.acts && (
          <div className="hud-note hud-note--acts" data-testid="session-acts">
            {ui.mode === 'guess' ? 'One to sniff: then guess what she ate' : `Rate every act · ${Math.min(ui.acts.done, ui.acts.total)} of ${ui.acts.total}`}
          </div>
        )}
        <div className="hud-note" data-testid="session-note">
          {POSITION_LABEL[ui.position]} · farts: {ui.farts}{ui.pov ? ' · POV' : ''}{ui.povOff ? ' · POV off while she is bare' : ` · V: ${ui.pov ? 'film' : 'POV'}`}{ui.canStop ? ' · C: stop' : ''}
        </div>
      </div>
      {ui.phase !== 'faint' && ui.phase !== 'done' && (
        <div className={`fartbar${aiming ? '' : ' is-idle'}${ui.phase === 'run' ? ' is-run' : ''}`} data-testid="fart-bar"
          onPointerDown={() => input.press('Space')}>
          <div className="fartbar-label">
            {ui.phase === 'run' ? `RUN x${ui.run}! Again!` : aiming ? (ui.together ? `${ui.together > 2 ? 'All of them' : 'Both of them'} at once: press SPACE` : `${GIRL_LOOKS[ui.girl].name}'s turn: press SPACE`)
              : ui.phase === 'setup' ? 'She settles in…' : ui.phase === 'break' ? `A break… ${Math.ceil(ui.breakLeft)} s` : ui.phase === 'ask' ? 'She asks you something…' : '…'}
          </div>
          <div className="fartbar-track">
            {segments(ui.zones).map(([a, b, z], i) => (
              <div key={i} className={`fartbar-seg fartbar-seg--${z}`} style={{ left: `${a * 100}%`, width: `${Math.max(0, b - a) * 100}%` }}>
                {z === 'deadly' && b - a > 0.05 ? 'DEADLY' : z === 'strong' && b - a > 0.07 ? 'STRONG' : ''}
              </div>
            ))}
            {aiming && <div className="fartbar-cursor" style={{ left: `${ui.cursor * 100}%` }} />}
            {ui.phase === 'run' && <div className="fartbar-window" style={{ width: `${ui.runLeft * 100}%` }} />}
          </div>
          <div className="fartbar-ring" title="Timing: wait past 8 s and he recovers">
            <svg viewBox="0 0 36 36"><circle cx="18" cy="18" r="15" className="ring-bg" />
              <circle cx="18" cy="18" r="15" className={`ring-fg${ui.ring >= 1 ? ' is-late' : ''}`}
                strokeDasharray={`${(ui.ring * 94.2).toFixed(1)} 94.2`} /></svg>
          </div>
          {ui.lastHit && <div className={`fartbar-hit fartbar-hit--${ui.lastHit}`} key={`${ui.farts}`}>{HITS[ui.lastHit].label}</div>}
        </div>
      )}
      {ui.passedOut && <PassedOut />}
    </div>
  );
}

/** The faint's freeze-frame: a crash zoom on the frozen 3D view and the big title. */
function PassedOut() {
  useEffect(() => {
    const el = document.querySelector<HTMLElement>('.game-viewport');
    if (!el) return;
    el.classList.add('crash-zoom');
    return () => el.classList.remove('crash-zoom');
  }, []);
  return (
    <div className="passed-out" data-testid="passed-out">
      <div className="passed-out-title">PASSED OUT</div>
    </div>
  );
}
