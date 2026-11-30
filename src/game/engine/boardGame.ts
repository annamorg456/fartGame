// The board game on faces and the duel's stage on the lean runtime (E2B; boardSession.ts plays it): its baked set
// `session-board-<body>` (tools/gamePack/boardGameSet.ts), the turned coffee table and the board as the set's props
// (positions/props.ts; the set's meta may name baked pieces to hide meanwhile), Luca drawn from the player's own modular
// parts with his lean look (data/guyLean.ts: no bake of his own), and the second girl (the request's second girl: her
// baked parts when she has them, else Sophie's, until every girl is baked). Both join the scene player as its extras
// and leave with the session. No React.
import { GIRL_LOOKS } from '../data/girlLooks.ts';
import type { FartGirlId, SessionRequest } from '../core/contracts.ts';
import { effectiveDress, type Stage } from '../core/dress.ts';
import type { DressLevel } from '../core/types.ts';
import { guyLookBeside } from '../data/guyLean.ts';
import { game } from '../world/store.ts';
import { type GamePack, type GirlPack, loadPack } from './assets.ts';
import { himParts, sophieParts } from './cast.ts';
import { type CharacterParts, LeanCharacter } from './character.ts';
import { StageProps } from './positions/props.ts';
import type { LeanPosition, PositionStage } from './positions/types.ts';

/** A session request that plays on the board game's stage: the floor face-sit with another guy beside him (a rated round's guys are its judges). */
export const isBoard = (req: SessionRequest): boolean => req.position === 'floor_facesit' && !!req.guys?.length && req.mode !== 'rate';

/** The two girls of a board game or a duel: the request's, the second one Kiki when it names one girl only. */
export function boardGirls(req: SessionRequest): [FartGirlId, FartGirlId] {
  const a = req.girls[0] ?? 'sophie';
  const b = req.girls.find((g) => g !== a) ?? (a === 'kiki' ? 'sophie' : 'kiki');
  return [a, b];
}

/** A girl's baked parts (the pack's entry for her, as Sophie's), else Sophie's until she is baked. */
export function girlPartsOf(pack: GamePack, id: FartGirlId, dress: DressLevel, stage: Stage): CharacterParts {
  const g = (pack.chars as Record<string, GirlPack | undefined> | undefined)?.[id];
  if (!g || id === 'sophie') return sophieParts(pack, dress, stage);
  const worn = effectiveDress(dress, stage);
  const clothes = g.clothes[worn] ?? (worn === 'bare' ? g.clothes.underwear : undefined) ?? g.clothes.dressed!;
  return { skin: g.skin, eyes: g.eyes, cards: g.cards, clothes: clothes.glb, hiddenCells: clothes.hiddenCells, scale: g.scale, lift: g.lift, hairTint: GIRL_LOOKS[id].hairColor, layered: true };
}

interface PropsMeta { glb: string; hide?: string[] }

/** The girls of the board session starting now (flow.ts sets them before the position's enter). */
let currentGirls: FartGirlId[] = ['sophie'];
export function setBoardGirls(girls: readonly FartGirlId[]): void {
  currentGirls = [...girls];
}

/** The extra people, kept between sessions (their parts swapped when the look or the dress changes). */
const extras = new Map<string, { c: LeanCharacter; key: string }>();

async function extra(name: string, parts: CharacterParts): Promise<LeanCharacter> {
  const key = JSON.stringify(parts);
  const have = extras.get(name);
  if (have) {
    if (have.key !== key) await have.c.setParts(parts);
    have.key = key;
    return have.c;
  }
  const c = await LeanCharacter.load(name, parts);
  extras.set(name, { c, key });
  return c;
}

/** The board game as a lean position (engine/flow.ts plays it instead of the floor face-sit when isBoard). */
export const boardPosition: LeanPosition = {
  id: 'floor_facesit',
  set: (look) => `session-board-${look.body}`,
  after: { at: { x: -4.6, z: 4.3, yaw: 0 }, activity: 'tv' },
  async enter({ world, set, player }): Promise<PositionStage | null> {
    const save = game.get().save;
    const house = world.house;
    if (!save || !house) return null;
    const meta = set.meta['setup/him']?.props as PropsMeta | undefined;
    const pack = await loadPack();
    const board = (set.meta['setup/him']?.board as { guy?: string } | undefined) ?? {};
    const girls = boardGirls({ situation: 'board_game', position: 'floor_facesit', girls: currentGirls });
    const [props, luca, girl2] = await Promise.all([
      meta ? StageProps.load(world, meta.glb) : Promise.resolve(null),
      extra('luca', himParts(pack, guyLookBeside(board.guy === 'marco' ? 'marco' : 'luca', save.him), save.dress, 'session')),
      extra('girl2', girlPartsOf(pack, girls[1], save.dress, 'session')),
    ]);
    const hide = meta?.hide ?? [];
    for (const m of hide) house.hideBaked(m, true);
    for (const [k, c] of [['luca', luca], ['girl2', girl2]] as const) {
      world.scene.add(c.group, c.shadow);
      c.setVisible(true);
      c.clearFaces();
      player.cast.set(k, c);
    }
    return {
      leave: () => {
        for (const m of hide) house.hideBaked(m, false);
        props?.remove();
        for (const c of [luca, girl2]) {
          c.setVisible(false);
          world.scene.remove(c.group, c.shadow);
        }
        player.cast.clear();
      },
    };
  },
};
