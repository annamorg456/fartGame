// Prank props (SPEC §23.1–§23.3, P4): the whoopee cushion, stink bomb, fart spray can, air freshener and clothespin are
// ordinary prop entities carrying `prank` settings (an optional field: no schema bump). The cushion sits in a sit
// anchor's under slot (§23.2); the spray can and the air freshener are held in a hand, the clothespin is worn on the
// nose (`holder`). Triggers are events on the prop's own Events row (kind 'prop-trigger'); the cushion also fires
// from derived events (derivedEvents.ts). Follow-up #45 (§49.4): the leash (its handle prop, worn on the wrists).
// Pure data: no React, no scene graph.
import type { PaletteId } from '../../particles/params.ts';
import type { GasMaskSettings, HoseEndSettings } from './gasMask/model.ts';
import type { LeashSettings } from './leash/model.ts';

type Id = string;
type Vec3 = [number, number, number];

// P7 (§23.8): the gas mask (worn on the face) and its hose's free end (a connector parented to the mask).
// Follow-up #45 (§49.4): the leash (the handle prop; cuffs and ropes are drawn at runtime).
export const PRANK_KINDS = ['cushion', 'stinkbomb', 'spraycan', 'freshener', 'clothespin', 'gasmask', 'hoseend', 'leash'] as const;
export type PrankKind = (typeof PRANK_KINDS)[number];

/**
 * Where a held or worn prank prop goes (SPEC §7.4 hand sockets, §6.1 the new `nose` sub-socket; P7 the `face` one;
 * §49.4 `wrists`: the leash's cuffs, both wrists).
 */
export const PRANK_SOCKETS = ['hand_r', 'hand_l', 'nose', 'face', 'wrists'] as const;
export type PrankSocket = (typeof PRANK_SOCKETS)[number];

/** The sit anchor whose under slot holds a cushion (furniture prop + anchor id, §8.1). */
export interface CushionSeat {
  targetId: Id;
  anchor: string;
}

export interface PrankHolder {
  characterId: Id;
  socket: PrankSocket;
}

/**
 * A prank prop's settings. Every kind carries every field (flat, so the panel and the commands treat them alike); the
 * ones a kind does not use are ignored.
 */
export interface PrankSettings {
  kind: PrankKind;
  /** The effect fired by a trigger: a particle preset, its palette and size (§22.3). */
  presetId: string;
  palette: PaletteId;
  sizeScale: number;
  /** The trigger sound (§24): a synth preset, or (SND1) a my-sound or imported file id; null for none. */
  sound: string | null;
  /** SND1 (§24.2): a sound group the triggers pick from (overrides `sound` while the group exists). */
  soundGroup?: string;
  /** Seed of the effect and the sound; derived events add their index. */
  seed: number;
  /** Cushion: fire when a character sits down on its anchor (§23.2). */
  autoTrigger: boolean;
  /** Cushion: "hide under cushion" (4 cm down into the seat plus a slight squash, so only a bump shows). */
  hidden: boolean;
  /** Cushion: the sit anchor's under slot it occupies, or null when it lies free. */
  seat: CushionSeat | null;
  /** Spray can, air freshener (hand), clothespin (nose): who holds or wears it, or null when it lies free. */
  holder: PrankHolder | null;
  /** Spray can and air freshener: seconds a trigger sprays (continuous emission). */
  sprayDuration: number;
  /** P7: the gas mask's hose, fit and take-off time (kind 'gasmask' only). */
  mask?: GasMaskSettings;
  /** P7: the hose's free end: its mask and where it is attached over time (kind 'hoseend' only). */
  hose?: HoseEndSettings;
  /** §49.4: the leash's lead and link lengths and where its handle is over time (kind 'leash' only). */
  leash?: LeashSettings;
}

export interface PrankDef {
  kind: PrankKind;
  label: string;
  /** Manifest id of the self-built asset. */
  assetId: string;
  description: string;
  /** Where the effect comes out, in the prop's local space (meters; the prop's front is +Z), and which way. */
  socket: { position: Vec3; direction: Vec3 };
  defaults: Omit<PrankSettings, 'kind' | 'seat' | 'holder' | 'seed'>;
  /** Held/worn props: the default socket. */
  holdSocket?: PrankSocket;
}

const NO_EFFECT = { autoTrigger: false, hidden: false, sprayDuration: 2 };

/** Pranks tab order (§23.1): the cushion first. */
export const PRANKS: readonly PrankDef[] = [
  {
    kind: 'cushion', label: 'Whoopee cushion', assetId: 'prop.whoopee_cushion',
    description: 'Snaps under a seat; fires when someone sits down on it',
    socket: { position: [0, 0.025, 0.2], direction: [0, 0.35, 1] },
    defaults: { ...NO_EFFECT, presetId: 'fart-puff', palette: 'green', sizeScale: 1, sound: 'fart2.cushion', autoTrigger: true },
  },
  {
    kind: 'stinkbomb', label: 'Stink bomb', assetId: 'prop.stink_bomb',
    description: 'Glass vial on the floor: breaks with a crack and a green cloud',
    socket: { position: [0, 0.03, 0], direction: [0, 1, 0] },
    defaults: { ...NO_EFFECT, presetId: 'big-cloud', palette: 'green', sizeScale: 1, sound: 'sfx.glass' },
  },
  {
    kind: 'spraycan', label: 'Fart spray can', assetId: 'prop.fart_spray',
    description: 'Held in a hand; sprays a stinky jet from the nozzle while its event runs',
    socket: { position: [0, 0.188, 0.024], direction: [0, 0.1, 1] },
    defaults: { ...NO_EFFECT, presetId: 'spray-jet', palette: 'brown', sizeScale: 1, sound: 'sfx.spray', sprayDuration: 2 },
    holdSocket: 'hand_r',
  },
  {
    kind: 'freshener', label: 'Air freshener', assetId: 'prop.air_freshener',
    description: 'Held in a hand; a white-blue mist that pushes other clouds away',
    socket: { position: [0, 0.208, 0.024], direction: [0, 0.15, 1] },
    defaults: { ...NO_EFFECT, presetId: 'fresh-mist', palette: 'fresh', sizeScale: 1, sound: 'sfx.spray', sprayDuration: 2.5 },
    holdSocket: 'hand_r',
  },
  {
    kind: 'clothespin', label: 'Clothespin', assetId: 'prop.clothespin',
    description: 'Worn on the nose for reactions',
    socket: { position: [0, 0, 0], direction: [0, 0, 1] },
    defaults: { ...NO_EFFECT, presetId: 'fart-puff', palette: 'green', sizeScale: 1, sound: null },
    holdSocket: 'nose',
  },
  {
    kind: 'gasmask', label: 'Gas mask', assetId: 'prop.gas_mask',
    description: 'Worn on the face; farts at the hose end fill its eye windows',
    socket: { position: [0, -0.089, 0.0739], direction: [0, -0.4711, 0.8821] },
    defaults: { ...NO_EFFECT, presetId: 'fart-puff', palette: 'green', sizeScale: 1, sound: null },
    holdSocket: 'face',
  },
  {
    kind: 'hoseend', label: 'Hose end', assetId: 'prop.gas_mask_hose_end',
    description: 'The free end of a gas mask hose',
    socket: { position: [0, 0, 0], direction: [0, 0, 1] },
    defaults: { ...NO_EFFECT, presetId: 'fart-puff', palette: 'green', sizeScale: 1, sound: null },
  },
  {
    // §49.4: the prop is the handle; the socket is where the lead leaves its snap (down).
    kind: 'leash', label: 'Leash', assetId: 'prop.leash_handle',
    description: 'Cuffs on the wrists and a lead to its handle: in a hand, tied to a bed leg or the headboard, or free',
    socket: { position: [0, 0, 0], direction: [0, -1, 0] },
    defaults: { ...NO_EFFECT, presetId: 'fart-puff', palette: 'green', sizeScale: 1, sound: null },
    holdSocket: 'wrists',
  },
];

export function prankDef(kind: PrankKind): PrankDef {
  return PRANKS.find((p) => p.kind === kind) ?? (PRANKS[0] as PrankDef);
}

/**
 * Follow-up #32: the gas mask styles; #33: rebuilt in detail, plus three with bigger windows (big round lenses, a
 * panoramic visor, bulging bug-eye lenses). Each asset carries its own sockets (hose connector, filter, eye windows) in
 * the manifest. The Pranks tab lists each; the Gas mask section swaps them.
 */
export const GAS_MASK_STYLES: ReadonlyArray<{ assetId: string; label: string; title: string }> = [
  { assetId: 'prop.gas_mask', label: 'Classic', title: 'Olive rubber, one filter on the left cheek' },
  { assetId: 'prop.gas_mask_bigeye', label: 'Big eyes', title: 'Grey rubber, big round windows: the eyes show' },
  { assetId: 'prop.gas_mask_panoramic', label: 'Panoramic', title: 'Black rubber, one wide visor across both eyes, two yellow filters' },
  { assetId: 'prop.gas_mask_bugeye', label: 'Bug eyes', title: 'Green rubber, big bulging lenses in brass rims, a ribbed snout' },
  { assetId: 'prop.gas_mask_military', label: 'Military', title: 'Black rubber, gunmetal rims, two filters' },
  { assetId: 'prop.gas_mask_retro', label: 'Retro', title: 'Tan rubber, brass rims, a ribbed snout' },
  { assetId: 'prop.gas_mask_hazmat', label: 'Hazmat', title: 'Yellow rubber, two flat black filters' },
  { assetId: 'prop.gas_mask_party', label: 'Party', title: 'Pink rubber, two light blue filters, a ribbed snout' },
];

export const isGasMaskStyle = (assetId: string): boolean => GAS_MASK_STYLES.some((s) => s.assetId === assetId);

/** The prank kind of a manifest asset id, or null. */
export function prankKindOfAsset(assetId: string): PrankKind | null {
  if (isGasMaskStyle(assetId)) return 'gasmask';
  return PRANKS.find((p) => p.assetId === assetId)?.kind ?? null;
}

/** Fresh settings of a kind. */
export function defaultPrank(kind: PrankKind, seed: number): PrankSettings {
  const def = prankDef(kind);
  return { kind, ...structuredClone(def.defaults), seed: Math.max(0, Math.floor(seed)), seat: null, holder: null };
}

/** True for props that are held in a hand or worn (they follow a character's bone). */
export function isHeldKind(kind: PrankKind): boolean {
  return prankDef(kind).holdSocket !== undefined;
}

/** True for props whose trigger sprays over time (continuous events with a duration). */
export function isSprayKind(kind: PrankKind): boolean {
  return kind === 'spraycan' || kind === 'freshener';
}

/** Kinds that can be fired (the clothespin, the gas mask and the leash are costume pieces; the hose end follows its mask). */
export function isTriggerKind(kind: PrankKind): boolean {
  return kind !== 'clothespin' && kind !== 'gasmask' && kind !== 'hoseend' && kind !== 'leash';
}

/** P7: kinds the Pranks tab does not list on their own (the hose end comes with its mask). */
export const isListedKind = (kind: PrankKind): boolean => kind !== 'hoseend';

export const SPRAY_DURATION_RANGE = [0.2, 10] as const;
