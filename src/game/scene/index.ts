// The game's scene builders: everything that uses the film kit (tools/longFilms). Loaded only through
// src/game/kit/loadKit.ts, after the kit's data is provided.
export { buildHouseDoc, gameFilm, GAME_SLUG, ROAM_DURATION, type HouseOptions, type LightingPreset, type Placement } from './house.ts';
export { rekey } from './cast.ts';
