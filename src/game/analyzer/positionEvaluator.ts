import { BALL_SPECS } from '../config';
import type { BallSnapshot, PlayerGroup, PlayerId, TableGeometry, Vec2 } from '../types';
import type { PositionEvaluation, TargetOpportunity } from './types';

function otherPlayer(p: PlayerId): PlayerId {
  return p === 1 ? 2 : 1;
}

function isBallInGroup(ballId: number, group: PlayerGroup, openTable: boolean): boolean {
  const g = BALL_SPECS[ballId]?.group;
  if (openTable) return g === 'solid' || g === 'stripe';
  if (group === 'solids') return g === 'solid';
  if (group === 'stripes') return g === 'stripe';
  return false;
}

/** Minimum distance from point P to line segment AB */
function distPointToSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const abx = bx - ax;
  const abz = bz - az;
  const lenSq = abx * abx + abz * abz;
  if (lenSq < 1e-10) return Math.hypot(px - ax, pz - az);
  let t = ((px - ax) * abx + (pz - az) * abz) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  return Math.hypot(px - (ax + t * abx), pz - (az + t * abz));
}

/** Checks if any unpocketed ball (excluding ignoreIds) blocks the swept corridor A -> B */
export function isPathBlocked(
  a: Vec2,
  b: Vec2,
  balls: BallSnapshot[],
  ballRadius: number,
  ignoreIds: number[],
): boolean {
  const clearance = ballRadius * 2.02;
  for (const ball of balls) {
    if (ball.pocketed || ignoreIds.includes(ball.id)) continue;
    const d = distPointToSegment(ball.pos.x, ball.pos.z, a.x, a.z, b.x, b.z);
    if (d < clearance) return true;
  }
  return false;
}

function isInsideBounds(p: Vec2, table: TableGeometry, r: number): boolean {
  return (
    p.x >= -table.halfLength + r * 0.65 &&
    p.x <= table.halfLength - r * 0.65 &&
    p.z >= -table.halfWidth + r * 0.65 &&
    p.z <= table.halfWidth - r * 0.65
  );
}

/**
 * Enumerates legal object ball -> pocket opportunities from a given table snapshot,
 * scoring cut angle, distance, and occlusion accurately.
 */
export function findLegalOpportunities(
  balls: BallSnapshot[],
  player: PlayerId,
  groups: Record<PlayerId, PlayerGroup>,
  tableOpen: boolean,
  table: TableGeometry,
  ballRadius: number,
): TargetOpportunity[] {
  const cue = balls.find((b) => b.id === 0 && !b.pocketed);
  if (!cue) return [];

  const myGroup = groups[player];
  const groupBalls = balls.filter(
    (b) => !b.pocketed && b.id !== 0 && b.id !== 8 && isBallInGroup(b.id, myGroup, tableOpen),
  );
  const shootingForEight = !tableOpen && myGroup !== null && groupBalls.length === 0;
  const targets = shootingForEight
    ? balls.filter((b) => b.id === 8 && !b.pocketed)
    : groupBalls;

  const opportunities: TargetOpportunity[] = [];

  for (const target of targets) {
    for (const pocket of table.pockets) {
      const aimTargetX = pocket.mouthPos.x * 0.45 + pocket.center.x * 0.55;
      const aimTargetZ = pocket.mouthPos.z * 0.45 + pocket.center.z * 0.55;

      const tpx = aimTargetX - target.pos.x;
      const tpz = aimTargetZ - target.pos.z;
      const objDist = Math.hypot(tpx, tpz);
      if (objDist < 0.01) continue;
      const opx = tpx / objDist;
      const opz = tpz / objDist;

      const ghost: Vec2 = {
        x: target.pos.x - opx * (ballRadius * 2),
        z: target.pos.z - opz * (ballRadius * 2),
      };
      if (!isInsideBounds(ghost, table, ballRadius)) continue;

      const cgx = ghost.x - cue.pos.x;
      const cgz = ghost.z - cue.pos.z;
      const cueDist = Math.hypot(cgx, cgz);
      if (cueDist < ballRadius * 1.1) continue;
      const aimX = cgx / cueDist;
      const aimZ = cgz / cueDist;

      const dot = aimX * opx + aimZ * opz;
      if (dot <= 0.2) continue;

      const cutAngleRad = Math.acos(Math.max(-1, Math.min(1, dot)));
      const cutAngleDeg = (cutAngleRad * 180) / Math.PI;

      const blockedCue = isPathBlocked(cue.pos, ghost, balls, ballRadius, [0, target.id]);
      const blockedObj = isPathBlocked(
        target.pos,
        { x: aimTargetX, z: aimTargetZ },
        balls,
        ballRadius,
        [target.id],
      );

      const angleFactor = Math.pow(dot, 1.35);
      const objDistFactor = 1 / (1 + objDist * 0.65);
      const cueDistFactor = 1 / (1 + cueDist * 0.35);
      const pocketBonus = pocket.kind === 'corner' ? 1.04 : 0.94;
      let ease = angleFactor * objDistFactor * cueDistFactor * pocketBonus * 1.35;
      if (blockedCue) ease *= 0.08;
      if (blockedObj) ease *= 0.14;
      ease = Math.max(0, Math.min(1, ease));

      opportunities.push({
        ballId: target.id,
        pocketId: pocket.id,
        ghostPoint: ghost,
        aimDir: { x: aimX, z: aimZ },
        cutAngleDeg,
        cueToObjectDist: cueDist,
        objectToPocketDist: objDist,
        easeScore: ease,
        blockedCuePath: blockedCue,
        blockedObjectPath: blockedObj,
      });
    }
  }

  opportunities.sort((a, b) => b.easeScore - a.easeScore);
  return opportunities;
}

/**
 * Computes a fast, deterministic 8-ball positional evaluation & win probability estimate
 * from the perspective of `perspectivePlayer`, given whose turn it is next (`turnPlayer`).
 */
export function evaluateTablePosition(params: {
  balls: BallSnapshot[];
  perspectivePlayer: PlayerId;
  turnPlayer: PlayerId;
  groups: Record<PlayerId, PlayerGroup>;
  tableOpen: boolean;
  ballInHandForTurn: boolean;
  table: TableGeometry;
  ballRadius: number;
  winner?: PlayerId | null;
}): PositionEvaluation {
  const {
    balls,
    perspectivePlayer,
    turnPlayer,
    groups,
    tableOpen,
    ballInHandForTurn,
    table,
    ballRadius,
    winner,
  } = params;

  const opp = otherPlayer(perspectivePlayer);
  const myGroup = groups[perspectivePlayer];
  const oppGroup = groups[opp];

  const myBalls = balls.filter(
    (b) => !b.pocketed && b.id !== 0 && b.id !== 8 && isBallInGroup(b.id, myGroup, tableOpen),
  );
  const oppBalls = balls.filter(
    (b) => !b.pocketed && b.id !== 0 && b.id !== 8 && isBallInGroup(b.id, oppGroup, tableOpen),
  );
  const remainingOwn = tableOpen ? Math.min(7, myBalls.length) : myBalls.length;
  const remainingOpp = tableOpen ? Math.min(7, oppBalls.length) : oppBalls.length;
  const shootingForEight = !tableOpen && myGroup !== null && remainingOwn === 0;
  const oppShootingForEight = !tableOpen && oppGroup !== null && remainingOpp === 0;

  const myOpps = findLegalOpportunities(balls, perspectivePlayer, groups, tableOpen, table, ballRadius);
  const oppOpps = findLegalOpportunities(balls, opp, groups, tableOpen, table, ballRadius);

  const bestTarget = myOpps[0] ?? null;
  const bestPotEase = bestTarget?.easeScore ?? 0;
  const openLegalPots = myOpps.filter((o) => !o.blockedCuePath && !o.blockedObjectPath && o.easeScore >= 0.28).length;
  const oppBestPotEase = oppOpps[0]?.easeScore ?? 0;

  const cue = balls.find((b) => b.id === 0 && !b.pocketed);
  let hasClearLegalHit = false;
  if (cue) {
    const legalTargets = shootingForEight
      ? balls.filter((b) => b.id === 8 && !b.pocketed)
      : myBalls;
    for (const t of legalTargets) {
      if (!isPathBlocked(cue.pos, t.pos, balls, ballRadius, [0, t.id])) {
        hasClearLegalHit = true;
        break;
      }
    }
  }

  let ownClusterPenalty = 0;
  if (!tableOpen && myBalls.length >= 2) {
    const tightDist = ballRadius * 2.9;
    let tightPairs = 0;
    for (let i = 0; i < myBalls.length; i++) {
      for (let j = i + 1; j < myBalls.length; j++) {
        if (Math.hypot(myBalls[i].pos.x - myBalls[j].pos.x, myBalls[i].pos.z - myBalls[j].pos.z) < tightDist) {
          tightPairs++;
        }
      }
    }
    ownClusterPenalty = Math.min(0.18, tightPairs * 0.045);
  }

  if (winner === perspectivePlayer) {
    return {
      player: perspectivePlayer,
      winProbability: 1.0,
      remainingOwn,
      remainingOpp,
      shootingForEight,
      oppShootingForEight,
      bestPotEase,
      openLegalPots,
      hasClearLegalHit,
      ownClusterPenalty,
      oppBestPotEase,
      bestTarget,
    };
  }
  if (winner === opp) {
    return {
      player: perspectivePlayer,
      winProbability: 0.0,
      remainingOwn,
      remainingOpp,
      shootingForEight,
      oppShootingForEight,
      bestPotEase,
      openLegalPots,
      hasClearLegalHit,
      ownClusterPenalty,
      oppBestPotEase,
      bestTarget,
    };
  }

  const materialDiff = tableOpen ? 0 : (remainingOpp - remainingOwn) * 0.42;
  const isMyTurn = turnPlayer === perspectivePlayer;
  let score = materialDiff;

  if (shootingForEight && isMyTurn) {
    score += 0.9 + (ballInHandForTurn ? 1.15 : bestPotEase * 0.85);
  } else if (oppShootingForEight && !isMyTurn) {
    score -= 0.9 + (ballInHandForTurn ? 1.15 : oppBestPotEase * 0.85);
  }

  if (isMyTurn) {
    score += 0.28;
    score += ballInHandForTurn ? 0.92 : bestPotEase * 0.72;
    score += Math.min(0.35, openLegalPots * 0.075);
    if (!hasClearLegalHit && !ballInHandForTurn) {
      score -= 0.55;
    }
  } else {
    score -= 0.28;
    score -= ballInHandForTurn ? 0.92 : oppBestPotEase * 0.72;
    if (!hasClearLegalHit && !ballInHandForTurn) {
      const oppTargets = oppShootingForEight
        ? balls.filter((b) => b.id === 8 && !b.pocketed)
        : oppBalls;
      const oppHasClear = cue
        ? oppTargets.some((t) => !isPathBlocked(cue.pos, t.pos, balls, ballRadius, [0, t.id]))
        : false;
      if (!oppHasClear) {
        score += 0.55;
      }
    }
  }

  score -= ownClusterPenalty * 1.4;

  const winProb = 1 / (1 + Math.exp(-score * 1.05));
  return {
    player: perspectivePlayer,
    winProbability: Math.max(0.03, Math.min(0.97, winProb)),
    remainingOwn,
    remainingOpp,
    shootingForEight,
    oppShootingForEight,
    bestPotEase,
    openLegalPots,
    hasClearLegalHit,
    ownClusterPenalty,
    oppBestPotEase,
    bestTarget,
  };
}
