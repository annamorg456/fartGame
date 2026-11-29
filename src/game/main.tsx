// Entry point of the game (game.html, docs/GAME_PLAN.md §12.1): the styles, then the runtime. The lean runtime
// (src/game/engine, docs/EFFICIENCY_PLAN.md) by default; the old studio runtime only with `?engine=studio`. Opened as
// plain game.html the studio runtime used to start (2026-11-29, the user: a selection box and gizmo on him, no
// staircase, every Sniff "reloading" the game behind its loading screen), so it is opt-in now. Each is its own chunk, so
// the lean page never downloads the studio.
import '@fontsource-variable/inter';
import '../ui/tokens.css';
import './ui/game.css';
import './ui/hud.css';
import './ui/session.css';

const engine = new URLSearchParams(window.location.search).get('engine');
if (engine === 'studio') void import('./studioBoot.tsx');
else void import('./engine/boot.tsx');
