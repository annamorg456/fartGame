// Who spoke lately in a talk scene on the lean runtime (the sister does not say "Ugh, I'm out" twice). No React.
const at = new Map<string, number>();

export function noteSpoke(who: string): void {
  at.set(who, performance.now());
}

export const spokeRecently = (who: string, seconds = 8): boolean => performance.now() - (at.get(who) ?? -Infinity) < seconds * 1000;
