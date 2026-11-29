# Pass Out

> **18+ ADULTS ONLY. This is a kink game.**
> Pass Out is an adult fetish game built around fart humor: characters fart on each other, sniffing, face-sitting,
> fart contests and fainting from the smell. It has no explicit sexual content, but it is fetish content made for
> adults who know what it is and want to see it. Every character is an adult (20 to 26). Everything is fictional.
> Do not use, share or host it where minors can reach it. The game opens with an age confirmation
> (`src/game/ageGate.ts`), and any site hosting it must be marked adults only.

A silly 3D browser game, mainly for PC with keyboard and mouse. You play the guy; the girls want to fart on him, and
your job is to make it bigger (food, talk, the right situations) until he passes out. Every session ends in a faint,
then the story goes on.

## Play

```
npm install
npm run game
```

It builds the game and serves it at `http://localhost:5190/game.html` (`npm run game:dev` runs the dev server
instead). Keys, the story, sessions and settings: [`docs/PLAYING.md`](docs/PLAYING.md).

## How it is made

- `src/game/` is the game: the rules (`core/`), the lean three.js runtime (`engine/`), the screens (`ui/`), the data
  (`data/`). The rest of `src/` is the 3D engine the game runs on (characters, animation, cameras, sound), taken from
  the 3D scene editor it was forked from; the game's assets in `public/game/` are baked from it.
- The design: [`docs/GAME_PLAN.md`](docs/GAME_PLAN.md); the lean runtime that makes it load in seconds:
  [`docs/EFFICIENCY_PLAN.md`](docs/EFFICIENCY_PLAN.md); notes from playing: [`docs/GAME_FEEDBACK.md`](docs/GAME_FEEDBACK.md).
- Checks: `npm run typecheck`, `npm test`, `npm run build`, `npm run game:smoke`.
- Assets are self-made, CC0 or CC-BY only: [`ASSETS_LICENSES.md`](ASSETS_LICENSES.md) and
  `public/assets/CREDITS.json`. Large binaries are stored with Git LFS (`git lfs install` before cloning).
