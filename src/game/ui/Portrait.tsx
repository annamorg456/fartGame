// Dialog portraits (docs/GAME_PLAN.md §4.1, §12.2): a small self-made SVG bust for each cast member (light skin, brown
// eyes; the girls with long hair, loose, braided or in a ponytail; the guys and him with short hair) and an expression:
// a smirk, a soft smile or surprise. No laughing. Drawn in-house (no copied art); the 3D-rendered portraits the plan
// mentions can replace it later. The hair (style and colour) and the skin follow the 3D looks (data/girlLooks.ts,
// data/guyLooks.ts), so the portrait in the dialog box is the girl on screen.
import type { CastId } from '../core/contracts.ts';
import { GIRLS, type HairStyle } from '../data/girls.ts';
import { GIRL_LOOKS } from '../data/girlLooks.ts';
import { GUY_LOOKS } from '../data/guyLooks.ts';
import { GUYS } from '../data/guys.ts';
import { useGame } from '../world/store.ts';

export type Expression = 'smirk' | 'soft' | 'surprise';

const SKIN = '#eecdb3';
const SKIN_SHADE = '#dcb294';
const EYE = '#4a2c1a';

interface Look {
  hair: string;
  style: HairStyle | 'short';
  color: string;
  female: boolean;
  skin: string;
}

const STYLE: Readonly<Record<string, HairStyle>> = { 'hair.long': 'loose', 'hair.braid': 'braid', 'hair.ponytail': 'ponytail' };

function lookOf(id: CastId, hisHair: string): Look {
  if (id === 'him') return { hair: hisHair, style: 'short', color: '#5a7fa8', female: false, skin: SKIN };
  if (id in GIRLS) {
    const g = GIRLS[id as keyof typeof GIRLS];
    const look = GIRL_LOOKS[id as keyof typeof GIRL_LOOKS];
    return { hair: look.hairColor, style: STYLE[look.hair] ?? g.hairStyle, color: g.color, female: true, skin: look.skin };
  }
  const g = GUYS[id as keyof typeof GUYS];
  const look = GUY_LOOKS[id as keyof typeof GUY_LOOKS];
  return { hair: look?.hairColor ?? g?.hair ?? '#3b2a1e', style: 'short', color: g?.color ?? '#888', female: false, skin: look?.skin ?? SKIN };
}

function Mouth({ e }: { e: Expression }) {
  if (e === 'surprise') return <ellipse cx="48" cy="66" rx="3.2" ry="4" fill="#7a3a3a" />;
  if (e === 'soft') return <path d="M41 64 Q48 69 55 64" stroke="#8a4040" strokeWidth="2.2" fill="none" strokeLinecap="round" />;
  // The smirk: one corner up, closed mouth.
  return <path d="M41 65.5 Q47 67.5 53 64.5 Q55 63.2 56.5 61.5" stroke="#8a4040" strokeWidth="2.2" fill="none" strokeLinecap="round" />;
}

export function Portrait({ id, expression = 'smirk', size = 96 }: { id: CastId; expression?: Expression; size?: number }) {
  const hisHair = useGame((s) => s.save?.him.hairColor ?? '#3b2a1e');
  const l = lookOf(id, hisHair);
  const brow = expression === 'surprise' ? 31 : 33;
  return (
    <svg className="portrait" width={size} height={size} viewBox="0 0 96 96" role="img" aria-label={`${id} portrait`}>
      <rect width="96" height="96" fill={l.color} opacity="0.35" />
      {/* Hair behind the head (long for the girls). */}
      {l.female && l.style === 'loose' && <path d="M22 44 Q20 18 48 14 Q76 18 74 44 L78 92 L18 92 Z" fill={l.hair} />}
      {l.female && l.style === 'braid' && (
        <g fill={l.hair}>
          <path d="M24 46 Q22 18 48 14 Q74 18 72 46 L70 62 L26 62 Z" />
          {[66, 74, 82, 90].map((y) => <ellipse key={y} cx="66" cy={y} rx="6" ry="5" />)}
        </g>
      )}
      {l.female && l.style === 'ponytail' && (
        <g fill={l.hair}>
          <path d="M24 46 Q22 18 48 14 Q74 18 72 46 L70 56 L26 56 Z" />
          <path d="M70 26 Q90 40 82 90 L72 90 Q80 50 66 32 Z" />
        </g>
      )}
      {/* Neck and shoulders. */}
      <rect x="41" y="70" width="14" height="14" fill={SKIN_SHADE} />
      <path d="M14 96 Q18 80 48 80 Q78 80 82 96 Z" fill={l.color} />
      <path d="M14 96 Q18 80 48 80 Q78 80 82 96 Z" fill="#000" opacity="0.18" />
      {/* Face. */}
      <ellipse cx="48" cy="48" rx={l.female ? 19 : 20} ry="24" fill={l.skin} />
      <ellipse cx="29" cy="50" rx="3" ry="5" fill={SKIN_SHADE} />
      <ellipse cx="67" cy="50" rx="3" ry="5" fill={SKIN_SHADE} />
      {/* Fringe or short hair on top. */}
      {l.female ? (
        <path d="M28 40 Q30 20 48 20 Q66 20 68 40 Q60 30 50 30 Q40 30 28 40 Z" fill={l.hair} />
      ) : (
        <path d="M27 42 Q26 20 48 18 Q70 20 69 42 Q66 30 56 28 Q44 26 34 30 Q29 34 27 42 Z" fill={l.hair} />
      )}
      {/* Brows, eyes (brown), the nose, the mouth. */}
      <path d={`M36 ${brow} L44 ${brow - 1}`} stroke={l.hair} strokeWidth="2.4" strokeLinecap="round" />
      <path d={`M52 ${brow - 1} L60 ${brow + (expression === 'smirk' ? -1.5 : 0)}`} stroke={l.hair} strokeWidth="2.4" strokeLinecap="round" />
      <ellipse cx="40" cy="44" rx="3" ry={expression === 'surprise' ? 3.6 : 3} fill="#fff" />
      <ellipse cx="56" cy="44" rx="3" ry={expression === 'surprise' ? 3.6 : 3} fill="#fff" />
      <circle cx="40.5" cy="44.3" r="2" fill={EYE} />
      <circle cx="56.5" cy="44.3" r="2" fill={EYE} />
      {expression === 'smirk' && <path d="M52 41 L60 40.5" stroke={SKIN_SHADE} strokeWidth="1.6" />}
      <path d="M48 48 L46.5 56 L49.5 56.5" stroke={SKIN_SHADE} strokeWidth="1.6" fill="none" strokeLinecap="round" />
      <Mouth e={expression} />
      {l.female && <><circle cx="35" cy="57" r="3.2" fill="#f2a0a0" opacity="0.35" /><circle cx="61" cy="57" r="3.2" fill="#f2a0a0" opacity="0.35" /></>}
    </svg>
  );
}

/** The expression a line reads as (a question mark or "oh": surprise; a soft line: soft; otherwise the smirk). */
export function expressionFor(text: string, id: CastId): Expression {
  if (/\b(oh|what|wait|wow)\b|!\?|\?!/i.test(text) && id !== 'him') return 'surprise';
  if (id === 'maya' || /thank|sorry|nice|sweet/i.test(text)) return 'soft';
  return 'smirk';
}
