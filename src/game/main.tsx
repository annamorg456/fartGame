// Entry point of the game (game.html, docs/GAME_PLAN.md §12.1): the styles, then the runtime. The lean runtime
// (src/game/engine, docs/EFFICIENCY_PLAN.md) with `?engine=lean`; the studio runtime otherwise (until the lean one
// passes the full smoke check, E2). Each is its own chunk, so the lean page never downloads the studio.
import '@fontsource-variable/inter';
import '../ui/tokens.css';
import './ui/game.css';
import './ui/hud.css';
import './ui/session.css';

const engine = new URLSearchParams(window.location.search).get('engine');
if (engine === 'lean') void import('./engine/boot.tsx');
else void import('./studioBoot.tsx');
