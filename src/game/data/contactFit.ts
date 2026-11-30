// Where a scene's bodies are moved so that they meet (generated: tools/contactFit.mjs measures every session set on the
// game's own bodies, per girl and per body of his; do not edit by hand). Per set: who moves, and centimetres in her frame
// (to her left, up, ahead of her) per body of his and girl; a fourth number: how far his trunk leans forward (degrees).
import type { FartGirlId } from '../core/contracts.ts';
import type { HisLook } from '../core/types.ts';

export interface FitEntry {
  /** Who is moved: her (her feet stay planted), or him (a chair or her feet hold her). */
  who: 'her' | 'him';
  /** Her hands rest on him or on something: they stay where they are too. */
  hands?: boolean;
  cm: Partial<Record<HisLook['body'], Partial<Record<FartGirlId, readonly number[]>>>>;
}

/* eslint-disable */
export const CONTACT_FIT: Readonly<Record<string, FitEntry>> = {
  "all_fours": {"who":"her","cm":{"normal":{"sophie":[0.6,0,-1.6],"kiki":[0.6,0,-1.5],"elena":[0.6,0,-1.4],"maya":[0.6,0,-1.7]},"skinny":{"sophie":[0.7,0,-1.4],"kiki":[0.7,0,-1.4],"elena":[0.7,0,-1.2],"maya":[0.7,0,-1.5]},"built":{"sophie":[0.6,0,-1.5],"kiki":[0.6,0,-1.5],"elena":[0.6,0,-1.3],"maya":[0.6,0,-1.6]},"fit":{"sophie":[0.6,0,-1.7],"kiki":[0.6,0,-1.7],"elena":[0.6,0,-1.5],"maya":[0.6,0,-1.8]}},"hands":true},
  "all_fours:kitchen": {"who":"her","cm":{"normal":{"sophie":[0.7,0,-2.1],"kiki":[0.7,0,-2],"elena":[0.7,0,-1.9],"maya":[0.7,0,-2.2]},"skinny":{"sophie":[0.6,0,-1.6],"kiki":[0.6,0,-1.5],"elena":[0.6,0,-1.3],"maya":[0.6,0,-1.6]},"built":{"sophie":[0.8,0,-2.1],"kiki":[0.8,0,-2.3],"elena":[0.8,0,-1.8],"maya":[0.8,0,-2.5]},"fit":{"sophie":[0.8,0,-2.6],"kiki":[0.8,0,-2.6],"elena":[0.8,0,-2.2],"maya":[0.8,0,-2.7]}},"hands":true},
  "all_fours:living": {"who":"her","cm":{"normal":{"sophie":[0.4,0,-2.1],"kiki":[0.4,0,-2.1],"elena":[0.4,0,-1.9],"maya":[0.4,0,-2.2]},"skinny":{"sophie":[0.4,0,-1.5],"kiki":[0.4,0,-1.5],"elena":[0.4,0,-1.3],"maya":[0.4,0,-1.6]},"built":{"sophie":[0.5,0,-2.2],"kiki":[0.5,0,-2.4],"elena":[0.5,0,-2],"maya":[0.5,0,-2.6]},"fit":{"sophie":[0.4,0,-2.6],"kiki":[0.4,0,-2.6],"elena":[0.4,0,-2],"maya":[0.4,0,-2.8]}},"hands":true},
  "bed_facesit": {"who":"her","cm":{"normal":{"sophie":[0.5,-1.7,-0.7],"kiki":[0.5,-1.7,-0.8],"elena":[0.5,-1.4,-1.3],"maya":[0.5,-1.6,-0.3]},"skinny":{"sophie":[0.4,-1.2,-0.8],"kiki":[0.4,-1.2,-0.9],"elena":[0.4,-0.9,-1.4],"maya":[0.4,-1.1,-0.4]},"built":{"sophie":[0.5,-1.6,0.6],"kiki":[0.5,-1.5,0.5],"elena":[0.5,-1.3,0.1],"maya":[0.5,-1.5,1.1]},"fit":{"sophie":[0.5,-1.6,0.2],"kiki":[0.5,-1.6,0],"elena":[0.5,-1.3,-0.4],"maya":[0.5,-1.5,0.6]}}},
  "bed_pillow": {"who":"him","cm":{"normal":{"sophie":[1.6,-3.1,0],"kiki":[1.6,-3,0],"elena":[1.6,-2.1,0],"maya":[1.6,-3.1,0]},"skinny":{"sophie":[0.8,-3.5,0],"kiki":[0.8,-3.4,0],"elena":[0.8,-2.7,0],"maya":[0.8,-3.7,0]},"built":{"sophie":[3.2,-3.4,0],"kiki":[3.2,-3.6,0],"elena":[3.2,-2.4,0],"maya":[3.2,-3.7,0]},"fit":{"sophie":[2.9,-3.5,0],"kiki":[2.9,-3.7,0],"elena":[2.9,-2.5,0],"maya":[2.9,-3.8,0]}}},
  "behind_chair": {"who":"him","cm":{"normal":{"sophie":[-8.2,0,4.5],"kiki":[-8.2,0,4.2],"elena":[-8.2,0,2.1],"maya":[-8.2,0,4.2]},"skinny":{"sophie":[-6.9,0,6.2],"kiki":[-6.9,0,6.2],"elena":[-6.9,0,5.7],"maya":[-6.9,0,6.6]},"built":{"sophie":[-12.3,0,3.4],"kiki":[-12.3,0,3.1],"elena":[-12.3,0,1.3],"maya":[-12.3,0,2.9]},"fit":{"sophie":[-12.2,0,3.4],"kiki":[-12.2,0,3.4],"elena":[-12.2,0,1.4],"maya":[-12.2,0,3.4]}}},
  "couch_sit": {"who":"her","cm":{"normal":{"sophie":[-1.7,3.4,-10],"kiki":[-1.7,3.5,-10.1],"elena":[-1.7,3.7,-10.5],"maya":[-1.7,3.6,-9.6]},"skinny":{"sophie":[-1.6,3.6,-9.9],"kiki":[-1.6,3.6,-10.1],"elena":[-1.6,3.8,-10.5],"maya":[-1.6,3.7,-9.5]},"built":{"sophie":[-1.6,3.5,-10],"kiki":[-1.6,3.5,-10.1],"elena":[-1.6,3.7,-10.5],"maya":[-1.6,3.6,-9.5]},"fit":{"sophie":[-1.6,3.4,-10],"kiki":[-1.6,3.5,-10.1],"elena":[-1.5,3.7,-10.6],"maya":[-1.6,3.6,-9.6]}}},
  "dutch_flat": {"who":"him","cm":{"normal":{"sophie":[1.6,-3.1,0],"kiki":[1.6,-3,0],"elena":[1.6,-2.1,0],"maya":[1.6,-3.1,0]},"skinny":{"sophie":[0.8,-3.5,0],"kiki":[0.8,-3.4,0],"elena":[0.8,-2.7,0],"maya":[0.8,-3.7,0]},"built":{"sophie":[3.2,-3.4,0],"kiki":[3.2,-3.6,0],"elena":[3.2,-2.4,0],"maya":[3.2,-3.7,0]},"fit":{"sophie":[2.9,-3.5,0],"kiki":[2.9,-3.7,0],"elena":[2.9,-2.5,0],"maya":[2.9,-3.8,0]}}},
  "floor_facesit": {"who":"her","cm":{"normal":{"sophie":[0.6,-0.6,-12.2],"kiki":[0.6,-0.5,-12.3],"elena":[0.6,-0.3,-12.7],"maya":[0.6,-0.4,-11.8]},"skinny":{"sophie":[0.5,-0.8,-11.9],"kiki":[0.5,-0.8,-12.1],"elena":[0.5,-0.5,-12.4],"maya":[0.5,-0.7,-11.5]},"built":{"sophie":[0.6,-0.6,-11.7],"kiki":[0.6,-0.5,-11.8],"elena":[0.6,-0.3,-12.2],"maya":[0.6,-0.4,-11.3]},"fit":{"sophie":[0.6,-0.2,-12.1],"kiki":[0.6,-0.1,-12.2],"elena":[0.6,0.1,-12.6],"maya":[0.6,0,-11.7]}}},
  "floor_facesit:kitchen": {"who":"her","cm":{"normal":{"sophie":[0.5,-0.6,-12.2],"kiki":[0.5,-0.5,-12.3],"elena":[0.5,-0.3,-12.7],"maya":[0.5,-0.4,-11.8]},"skinny":{"sophie":[0.5,-0.8,-11.9],"kiki":[0.5,-0.8,-12.1],"elena":[0.5,-0.5,-12.4],"maya":[0.5,-0.7,-11.5]},"built":{"sophie":[0.5,-0.6,-11.7],"kiki":[0.5,-0.5,-11.8],"elena":[0.5,-0.3,-12.2],"maya":[0.5,-0.4,-11.3]},"fit":{"sophie":[0.5,-0.2,-12.1],"kiki":[0.5,-0.1,-12.2],"elena":[0.5,0.1,-12.6],"maya":[0.5,0,-11.7]}}},
  "hip_sniff": {"who":"him","cm":{"normal":{"sophie":[-0.2,0,12.4,-4.6],"kiki":[-0.2,0,8.5],"elena":[-0.2,0,4.8,3.9],"maya":[-0.2,0,10.2,-2.6]},"skinny":{"sophie":[-0.2,0,17.9,-11],"kiki":[-0.2,0,13.1,-5.6],"elena":[-0.2,0,8.6,-0.8],"maya":[-0.2,0,15.5,-8.5]},"built":{"sophie":[-0.2,0,6.9,3.3],"kiki":[-0.2,0,4.6,6.8],"elena":[-0.2,0,1.6,10.2],"maya":[-0.2,0,5.6,4.9]},"fit":{"sophie":[-0.2,0,7.4,1.4],"kiki":[-0.3,0,4.6,5],"elena":[-0.2,0,1.7,8.7],"maya":[-0.2,0,5.7,3.1]}}},
  "real_sit": {"who":"her","cm":{"normal":{"sophie":[-2.4,-0.8,-6],"kiki":[-2.4,-0.8,-6],"elena":[-2.4,-0.1,-6],"maya":[-2.4,-1,-6]},"skinny":{"sophie":[-2.5,-1.1,-6],"kiki":[-2.5,-1.1,-6],"elena":[-2.6,-0.4,-6],"maya":[-2.5,-1.3,-6]},"built":{"sophie":[-3.1,-0.9,-6],"kiki":[-3.1,-0.9,-6],"elena":[-3.1,-0.3,-6],"maya":[-3.1,-1.2,-6]},"fit":{"sophie":[-2.7,-0.8,-6],"kiki":[-2.7,-0.8,-6],"elena":[-2.7,-0.1,-6],"maya":[-2.7,-1,-6]}}},
  "seat_box": {"who":"her","cm":{"normal":{"sophie":[0.6,-6.6,-1.4],"kiki":[0.6,-6.6,-1.5],"elena":[0.6,-6.4,-1.9],"maya":[0.6,-6.5,-1.1]},"skinny":{"sophie":[0.6,-6.7,-0.2],"kiki":[0.6,-6.7,-0.3],"elena":[0.6,-6.5,-0.7],"maya":[0.6,-6.6,0.1]},"built":{"sophie":[0.6,-6.1,-3.6],"kiki":[0.6,-6,-3.7],"elena":[0.6,-5.8,-4.1],"maya":[0.6,-5.9,-3.3]},"fit":{"sophie":[0.6,-6.1,-3.1],"kiki":[0.6,-6,-3.2],"elena":[0.6,-5.8,-3.6],"maya":[0.6,-5.9,-2.8]}}},
  "sniff:couch_up": {"who":"him","cm":{"normal":{"sophie":[-1.7,0,13.3,-8.6]},"skinny":{"sophie":[-1.7,0,18.6,-14]},"built":{"sophie":[-1.7,0,8.1,-1.5]},"fit":{"sophie":[-1.7,0,8.8,-3.2]}}},
  "sniff:fridge": {"who":"him","cm":{"normal":{"sophie":[-1.7,0,13.3,-8.3]},"skinny":{"sophie":[-1.7,0,18.4,-14]},"built":{"sophie":[-1.7,0,8.1,-1.2]},"fit":{"sophie":[-1.7,0,8.8,-2.9]}}},
  "sniff:spot:bed foot": {"who":"him","cm":{"normal":{"kiki":[0.8,0,3.9,4.5],"elena":[0.3,0,1.7,7.5],"maya":[-1.7,0,7.4,-0.8]}}},
  "sniff:spot:bed:left": {"who":"him","cm":{"normal":{"kiki":[0.8,0,2.8,5.9],"elena":[0.3,0,0.8,8.8],"maya":[-1.7,0,5.9,0.7]}}},
  "sniff:spot:bedroom floor": {"who":"him","cm":{"normal":{"kiki":[0.7,0,2.8,6.2],"elena":[0.3,0,0.6,9.1],"maya":[-1.8,0,5.9,1]}}},
  "sniff:spot:bedroom mirror": {"who":"him","cm":{"normal":{"kiki":[0.8,0,2.8,5.9],"elena":[0.3,0,0.6,8.8],"maya":[-1.8,0,6,0.7]}}},
  "sniff:spot:couch:seat_left": {"who":"him","cm":{"normal":{"kiki":[0.8,0,2.9,5.9],"elena":[0.3,0,0.8,8.9],"maya":[-1.8,0,6,0.7]}}},
  "sniff:spot:couch:seat_middle": {"who":"him","cm":{"normal":{"kiki":[0.7,0,3.8,4.9],"elena":[0.3,0,1.6,7.8],"maya":[-1.8,0,7.3]}}},
  "sniff:spot:couch:seat_right": {"who":"him","cm":{"normal":{"kiki":[0.8,0,2.9,5.9],"elena":[0.3,0,0.7,8.9],"maya":[-1.8,0,6,0.7]}}},
  "sniff:spot:counter": {"who":"him","cm":{"normal":{"kiki":[0.8,0,2.5,5.9],"elena":[0.3,0,0.3,8.9],"maya":[-1.7,0,5.7,0.7]}}},
  "sniff:spot:desk chair": {"who":"him","cm":{"normal":{"kiki":[1,0,2.9,5.9],"elena":[0.5,0,0.9,8.8],"maya":[-1.6,0,6.1,0.7]}}},
  "sniff:spot:gameroom rug": {"who":"him","cm":{"normal":{"kiki":[-3.6,0,-2,5.5],"elena":[-3.2,0,-3.8,7.9],"maya":[-8.2,0,0.3]}}},
  "sniff:spot:gaming chair": {"who":"him","cm":{"normal":{"kiki":[-3.5,0,-2.8,5.9],"elena":[-2.9,0,-4.9,8.9],"maya":[-8,0,-0.3,0.7]}}},
  "sniff:spot:living corner": {"who":"him","cm":{"normal":{"kiki":[0.8,0,2.9,6.2],"elena":[0.4,0,0.6,9.2],"maya":[-1.7,0,5.9,1]}}},
  "sniff:spot:living window": {"who":"him","cm":{"normal":{"kiki":[0.8,0,2.9,5.9],"elena":[0.3,0,0.7,8.9],"maya":[-1.8,0,6,0.7]}}},
  "sniff:spot:sink": {"who":"him","cm":{"normal":{"kiki":[8.5,0,-4.9,5.9],"elena":[6.3,0,-5.8,8.9],"maya":[9.3,0,-2.6,0.7]}}},
  "sniff:spot:stove": {"who":"him","cm":{"normal":{"kiki":[0.8,0,2.9,5.9],"elena":[0.3,0,0.7,8.9],"maya":[-1.8,0,6,0.7]}}},
  "sniff:spot:table:Dining chair (south end)": {"who":"him","cm":{"normal":{"kiki":[0.8,0,2.9,5.9],"elena":[0.3,0,0.9,8.8],"maya":[-1.8,0,6,0.7]}}},
  "sniff:spot:table:Dining chair (west 1)": {"who":"him","cm":{"normal":{"kiki":[5.1,0,-2.2,6.2],"elena":[3.6,0,-4,9.2],"maya":[4.6,0,0.6,1]}}},
  "sniff:spot:table:Dining chair (west 2)": {"who":"him","cm":{"normal":{"kiki":[-3.5,0,-2.7,6.2],"elena":[-2.8,0,-4.7,9.1],"maya":[-8,0,-0.2,1]}}},
  "sniff:spot:vanity": {"who":"him","cm":{"normal":{"kiki":[0.8,0,2.9,5.9],"elena":[0.3,0,0.9,8.8],"maya":[-1.7,0,6,0.7]}}},
  "sniff:spot:west window": {"who":"him","cm":{"normal":{"kiki":[0.8,0,2.9,5.9],"elena":[0.3,0,0.7,8.9],"maya":[-1.7,0,6,0.7]}}},
  "sniff:stove": {"who":"him","cm":{"normal":{"sophie":[-1.7,0,13.4,-8.4]},"skinny":{"sophie":[-1.7,0,18.8,-14]},"built":{"sophie":[-1.7,0,8.1,-1.3]},"fit":{"sophie":[-1.7,0,8.7,-3]}}}
};
