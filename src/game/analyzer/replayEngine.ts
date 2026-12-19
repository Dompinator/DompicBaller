import {
  BilliardsPhysicsEngine,
  cloneBallSnapshots,
  restoreBallsFromSnapshots,
} from '../physics/engine';
import type { BallSnapshot, PhysicsConfig, PhysicsEvent, ShotRecord, TableGeometry, Vec2 } from '../types';
import type { ReplayFrame, ReplayTrace } from './types';

function samePocketedSet(a: BallSnapshot[], b: BallSnapshot[]): boolean {
  const pa = a
    .filter((x) => x.pocketed)
    .map((x) => `${x.id}:${x.pocketId ?? ''}`)
    .sort();
  const pb = b
    .filter((x) => x.pocketed)
    .map((x) => `${x.id}:${x.pocketId ?? ''}`)
    .sort();
  if (pa.length !== pb.length) return false;
  for (let i = 0; i < pa.length; i++) {
    if (pa[i] !== pb[i]) return false;
  }
  return true;
}

/**
 * Deterministically re-simulates a shot from its starting snapshot and captures
 * smooth timestamped frames + simplified per-ball trajectory paths for visual replay.
 */
export function buildReplayTrace(
  startingBalls: BallSnapshot[],
  aimDirection: Vec2,
  shotPower: number,
  physicsConfig: PhysicsConfig,
  table: TableGeometry,
  recordedFinalBalls?: BallSnapshot[],
  frameSampleStride: number = 3,
): ReplayTrace {
  const engine = new BilliardsPhysicsEngine(table, physicsConfig);
  const balls = restoreBallsFromSnapshots(startingBalls);
  engine.startShot(balls, aimDirection, shotPower);

  const dt = physicsConfig.fixedTimestep;
  const maxTicks = Math.ceil(16 / dt);
  const frames: ReplayFrame[] = [];
  const events: PhysicsEvent[] = [];
  const paths: Record<number, Vec2[]> = {};
  const lastSavedPos: Record<number, Vec2> = {};

  const captureFrame = (time: number) => {
    frames.push({
      time,
      balls: balls.map((b) => ({
        id: b.id,
        x: b.pos.x,
        z: b.pos.z,
        pocketed: b.pocketed,
        sinkProgress: b.sinkProgress,
      })),
    });
  };

  for (const b of balls) {
    paths[b.id] = [{ x: b.pos.x, z: b.pos.z }];
    lastSavedPos[b.id] = { x: b.pos.x, z: b.pos.z };
  }
  captureFrame(0);

  for (let tick = 1; tick <= maxTicks; tick++) {
    const res = engine.stepTick(balls, dt);
    if (res.events.length > 0) {
      events.push(...res.events);
    }

    if (tick % frameSampleStride === 0 || res.allSettled) {
      captureFrame(engine.currentTime);
      for (const b of balls) {
        const last = lastSavedPos[b.id];
        if (!last) continue;
        const moved = Math.hypot(b.pos.x - last.x, b.pos.z - last.z);
        if (moved >= 0.018 || (b.pocketed && b.sinkProgress <= 0.1)) {
          paths[b.id].push({ x: b.pos.x, z: b.pos.z });
          lastSavedPos[b.id] = { x: b.pos.x, z: b.pos.z };
        }
      }
    }

    if (res.allSettled) break;
  }

  // Ensure every ball path ends at its final resting position if it moved meaningfully
  for (const b of balls) {
    const last = lastSavedPos[b.id];
    const start = paths[b.id][0];
    if (start && Math.hypot(b.pos.x - start.x, b.pos.z - start.z) < 0.008) {
      paths[b.id] = [start];
    } else if (last && Math.hypot(b.pos.x - last.x, b.pos.z - last.z) > 0.004) {
      paths[b.id].push({ x: b.pos.x, z: b.pos.z });
    }
  }

  const finalBalls = cloneBallSnapshots(balls);
  const verifiedDeterministic = recordedFinalBalls
    ? samePocketedSet(finalBalls, recordedFinalBalls)
    : true;

  return {
    duration: Math.max(0.15, engine.currentTime),
    frames,
    paths,
    events,
    finalBalls,
    verifiedDeterministic,
  };
}

export function buildShotReplay(record: ShotRecord, table: TableGeometry): ReplayTrace {
  return buildReplayTrace(
    record.startingBalls,
    record.aimDirection,
    record.shotPower,
    record.physicsConfig,
    table,
    record.finalBalls,
    3,
  );
}
