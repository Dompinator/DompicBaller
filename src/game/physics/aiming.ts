import type { AimPreview, BallState, PhysicsConfig, Segment2D, TableGeometry, Vec2 } from '../types';

/** Ray vs circle intersection for swept ghost-ball aiming */
function intersectRayCircle(
  ox: number,
  oz: number,
  dx: number,
  dz: number,
  cx: number,
  cz: number,
  radius: number,
): number | null {
  const fx = ox - cx;
  const fz = oz - cz;
  const b = 2 * (fx * dx + fz * dz);
  const c = fx * fx + fz * fz - radius * radius;
  const disc = b * b - 4 * c;
  if (disc < 0) return null;
  const sqrtDisc = Math.sqrt(disc);
  const t = (-b - sqrtDisc) * 0.5;
  if (t >= 0) return t;
  return null;
}

/** Ray vs line segment offset inward by ball radius (approximate swept rail contact) */
function intersectRaySegmentOffset(
  ox: number,
  oz: number,
  dx: number,
  dz: number,
  seg: Segment2D,
  radius: number,
): { t: number; normal: Vec2 } | null {
  const abx = seg.b.x - seg.a.x;
  const abz = seg.b.z - seg.a.z;
  const len = Math.hypot(abx, abz);
  if (len < 1e-8) return null;

  // Pick normal facing the ray origin side
  let nx = -abz / len;
  let nz = abx / len;
  if (nx * (ox - seg.a.x) + nz * (oz - seg.a.z) < 0) {
    nx = -nx;
    nz = -nz;
  }

  // Only collide with front side
  const denom = dx * nx + dz * nz;
  if (denom >= -1e-6) return null;

  const ax = seg.a.x + nx * radius;
  const az = seg.a.z + nz * radius;
  const distToLine = (ox - ax) * nx + (oz - az) * nz;
  if (distToLine < -radius * 0.5) return null;
  const t = -distToLine / denom;
  if (t < 0) return null;

  const hx = ox + dx * t;
  const hz = oz + dz * t;
  const proj = ((hx - ax) * abx + (hz - az) * abz) / (len * len);
  if (proj < -0.02 || proj > 1.02) return null;

  return { t, normal: { x: nx, z: nz } };
}

/**
 * Computes an honest, intuitive aiming guide (ghost ball position, object ball initial
 * direction, and cue deflection tangent hint) without leaking deep future outcomes.
 */
export function computeAimPreview(
  balls: BallState[],
  direction: Vec2,
  table: TableGeometry,
  config: PhysicsConfig,
): AimPreview | null {
  const cue = balls.find((b) => b.id === 0 && !b.pocketed);
  if (!cue) return null;

  const len = Math.hypot(direction.x, direction.z);
  if (len < 1e-6) return null;
  const dx = direction.x / len;
  const dz = direction.z / len;
  const r = config.ballRadius;

  let bestT = Infinity;
  let hitKind: 'ball' | 'cushion' | 'none' = 'none';
  let hitBall: BallState | null = null;
  let hitSeg: Segment2D | null = null;
  let hitNormal: Vec2 = { x: 0, z: 0 };

  // Check against all unpocketed object balls using swept radius (2 * R)
  for (const b of balls) {
    if (b.id === 0 || b.pocketed) continue;
    const t = intersectRayCircle(cue.pos.x, cue.pos.z, dx, dz, b.pos.x, b.pos.z, r * 2);
    if (t !== null && t < bestT) {
      bestT = t;
      hitKind = 'ball';
      hitBall = b;
    }
  }

  // Check against rails & jaws
  for (const seg of table.segments) {
    const res = intersectRaySegmentOffset(cue.pos.x, cue.pos.z, dx, dz, seg, r);
    if (res && res.t < bestT) {
      bestT = res.t;
      hitKind = 'cushion';
      hitBall = null;
      hitSeg = seg;
      hitNormal = res.normal;
    }
  }

  if (!isFinite(bestT)) {
    const farDist = 2.4;
    return {
      direction: { x: dx, z: dz },
      origin: { x: cue.pos.x, z: cue.pos.z },
      impactPoint: { x: cue.pos.x + dx * farDist, z: cue.pos.z + dz * farDist },
      hitKind: 'none',
      hitBallId: null,
      hitSegmentId: null,
      objectBallDir: null,
      cueDeflectDir: null,
      cueDeflectLength: 0,
    };
  }

  const impactPoint: Vec2 = {
    x: cue.pos.x + dx * bestT,
    z: cue.pos.z + dz * bestT,
  };

  if (hitKind === 'ball' && hitBall) {
    // Line of centers gives object ball launch vector
    const ocx = hitBall.pos.x - impactPoint.x;
    const ocz = hitBall.pos.z - impactPoint.z;
    const ocLen = Math.hypot(ocx, ocz) || 1;
    const obx = ocx / ocLen;
    const obz = ocz / ocLen;

    // Cue ball post-impact tangent (removing normal component toward object ball)
    const dot = dx * obx + dz * obz;
    let cdx = dx - dot * obx;
    let cdz = dz - dot * obz;
    const cdLen = Math.hypot(cdx, cdz);
    const cueDeflectDir = cdLen > 0.04 ? { x: cdx / cdLen, z: cdz / cdLen } : null;
    const cueDeflectLength = cueDeflectDir ? Math.min(0.32, Math.max(0.08, cdLen * 0.34)) : 0;

    return {
      direction: { x: dx, z: dz },
      origin: { x: cue.pos.x, z: cue.pos.z },
      impactPoint,
      hitKind: 'ball',
      hitBallId: hitBall.id,
      hitSegmentId: null,
      objectBallDir: { x: obx, z: obz },
      cueDeflectDir,
      cueDeflectLength,
    };
  }

  if (hitKind === 'cushion' && hitSeg) {
    const dot = dx * hitNormal.x + dz * hitNormal.z;
    const rdx = dx - 2 * dot * hitNormal.x;
    const rdz = dz - 2 * dot * hitNormal.z;
    return {
      direction: { x: dx, z: dz },
      origin: { x: cue.pos.x, z: cue.pos.z },
      impactPoint,
      hitKind: 'cushion',
      hitBallId: null,
      hitSegmentId: hitSeg.id,
      objectBallDir: null,
      cueDeflectDir: { x: rdx, z: rdz },
      cueDeflectLength: 0.24,
    };
  }

  return null;
}
