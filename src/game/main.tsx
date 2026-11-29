// Entry point of the game (game.html, docs/GAME_PLAN.md §12.1): the styles, then the lean runtime (src/game/engine,
// docs/EFFICIENCY_PLAN.md). The old studio runtime (`?engine=studio`) is the dev server's only since E3C: the built game
// holds no studio code (the condition is false in a build, so its import is dropped).
import '@fontsource-variable/inter';
import '../ui/tokens.css';
import './ui/game.css';
import './ui/hud.css';
import './ui/session.css';

if (import.meta.env.DEV && new URLSearchParams(window.location.search).get('engine') === 'studio') void import('./studioBoot.tsx');
else void import('./engine/boot.tsx');
