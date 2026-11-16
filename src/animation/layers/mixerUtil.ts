// Helpers of the layered mixer (layeredMixer.ts) that reach past the AnimationMixer's public API: the write-through of
// every active binding (ANQ3) and the head layer's reference delta of a bone (follow-up #44, for the look-at).
import { type AnimationAction, type AnimationClip, type AnimationMixer, type Interpolant, type KeyframeTrack, Quaternion } from 'three';
import { trackTarget } from './masks.ts';

/** three.js internals of an AnimationMixer: its active property mixers (not in the typings). */
interface MixerInternals {
  _accuIndex: number;
  _nActiveBindings: number;
  _bindings: Array<{ valueSize: number; buffer: ArrayLike<number>; binding: { setValue(buffer: ArrayLike<number>, offset: number): void } }>;
}

/**
 * ANQ3: three.js writes a binding to its bone only when the mixed value changed since the last update (PropertyMixer
 * compares its two accumulation slots). Everything after the mixer (correctives, tweaks, look-at, struggle, talk
 * nods, the physical layer, fit, ragdoll) changes the bones in place, so a paused or static pose re-evaluated without
 * a write would compound them frame after frame. After the update every active binding writes the value it just
 * computed: the bones always start from the clips.
 */
export function writeAll(mixer: AnimationMixer): void {
  const m = mixer as unknown as MixerInternals;
  if (!Array.isArray(m._bindings) || typeof m._accuIndex !== 'number') return;
  const accu = m._accuIndex;
  for (let i = 0; i < m._nActiveBindings; i++) {
    const b = m._bindings[i];
    if (b) b.binding.setValue(b.buffer, accu * b.valueSize + b.valueSize);
  }
}

const interpolants = new WeakMap<KeyframeTrack, Interpolant>();
const SAMPLE = new Quaternion();
const IDENTITY = new Quaternion();

/** A clip's local rotation of `bone` at `time` (linear, as the mixer samples it) into `out`; false without a track. */
export function sampleQuat(clip: AnimationClip, bone: string, time: number, out: Quaternion): boolean {
  const track = clip.tracks.find((t) => trackTarget(t.name).bone === bone && trackTarget(t.name).property === 'quaternion');
  if (!track) return false;
  let interpolant = interpolants.get(track);
  if (!interpolant) {
    // Library clips are linear (cliplib writes LINEAR samplers); a quaternion track's linear interpolant slerps.
    interpolant = track.InterpolantFactoryMethodLinear(new Float32Array(track.getValueSize()));
    interpolants.set(track, interpolant);
  }
  const v = interpolant.evaluate(time) as ArrayLike<number>;
  out.set(v[0]!, v[1]!, v[2]!, v[3]!).normalize();
  return true;
}

/** Multiplies `out` by an additive action's delta for `bone` at its time and weight (the mixer's additive slerp). */
export function headDeltaOf(action: AnimationAction, bone: string, out: Quaternion): void {
  if (!(action.weight > 1e-5) || !sampleQuat(action.getClip(), bone, action.time, SAMPLE)) return;
  out.multiply(IDENTITY.clone().slerp(SAMPLE, Math.min(1, action.weight)));
}
