// How much E would mean a target from where he stands (pure maths, shared by both runtimes' interactions).

/**
 * Its distance, longer the further it is from where he faces (twice as far at 90 degrees). The fridge stands right
 * beside the stove, so distance alone picked the wrong one.
 */
export function reachScore(p: { x: number; z: number; yaw: number }, target: { x: number; z: number }): number {
  const dx = target.x - p.x;
  const dz = target.z - p.z;
  const d = Math.hypot(dx, dz);
  if (d < 1e-6) return 0;
  const cos = (Math.sin(p.yaw) * dx + Math.cos(p.yaw) * dz) / d;
  const angle = Math.acos(Math.max(-1, Math.min(1, cos)));
  return d * (1 + angle / (Math.PI / 2));
}
