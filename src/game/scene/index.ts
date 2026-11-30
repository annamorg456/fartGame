// The game's scene builders: everything that uses the film kit (tools/longFilms). Loaded only through
// src/game/kit/loadKit.ts, after the kit's data is provided.
export { buildHouseDoc, gameFilm, GAME_SLUG, ROAM_DURATION, type HouseOptions, type LightingPreset, type Placement } from './house.ts';
export { rekey } from './cast.ts';
export { bareShots, FACE, LEAD, LiveSession, SESSION_DURATION, type SessionInput } from './session.ts';
export { buildFoursIntroScene } from './foursIntroScene.ts';
export { buildLieDownScene, type LieDownInput, type LieDownScene } from './lieDownScene.ts';
export { buildSniffScene, type SniffInput, type SniffScene } from './sniffScene.ts';
export { buildTalkScene, type TalkInput, type TalkSet } from './talkScene.ts';
