import { BALL_SPECS } from '../config';
import { evaluateEightBallShot } from '../rules/eightBallRules';
import type {
  BallSnapshot,
  MatchState,
  PhysicsConfig,
  PlayerGroup,
  PlayerId,
  RulesConfig,
  TableGeometry,
  Vec2,
} from '../types';
import { evaluateTablePosition, findLegalOpportunities } from './positionEvaluator';
import { buildReplayTrace } from './replayEngine';
import type { AlternativeShot, RecommendationReasonTag } from './types';

function toBallStates(snapshots: BallSnapshot[]) {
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

interface CandidateSpec {
  kind: 'pot' | 'bank' | 'safety' | 'eight_win';
  label: string;
  targetBallId: number | null;
  pocketId: string | null;
  aimDir: Vec2;
  power: number;
  ghostPoint: Vec2 | null;
  targetStartPos: Vec2 | null;
  pocketPos: Vec2 | null;
}

function computeAimOffset(
  actualAimDir: Vec2 | undefined,
  recommendedAimDir: Vec2,
): { deg: number | null; side: 'left' | 'right' | null } {
  if (!actualAimDir) return { deg: null, side: null };
  const aLen = Math.hypot(actualAimDir.x, actualAimDir.z);
  const rLen = Math.hypot(recommendedAimDir.x, recommendedAimDir.z);
  if (aLen < 1e-6 || rLen < 1e-6) return { deg: null, side: null };
  const ax = actualAimDir.x / aLen;
  const az = actualAimDir.z / aLen;
  const rx = recommendedAimDir.x / rLen;
  const rz = recommendedAimDir.z / rLen;

  const dot = Math.max(-1, Math.min(1, ax * rx + az * rz));
  const deg = (Math.acos(dot) * 180) / Math.PI;
  if (deg < 0.8) return { deg: 0, side: null };
  // Screen coords: +x right, +z down -> shooter's right vector is (-rz, rx)
  const cross = rx * az - rz * ax;
  return { deg: Math.round(deg * 10) / 10, side: cross >= 0 ? 'right' : 'left' };
}

function buildRecommendationCopy(params: {
  kind: AlternativeShot['kind'];
  targetBallId: number | null;
  pocketId: string | null;
  pocketedOwnIds: number[];
  pocketedEight: boolean;
  actualAimOffsetDeg: number | null;
  actualAimOffsetSide: 'left' | 'right' | null;
  actualFirstBallContact: number | null;
  actualHadFoul: boolean;
  actualPocketedOwn: boolean;
  actualPocketedOpp: boolean;
  oppEaseBefore: number;
  oppEaseAfterAlt: number;
  actualOppEaseAfter: number;
  nextPotEaseAlt: number;
  actualNextPotEaseAfter: number;
  gainOverActual: number;
}): { reasonTag: RecommendationReasonTag; headline: string; whyBetter: string } {
  const {
    kind,
    targetBallId,
    pocketId,
    pocketedOwnIds,
    pocketedEight,
    actualAimOffsetDeg,
    actualAimOffsetSide,
    actualFirstBallContact,
    actualHadFoul,
    actualPocketedOwn,
    actualPocketedOpp,
    oppEaseAfterAlt,
    actualOppEaseAfter,
    nextPotEaseAlt,
    actualNextPotEaseAfter,
    gainOverActual,
  } = params;

  const targetName =
    targetBallId === 8
      ? 'the 8-ball'
      : targetBallId !== null
        ? `ball ${targetBallId}`
        : 'a legal target';
  const pocketName = pocketId ? pocketId.replace(/_/g, ' ') : 'the pocket';
  const gainPct = Math.round(gainOverActual * 100);
  const oppDropPct = Math.round((actualOppEaseAfter - oppEaseAfterAlt) * 100);

  if (kind === 'eight_win' || pocketedEight) {
    return {
      reasonTag: 'eight_win',
      headline: `Legal 8-ball win available`,
      whyBetter:
        actualHadFoul
          ? `Instead of fouling, aiming straight through this contact point sinks the 8-ball cleanly to win the rack.`
          : actualAimOffsetSide && actualAimOffsetDeg !== null && actualAimOffsetDeg >= 2
            ? `You aimed too far to the ${actualAimOffsetSide} (${Math.round(actualAimOffsetDeg)}° off). This line sends the 8-ball cleanly into the ${pocketName} for the win.`
            : `This simulated line legally pockets the 8-ball into the ${pocketName} and ends the rack in your favor.`,
    };
  }

  if (kind === 'safety') {
    if (actualHadFoul) {
      return {
        reasonTag: 'foul_avoidance',
        headline: `Safer legal play avoids the foul`,
        whyBetter: `This controlled safety contacts ${targetName} legally and reaches a rail—preventing ball-in-hand and stopping your opponent from getting an easy opportunity.`,
      };
    }
    if (oppDropPct >= 10) {
      return {
        reasonTag: 'safety',
        headline: `Smart safety limits opponent's options`,
        whyBetter: `Instead of attempting this difficult shot, you could have played a safety off ${targetName}. It drops your opponent's best opening from ${Math.round(actualOppEaseAfter * 100)}% to ${Math.round(oppEaseAfterAlt * 100)}%.`,
      };
    }
    return {
      reasonTag: 'safety',
      headline: `Controlled safety keeps the table tight`,
      whyBetter: `Instead of forcing a low-percentage shot, this legal safety off ${targetName} prevents your opponent from getting such an easy opportunity (+${gainPct}% win probability vs actual).`,
    };
  }

  // Pot or Bank shot
  const sameTarget =
    targetBallId !== null && actualFirstBallContact !== null && actualFirstBallContact === targetBallId;

  if (actualPocketedOwn && nextPotEaseAlt > actualNextPotEaseAfter + 0.08) {
    return {
      reasonTag: 'position',
      headline: `Better follow-up position`,
      whyBetter: `Aiming here still scores ${targetName} cleanly, and leaves you a much better position for your next shot (next-shot ease rises from ${Math.round(actualNextPotEaseAfter * 100)}% to ${Math.round(nextPotEaseAlt * 100)}%).`,
    };
  }

  if (actualHadFoul) {
    return {
      reasonTag: 'foul_avoidance',
      headline: `Clean pot instead of giving away a foul`,
      whyBetter: `This verified angle legally pockets ${pocketedOwnIds.length > 0 ? `ball ${pocketedOwnIds.join(', ')}` : targetName} and keeps your turn alive—preventing your opponent from receiving ball-in-hand.`,
    };
  }

  if (actualPocketedOpp) {
    return {
      reasonTag: 'opponent_threat',
      headline: `Score your own ball instead`,
      whyBetter: `Aiming at ${targetName} keeps control on your side and pockets your own ball cleanly instead of clearing work for your opponent (+${gainPct}% win probability).`,
    };
  }

  if (sameTarget && actualAimOffsetSide && actualAimOffsetDeg !== null && actualAimOffsetDeg >= 2) {
    return {
      reasonTag: 'angle',
      headline: `Adjust aim slightly ${actualAimOffsetSide === 'right' ? 'left' : 'right'}`,
      whyBetter: `You aimed too far to the ${actualAimOffsetSide} (${Math.round(actualAimOffsetDeg)}° off). This angle would have given you a much better chance of pocketing ${targetName}${nextPotEaseAlt >= 0.35 ? ' and sets up a strong follow-up shot.' : '.'}`,
    };
  }

  if (oppDropPct >= 14 && !actualPocketedOwn) {
    return {
      reasonTag: 'opponent_threat',
      headline: `Keep control and deny the opponent`,
      whyBetter: `Pocketing ${pocketedOwnIds.length > 0 ? `ball ${pocketedOwnIds.join(', ')}` : targetName} with this shot keeps you at the table and prevents your opponent from getting an easy layout (+${gainPct}% swing).`,
    };
  }

  if (nextPotEaseAlt >= 0.38 && !actualPocketedOwn) {
    return {
      reasonTag: 'position',
      headline: `Pocket ${targetName} with better shape`,
      whyBetter: `Aiming here pockets ${targetName} cleanly into the ${pocketName} and would have given you a much better position for your next shot (+${gainPct}% win probability).`,
    };
  }

  return {
    reasonTag: 'angle',
    headline: `Stronger target available: ${targetName}`,
    whyBetter: `This verified shot legally pockets ${pocketedOwnIds.length > 0 ? `ball ${pocketedOwnIds.join(', ')}` : targetName} into the ${pocketName} and improves your position by +${gainPct}% compared to the shot played.`,
  };
}

/**
 * Generates realistic candidate shots (direct legal pots with speed variants,
 * legal cushion-reaching safeties, and mirrored-rail bank shots) and
 * ACTUALLY PHYSICS-SIMULATES the strongest candidates to guarantee every
 * recommended arrow and replay truly works under 8-ball rules.
 */
export function findVerifiedBestAlternative(params: {
  startingBalls: BallSnapshot[];
  player: PlayerId;
  groups: Record<PlayerId, PlayerGroup>;
  tableOpen: boolean;
  isBreakShot: boolean;
  ballInHand: boolean;
  kitchenOnly: boolean;
  evalBefore: number;
  physicsConfig: PhysicsConfig;
  rulesConfig: RulesConfig;
  table: TableGeometry;
  maxSimulated?: number;
  /** Optional actual-shot context for precise left/right & tactical comparison */
  actualAimDir?: Vec2;
  actualFirstBallContact?: number | null;
  actualHadFoul?: boolean;
  actualPocketedOwn?: boolean;
  actualPocketedOpp?: boolean;
  actualEvalAfter?: number;
  actualOppEaseAfter?: number;
  actualNextPotEaseAfter?: number;
}): AlternativeShot | null {
  const {
    startingBalls,
    player,
    groups,
    tableOpen,
    isBreakShot,
    ballInHand,
    kitchenOnly,
    evalBefore,
    physicsConfig,
    rulesConfig,
    table,
    maxSimulated = 9,
    actualAimDir,
    actualFirstBallContact = null,
    actualHadFoul = false,
    actualPocketedOwn = false,
    actualPocketedOpp = false,
    actualEvalAfter = evalBefore,
    actualOppEaseAfter = 0,
    actualNextPotEaseAfter = 0,
  } = params;

  if (isBreakShot) return null;
  const cue = startingBalls.find((b) => b.id === 0 && !b.pocketed);
  if (!cue) return null;

  const opportunities = findLegalOpportunities(
    startingBalls,
    player,
    groups,
    tableOpen,
    table,
    physicsConfig.ballRadius,
  );

  const candidates: CandidateSpec[] = [];
  const myGroup = groups[player];
  const remainingOwn = startingBalls.filter(
    (b) =>
      !b.pocketed &&
      b.id !== 0 &&
      b.id !== 8 &&
      (tableOpen
        ? b.group === 'solid' || b.group === 'stripe'
        : myGroup === 'solids'
          ? b.group === 'solid'
          : b.group === 'stripe'),
  );
  const shootingForEight = !tableOpen && myGroup !== null && remainingOwn.length === 0;

  // 1. Top legal direct pots (with soft/firm speed variants for position & reliable pocketing)
  const topOpps = opportunities.filter((o) => !o.blockedCuePath).slice(0, 4);
  topOpps.forEach((opp, idx) => {
    const targetBall = startingBalls.find((b) => b.id === opp.ballId);
    const pocket = table.pockets.find((p) => p.id === opp.pocketId);
    const pocketPos: Vec2 | null = pocket
      ? {
          x: pocket.mouthPos.x * 0.45 + pocket.center.x * 0.55,
          z: pocket.mouthPos.z * 0.45 + pocket.center.z * 0.55,
        }
      : null;
    const label = shootingForEight
      ? `Pocket the 8-ball (${opp.pocketId.replace(/_/g, ' ')})`
      : `Pocket ball ${opp.ballId} (${opp.pocketId.replace(/_/g, ' ')})`;
    const distScale = Math.min(1, (opp.cueToObjectDist + opp.objectToPocketDist) / 2.2);
    const basePower = Math.max(0.28, Math.min(0.68, 0.31 + distScale * 0.33));

    candidates.push({
      kind: shootingForEight ? 'eight_win' : 'pot',
      label,
      targetBallId: opp.ballId,
      pocketId: opp.pocketId,
      aimDir: opp.aimDir,
      power: basePower,
      ghostPoint: opp.ghostPoint,
      targetStartPos: targetBall ? { x: targetBall.pos.x, z: targetBall.pos.z } : null,
      pocketPos,
    });

    if (idx === 0 || (actualPocketedOwn && idx <= 1)) {
      candidates.push({
        kind: shootingForEight ? 'eight_win' : 'pot',
        label: `${label} (softer speed)`,
        targetBallId: opp.ballId,
        pocketId: opp.pocketId,
        aimDir: opp.aimDir,
        power: Math.max(0.22, basePower - 0.14),
        ghostPoint: opp.ghostPoint,
        targetStartPos: targetBall ? { x: targetBall.pos.x, z: targetBall.pos.z } : null,
        pocketPos,
      });
    }
  });

  // 2. Legal safety tap options toward nearest legal ball (firm enough to reach a rail)
  const safetyTargets = shootingForEight
    ? startingBalls.filter((b) => b.id === 8 && !b.pocketed)
    : remainingOwn;
  if (safetyTargets.length > 0) {
    const sortedTargets = [...safetyTargets].sort(
      (a, b) =>
        Math.hypot(a.pos.x - cue.pos.x, a.pos.z - cue.pos.z) -
        Math.hypot(b.pos.x - cue.pos.x, b.pos.z - cue.pos.z),
    );
    const nearest = sortedTargets[0];
    const dx = nearest.pos.x - cue.pos.x;
    const dz = nearest.pos.z - cue.pos.z;
    const len = Math.hypot(dx, dz) || 1;
    const nx = dx / len;
    const nz = dz / len;
    // Direct soft-medium safety
    candidates.push({
      kind: 'safety',
      label: `Controlled safety off ball ${nearest.id}`,
      targetBallId: nearest.id,
      pocketId: null,
      aimDir: { x: nx, z: nz },
      power: Math.max(0.26, Math.min(0.42, 0.24 + len * 0.10)),
      ghostPoint: null,
      targetStartPos: { x: nearest.pos.x, z: nearest.pos.z },
      pocketPos: null,
    });
    // Slightly clipped safety to tuck cue ball across the table
    const angle = 0.08 * (nearest.pos.z >= 0 ? -1 : 1);
    const rx = nx * Math.cos(angle) - nz * Math.sin(angle);
    const rz = nx * Math.sin(angle) + nz * Math.cos(angle);
    candidates.push({
      kind: 'safety',
      label: `Defensive clip off ball ${nearest.id}`,
      targetBallId: nearest.id,
      pocketId: null,
      aimDir: { x: rx, z: rz },
      power: Math.max(0.28, Math.min(0.44, 0.26 + len * 0.10)),
      ghostPoint: null,
      targetStartPos: { x: nearest.pos.x, z: nearest.pos.z },
      pocketPos: null,
    });
  }

  // 3. One rail-bank candidate on the nearest legal object ball when open direct pots are scarce
  if (opportunities.length > 0 && topOpps.length < 3) {
    const bankBall =
      remainingOwn[0] ??
      (shootingForEight ? startingBalls.find((b) => b.id === 8 && !b.pocketed) : undefined);
    if (bankBall) {
      const railZ = bankBall.pos.z > 0 ? -table.halfWidth : table.halfWidth;
      const mirrorTarget: Vec2 = { x: bankBall.pos.x * 0.5, z: 2 * railZ - bankBall.pos.z };
      const mx = mirrorTarget.x - bankBall.pos.x;
      const mz = mirrorTarget.z - bankBall.pos.z;
      const mLen = Math.hypot(mx, mz) || 1;
      const ghost: Vec2 = {
        x: bankBall.pos.x - (mx / mLen) * physicsConfig.ballRadius * 2,
        z: bankBall.pos.z - (mz / mLen) * physicsConfig.ballRadius * 2,
      };
      const cx = ghost.x - cue.pos.x;
      const cz = ghost.z - cue.pos.z;
      const cLen = Math.hypot(cx, cz) || 1;
      candidates.push({
        kind: 'bank',
        label: `Bank ball ${bankBall.id} off the cushion`,
        targetBallId: bankBall.id,
        pocketId: null,
        aimDir: { x: cx / cLen, z: cz / cLen },
        power: 0.48,
        ghostPoint: ghost,
        targetStartPos: { x: bankBall.pos.x, z: bankBall.pos.z },
        pocketPos: null,
      });
    }
  }

  const dummyMatchState: MatchState = {
    phase: 'aiming',
    currentPlayer: player,
    groups: { ...groups },
    tableOpen,
    isBreakShot: false,
    shotNumber: 0,
    ballInHand,
    kitchenOnly,
    winner: null,
    winReason: null,
    lastEventMessage: '',
    lastFoul: null,
    pocketedOrder: [],
    rackSeed: 0,
  };

  let best: AlternativeShot | null = null;
  const toRun = candidates.slice(0, maxSimulated);

  for (const cand of toRun) {
    const trace = buildReplayTrace(
      startingBalls,
      cand.aimDir,
      cand.power,
      physicsConfig,
      table,
      undefined,
      6,
    );
    const beforeStates = toBallStates(startingBalls);
    const afterStates = toBallStates(trace.finalBalls);
    const verdict = evaluateEightBallShot(
      dummyMatchState,
      beforeStates,
      afterStates,
      trace.events,
      rulesConfig,
    );

    const fouled = verdict.fouls.length > 0;
    const pocketedOwnIds = verdict.pocketedBalls
      .map((p) => p.ballId)
      .filter((id) => {
        if (id === 0 || id === 8) return false;
        const g = BALL_SPECS[id].group;
        return tableOpen || (myGroup === 'solids' ? g === 'solid' : g === 'stripe');
      });
    const pocketedEight = verdict.pocketedBalls.some((p) => p.ballId === 8);

    // Never suggest a candidate that fouls or loses!
    if (fouled || verdict.turnOutcome === 'loss') continue;

    const evalAfter = evaluateTablePosition({
      balls: trace.finalBalls,
      perspectivePlayer: player,
      turnPlayer: verdict.nextState.currentPlayer,
      groups: verdict.nextState.groups,
      tableOpen: verdict.nextState.tableOpen,
      ballInHandForTurn: verdict.nextState.ballInHand,
      table,
      ballRadius: physicsConfig.ballRadius,
      winner: verdict.nextState.winner,
    });

    // Strict physics honesty: never claim a pot/win unless the simulation actually pocketed it
    const verifiedPot =
      cand.kind !== 'safety' && (pocketedOwnIds.length > 0 || (shootingForEight && pocketedEight));
    if (cand.kind === 'pot' && !verifiedPot) continue;
    if (cand.kind === 'bank' && !verifiedPot) continue;
    if (cand.kind === 'eight_win' && !(shootingForEight && pocketedEight)) continue;

    // Derive exact contact point from simulation's first cue collision when available
    let ghostPoint = cand.ghostPoint;
    let contactPoint: Vec2 | null = null;
    const firstHitEvent = trace.events.find(
      (ev) => ev.type === 'ball_collision' && (ev.ballA === 0 || ev.ballB === 0),
    );
    if (firstHitEvent && firstHitEvent.type === 'ball_collision') {
      const cueAtHit = firstHitEvent.ballA === 0 ? firstHitEvent.posA : firstHitEvent.posB;
      const objAtHit = firstHitEvent.ballA === 0 ? firstHitEvent.posB : firstHitEvent.posA;
      if (!ghostPoint) {
        ghostPoint = { x: cueAtHit.x, z: cueAtHit.z };
      }
      contactPoint = {
        x: (cueAtHit.x + objAtHit.x) * 0.5,
        z: (cueAtHit.z + objAtHit.z) * 0.5,
      };
    } else if (ghostPoint && cand.targetStartPos) {
      contactPoint = {
        x: (ghostPoint.x + cand.targetStartPos.x) * 0.5,
        z: (ghostPoint.z + cand.targetStartPos.z) * 0.5,
      };
    }

    const resolvedKind: AlternativeShot['kind'] =
      shootingForEight && pocketedEight ? 'eight_win' : cand.kind;
    const aimOffset = computeAimOffset(actualAimDir, cand.aimDir);
    const gainOverActual = evalAfter.winProbability - actualEvalAfter;

    const copy = buildRecommendationCopy({
      kind: resolvedKind,
      targetBallId: cand.targetBallId,
      pocketId: cand.pocketId,
      pocketedOwnIds,
      pocketedEight,
      actualAimOffsetDeg: aimOffset.deg,
      actualAimOffsetSide: aimOffset.side,
      actualFirstBallContact,
      actualHadFoul,
      actualPocketedOwn,
      actualPocketedOpp,
      oppEaseBefore: actualOppEaseAfter,
      oppEaseAfterAlt: evalAfter.oppBestPotEase,
      actualOppEaseAfter,
      nextPotEaseAlt: evalAfter.bestPotEase,
      actualNextPotEaseAfter,
      gainOverActual,
    });

    const result: AlternativeShot = {
      kind: resolvedKind,
      label: cand.label,
      targetBallId: cand.targetBallId,
      pocketId: cand.pocketId,
      aimDir: cand.aimDir,
      power: cand.power,
      ghostPoint,
      contactPoint,
      targetStartPos: cand.targetStartPos,
      pocketPos: cand.pocketPos,
      aimOffsetDeg: aimOffset.deg,
      aimOffsetSide: aimOffset.side,
      reasonTag: copy.reasonTag,
      coachHeadline: copy.headline,
      coachWhyBetter: copy.whyBetter,
      verified: true,
      pocketedOwnIds,
      pocketedEight,
      fouled,
      resultingWinProb: evalAfter.winProbability,
      nextPotEase: evalAfter.bestPotEase,
      oppBestPotEaseAfter: evalAfter.oppBestPotEase,
      evalSwing: evalAfter.winProbability - evalBefore,
      gainOverActual,
      previewPaths: trace.paths,
      endBalls: trace.finalBalls,
    };

    if (!best || result.resultingWinProb > best.resultingWinProb) {
      best = result;
    }
  }

  return best;
}
