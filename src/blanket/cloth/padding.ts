// What the cloth sees of a body (SPEC §44.3, BLQ3): CLIP1's contact proxies are fitted to the skin, but clothes, shoes
// and hair stick out past them, so a duvet resting at the proxies' margin showed shirts, boots and hair through it.
// The recorder pads each proxy by its region before the bake (the contact scan keeps the bare proxies). Pure.
import type { ContactRegion } from '../../interaction/contacts/proxies.ts';

/** Extra radius (m) per region: clothes over the torso and limbs, hair over the head, a little for bare hands. */
const PAD: Readonly<Record<ContactRegion, number>> = {
  head: 0.025, neck: 0.012,
  chest: 0.018, bust: 0.015, belly: 0.018, hips: 0.015, glute: 0.012,
  upperarm: 0.014, forearm: 0.012, hand: 0.006,
  thigh: 0.012, shin: 0.012, foot: 0.01,
};

/**
 * Shoes and boots are much bigger than the foot proxy (the toes are extended for the cloth already), and boot shafts
 * cover the lower shin: raised booted feet speared the duvet with 3.5 cm on the feet only (BLQ3 captures).
 */
export const FOOTWEAR_PAD = 0.045;
export const FOOTWEAR_SHIN_PAD = 0.03;

/** Cloth-only extra radius of a contact proxy (m, at body scale 1). */
export function clothPadding(region: ContactRegion, footwear: boolean): number {
  if (footwear && region === 'foot') return FOOTWEAR_PAD;
  if (footwear && region === 'shin') return FOOTWEAR_SHIN_PAD;
  return PAD[region];
}
