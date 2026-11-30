// Where a scene's bodies are moved so that they meet (generated: tools/contactFit.mjs measures every session set on the
// game's own bodies, per girl and per body of his; do not edit by hand). Per set: who moves, and centimetres in her frame
// (to her left, up, ahead of her) per body of his and girl.
import type { FartGirlId } from '../core/contracts.ts';
import type { HisLook } from '../core/types.ts';

export interface FitEntry {
  /** Who is moved: her (her feet stay planted), or him (a chair or her feet hold her). */
  who: 'her' | 'him';
  /** Her hands rest on him or on something: they stay where they are too. */
  hands?: boolean;
  cm: Partial<Record<HisLook['body'], Partial<Record<FartGirlId, readonly [number, number, number]>>>>;
}

/* eslint-disable */
export const CONTACT_FIT: Readonly<Record<string, FitEntry>> = {
  "all_fours": {"who":"her","cm":{"normal":{"sophie":[0.6,0,0.1]}},"hands":true},
  "all_fours:kitchen": {"who":"her","cm":{"normal":{"sophie":[0.7,0,-0.5]}},"hands":true},
  "all_fours:living": {"who":"her","cm":{"normal":{"sophie":[0.4,0,-0.4]}},"hands":true},
  "bed_facesit": {"who":"her","cm":{"normal":{"sophie":[0.5,-1.7,-0.7]}}},
  "bed_pillow": {"who":"him","cm":{"normal":{"sophie":[-9.3,-4.1,0]}}},
  "behind_chair": {"who":"him","cm":{"normal":{"sophie":[-8.2,0,4.5]}}},
  "couch_sit": {"who":"her","cm":{"normal":{"sophie":[-1.7,3.4,-10]}}},
  "dutch_flat": {"who":"him","cm":{"normal":{"sophie":[-9.3,-4.1,0]}}},
  "floor_facesit": {"who":"her","cm":{"normal":{"sophie":[0.6,-0.6,-12.2]}}},
  "floor_facesit:kitchen": {"who":"her","cm":{"normal":{"sophie":[0.5,-0.6,-12.2]}}},
  "hip_sniff": {"who":"him","cm":{"normal":{"sophie":[-0.2,0,7.2]}}},
  "real_sit": {"who":"her","cm":{"normal":{"sophie":[-2.4,2.9,-10.4]}}},
  "seat_box": {"who":"her","cm":{"normal":{"sophie":[0.6,-6.6,-1.4]}}},
  "sniff:couch_up": {"who":"him","cm":{"normal":{"sophie":[-2.6,0,4.2]}}},
  "sniff:stove": {"who":"him","cm":{"normal":{"sophie":[-1.9,0,3.5]}}}
};
