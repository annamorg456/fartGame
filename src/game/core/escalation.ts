// Escalation inside a session (docs/GAME_PLAN.md §5; GAME_LANES LA 4): at set moments a girl asks and he answers.
// "Should we use the fart box or keep face-sitting?", "Can my friend try?", "Bed or floor?", "Want a break?", "Take
// turns?". Each question carries its choices' SessionChanges (LB applies them live). Pacing: never before the third
// fart, at least three farts between questions, at most three per session, each question once. Pure.
import type { EscalationChoice, EscalationQuestion, FartGirlId, PositionId, SessionChange, SessionHooks, SessionView } from './contracts.ts';
import { rand, type Rand } from './random.ts';
import { GIRLS } from '../data/girls.ts';

/** What a position can turn into (§5's "Can turn into" column, plus the box from the face-sits). */
export const TURNS_INTO: Readonly<Partial<Record<PositionId, readonly PositionId[]>>> = {
  hip_sniff: ['floor_facesit', 'all_fours'],
  floor_facesit: ['fart_box', 'real_sit'],
  real_sit: ['fart_box'],
  bed_facesit: ['dutch_oven', 'fart_box'],
  behind_chair: ['floor_facesit'],
  couch_sit: ['dutch_oven', 'real_sit'],
  seat_box: ['fart_box'],
  all_fours: ['floor_facesit'],
  dutch_oven: ['bed_facesit'],
  passing: ['hip_sniff'],
};

/** How she offers each switch (from the face-sits, "the fart box or keep face-sitting?"). */
const SWITCH_TEXT: Readonly<Partial<Record<PositionId, { ask: string; go: string; keep: string }>>> = {
  fart_box: { ask: 'Should we use the fart box or keep face-sitting?', go: 'The fart box.', keep: 'Keep face-sitting.' },
  real_sit: { ask: 'I\'m tired of squatting. Full weight?', go: 'Full weight.', keep: 'Keep it like this.' },
  floor_facesit: { ask: 'This is too polite. Floor. Face up. Want me to sit?', go: 'Sit on me.', keep: 'Stay like this.' },
  all_fours: { ask: 'Want me on all fours instead? Your face right behind me.', go: 'All fours.', keep: 'Stay like this.' },
  dutch_oven: { ask: 'Blanket over your head? It keeps it all in.', go: 'Blanket on.', keep: 'No blanket.' },
  bed_facesit: { ask: 'Out from under the blanket. I want to sit on you properly.', go: 'Sit on me.', keep: 'Stay under.' },
  hip_sniff: { ask: 'Come here and sniff my hip properly.', go: 'Get closer.', keep: 'Stay here.' },
};

const choice = (id: string, label: string, change: SessionChange | null, mood?: number): EscalationChoice => ({ id, label, change, ...(mood ? { mood } : {}) });

/** Bedtime's own question (the user, 2026-11-30: "options further in the session for facesit or blanket over"). */
const BED_OPTIONS: Readonly<Partial<Record<PositionId, { id: string; ask: string; choices: EscalationChoice[] }>>> = {
  bed_pillow: {
    id: 'bed_pillow_options', ask: 'Comfy down there? We could put the blanket over you. Or I sit on you properly.',
    choices: [
      choice('blanket', 'Blanket over.', { kind: 'position', to: 'dutch_flat' }), choice('sit', 'Sit on my face.', { kind: 'position', to: 'bed_facesit' }),
      choice('stay', 'Stay like this.', null, 3),
    ],
  },
  dutch_flat: {
    id: 'dutch_flat_options', ask: 'Getting warm under there? I could take the blanket off. Or sit on you properly.',
    choices: [
      choice('off', 'Blanket off.', { kind: 'position', to: 'bed_pillow' }), choice('sit', 'Sit on my face.', { kind: 'position', to: 'bed_facesit' }),
      choice('stay', 'Leave me under here.', null, 4),
    ],
  },
};

export interface EscalationCtx {
  /** Fart girls who could join now (at home, awake, with gas), not already in the session. */
  available: readonly FartGirlId[];
  /** Positions the story has opened ('pos:<id>' flags, or every one in free play). */
  unlocked: (p: PositionId) => boolean;
}

/** Never before this many farts, and this many between two questions. */
export const FIRST_AT = 3;
export const GAP = 3;
export const MAX_QUESTIONS = 3;

/** Every question that fits the session now (before pacing). */
export function questionsFor(v: SessionView, ctx: EscalationCtx): EscalationQuestion[] {
  const lead = v.girls[0]?.id;
  if (!lead || v.mode !== 'faint') return [];
  const out: EscalationQuestion[] = [];
  const asked = new Set(v.asked);
  // Bedtime, both lying flat: face-sit, the blanket over or off (always offered: nothing to unlock).
  const bed = BED_OPTIONS[v.position];
  if (bed && !asked.has(bed.id)) out.push({ id: bed.id, speaker: lead, text: bed.ask, choices: bed.choices });
  // Switch position.
  const targets = (TURNS_INTO[v.position] ?? []).filter((p) => ctx.unlocked(p));
  const to = targets[0];
  if (to && SWITCH_TEXT[to] && !asked.has(`switch_${to}`) && v.meter < 80) {
    const t = SWITCH_TEXT[to]!;
    out.push({ id: `switch_${to}`, speaker: lead, text: t.ask, choices: [choice('go', t.go, { kind: 'position', to }), choice('keep', t.keep, null, 2)] });
  }
  // A friend joins.
  const friend = ctx.available.filter((g) => !v.girls.some((x) => x.id === g))[0];
  if (friend && v.girls.length < 3 && !asked.has('friend')) {
    out.push({
      id: 'friend', speaker: lead, text: `Can ${GIRLS[friend].name} try? She's been waiting.`,
      choices: [choice('yes', `Let ${GIRLS[friend].name} in.`, { kind: 'join', girl: friend }), choice('no', 'Just you.', null, 3)],
    });
  }
  // Bed or floor.
  if ((v.position === 'floor_facesit' && ctx.unlocked('bed_facesit')) || v.position === 'bed_facesit') {
    if (!asked.has('bed_floor')) {
      const onBed = v.position === 'bed_facesit';
      out.push({
        id: 'bed_floor', speaker: lead, text: 'Bed or floor?',
        choices: [
          choice('bed', 'Bed.', onBed ? null : { kind: 'room', to: 'bedroom', position: 'bed_facesit' }),
          choice('floor', 'Floor.', onBed ? { kind: 'room', to: 'living', position: 'floor_facesit' } : null),
        ],
      });
    }
  }
  // Turns between girls.
  if (v.girls.length >= 2 && !asked.has('turns')) {
    const all = v.girls.length > 2;
    out.push({
      id: 'turns', speaker: v.girls[1]!.id, text: all ? 'Take turns? One each, nice and slow. Or all of us at once?' : 'Take turns? One each, nice and slow. Or both of us at once?',
      choices: [choice('turns', 'Take turns.', { kind: 'turns' }), choice('both', all ? 'All at once.' : 'Both at once.', { kind: 'together' }, 2)],
    });
  }
  // A break (yes: his meter drains a bit; no: a mood bonus).
  if (v.meter >= 55 && !asked.has('break')) {
    out.push({ id: 'break', speaker: lead, text: 'You look a bit green. Want a break?', choices: [choice('yes', 'A short break.', { kind: 'break', seconds: 20 }), choice('no', 'Keep going.', null, 5)] });
  }
  return out;
}

/** The question to ask now, if it is time (pacing in the doc comment); `lastAt` is the fart count of the last one. */
export function askNow(v: SessionView, ctx: EscalationCtx, lastAt: number | null, r: Rand, chance = 0.6): EscalationQuestion | null {
  if (v.farts < FIRST_AT || v.asked.length >= MAX_QUESTIONS) return null;
  if (lastAt !== null && v.farts - lastAt < GAP) return null;
  const qs = questionsFor(v, ctx);
  // Bedtime's own question comes first, and always.
  const bed = qs.find((q) => q.id === BED_OPTIONS[v.position]?.id);
  if (bed) return bed;
  // With more girls: how they share him comes first, and always.
  const share = qs.find((q) => q.id === 'turns');
  if (share) return share;
  if (!qs.length || r() > chance) return null;
  // A break comes first when he is close to the edge; otherwise a random one.
  const brk = qs.find((q) => q.id === 'break');
  if (brk && v.meter >= 75) return brk;
  return qs[Math.floor(r() * qs.length)]!;
}

/** SessionHooks.ask for a session (keeps the pacing between calls). */
export function escalationHooks(ctx: EscalationCtx, seed: number, chance = 0.6): Pick<SessionHooks, 'ask'> {
  const r = rand(seed ^ 0x2545f491);
  let lastAt: number | null = null;
  let lastFarts = -1;
  return {
    ask(view) {
      // Asked once per fart count at most (the session calls between farts).
      if (view.farts === lastFarts) return null;
      lastFarts = view.farts;
      const q = askNow(view, ctx, lastAt, r, chance);
      if (q) lastAt = view.farts;
      return q;
    },
  };
}
