// Volume-preserving joints (FLESH2, SPEC §39.4): dual-quaternion skinning (DQS) blended per vertex with linear blend
// skinning (LBS). LBS averages bone matrices, so a twisted forearm collapses into a "candy wrapper" and a bent joint
// thins; DQS blends rigid transforms, so it twists and bends without losing volume (it bulges slightly at sharp bends,
// which is why the blend weight is high only where twisting happens: shoulders, forearms, hips and thighs).
// The bone matrices are similarity transforms (rotation, the character's uniform scale, translation): the scale is
// split off per bone, the rigid parts are blended as dual quaternions and the blended scale is applied after.
// The CPU math here is the reference (tests); the GLSL below runs the same steps in every skinned material.
// Pure: no three.js.

export type Vec3 = [number, number, number];
/** x, y, z, w. */
export type Quat = [number, number, number, number];

export interface DualQuat {
  real: Quat;
  dual: Quat;
}

/** Rotation quaternion of a rotation matrix given column-major (three.js Matrix4/Matrix3 `elements` layout). */
export function quatFromMatrix(e: ArrayLike<number>, stride: 3 | 4 = 4): Quat {
  // m(r, c) = element at column c, row r.
  const m = (r: number, c: number): number => e[c * stride + r]!;
  const m00 = m(0, 0);
  const m11 = m(1, 1);
  const m22 = m(2, 2);
  const tr = m00 + m11 + m22;
  let q: Quat;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    q = [(m(2, 1) - m(1, 2)) / s, (m(0, 2) - m(2, 0)) / s, (m(1, 0) - m(0, 1)) / s, 0.25 * s];
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    q = [0.25 * s, (m(0, 1) + m(1, 0)) / s, (m(0, 2) + m(2, 0)) / s, (m(2, 1) - m(1, 2)) / s];
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    q = [(m(0, 1) + m(1, 0)) / s, 0.25 * s, (m(1, 2) + m(2, 1)) / s, (m(0, 2) - m(2, 0)) / s];
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
    q = [(m(0, 2) + m(2, 0)) / s, (m(1, 2) + m(2, 1)) / s, 0.25 * s, (m(1, 0) - m(0, 1)) / s];
  }
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}

export function quatMul(a: Quat, b: Quat): Quat {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

/** Dual quaternion and uniform scale of a similarity matrix (column-major 4×4). */
export function dqFromMatrix(e: ArrayLike<number>): { dq: DualQuat; scale: number } {
  const scale = Math.hypot(e[0]!, e[1]!, e[2]!) || 1;
  const r = Array.from({ length: 16 }, (_, i) => (i < 12 && i % 4 < 3 ? e[i]! / scale : e[i]!));
  const real = quatFromMatrix(r, 4);
  const t: Quat = [e[12]! / scale, e[13]! / scale, e[14]! / scale, 0];
  const d = quatMul(t, real);
  return { dq: { real, dual: [d[0] * 0.5, d[1] * 0.5, d[2] * 0.5, d[3] * 0.5] }, scale };
}

/** Weighted blend (shortest path relative to the first influence), normalized by the real part. */
export function blendDq(dqs: readonly DualQuat[], weights: readonly number[]): DualQuat {
  const real: Quat = [0, 0, 0, 0];
  const dual: Quat = [0, 0, 0, 0];
  const first = dqs[0]?.real ?? [0, 0, 0, 1];
  dqs.forEach((q, i) => {
    let w = weights[i] ?? 0;
    if (q.real[0] * first[0] + q.real[1] * first[1] + q.real[2] * first[2] + q.real[3] * first[3] < 0) w = -w;
    for (let c = 0; c < 4; c++) {
      real[c]! += q.real[c]! * w;
      dual[c]! += q.dual[c]! * w;
    }
  });
  const l = Math.hypot(real[0], real[1], real[2], real[3]) || 1;
  return { real: real.map((v) => v / l) as Quat, dual: dual.map((v) => v / l) as Quat };
}

const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Rotates a vector by the real part. */
export function dqRotate(dq: DualQuat, v: Vec3): Vec3 {
  const r: Vec3 = [dq.real[0], dq.real[1], dq.real[2]];
  const w = dq.real[3];
  const c = cross(r, v);
  const c2 = cross(r, [c[0] + w * v[0], c[1] + w * v[1], c[2] + w * v[2]]);
  return [v[0] + 2 * c2[0], v[1] + 2 * c2[1], v[2] + 2 * c2[2]];
}

/** Applies a unit dual quaternion to a point. */
export function dqTransform(dq: DualQuat, p: Vec3): Vec3 {
  const rot = dqRotate(dq, p);
  const r: Vec3 = [dq.real[0], dq.real[1], dq.real[2]];
  const d: Vec3 = [dq.dual[0], dq.dual[1], dq.dual[2]];
  const c = cross(r, d);
  const t: Vec3 = [
    2 * (dq.real[3] * d[0] - dq.dual[3] * r[0] + c[0]),
    2 * (dq.real[3] * d[1] - dq.dual[3] * r[1] + c[1]),
    2 * (dq.real[3] * d[2] - dq.dual[3] * r[2] + c[2]),
  ];
  return [rot[0] + t[0], rot[1] + t[1], rot[2] + t[2]];
}

const apply = (e: ArrayLike<number>, p: Vec3): Vec3 => [
  e[0]! * p[0] + e[4]! * p[1] + e[8]! * p[2] + e[12]!,
  e[1]! * p[0] + e[5]! * p[1] + e[9]! * p[2] + e[13]!,
  e[2]! * p[0] + e[6]! * p[1] + e[10]! * p[2] + e[14]!,
];

/** Linear blend skinning of a point (column-major bone matrices). */
export function lbsPoint(matrices: readonly ArrayLike<number>[], weights: readonly number[], p: Vec3): Vec3 {
  const out: Vec3 = [0, 0, 0];
  matrices.forEach((m, i) => {
    const q = apply(m, p);
    const w = weights[i] ?? 0;
    out[0] += q[0] * w;
    out[1] += q[1] * w;
    out[2] += q[2] * w;
  });
  return out;
}

/** Dual-quaternion skinning of a point (blended scale applied after the rigid part). */
export function dqsPoint(matrices: readonly ArrayLike<number>[], weights: readonly number[], p: Vec3): Vec3 {
  const parts = matrices.map((m) => dqFromMatrix(m));
  const dq = blendDq(parts.map((x) => x.dq), weights);
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  const scale = parts.reduce((a, x, i) => a + x.scale * (weights[i] ?? 0), 0) / total;
  const q = dqTransform(dq, p);
  return [q[0] * scale, q[1] * scale, q[2] * scale];
}

/** The per-vertex blend the shader uses: LBS where `dqsWeight` is 0, DQS where it is 1. */
export function skinPoint(matrices: readonly ArrayLike<number>[], weights: readonly number[], p: Vec3, dqsWeight: number): Vec3 {
  const a = lbsPoint(matrices, weights, p);
  if (dqsWeight <= 0) return a;
  const b = dqsPoint(matrices, weights, p);
  return [a[0] + (b[0] - a[0]) * dqsWeight, a[1] + (b[1] - a[1]) * dqsWeight, a[2] + (b[2] - a[2]) * dqsWeight];
}

/** DQS weight of each bone (substring of the bone name, first match wins): high where limbs twist. */
const BONE_DQS: ReadonlyArray<[RegExp, number]> = [
  [/^(upperarm|lowerarm|thigh)_/, 1],
  [/^hand_/, 0.85],
  [/^clavicle_/, 0.7],
  [/^calf_/, 0.5],
  [/^pelvis$/, 0.45],
  [/^neck/, 0.35],
  [/^spine_03$/, 0.35],
  [/^spine/, 0.2],
  [/^foot_/, 0.3],
];

export function boneDqsWeight(name: string): number {
  for (const [re, w] of BONE_DQS) if (re.test(name)) return w;
  return 0;
}

/**
 * Per-vertex DQS weight from the bone weights (4 per vertex): the weighted mean of the bones' DQS weights, so the
 * blend changes smoothly across the skin.
 */
export function computeDqsWeights(skinIndex: ArrayLike<number>, skinWeight: ArrayLike<number>, boneNames: readonly string[]): Float32Array {
  const perBone = boneNames.map(boneDqsWeight);
  const n = skinIndex.length / 4;
  const out = new Float32Array(n);
  for (let v = 0; v < n; v++) {
    let sum = 0;
    let total = 0;
    for (let k = 0; k < 4; k++) {
      const w = skinWeight[v * 4 + k]!;
      if (w <= 0) continue;
      sum += w * (perBone[skinIndex[v * 4 + k]!] ?? 0);
      total += w;
    }
    out[v] = total > 0 ? Math.min(1, sum / total) : 0;
  }
  return out;
}

/** GLSL: matrix → dual quaternion, blend and transform (declarations; needs nothing but GLSL ES 3.0). */
export const DQS_PARS = /* glsl */ `
vec4 ssQuatOf( mat3 m ) {
	float tr = m[ 0 ][ 0 ] + m[ 1 ][ 1 ] + m[ 2 ][ 2 ];
	vec4 q;
	if ( tr > 0.0 ) {
		float s = sqrt( tr + 1.0 ) * 2.0;
		q = vec4( m[ 1 ][ 2 ] - m[ 2 ][ 1 ], m[ 2 ][ 0 ] - m[ 0 ][ 2 ], m[ 0 ][ 1 ] - m[ 1 ][ 0 ], 0.25 * s * s ) / s;
	} else if ( m[ 0 ][ 0 ] > m[ 1 ][ 1 ] && m[ 0 ][ 0 ] > m[ 2 ][ 2 ] ) {
		float s = sqrt( 1.0 + m[ 0 ][ 0 ] - m[ 1 ][ 1 ] - m[ 2 ][ 2 ] ) * 2.0;
		q = vec4( 0.25 * s * s, m[ 1 ][ 0 ] + m[ 0 ][ 1 ], m[ 2 ][ 0 ] + m[ 0 ][ 2 ], m[ 1 ][ 2 ] - m[ 2 ][ 1 ] ) / s;
	} else if ( m[ 1 ][ 1 ] > m[ 2 ][ 2 ] ) {
		float s = sqrt( 1.0 + m[ 1 ][ 1 ] - m[ 0 ][ 0 ] - m[ 2 ][ 2 ] ) * 2.0;
		q = vec4( m[ 1 ][ 0 ] + m[ 0 ][ 1 ], 0.25 * s * s, m[ 2 ][ 1 ] + m[ 1 ][ 2 ], m[ 2 ][ 0 ] - m[ 0 ][ 2 ] ) / s;
	} else {
		float s = sqrt( 1.0 + m[ 2 ][ 2 ] - m[ 0 ][ 0 ] - m[ 1 ][ 1 ] ) * 2.0;
		q = vec4( m[ 2 ][ 0 ] + m[ 0 ][ 2 ], m[ 2 ][ 1 ] + m[ 1 ][ 2 ], 0.25 * s * s, m[ 0 ][ 1 ] - m[ 1 ][ 0 ] ) / s;
	}
	return normalize( q );
}
vec4 ssQuatMul( vec4 a, vec4 b ) {
	return vec4( a.w * b.xyz + b.w * a.xyz + cross( a.xyz, b.xyz ), a.w * b.w - dot( a.xyz, b.xyz ) );
}
void ssDqAdd( mat4 m, float w, vec4 ref, inout vec4 r, inout vec4 d, inout float s ) {
	if ( w <= 0.0 ) return;
	float sc = max( length( m[ 0 ].xyz ), 1e-8 );
	vec4 q = ssQuatOf( mat3( m ) / sc );
	vec4 dq = 0.5 * ssQuatMul( vec4( m[ 3 ].xyz / sc, 0.0 ), q );
	if ( dot( q, ref ) < 0.0 ) { q = - q; dq = - dq; }
	r += q * w;
	d += dq * w;
	s += sc * w;
}
void ssDqBlend( mat4 a, mat4 b, mat4 c, mat4 e, vec4 w, out vec4 r, out vec4 d, out float s ) {
	r = vec4( 0.0 );
	d = vec4( 0.0 );
	s = 0.0;
	float sa = max( length( a[ 0 ].xyz ), 1e-8 );
	vec4 ref = ssQuatOf( mat3( a ) / sa );
	ssDqAdd( a, w.x, ref, r, d, s );
	ssDqAdd( b, w.y, ref, r, d, s );
	ssDqAdd( c, w.z, ref, r, d, s );
	ssDqAdd( e, w.w, ref, r, d, s );
	float total = max( w.x + w.y + w.z + w.w, 1e-6 );
	float l = max( length( r ), 1e-8 );
	r /= l;
	d /= l;
	s /= total;
}
vec3 ssDqRotate( vec4 r, vec3 v ) {
	return v + 2.0 * cross( r.xyz, cross( r.xyz, v ) + r.w * v );
}
vec3 ssDqTransform( vec4 r, vec4 d, vec3 p ) {
	return ssDqRotate( r, p ) + 2.0 * ( r.w * d.xyz - d.w * r.xyz + cross( r.xyz, d.xyz ) );
}
`;
