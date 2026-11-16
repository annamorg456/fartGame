// XPBD cloth (SPEC §44.1, BLQ1): a particle grid with stretch, shear and bending constraints (constraints.ts), gravity,
// velocity damping, soft pins toward targets (the blanket's keyed cover and side lifts move the hems; BLQ2: hands,
// tucked edges and the burrito wrap), an extra upward acceleration (BLQ2: trapped gas pressure), colliders
// with friction (colliders.ts) and self-collision (selfCollision.ts). Fixed step: `substeps` substeps per frame at
// `fps`, so the same inputs always give the same result. Positions are bed-space meters. Pure.
//
// One substep: integrate (gravity, damping) → distance constraints (one XPBD pass) → pins → self-collision →
// colliders (last, so nothing ends a substep inside a body) → velocities from the positions.
import { type BoxCollider, CAPSULE_STRIDE, CapsuleCandidates, collideBox, collideCapsule, collideFloor } from './colliders.ts';
import { buildDistances, type DistanceSet, solveDistances } from './constraints.ts';
import { SelfCollision } from './selfCollision.ts';

/** Material and contact settings of one cloth (SPEC §44.1: thickness as the collision margin, per fabric). */
export interface Fabric {
  /** Total mass (kg). */
  mass: number;
  /** XPBD compliance (m/N) of the stretch, shear and bending constraints. */
  stretch: number;
  shear: number;
  bend: number;
  /** Velocity damping (1/s). */
  damping: number;
  /** Distance kept from bodies (m): the duvet's thickness. */
  margin: number;
  /** Distance kept from the mattress, furniture and floor (m; the duvet compresses where it lies). */
  restMargin: number;
  /** Friction against bodies and against furniture. */
  bodyFriction: number;
  furnitureFriction: number;
  /** Self-collision distance (m) and friction. */
  selfDistance: number;
  selfFriction: number;
  /** Compliance of a pin at weight 1. */
  pinCompliance: number;
}

/**
 * A double duvet (about 2.5 kg, 4 cm thick). First values; BLQ3: more grip on the mattress (0.6 → 0.95: position-based
 * friction is weak, and a duvet slid off one sleeper when a neighbour tossed; the bed and couch boxes use this value).
 */
export const DUVET: Fabric = {
  mass: 2.5, stretch: 0, shear: 0.004, bend: 0.06, damping: 1.2, margin: 0.04, restMargin: 0.022,
  bodyFriction: 0.55, furnitureFriction: 0.95, selfDistance: 0.04, selfFriction: 0.3, pinCompliance: 0.05,
};

export const GRAVITY = -9.81;
/** Particles faster than this (m/s) are slowed down (stability under extreme inputs). */
const MAX_SPEED = 10;
/** Broad-phase slack (m) for colliders and self-collision pairs: how far a particle may move within one frame. */
const CAPSULE_SLACK = 0.2;
/** Capsule passes per particle and substep at most (a particle pushed out of one proxy into a neighbour). */
const COLLISION_PASSES = 4;
const SELF_SLACK = 0.05;

export interface SimConfig {
  /** Segments along (head hem → foot hem) and across (right hem → left hem). */
  na: number;
  nw: number;
  /** Rest spacing along and across (m). */
  da: number;
  dw: number;
  fabric: Fabric;
  substeps: number;
  fps: number;
}

export class ClothSim {
  readonly n: number;
  readonly x: Float64Array;
  readonly v: Float64Array;
  /** Substep-start positions. */
  readonly px: Float64Array;
  readonly w: Float64Array;
  readonly dist: DistanceSet;
  readonly self: SelfCollision;
  readonly candidates: CapsuleCandidates;
  /** Pin weight per particle (0 = free) and the targets at the frame's start and end. */
  readonly pinWeight: Float64Array;
  readonly pinFrom: Float64Array;
  readonly pinTo: Float64Array;
  /** BLQ2: extra upward acceleration per particle (m/s²; the trapped gas pressure, pressure.ts). */
  readonly lift: Float64Array;
  boxes: BoxCollider[] = [];
  floorY = 0;
  /** Capsules at the frame's start and end (CAPSULE_STRIDE floats each). */
  capA: Float64Array = new Float64Array(0);
  capB: Float64Array = new Float64Array(0);
  capCount = 0;
  private c0 = new Float64Array(0);
  private c1 = new Float64Array(0);

  constructor(readonly config: SimConfig) {
    const { na, nw, da, dw, fabric } = config;
    this.n = (na + 1) * (nw + 1);
    this.x = new Float64Array(this.n * 3);
    this.v = new Float64Array(this.n * 3);
    this.px = new Float64Array(this.n * 3);
    this.w = new Float64Array(this.n).fill(this.n / fabric.mass);
    this.dist = buildDistances(na, nw, da, dw);
    this.self = new SelfCollision(this.n, nw, fabric.selfDistance);
    this.candidates = new CapsuleCandidates(this.n);
    this.pinWeight = new Float64Array(this.n);
    this.pinFrom = new Float64Array(this.n * 3);
    this.pinTo = new Float64Array(this.n * 3);
    this.lift = new Float64Array(this.n);
  }

  /** Sets the frame's capsules (start and end poses, same slot layout). */
  setCapsules(a: Float64Array, b: Float64Array, count: number): void {
    this.capA = a;
    this.capB = b;
    this.capCount = count;
    if (this.c0.length < count * CAPSULE_STRIDE) {
      this.c0 = new Float64Array(count * CAPSULE_STRIDE);
      this.c1 = new Float64Array(count * CAPSULE_STRIDE);
    }
  }

  /** Capsules at fraction f of the frame into `out` (a slot that appears this frame starts at its end pose). */
  private capsulesAt(out: Float64Array, f: number): void {
    const a = this.capA;
    const b = this.capB;
    for (let c = 0; c < this.capCount; c++) {
      const k = c * CAPSULE_STRIDE;
      const rb = b[k + 6]!;
      if (!(rb > 0)) {
        out[k + 6] = 0;
        continue;
      }
      const from = a[k + 6]! > 0 ? f : 1;
      for (let e = 0; e < CAPSULE_STRIDE; e++) out[k + e] = a[k + e]! + (b[k + e]! - a[k + e]!) * from;
    }
  }

  /** Advances one frame (`substeps` substeps). `damping` overrides the fabric's (the settle runs damper). */
  frame(damping = this.config.fabric.damping): void {
    const { fabric, substeps, fps } = this.config;
    const h = 1 / (fps * substeps);
    const h2 = h * h;
    const alpha: [number, number, number] = [fabric.stretch / h2, fabric.shear / h2, fabric.bend / h2];
    const pinAlpha = fabric.pinCompliance / h2;
    const keep = Math.exp(-damping * h);
    const { x, v, px, w, n, lift } = this;
    this.candidates.build(x, this.capA, this.capB, this.capCount, fabric.margin, CAPSULE_SLACK);
    this.self.buildPairs(x, SELF_SLACK);
    const { offsets, list } = this.candidates;
    for (let s = 0; s < substeps; s++) {
      const f1 = (s + 1) / substeps;
      this.capsulesAt(this.c0, s / substeps);
      this.capsulesAt(this.c1, f1);
      for (let p = 0; p < n; p++) {
        const o = p * 3;
        px[o] = x[o]!;
        px[o + 1] = x[o + 1]!;
        px[o + 2] = x[o + 2]!;
        if (w[p]! <= 0) continue;
        v[o + 1] = v[o + 1]! + (GRAVITY + lift[p]!) * h;
        v[o] = v[o]! * keep;
        v[o + 1] = v[o + 1]! * keep;
        v[o + 2] = v[o + 2]! * keep;
        x[o] = x[o]! + v[o]! * h;
        x[o + 1] = x[o + 1]! + v[o + 1]! * h;
        x[o + 2] = x[o + 2]! + v[o + 2]! * h;
      }
      solveDistances(x, w, this.dist, alpha);
      this.applyPins(pinAlpha, f1);
      this.self.solve(x, px, w, fabric.selfFriction);
      for (let p = 0; p < n; p++) {
        const o = p * 3;
        collideFloor(x, px, o, this.floorY, fabric.restMargin * 0.25, fabric.furnitureFriction);
        for (const box of this.boxes) collideBox(x, px, o, box, fabric.restMargin);
        // Overlapping proxies (joints) can push a particle from one into the next: repeat until it is clear.
        for (let pass = 0; pass < COLLISION_PASSES; pass++) {
          let hit = false;
          for (let e = offsets[p]!; e < offsets[p + 1]!; e++) {
            if (collideCapsule(x, px, o, this.c0, this.c1, list[e]!, fabric.margin, pass === 0 ? fabric.bodyFriction : 0)) hit = true;
          }
          if (!hit) break;
        }
      }
      const inv = 1 / h;
      for (let o = 0; o < n * 3; o += 3) {
        let vx = (x[o]! - px[o]!) * inv;
        let vy = (x[o + 1]! - px[o + 1]!) * inv;
        let vz = (x[o + 2]! - px[o + 2]!) * inv;
        const sp = vx * vx + vy * vy + vz * vz;
        if (sp > MAX_SPEED * MAX_SPEED) {
          const k = MAX_SPEED / Math.sqrt(sp);
          vx *= k;
          vy *= k;
          vz *= k;
        }
        v[o] = vx;
        v[o + 1] = vy;
        v[o + 2] = vz;
      }
    }
  }

  private applyPins(pinAlpha: number, f: number): void {
    const { x, w, pinWeight, pinFrom, pinTo, n } = this;
    for (let p = 0; p < n; p++) {
      const k = pinWeight[p]!;
      if (k <= 0) continue;
      const wp = w[p]!;
      const corr = wp / (wp + pinAlpha / k);
      const o = p * 3;
      for (let e = 0; e < 3; e++) {
        const t = pinFrom[o + e]! + (pinTo[o + e]! - pinFrom[o + e]!) * f;
        x[o + e] = x[o + e]! + (t - x[o + e]!) * corr;
      }
    }
  }
}
