// The key list (GAME_LANES LA 8).
import { KEYS } from '../../core/settings.ts';

export function KeyList() {
  return (
    <table className="la-keys" data-testid="keys">
      <tbody>
        {KEYS.map(([k, what]) => (
          <tr key={k}><td><span className="hud-key">{k}</span></td><td>{what}</td></tr>
        ))}
      </tbody>
    </table>
  );
}
