import { BALL_SPECS } from '../config';
import type { BallState, PhysicsConfig, Quat4, TableGeometry } from '../types';

/** Simple deterministic PRNG (Mulberry32) so racks are reproducible from a seed */
function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffleInPlace<T>(arr: T[], rand: () => number): void {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
}

function identityQuat(): Quat4 {
  return { x: 0, y: 0, z: 0, w: 1 };
}

/** Generate a readable initial orientation so numbers tilt subtly upward toward the elevated camera */
function initialBallOrientation(rand: () => number): Quat4 {
  // Rotate around X so the painted number patch faces roughly upward with subtle variation
  const yaw = (rand() - 0.5) * 0.9;
  const pitch = -Math.PI * 0.36 + (rand() - 0.5) * 0.35;
  const cy = Math.cos(yaw * 0.5);
  const sy = Math.sin(yaw * 0.5);
  const cp = Math.cos(pitch * 0.5);
  const sp = Math.sin(pitch * 0.5);
  return {
    x: cy * sp,
    y: sy * cp,
    z: -sy * sp,
    w: cy * cp,
  };
}

/**
 * Generates a legal standard 8-ball triangle rack:
 * - Cue ball on head string center.
 * - 8-ball strictly in the center of the triangle (row 2, col 1).
 * - One solid and one stripe in the two back corner positions.
 * - Slight micro-gap avoids initial overlap while keeping break transfer tight.
 */
export function createStandardEightBallRack(
  table: TableGeometry,
  physics: PhysicsConfig,
  seed: number = 20260808,
): BallState[] {
  const rand = createRng(seed);
  const solids = [1, 2, 3, 4, 5, 6, 7];
  const stripes = [9, 10, 11, 12, 13, 14, 15];
  shuffleInPlace(solids, rand);
  shuffleInPlace(stripes, rand);

  const cornerA = solids.pop()!;
  const cornerB = stripes.pop()!;
  const remaining = [...solids, ...stripes];
  shuffleInPlace(remaining, rand);

  // Build 15-slot triangle array ordered by (row 0..4, col 0..row)
  const slots: number[] = [];
  let remIdx = 0;
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col <= row; col++) {
      if (row === 2 && col === 1) {
        slots.push(8);
      } else if (row === 4 && col === 0) {
        slots.push(rand() > 0.5 ? cornerA : cornerB);
      } else if (row === 4 && col === 4) {
        slots.push(slots[10] === cornerA ? cornerB : cornerA);
      } else {
        slots.push(remaining[remIdx++]);
      }
    }
  }

  const r = physics.ballRadius;
  // Tight, deterministic equilateral spacing with tiny numerical cushion (0.3mm)
  const spacing = r * 2.008;
  const rowDx = spacing * Math.sqrt(3) * 0.5;

  const balls: BallState[] = [
    {
      id: 0,
      group: 'cue',
      pos: { x: table.headStringX, z: 0 },
      vel: { x: 0, z: 0 },
      y: 0,
      orientation: identityQuat(),
      pocketed: false,
      pocketId: null,
      sinkProgress: 0,
      sinkTarget: null,
    },
  ];

  let slotIndex = 0;
  for (let row = 0; row < 5; row++) {
    const x = table.footSpotX + row * rowDx;
    const rowStartZ = -(row * spacing) * 0.5;
    for (let col = 0; col <= row; col++) {
      const id = slots[slotIndex++];
      const z = rowStartZ + col * spacing;
      balls.push({
        id,
        group: BALL_SPECS[id].group,
        pos: { x, z },
        vel: { x: 0, z: 0 },
        y: 0,
        orientation: initialBallOrientation(rand),
        pocketed: false,
        pocketId: null,
        sinkProgress: 0,
        sinkTarget: null,
      });
    }
  }

  return balls;
}
