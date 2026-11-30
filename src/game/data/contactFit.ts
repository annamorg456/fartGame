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
  "all_fours": {"who":"her","cm":{"normal":{"sophie":[0.6,0,0],"kiki":[0.6,0,0.1],"elena":[0.6,0,0.2],"maya":[0.6,0,0]}},"hands":true},
  "all_fours:kitchen": {"who":"her","cm":{"normal":{"sophie":[0.7,0,-0.5],"kiki":[0.7,0,-0.5],"elena":[0.7,0,-0.1],"maya":[0.7,0,-0.6]}},"hands":true},
  "all_fours:living": {"who":"her","cm":{"normal":{"sophie":[0.4,0,-0.4],"kiki":[0.4,0,-0.3],"elena":[0.4,0,-0.2],"maya":[0.4,0,-0.6]}},"hands":true},
  "bed_facesit": {"who":"her","cm":{"normal":{"sophie":[0.5,-1.7,-0.7],"kiki":[0.5,-1.7,-0.8],"elena":[0.5,-1.4,-1.3],"maya":[0.5,-1.6,-0.3]}}},
  "bed_pillow": {"who":"him","cm":{"normal":{"sophie":[1.6,-3.1,0],"kiki":[1.6,-3,0],"elena":[1.6,-2.1,0],"maya":[1.6,-3.1,0]}}},
  "behind_chair": {"who":"him","cm":{"normal":{"sophie":[-8.2,0,4.5],"kiki":[-8.2,0,4.2],"elena":[-8.2,0,2.1],"maya":[-8.2,0,4.2]}}},
  "couch_sit": {"who":"her","cm":{"normal":{"sophie":[-1.7,3.4,-10],"kiki":[-1.7,3.5,-10.1],"elena":[-1.7,3.7,-10.5],"maya":[-1.7,3.6,-9.6]}}},
  "dutch_flat": {"who":"him","cm":{"normal":{"sophie":[1.6,-3.1,0],"kiki":[1.6,-3,0],"elena":[1.6,-2.1,0],"maya":[1.6,-3.1,0]}}},
  "floor_facesit": {"who":"her","cm":{"normal":{"sophie":[0.6,-0.6,-12.2],"kiki":[0.6,-0.5,-12.3],"elena":[0.6,-0.3,-12.7],"maya":[0.6,-0.4,-11.8]}}},
  "floor_facesit:kitchen": {"who":"her","cm":{"normal":{"sophie":[0.5,-0.6,-12.2],"kiki":[0.5,-0.5,-12.3],"elena":[0.5,-0.3,-12.7],"maya":[0.5,-0.4,-11.8]}}},
  "hip_sniff": {"who":"him","cm":{"normal":{"sophie":[-0.2,0,7.2],"kiki":[-0.2,0,7.2],"elena":[-0.2,0,6.6],"maya":[-0.2,0,7.3]}}},
  "real_sit": {"who":"her","cm":{"normal":{"sophie":[-2.4,-0.8,-6],"kiki":[-2.4,-0.8,-6],"elena":[-2.4,-0.1,-6],"maya":[-2.4,-1,-6]}}},
  "seat_box": {"who":"her","cm":{"normal":{"sophie":[0.6,-6.6,-1.4],"kiki":[0.6,-6.6,-1.5],"elena":[0.6,-6.4,-1.9],"maya":[0.6,-6.5,-1.1]}}},
  "sniff:couch_up": {"who":"him","cm":{"normal":{"sophie":[-1.7,0,6]}}},
  "sniff:fridge": {"who":"him","cm":{"normal":{"sophie":[-1.7,0,6.2]}}},
  "sniff:stove": {"who":"him","cm":{"normal":{"sophie":[-1.7,0,6]}}}
};
