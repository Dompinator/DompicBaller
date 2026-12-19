import type {
  BallSnapshot,
  BallState,
  PhysicsConfig,
  PhysicsEvent,
  Quat4,
  Segment2D,
  TableGeometry,
  Vec2,
} from '../types';

export interface StepResult {
  events: PhysicsEvent[];
  allSettled: boolean;
}

function multiplyQuat(a: Quat4, b: Quat4): Quat4 {
  return {
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
  };
}

function normalizeQuat(q: Quat4): Quat4 {
  const len = Math.hypot(q.x, q.y, q.z, q.w) || 1;
  return { x: q.x / len, y: q.y / len, z: q.z / len, w: q.w / len };
}

function applyRollingRotation(ball: BallState, dx: number, dz: number, radius: number): void {
  const dist = Math.hypot(dx, dz);
  if (dist < 1e-7) return;
  const angle = dist / radius;
  // Rolling axis = up (0, 1, 0) × displacement (dx, 0, dz) = (dz, 0, -dx)
  const ax = dz / dist;
  const az = -dx / dist;
  const half = angle * 0.5;
  const sinHalf = Math.sin(half);
  const delta: Quat4 = {
    x: ax * sinHalf,
    y: 0,
    z: az * sinHalf,
    w: Math.cos(half),
  };
  ball.orientation = normalizeQuat(multiplyQuat(delta, ball.orientation));
}

function closestPointOnSegment(px: number, pz: number, seg: Segment2D): Vec2 {
  const abx = seg.b.x - seg.a.x;
  const abz = seg.b.z - seg.a.z;
  const lenSq = abx * abx + abz * abz;
  if (lenSq < 1e-12) {
    return { x: seg.a.x, z: seg.a.z };
  }
  let t = ((px - seg.a.x) * abx + (pz - seg.a.z) * abz) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  return { x: seg.a.x + t * abx, z: seg.a.z + t * abz };
}

export function cloneBallSnapshots(balls: BallState[]): BallSnapshot[] {
  return balls.map((b) => ({
    id: b.id,
    group: b.group,
    pos: { x: b.pos.x, z: b.pos.z },
    vel: { x: b.vel.x, z: b.vel.z },
    orientation: { ...b.orientation },
    pocketed: b.pocketed,
    pocketId: b.pocketId,
  }));
}

export function restoreBallsFromSnapshots(snapshots: BallSnapshot[]): BallState[] {
  return snapshots.map((s) => ({
    id: s.id,
    group: s.group,
    pos: { x: s.pos.x, z: s.pos.z },
    vel: { x: s.vel.x, z: s.vel.z },
    y: s.pocketed ? -0.14 : 0,
    orientation: { ...s.orientation },
    pocketed: s.pocketed,
    pocketId: s.pocketId,
    sinkProgress: s.pocketed ? 1 : 0,
    sinkTarget: null,
  }));
}

/**
 * Deterministic, fixed-timestep, sub-stepped billiards physics engine.
 * Designed so the exact same input + initial snapshot produces identical outcomes
 * for future online multiplayer verification and Chess.com-style shot replay/analysis.
 */
export class BilliardsPhysicsEngine {
  public readonly table: TableGeometry;
  public readonly config: PhysicsConfig;

  private simTime = 0;
  private eventCounter = 0;
  private quietTicks = 0;
  private isSimulating = false;
  // Deduplicate rapid micro-chatter events inside the same tick
  private lastPairEventTime = new Map<string, number>();
  private lastCushionEventTime = new Map<string, number>();

  constructor(table: TableGeometry, config: PhysicsConfig) {
    this.table = table;
    this.config = { ...config };
  }

  public get running(): boolean {
    return this.isSimulating;
  }

  public get currentTime(): number {
    return this.simTime;
  }

  /** Begin tracking a new shot simulation */
  public startShot(balls: BallState[], direction: Vec2, normalizedPower: number): number {
    const cue = balls.find((b) => b.id === 0 && !b.pocketed);
    if (!cue) return 0;

    const dirLen = Math.hypot(direction.x, direction.z) || 1;
    const nx = direction.x / dirLen;
    const nz = direction.z / dirLen;

    const p = Math.max(0.01, Math.min(1, normalizedPower));
    // Gentle non-linear power curve gives fine soft-touch control near low power
    const curved = Math.pow(p, 1.32);
    const launchSpeed =
      this.config.minShotPower + curved * (this.config.maxShotPower - this.config.minShotPower);

    cue.vel.x = nx * launchSpeed;
    cue.vel.z = nz * launchSpeed;

    this.simTime = 0;
    this.eventCounter = 0;
    this.quietTicks = 0;
    this.isSimulating = true;
    this.lastPairEventTime.clear();
    this.lastCushionEventTime.clear();

    return launchSpeed;
  }

  /** Force-stop simulation (e.g., on table reset) */
  public reset(): void {
    this.simTime = 0;
    this.eventCounter = 0;
    this.quietTicks = 0;
    this.isSimulating = false;
    this.lastPairEventTime.clear();
    this.lastCushionEventTime.clear();
  }

  /** Check whether a cue ball position is valid (inside cushions, no overlap, optional kitchen) */
  public isCuePlacementValid(
    balls: BallState[],
    pos: Vec2,
    kitchenOnly: boolean,
  ): boolean {
    const r = this.config.ballRadius;
    const margin = r + 0.004;
    if (pos.x < -this.table.halfLength + margin || pos.x > this.table.halfLength - margin) {
      return false;
    }
    if (pos.z < -this.table.halfWidth + margin || pos.z > this.table.halfWidth - margin) {
      return false;
    }
    if (kitchenOnly && pos.x > this.table.headStringX - r * 0.1) {
      return false;
    }
    // Keep away from pocket holes
    for (const p of this.table.pockets) {
      const dist = Math.hypot(pos.x - p.center.x, pos.z - p.center.z);
      if (dist < p.captureRadius + r * 0.35) {
        return false;
      }
    }
    // Check overlap against all other unpocketed balls
    const minDist = r * 2.04;
    for (const b of balls) {
      if (b.id === 0 || b.pocketed) continue;
      if (Math.hypot(pos.x - b.pos.x, pos.z - b.pos.z) < minDist) {
        return false;
      }
    }
    return true;
  }

  /** Clamp a desired cue ball position into the legal playable bounds */
  public clampCuePlacement(pos: Vec2, kitchenOnly: boolean): Vec2 {
    const r = this.config.ballRadius;
    const margin = r + 0.005;
    const maxX = kitchenOnly ? this.table.headStringX - r * 0.15 : this.table.halfLength - margin;
    return {
      x: Math.max(-this.table.halfLength + margin, Math.min(maxX, pos.x)),
      z: Math.max(-this.table.halfWidth + margin, Math.min(this.table.halfWidth - margin, pos.z)),
    };
  }

  /** Find a clean spot for re-spotting the 8-ball or cue ball if occupied */
  public findOpenSpot(balls: BallState[], preferred: Vec2, kitchenOnly: boolean = false): Vec2 {
    const clamped = this.clampCuePlacement(preferred, kitchenOnly);
    if (this.isCuePlacementValid(balls, clamped, kitchenOnly)) {
      return clamped;
    }
    const r = this.config.ballRadius;
    const step = r * 0.8;
    // Search gently toward foot/head or spiral around preferred point
    for (let ring = 1; ring <= 18; ring++) {
      const dist = ring * step;
      const samples = 12;
      for (let i = 0; i < samples; i++) {
        const angle = (i / samples) * Math.PI * 2;
        const candidate = this.clampCuePlacement(
          { x: clamped.x + Math.cos(angle) * dist, z: clamped.z + Math.sin(angle) * dist },
          kitchenOnly,
        );
        if (this.isCuePlacementValid(balls, candidate, kitchenOnly)) {
          return candidate;
        }
      }
    }
    return clamped;
  }

  /** Advance one fixed physics tick (dt = config.fixedTimestep) */
  public stepTick(balls: BallState[], dt: number = this.config.fixedTimestep): StepResult {
    const events: PhysicsEvent[] = [];

    // Always advance pocket sink animations even if table motion is winding down
    let anySinking = false;
    for (const b of balls) {
      if (b.pocketed && b.sinkProgress < 1) {
        anySinking = true;
        b.sinkProgress = Math.min(1, b.sinkProgress + dt * 3.4);
        if (b.sinkTarget) {
          const pull = Math.min(1, dt * 11);
          b.pos.x += (b.sinkTarget.x - b.pos.x) * pull;
          b.pos.z += (b.sinkTarget.z - b.pos.z) * pull;
        }
        // Smooth gravity drop into the pocket well
        const ease = b.sinkProgress * b.sinkProgress;
        b.y = -ease * (this.config.ballRadius * 4.4);
        applyRollingRotation(b, b.vel.x * dt * 0.5, b.vel.z * dt * 0.5, this.config.ballRadius);
      }
    }

    if (!this.isSimulating) {
      return { events, allSettled: !anySinking };
    }

    // Determine adaptive sub-step count so no ball tunnels through another ball or cushion
    let maxSpeed = 0;
    for (const b of balls) {
      if (b.pocketed) continue;
      const spd = Math.hypot(b.vel.x, b.vel.z);
      if (spd > maxSpeed) maxSpeed = spd;
    }
    const maxAllowedMove = this.config.ballRadius * this.config.maxStepRadiusFraction;
    const neededSteps = maxSpeed > 0 ? Math.ceil((maxSpeed * dt) / maxAllowedMove) : 1;
    const subSteps = Math.max(4, Math.min(this.config.maxSubSteps, neededSteps));
    const subDt = dt / subSteps;

    for (let s = 0; s < subSteps; s++) {
      this.simTime += subDt;
      this.integratePositions(balls, subDt);
      this.checkPockets(balls, events);
      this.resolveBallCollisions(balls, events);
      this.resolveCushionCollisions(balls, events);
      // Secondary positional relaxation pass stabilizes tight racks cleanly
      this.separateOverlapsOnly(balls);
      this.safetyClampBounds(balls);
      this.applyFriction(balls, subDt);
    }

    // Check if every active ball has fully come to rest
    let movingCount = 0;
    for (const b of balls) {
      if (b.pocketed) continue;
      const spd = Math.hypot(b.vel.x, b.vel.z);
      if (spd >= this.config.stopSpeedThreshold) {
        movingCount++;
      } else {
        b.vel.x = 0;
        b.vel.z = 0;
      }
    }

    if (movingCount === 0 && !anySinking) {
      this.quietTicks++;
      if (this.quietTicks >= this.config.settleTicksRequired) {
        this.isSimulating = false;
        return { events, allSettled: true };
      }
    } else {
      this.quietTicks = 0;
    }

    return { events, allSettled: false };
  }

  /** Run a full shot deterministically headlessly (useful for verification & future AI/analyzer) */
  public simulateShotToCompletion(
    initialBalls: BallSnapshot[],
    direction: Vec2,
    normalizedPower: number,
    maxSeconds: number = 22,
  ): {
    launchSpeed: number;
    events: PhysicsEvent[];
    finalBalls: BallSnapshot[];
    duration: number;
  } {
    const balls = restoreBallsFromSnapshots(initialBalls);
    this.reset();
    const launchSpeed = this.startShot(balls, direction, normalizedPower);
    const events: PhysicsEvent[] = [];
    const dt = this.config.fixedTimestep;
    const maxTicks = Math.ceil(maxSeconds / dt);
    for (let i = 0; i < maxTicks; i++) {
      const res = this.stepTick(balls, dt);
      if (res.events.length > 0) {
        events.push(...res.events);
      }
      if (res.allSettled) break;
    }
    return {
      launchSpeed,
      events,
      finalBalls: cloneBallSnapshots(balls),
      duration: this.simTime,
    };
  }

  private integratePositions(balls: BallState[], dt: number): void {
    const r = this.config.ballRadius;
    for (const b of balls) {
      if (b.pocketed) continue;
      const dx = b.vel.x * dt;
      const dz = b.vel.z * dt;
      b.pos.x += dx;
      b.pos.z += dz;
      applyRollingRotation(b, dx, dz, r);
    }
  }

  private checkPockets(balls: BallState[], events: PhysicsEvent[]): void {
    for (const b of balls) {
      if (b.pocketed) continue;
      for (const p of this.table.pockets) {
        const dx = b.pos.x - p.center.x;
        const dz = b.pos.z - p.center.z;
        const dist = Math.hypot(dx, dz);
        if (dist < p.captureRadius) {
          const entrySpeed = Math.hypot(b.vel.x, b.vel.z);
          b.pocketed = true;
          b.pocketId = p.id;
          b.sinkProgress = 0;
          b.sinkTarget = { x: p.center.x, z: p.center.z };
          this.eventCounter++;
          events.push({
            type: 'pocket',
            order: this.eventCounter,
            time: this.simTime,
            ballId: b.id,
            pocketId: p.id,
            pocketKind: p.kind,
            entrySpeed,
            pos: { x: b.pos.x, z: b.pos.z },
          });
          break;
        }
      }
    }
  }

  private resolveBallCollisions(balls: BallState[], events: PhysicsEvent[]): void {
    const r = this.config.ballRadius;
    const minDist = r * 2;
    const minDistSq = minDist * minDist;
    const e = this.config.ballRestitution;
    const throwFactor = this.config.ballFrictionThrow;

    const count = balls.length;
    for (let i = 0; i < count; i++) {
      const a = balls[i];
      if (a.pocketed) continue;

      for (let j = i + 1; j < count; j++) {
        const b = balls[j];
        if (b.pocketed) continue;

        let dx = b.pos.x - a.pos.x;
        let dz = b.pos.z - a.pos.z;
        const distSq = dx * dx + dz * dz;

        if (distSq >= minDistSq) continue;

        let dist = Math.sqrt(distSq);
        if (dist < 1e-8) {
          // Rare exact coincidence fallback
          dx = 1;
          dz = 0;
          dist = 1;
        }
        const nx = dx / dist;
        const nz = dz / dist;

        // 1. Positional separation (equal mass -> exact symmetric split)
        const overlap = minDist - dist;
        const sep = overlap * 0.502;
        a.pos.x -= nx * sep;
        a.pos.z -= nz * sep;
        b.pos.x += nx * sep;
        b.pos.z += nz * sep;

        // 2. Relative velocity along collision normal
        const rvx = b.vel.x - a.vel.x;
        const rvz = b.vel.z - a.vel.z;
        const relVelNormal = rvx * nx + rvz * nz;

        if (relVelNormal < 0) {
          const impactSpeed = -relVelNormal;
          // Equal-mass elastic/semi-elastic impulse
          const impulse = (-(1 + e) * relVelNormal) * 0.5;
          a.vel.x -= impulse * nx;
          a.vel.z -= impulse * nz;
          b.vel.x += impulse * nx;
          b.vel.z += impulse * nz;

          // Subtle tangential friction (cut-induced throw)
          if (throwFactor > 0) {
            const tx = -nz;
            const tz = nx;
            const relVelTangent = rvx * tx + rvz * tz;
            const maxT = impulse * throwFactor;
            const tangImpulse = Math.max(-maxT, Math.min(maxT, -relVelTangent * 0.15));
            a.vel.x -= tangImpulse * tx;
            a.vel.z -= tangImpulse * tz;
            b.vel.x += tangImpulse * tx;
            b.vel.z += tangImpulse * tz;
          }

          // Emit structured collision event if meaningful impact
          const idMin = Math.min(a.id, b.id);
          const idMax = Math.max(a.id, b.id);
          const pairKey = `${idMin}_${idMax}`;
          const lastT = this.lastPairEventTime.get(pairKey) ?? -1;
          if (impactSpeed > 0.025 && this.simTime - lastT > 0.018) {
            this.lastPairEventTime.set(pairKey, this.simTime);
            this.eventCounter++;
            events.push({
              type: 'ball_collision',
              order: this.eventCounter,
              time: this.simTime,
              ballA: idMin,
              ballB: idMax,
              posA: { x: a.pos.x, z: a.pos.z },
              posB: { x: b.pos.x, z: b.pos.z },
              normal: { x: nx, z: nz },
              impactSpeed,
            });
          }
        }
      }
    }
  }

  private separateOverlapsOnly(balls: BallState[]): void {
    const minDist = this.config.ballRadius * 2;
    const minDistSq = minDist * minDist;
    const count = balls.length;

    for (let i = 0; i < count; i++) {
      const a = balls[i];
      if (a.pocketed) continue;
      for (let j = i + 1; j < count; j++) {
        const b = balls[j];
        if (b.pocketed) continue;
        const dx = b.pos.x - a.pos.x;
        const dz = b.pos.z - a.pos.z;
        const distSq = dx * dx + dz * dz;
        if (distSq >= minDistSq) continue;
        const dist = Math.sqrt(distSq) || 1e-6;
        const nx = dx / dist;
        const nz = dz / dist;
        const sep = (minDist - dist) * 0.5;
        a.pos.x -= nx * sep;
        a.pos.z -= nz * sep;
        b.pos.x += nx * sep;
        b.pos.z += nz * sep;
      }
    }
  }

  private resolveCushionCollisions(balls: BallState[], events: PhysicsEvent[]): void {
    const r = this.config.ballRadius;
    const e = this.config.cushionRestitution;
    const tangKeep = this.config.cushionTangentialRetention;

    for (const b of balls) {
      if (b.pocketed) continue;

      for (const seg of this.table.segments) {
        const cp = closestPointOnSegment(b.pos.x, b.pos.z, seg);
        const dx = b.pos.x - cp.x;
        const dz = b.pos.z - cp.z;
        const distSq = dx * dx + dz * dz;
        if (distSq >= r * r) continue;

        let dist = Math.sqrt(distSq);
        let nx: number;
        let nz: number;
        if (dist < 1e-7) {
          nx = seg.normal.x;
          nz = seg.normal.z;
          dist = 0;
        } else {
          nx = dx / dist;
          nz = dz / dist;
        }

        // Push ball out of cushion/jaw surface
        const overlap = r - dist;
        b.pos.x += nx * overlap;
        b.pos.z += nz * overlap;

        // Check if moving into the segment
        const vn = b.vel.x * nx + b.vel.z * nz;
        if (vn < 0) {
          const tx = -nz;
          const tz = nx;
          const vt = b.vel.x * tx + b.vel.z * tz;

          const impactSpeed = -vn;
          // Slight extra damping at very low bounce speeds stops cushion buzzing
          const bounceE = impactSpeed < 0.08 ? e * 0.55 : e;
          const newVn = -vn * bounceE;
          const newVt = vt * tangKeep;

          b.vel.x = newVn * nx + newVt * tx;
          b.vel.z = newVn * nz + newVt * tz;

          const key = `${b.id}_${seg.id}`;
          const lastT = this.lastCushionEventTime.get(key) ?? -1;
          if (impactSpeed > 0.03 && this.simTime - lastT > 0.03) {
            this.lastCushionEventTime.set(key, this.simTime);
            this.eventCounter++;
            events.push({
              type: 'cushion_collision',
              order: this.eventCounter,
              time: this.simTime,
              ballId: b.id,
              segmentId: seg.id,
              segmentKind: seg.kind,
              pos: { x: b.pos.x, z: b.pos.z },
              normal: { x: nx, z: nz },
              impactSpeed,
            });
          }
        }
      }
    }
  }

  /** Ultimate safety guard so no ball can ever escape the outer pocketed perimeter */
  private safetyClampBounds(balls: BallState[]): void {
    const r = this.config.ballRadius;
    const maxLen = this.table.halfLength + this.table.jawLength;
    const maxWid = this.table.halfWidth + this.table.jawLength;
    for (const b of balls) {
      if (b.pocketed) continue;
      // Only enforce hard outer box beyond jaws (normal play is handled by segments & pockets)
      if (b.pos.x < -maxLen + r) {
        b.pos.x = -maxLen + r;
        b.vel.x = Math.abs(b.vel.x) * 0.5;
      } else if (b.pos.x > maxLen - r) {
        b.pos.x = maxLen - r;
        b.vel.x = -Math.abs(b.vel.x) * 0.5;
      }
      if (b.pos.z < -maxWid + r) {
        b.pos.z = -maxWid + r;
        b.vel.z = Math.abs(b.vel.z) * 0.5;
      } else if (b.pos.z > maxWid - r) {
        b.pos.z = maxWid - r;
        b.vel.z = -Math.abs(b.vel.z) * 0.5;
      }
    }
  }

  private applyFriction(balls: BallState[], dt: number): void {
    const rollingDecel = this.config.rollingResistance * this.config.gravity;
    const linearDrag = this.config.friction;

    for (const b of balls) {
      if (b.pocketed) continue;
      const vx = b.vel.x;
      const vz = b.vel.z;
      const speed = Math.hypot(vx, vz);
      if (speed < 1e-6) {
        b.vel.x = 0;
        b.vel.z = 0;
        continue;
      }
      // Combined Coulomb rolling resistance + gentle linear viscous damping
      const dragFactor = Math.exp(-linearDrag * dt);
      const speedAfterDrag = speed * dragFactor;
      const newSpeed = Math.max(0, speedAfterDrag - rollingDecel * dt);
      if (newSpeed <= 0) {
        b.vel.x = 0;
        b.vel.z = 0;
      } else {
        const scale = newSpeed / speed;
        b.vel.x = vx * scale;
        b.vel.z = vz * scale;
      }
    }
  }
}
