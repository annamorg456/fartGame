// A toast outside free roam (W6, the lean runtime's sessions and cut scenes: "POV is off while she is bare"): the same
// line as the HUD's (hud.css), gone when its time is up. Free roam's HUD shows its own.
import { useEffect } from 'react';
import { useGame } from '../world/store.ts';

export function Toast() {
  const toast = useGame((s) => s.toast);
  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => {
      if (useGame.getState().toast === toast) useGame.setState({ toast: null });
    }, Math.max(0, toast.until * 1000 - performance.now()));
    return () => window.clearTimeout(id);
  }, [toast]);
  return toast ? <div className="hud-toast session-toast" data-testid="toast">{toast.text}</div> : null;
}
