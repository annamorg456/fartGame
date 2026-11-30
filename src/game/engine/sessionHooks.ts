// The hooks a lean session starts with (E3A): lane LA's escalation questions through the bridge (ui/logic/runtime.ts;
// nothing locked is offered), in free play the same questions with every position open; none in the tutorial, nor with
// the settings' random events off (scripted checks). What the caller gives goes over them. No React.
import type { SessionHooks, SessionRequest } from '../core/contracts.ts';
import { available } from '../core/director/director.ts';
import { escalationHooks } from '../core/escalation.ts';
import { logic } from '../ui/logic/store.ts';
import { game } from '../world/store.ts';
import { leanHost } from './host.ts';

export function sessionHooks(req: SessionRequest, given: SessionHooks, story: ((req: SessionRequest) => SessionHooks) | null): SessionHooks {
  const g = game.get();
  if (g.tutorial || !logic.get().settings.events) return given;
  if (!g.freePlay) return { ...(story?.(req) ?? {}), ...given };
  if (req.mode && req.mode !== 'faint') return given;
  return { ...escalationHooks({ available: available(leanHost.view(), req.girls), unlocked: () => true }, (g.save?.seed ?? 1) + Math.floor(g.save?.time ?? 0)), ...given };
}
