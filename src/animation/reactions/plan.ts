// QR7 (SPEC §43.7): who reacts to a fart marker, how and when. For every fart marker whose reactions are on: the
// event's sources (its cloud and lingering wisp, with P6's amount × the preset's potency; confined as the caller says:
// a fart trapped under a blanket smells only through its release burst, a fart in a prank box leaks round the holes,
// a fart a gas mask's hose takes smells nowhere else), the noses of every other character that can smell (on, not in
// that box, not wearing a mask then), their exposure (exposure.ts), the ladder's pick by personality and sensitivity
// (ladder.ts) and the plan the blocks come from (smellBlocks.ts). The caller supplies the world (places, families,
// confinement), so this stays pure and the reactions re-time whenever the document changes.
import type { Posture } from '../../assets/manifest.ts';
import type { CharacterEntity, Id, SceneDoc } from '../../document/types.ts';
import { eventAmount, eventSpec, eventWispSpec } from '../../particles/events.ts';
import type { EmitterPath, PathFrame } from '../../particles/path.ts';
import type { PoseFamily } from '../fartPerformance/styles.ts';
import type { SceneEvent } from '../timeline/model.ts';
import { EXPOSURE_HZ, type Exposure, type ExposureSource, exposureOf, type NoseTrack, type SampledCloud, sampleCloud } from './exposure.ts';
import { pickReaction, personalityOf, potencyOf } from './ladder.ts';
import type { BodyPlace, Vec3 } from './places.ts';
import { type Enclosure, enclosureOf } from './pool.ts';
import { smellProfileOf, smellReactionsOf } from './settings.ts';
import type { SmellPlan } from './smellBlocks.ts';

export interface StanceInfo {
  family: PoseFamily;
  posture: Posture | null;
  /** What the character rests on (null: free on the floor). */
  on: 'character' | 'object' | null;
  /** Follow-up #44: shut in a hollow prop (enclosure.ts enclosureAt; absent: not, unless crouched inside a box). */
  enclosed?: Enclosure | null;
}

export type Confinement =
  | { kind: 'open' }
  /** Under a blanket: the burst of the release that lets it out (null: never released, or another fart's burst). */
  | { kind: 'trapped'; release: { event: SceneEvent; origin: Vec3; quaternion: [number, number, number, number] } | null }
  /** In a prank box: the gas leaks out at `leak` (world); the occupants have their own stink faces. */
  | { kind: 'box'; leak: Vec3; occupants: ReadonlySet<Id> }
  /** Taken by a gas mask's hose. */
  | { kind: 'mask' };

export interface SmellWorld {
  place: (id: Id, t: number) => BodyPlace | null;
  stance: (id: Id, t: number) => StanceInfo;
  confinement: (farterId: Id, event: SceneEvent) => Confinement;
  /** Wears a gas mask at t (breathes through the hose only). */
  masked: (id: Id, t: number) => boolean;
  /** Events whose reaction this character's stored blocks replace (converted). */
  converted: (id: Id) => ReadonlySet<string>;
  /** Can play reactions (built-in characters). */
  canReact: (entity: CharacterEntity) => boolean;
}

export interface EventSmell {
  farterId: Id;
  event: SceneEvent;
  exposures: Exposure[];
  plans: SmellPlan[];
}

/** The lingering wisp carries this share of the gas. */
const WISP_SHARE = 0.25;

/** The path of a fart's emitter from the farter's estimated hips (sampled on the 30 Hz grid). */
function hipsPath(world: SmellWorld, id: Id, fallback: BodyPlace): EmitterPath {
  const memo = new Map<number, BodyPlace>();
  return (t: number, out: PathFrame): PathFrame => {
    const k = Math.round(t * EXPOSURE_HZ);
    let p = memo.get(k);
    if (!p) {
      p = world.place(id, k / EXPOSURE_HZ) ?? fallback;
      memo.set(k, p);
    }
    out.position[0] = p.hips[0];
    out.position[1] = p.hips[1];
    out.position[2] = p.hips[2];
    for (let i = 0; i < 4; i++) out.quaternion[i] = p.quaternion[i] ?? 0;
    return out;
  };
}

const staticPathAt = (position: Vec3, quaternion: [number, number, number, number]): EmitterPath => (_t, out) => {
  out.position[0] = position[0];
  out.position[1] = position[1];
  out.position[2] = position[2];
  for (let i = 0; i < 4; i++) out.quaternion[i] = quaternion[i] ?? 0;
  return out;
};

/** The smell sources of one fart marker (empty when nothing gets out). */
export function eventSources(world: SmellWorld, farterId: Id, event: SceneEvent, confinement: Confinement): ExposureSource[] {
  if (confinement.kind === 'mask') return [];
  const potency = potencyOf(event.presetId);
  if (confinement.kind === 'trapped') {
    const r = confinement.release;
    if (!r) return [];
    return [{ spec: eventSpec(r.event), path: staticPathAt(r.origin, r.quaternion), gas: eventAmount(r.event) * potency }];
  }
  const at = world.place(farterId, event.t);
  if (!at) return [];
  const gas = eventAmount(event) * potency;
  const boxed = confinement.kind === 'box';
  const path = boxed ? staticPathAt(confinement.leak, at.quaternion) : hipsPath(world, farterId, at);
  const share = boxed ? 0.15 : 1;
  const out: ExposureSource[] = [{ spec: eventSpec(event), path, gas, share }];
  const wisp = eventWispSpec(event);
  if (wisp && !boxed) out.push({ spec: wisp, path, gas: gas * WISP_SHARE });
  return out;
}

/** A cache of sampled clouds by key (the viewport keeps one; the key holds everything the cloud depends on). */
export interface CloudCache {
  get(key: string): SampledCloud | undefined;
  set(key: string, cloud: SampledCloud): void;
}

/** What a marker's cloud depends on: the event, its confinement and where the farter is over its first seconds. */
function cloudKey(world: SmellWorld, farterId: Id, event: SceneEvent, confinement: Confinement, end: number): string {
  const r = (v: number): number => Math.round(v * 1000) / 1000;
  const at = [0, 0.5, 1, 2, 4].map((dt) => {
    const p = world.place(farterId, event.t + dt);
    return p ? [...p.hips.map(r), ...p.quaternion.map(r)] : null;
  });
  const conf = confinement.kind === 'trapped' ? { kind: 'trapped', release: confinement.release }
    : confinement.kind === 'box' ? { kind: 'box', leak: confinement.leak } : { kind: confinement.kind };
  return JSON.stringify([event, conf, at, end]);
}

/** Every reacting marker's exposures and plans. `clouds` keeps sampled clouds between calls (moving a character
 * then only re-measures the noses). */
export function planSmellReactions(doc: SceneDoc, world: SmellWorld, clouds?: CloudCache): EventSmell[] {
  const out: EventSmell[] = [];
  const end = doc.timeline.duration;
  const characters = doc.order.map((id) => doc.entities[id]).filter((e): e is CharacterEntity => e?.kind === 'character');
  for (const farter of characters) {
    for (const event of doc.timeline.tracks[farter.id]?.events ?? []) {
      if (event.kind !== 'fart' || event.t >= end) continue;
      const settings = smellReactionsOf(event);
      if (!settings?.enabled) continue;
      const confinement = world.confinement(farter.id, event);
      const sources = eventSources(world, farter.id, event, confinement);
      const occupants = confinement.kind === 'box' ? confinement.occupants : null;
      const smellers = characters.filter((c) => c.id !== farter.id && c.visible && world.canReact(c) && smellProfileOf(c).enabled
        && !occupants?.has(c.id) && !world.masked(c.id, event.t) && !world.converted(c.id).has(event.id));
      const noses: NoseTrack[] = smellers.map((c) => {
        const memo = new Map<number, Vec3>();
        return {
          id: c.id,
          at: (t, o) => {
            const k = Math.round(t * EXPOSURE_HZ);
            let n = memo.get(k);
            if (!n) {
              n = world.place(c.id, k / EXPOSURE_HZ)?.nose ?? [0, -100, 0];
              memo.set(k, n);
            }
            o[0] = n[0];
            o[1] = n[1];
            o[2] = n[2];
            return o;
          },
        };
      });
      let list: Exposure[] = [];
      if (sources.length && noses.length) {
        const key = clouds ? cloudKey(world, farter.id, event, confinement, end) : '';
        let cloud = clouds?.get(key);
        if (!cloud) {
          cloud = sampleCloud(sources, { end });
          clouds?.set(key, cloud);
        }
        const sampled = cloud;
        list = noses.map((n) => exposureOf(sampled, n));
      }
      const plans: SmellPlan[] = [];
      for (const e of list) {
        if (e.arrival === null) continue;
        const c = doc.entities[e.id] as CharacterEntity;
        const profile = smellProfileOf(c);
        const stance = world.stance(c.id, e.arrival);
        // Follow-up #44: a body shut in a box neither flees nor faints on a seat; inside one it moves like the crouch
        // (family 'box': only the neck, head and shoulders, sniff.ts), a head in a head box keeps its lying family.
        const enclosed = enclosureOf(stance);
        const family: PoseFamily = enclosed === 'body' ? 'box' : stance.family;
        const safe = stance.on === 'character' || family.startsWith('lie') || enclosed !== null;
        const seated = family === 'sit';
        const canFlee = !safe && ((stance.family === 'stand' && stance.on === null) || seated);
        const pick = pickReaction(e, {
          personality: personalityOf(c.id, profile.personality), sensitivity: profile.sensitivity, strength: settings.strength,
          seed: settings.seed, characterId: c.id, ctx: { safe, canFlee, seated },
        });
        if (!pick) continue;
        const start = Math.round((e.arrival + pick.latency) * 1000) / 1000;
        if (start >= end - 0.2) continue;
        plans.push({
          eventId: event.id, characterId: c.id, sourceId: farter.id, pick, arrival: e.arrival, start, exposed: e.duration,
          family, posture: stance.posture, safe, seated, extras: settings.extras, seed: settings.seed,
          ...(enclosed || stance.enclosed !== undefined ? { enclosed } : {}),
        });
      }
      out.push({ farterId: farter.id, event, exposures: list, plans });
    }
  }
  return out;
}
