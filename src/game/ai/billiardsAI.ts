import { BALL_SPECS } from '../config';
import { BilliardsPhysicsEngine } from '../physics/engine';
import { evaluateEightBallShot } from '../rules/eightBallRules';
import { evaluateTablePosition, findLegalOpportunities, isPathBlocked } from '../analyzer/positionEvaluator';
import type {
  BallSnapshot,
  BallState,
  MatchState,
  PhysicsConfig,
  PhysicsEvent,
  PlayerGroup,
  PlayerId,
  RulesConfig,
  TableGeometry,
  Vec2,
} from '../types';
import { AI_PROFILES } from './profiles';
import type { AIDifficultyProfile, AIPlanningContext, PlannedAIShot } from './types';

function toBallStates(snapshots: BallSnapshot[]): BallState[] {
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

function toBallSnapshots(states: BallState[]): BallSnapshot[] {
  return states.map((s) => ({
    id: s.id,
    group: s.group,
    pos: { x: s.pos.x, z: s.pos.z },
    vel: { x: s.vel.x, z: s.vel.z },
    orientation: { ...s.orientation },
    pocketed: s.pocketed,
    pocketId: s.pocketId,
  }));
}

function isLegalTargetBall(
  ball: BallSnapshot,
  group: PlayerGroup,
  tableOpen: boolean,
  shootingForEight: boolean,
): boolean {
  if (ball.pocketed || ball.id === 0) return false;
  if (shootingForEight) return ball.id === 8;
  if (ball.id === 8) return false;
  if (tableOpen) return ball.group === 'solid' || ball.group === 'stripe';
  if (group === 'solids') return ball.group === 'solid';
  if (group === 'stripes') return ball.group === 'stripe';
  return false;
}

function rotateVec(v: Vec2, angleRad: number): Vec2 {
  const c = Math.cos(angleRad);
  const s = Math.sin(angleRad);
  const x = v.x * c - v.z * s;
  const z = v.x * s + v.z * c;
  const len = Math.hypot(x, z) || 1;
  return { x: x / len, z: z / len };
}

function gaussianNoise(): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}

function yieldToBrowser(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

interface CandidateShot {
  kind: PlannedAIShot['kind'];
  targetBallId: number | null;
  aimDir: Vec2;
  power: number;
  label: string;
  easeHint: number;
}

interface SimOutcome {
  finalBalls: BallSnapshot[];
  events: PhysicsEvent[];
  fouled: boolean;
  turnOutcome: ReturnType<typeof evaluateEightBallShot>['turnOutcome'];
  nextState: MatchState;
  pocketedOwnIds: number[];
  pocketedEight: boolean;
  evalAfter: ReturnType<typeof evaluateTablePosition>;
}

/**
 * Runs a single shot through the game's EXACT physics engine and 8-ball rules.
 * Zero simplified physics, zero cheating.
 */
function simulateShotExact(params: {
  startingBalls: BallSnapshot[];
  player: PlayerId;
  groups: Record<PlayerId, PlayerGroup>;
  tableOpen: boolean;
  ballInHand: boolean;
  kitchenOnly: boolean;
  isBreakShot: boolean;
  aimDir: Vec2;
  power: number;
  table: TableGeometry;
  physicsConfig: PhysicsConfig;
  rulesConfig: RulesConfig;
  maxSimSeconds?: number;
}): SimOutcome {
  const {
    startingBalls,
    player,
    groups,
    tableOpen,
    ballInHand,
    kitchenOnly,
    isBreakShot,
    aimDir,
    power,
    table,
    physicsConfig,
    rulesConfig,
    maxSimSeconds = 7,
  } = params;

  const engine = new BilliardsPhysicsEngine(table, physicsConfig);
  const balls = toBallStates(startingBalls);
  const dt = physicsConfig.fixedTimestep;
  const maxTicks = Math.ceil(maxSimSeconds / dt);
  const events: PhysicsEvent[] = [];

  engine.startShot(balls, aimDir, Math.max(0.08, Math.min(1, power)));
  for (let i = 0; i < maxTicks; i++) {
    const res = engine.stepTick(balls, dt);
    if (res.events.length > 0) {
      events.push(...res.events);
    }
    if (res.allSettled) break;
  }

  const dummyState: MatchState = {
    phase: 'aiming',
    currentPlayer: player,
    groups: { ...groups },
    tableOpen,
    isBreakShot,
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

  const verdict = evaluateEightBallShot(
    dummyState,
    toBallStates(startingBalls),
    balls,
    events,
    rulesConfig,
  );

  const myGroup = groups[player];
  const pocketedOwnIds = verdict.pocketedBalls
    .map((p) => p.ballId)
    .filter((id) => {
      if (id === 0 || id === 8) return false;
      const g = BALL_SPECS[id]?.group;
      return tableOpen || (myGroup === 'solids' ? g === 'solid' : g === 'stripe');
    });
  const pocketedEight = verdict.pocketedBalls.some((p) => p.ballId === 8);
  const finalBalls = toBallSnapshots(balls);

  const evalAfter = evaluateTablePosition({
    balls: finalBalls,
    perspectivePlayer: player,
    turnPlayer: verdict.nextState.currentPlayer,
    groups: verdict.nextState.groups,
    tableOpen: verdict.nextState.tableOpen,
    ballInHandForTurn: verdict.nextState.ballInHand,
    table,
    ballRadius: physicsConfig.ballRadius,
    winner: verdict.nextState.winner,
  });

  return {
    finalBalls,
    events,
    fouled: verdict.fouls.length > 0,
    turnOutcome: verdict.turnOutcome,
    nextState: verdict.nextState,
    pocketedOwnIds,
    pocketedEight,
    evalAfter,
  };
}

/**
 * Chooses a legal ball-in-hand cue placement using only valid table geometry.
 * Higher difficulties line up straighter behind their best legal target ball.
 */
function chooseBallInHandPlacement(params: {
  balls: BallSnapshot[];
  player: PlayerId;
  groups: Record<PlayerId, PlayerGroup>;
  tableOpen: boolean;
  kitchenOnly: boolean;
  profile: AIDifficultyProfile;
  table: TableGeometry;
  physicsConfig: PhysicsConfig;
}): Vec2 | null {
  const { balls, player, groups, tableOpen, kitchenOnly, profile, table, physicsConfig } = params;
  const engine = new BilliardsPhysicsEngine(table, physicsConfig);
  const stateBalls = toBallStates(balls);
  const r = physicsConfig.ballRadius;

  const myGroup = groups[player];
  const ownRemaining = balls.filter(
    (b) => !b.pocketed && b.id !== 0 && b.id !== 8 && (tableOpen || (myGroup === 'solids' ? b.group === 'solid' : b.group === 'stripe')),
  );
  const shootingForEight = !tableOpen && myGroup !== null && ownRemaining.length === 0;
  const targets = balls.filter((b) => isLegalTargetBall(b, myGroup, tableOpen, shootingForEight));

  if (targets.length === 0) return null;

  // Beginner picks a simple legal spot behind the head string or mid-left area
  if (profile.id === 'beginner') {
    const simplePos = engine.clampCuePlacement({ x: table.headStringX - 0.14, z: (Math.random() - 0.5) * 0.45 }, kitchenOnly);
    return engine.findOpenSpot(stateBalls, simplePos, kitchenOnly);
  }

  let bestPos: Vec2 | null = null;
  let bestScore = -Infinity;

  for (const target of targets) {
    for (const pocket of table.pockets) {
      const tx = pocket.mouthPos.x * 0.45 + pocket.center.x * 0.55 - target.pos.x;
      const tz = pocket.mouthPos.z * 0.45 + pocket.center.z * 0.55 - target.pos.z;
      const tLen = Math.hypot(tx, tz);
      if (tLen < 0.05) continue;
      const dirX = tx / tLen;
      const dirZ = tz / tLen;

      if (isPathBlocked(target.pos, { x: target.pos.x + tx, z: target.pos.z + tz }, balls, r, [target.id])) {
        continue;
      }

      const idealBackDist = profile.id === 'master' ? 0.30 : profile.id === 'advanced' ? 0.34 : 0.40;
      const backDists = profile.id === 'intermediate' ? [idealBackDist] : [idealBackDist, 0.48];
      for (const d of backDists) {
        const candidate: Vec2 = {
          x: target.pos.x - dirX * (r * 2 + d),
          z: target.pos.z - dirZ * (r * 2 + d),
        };
        const clamped = engine.clampCuePlacement(candidate, kitchenOnly);
        if (!engine.isCuePlacementValid(stateBalls, clamped, kitchenOnly)) continue;
        if (isPathBlocked(clamped, target.pos, balls, r, [0, target.id])) continue;

        // Score straightness, short clean distance, and openness
        const cx = target.pos.x - clamped.x;
        const cz = target.pos.z - clamped.z;
        const cLen = Math.hypot(cx, cz) || 1;
        const straightDot = (cx / cLen) * dirX + (cz / cLen) * dirZ;
        if (straightDot < 0.65) continue;

        const score = straightDot * 1.8 - tLen * 0.55 - cLen * 0.35 + (pocket.kind === 'corner' ? 0.12 : 0);
        if (score > bestScore) {
          bestScore = score;
          bestPos = clamped;
        }
      }
    }
  }

  if (bestPos) return bestPos;
  return engine.findOpenSpot(stateBalls, { x: table.headStringX, z: 0 }, kitchenOnly);
}

/**
 * Generates realistic candidate shots according to the selected AI difficulty profile.
 */
function buildCandidates(params: {
  balls: BallSnapshot[];
  player: PlayerId;
  groups: Record<PlayerId, PlayerGroup>;
  tableOpen: boolean;
  profile: AIDifficultyProfile;
  table: TableGeometry;
  physicsConfig: PhysicsConfig;
}): CandidateShot[] {
  const { balls, player, groups, tableOpen, profile, table, physicsConfig } = params;
  const cue = balls.find((b) => b.id === 0 && !b.pocketed);
  if (!cue) return [];

  const r = physicsConfig.ballRadius;
  const myGroup = groups[player];
  const ownRemaining = balls.filter(
    (b) => !b.pocketed && b.id !== 0 && b.id !== 8 && (tableOpen || (myGroup === 'solids' ? b.group === 'solid' : b.group === 'stripe')),
  );
  const shootingForEight = !tableOpen && myGroup !== null && ownRemaining.length === 0;
  const legalTargets = balls.filter((b) => isLegalTargetBall(b, myGroup, tableOpen, shootingForEight));

  const opportunities = findLegalOpportunities(balls, player, groups, tableOpen, table, r);
  const openOpps = opportunities.filter((o) => !o.blockedCuePath && !o.blockedObjectPath);
  const candidates: CandidateShot[] = [];

  // 1. Direct legal pots (more opportunities & speed options for stronger bots)
  const potLimit =
    profile.id === 'beginner'
      ? 3
      : profile.id === 'intermediate'
        ? 5
        : profile.id === 'advanced'
          ? 7
          : 9;

  for (let i = 0; i < Math.min(potLimit, openOpps.length); i++) {
    const opp = openOpps[i];
    const distScale = Math.min(1, (opp.cueToObjectDist + opp.objectToPocketDist) / 2.3);
    const basePower = Math.max(0.28, Math.min(0.72, 0.30 + distScale * 0.35));
    const kind: PlannedAIShot['kind'] = shootingForEight ? 'eight_win' : 'pot';
    const label = shootingForEight ? '8-ball finish' : `Pot ball ${opp.ballId}`;

    candidates.push({
      kind,
      targetBallId: opp.ballId,
      aimDir: opp.aimDir,
      power: basePower,
      label,
      easeHint: opp.easeScore,
    });

    // Positional speed control variants for Intermediate+
    if (profile.id !== 'beginner' && i < (profile.id === 'master' ? 4 : 2)) {
      candidates.push({
        kind,
        targetBallId: opp.ballId,
        aimDir: opp.aimDir,
        power: Math.max(0.22, basePower - 0.14),
        label: `${label} (soft)`,
        easeHint: opp.easeScore,
      });
      if (profile.id === 'advanced' || profile.id === 'master') {
        candidates.push({
          kind,
          targetBallId: opp.ballId,
          aimDir: opp.aimDir,
          power: Math.min(0.84, basePower + 0.15),
          label: `${label} (firm)`,
          easeHint: opp.easeScore,
        });
      }
    }
  }

  // 2. Legal combination shots (Advanced & Master only)
  if (profile.considersCombos && legalTargets.length >= 2) {
    const allObjects = balls.filter((b) => !b.pocketed && b.id !== 0);
    let comboAdded = 0;
    for (const first of legalTargets) {
      if (comboAdded >= 3) break;
      if (isPathBlocked(cue.pos, first.pos, balls, r, [0, first.id])) continue;

      for (const second of allObjects) {
        if (comboAdded >= 3) break;
        if (second.id === first.id) continue;
        // Never intentionally try to combo an opponent ball unless clearing — prefer own group or legal 8
        const secondLegal = isLegalTargetBall(second, myGroup, tableOpen, shootingForEight);
        if (!secondLegal) continue;

        for (const pocket of table.pockets) {
          const px = pocket.mouthPos.x * 0.45 + pocket.center.x * 0.55;
          const pz = pocket.mouthPos.z * 0.45 + pocket.center.z * 0.55;
          const sdx = px - second.pos.x;
          const sdz = pz - second.pos.z;
          const sLen = Math.hypot(sdx, sdz);
          if (sLen < 0.05 || sLen > 1.1) continue;
          const sDirX = sdx / sLen;
          const sDirZ = sdz / sLen;

          const ghost2: Vec2 = { x: second.pos.x - sDirX * r * 2, z: second.pos.z - sDirZ * r * 2 };
          const fdx = ghost2.x - first.pos.x;
          const fdz = ghost2.z - first.pos.z;
          const fLen = Math.hypot(fdx, fdz);
          if (fLen < r * 1.4 || fLen > 0.72) continue;
          const fDirX = fdx / fLen;
          const fDirZ = fdz / fLen;
          const comboDot = fDirX * sDirX + fDirZ * sDirZ;
          if (comboDot < 0.55) continue;

          const ghost1: Vec2 = { x: first.pos.x - fDirX * r * 2, z: first.pos.z - fDirZ * r * 2 };
          if (isPathBlocked(cue.pos, ghost1, balls, r, [0, first.id])) continue;
          const cdx = ghost1.x - cue.pos.x;
          const cdz = ghost1.z - cue.pos.z;
          const cLen = Math.hypot(cdx, cdz) || 1;
          const cDirX = cdx / cLen;
          const cDirZ = cdz / cLen;
          if (cDirX * fDirX + cDirZ * fDirZ < 0.45) continue;

          candidates.push({
            kind: 'combo',
            targetBallId: second.id,
            aimDir: { x: cDirX, z: cDirZ },
            power: Math.max(0.42, Math.min(0.70, 0.38 + (cLen + fLen + sLen) * 0.14)),
            label: `Combo ${first.id}→${second.id}`,
            easeHint: comboDot * 0.4,
          });
          comboAdded++;
          break;
        }
      }
    }
  }

  // 3. Mirrored-rail bank shots (Advanced & Master)
  if (profile.considersBanks && legalTargets.length > 0) {
    let bankAdded = 0;
    const railsZ = [-table.halfWidth, table.halfWidth];
    for (const target of legalTargets.slice(0, 3)) {
      if (bankAdded >= 3) break;
      for (const pocket of table.pockets) {
        if (bankAdded >= 3) break;
        if (pocket.kind !== 'side' && pocket.kind !== 'corner') continue;
        const px = pocket.mouthPos.x * 0.45 + pocket.center.x * 0.55;
        const pz = pocket.mouthPos.z * 0.45 + pocket.center.z * 0.55;
        for (const rz of railsZ) {
          if (Math.sign(target.pos.z - rz) === Math.sign(pz - rz) && Math.abs(target.pos.z - pz) < 0.12) continue;
          const mirrorZ = 2 * rz - pz;
          const mx = px - target.pos.x;
          const mz = mirrorZ - target.pos.z;
          const mLen = Math.hypot(mx, mz) || 1;
          const mDirX = mx / mLen;
          const mDirZ = mz / mLen;
          const ghost: Vec2 = { x: target.pos.x - mDirX * r * 2, z: target.pos.z - mDirZ * r * 2 };
          if (isPathBlocked(cue.pos, ghost, balls, r, [0, target.id])) continue;
          const cx = ghost.x - cue.pos.x;
          const cz = ghost.z - cue.pos.z;
          const cLen = Math.hypot(cx, cz) || 1;
          if ((cx / cLen) * mDirX + (cz / cLen) * mDirZ < 0.35) continue;

          candidates.push({
            kind: 'bank',
            targetBallId: target.id,
            aimDir: { x: cx / cLen, z: cz / cLen },
            power: Math.max(0.42, Math.min(0.68, 0.40 + (cLen + mLen) * 0.10)),
            label: `Bank ball ${target.id}`,
            easeHint: 0.22,
          });
          bankAdded++;
          break;
        }
      }
    }
  }

  // 4. Controlled safety shots (Intermediate, Advanced, Master)
  if (profile.considersSafeties && legalTargets.length > 0) {
    const sortedTargets = [...legalTargets].sort(
      (a, b) =>
        Math.hypot(a.pos.x - cue.pos.x, a.pos.z - cue.pos.z) -
        Math.hypot(b.pos.x - cue.pos.x, b.pos.z - cue.pos.z),
    );
    const safetyCount = profile.id === 'intermediate' ? 2 : profile.id === 'advanced' ? 4 : 6;
    for (let i = 0; i < Math.min(safetyCount, sortedTargets.length * 2); i++) {
      const target = sortedTargets[Math.floor(i / 2)];
      const dx = target.pos.x - cue.pos.x;
      const dz = target.pos.z - cue.pos.z;
      const dist = Math.hypot(dx, dz) || 1;
      const baseDir = { x: dx / dist, z: dz / dist };
      const clipAngle = i % 2 === 0 ? 0 : (target.pos.z >= 0 ? -0.11 : 0.11);
      candidates.push({
        kind: 'safety',
        targetBallId: target.id,
        aimDir: rotateVec(baseDir, clipAngle),
        power: Math.max(0.24, Math.min(0.42, 0.23 + dist * 0.10)),
        label: `Safety off ball ${target.id}`,
        easeHint: 0.15,
      });
    }
  }

  // 5. Fallback legal escape shots when snookered or no open direct pots
  if (candidates.length === 0 && legalTargets.length > 0) {
    const sorted = [...legalTargets].sort(
      (a, b) =>
        Math.hypot(a.pos.x - cue.pos.x, a.pos.z - cue.pos.z) -
        Math.hypot(b.pos.x - cue.pos.x, b.pos.z - cue.pos.z),
    );
    for (const target of sorted.slice(0, 3)) {
      const dx = target.pos.x - cue.pos.x;
      const dz = target.pos.z - cue.pos.z;
      const len = Math.hypot(dx, dz) || 1;
      candidates.push({
        kind: 'escape',
        targetBallId: target.id,
        aimDir: { x: dx / len, z: dz / len },
        power: Math.max(0.32, Math.min(0.56, 0.28 + len * 0.14)),
        label: `Legal hit on ball ${target.id}`,
        easeHint: 0.05,
      });
    }
    // Simple rail kick fallback toward nearest legal target's mirrored position
    if (profile.id !== 'beginner') {
      const t = sorted[0];
      for (const rz of [-table.halfWidth, table.halfWidth]) {
        const mz = 2 * rz - t.pos.z;
        const dx = t.pos.x - cue.pos.x;
        const dz = mz - cue.pos.z;
        const len = Math.hypot(dx, dz) || 1;
        candidates.push({
          kind: 'escape',
          targetBallId: t.id,
          aimDir: { x: dx / len, z: dz / len },
          power: 0.56,
          label: `Cushion kick to ball ${t.id}`,
          easeHint: 0.04,
        });
      }
    }
  }

  // Safety fallback if table is in an unusual state
  if (candidates.length === 0) {
    candidates.push({
      kind: 'escape',
      targetBallId: null,
      aimDir: { x: 1, z: 0 },
      power: 0.38,
      label: 'Fallback roll',
      easeHint: 0,
    });
  }

  return candidates.slice(0, profile.maxCandidates);
}

/**
 * Evaluates a candidate's follow-up continuation (for lookahead depth >= 1).
 * Uses real physics simulation for the strongest continuation when depth >= 2.
 */
function scoreLookahead(params: {
  outcome: SimOutcome;
  player: PlayerId;
  profile: AIDifficultyProfile;
  table: TableGeometry;
  physicsConfig: PhysicsConfig;
  rulesConfig: RulesConfig;
}): number {
  const { outcome, player, profile, table, physicsConfig, rulesConfig } = params;
  if (outcome.nextState.winner === player) return 1.0;
  if (outcome.nextState.winner !== null) return 0.0;

  let score = outcome.evalAfter.winProbability;

  // Penalize fouls strongly according to intelligence/evalQuality
  if (outcome.fouled) {
    score -= 0.45 * (0.4 + profile.evalQuality * 0.6);
    return score;
  }

  const stillMyTurn = outcome.nextState.currentPlayer === player;
  if (profile.lookaheadDepth >= 1) {
    if (stillMyTurn) {
      // Bonus for leaving an easy next shot / cluster breakdown
      score += outcome.evalAfter.bestPotEase * 0.14 * profile.positionalAccuracy;
      score += Math.min(0.06, outcome.evalAfter.openLegalPots * 0.015) * profile.evalQuality;

      // Real 2-ply continuation simulation for Advanced & Master
      if (profile.lookaheadDepth >= 2 && outcome.evalAfter.bestTarget && !outcome.evalAfter.bestTarget.blockedCuePath) {
        const nextOpp = outcome.evalAfter.bestTarget;
        const nextDist = nextOpp.cueToObjectDist + nextOpp.objectToPocketDist;
        const nextPower = Math.max(0.28, Math.min(0.65, 0.30 + Math.min(1, nextDist / 2.2) * 0.32));
        const nextSim = simulateShotExact({
          startingBalls: outcome.finalBalls,
          player,
          groups: outcome.nextState.groups,
          tableOpen: outcome.nextState.tableOpen,
          ballInHand: false,
          kitchenOnly: false,
          isBreakShot: false,
          aimDir: nextOpp.aimDir,
          power: nextPower,
          table,
          physicsConfig,
          rulesConfig,
          maxSimSeconds: 5,
        });
        if (!nextSim.fouled && nextSim.turnOutcome !== 'loss') {
          if (nextSim.nextState.winner === player) {
            score += 0.24 * profile.evalQuality;
          } else if (nextSim.pocketedOwnIds.length > 0) {
            score += (0.09 + nextSim.evalAfter.bestPotEase * 0.08) * profile.evalQuality;
            // Master checks one extra lookahead ply quality
            if (profile.lookaheadDepth >= 3 && nextSim.evalAfter.openLegalPots >= 2) {
              score += 0.05;
            }
          }
        }
      }
    } else {
      // Opponent's turn: stronger bots care deeply about denying easy replies
      const oppThreat = outcome.evalAfter.oppBestPotEase;
      score -= oppThreat * 0.18 * (1 - profile.riskTolerance * 0.55) * profile.evalQuality;
    }
  }

  return score;
}

/**
 * Asynchronous, non-freezing AI shot planner.
 * Runs candidates in small cooperative batches using the EXACT physics engine
 * and 8-ball rules. Supports cancellation if the match restarts mid-think.
 */
export async function planAIShotAsync(params: {
  context: AIPlanningContext;
  table: TableGeometry;
  physicsConfig: PhysicsConfig;
  rulesConfig: RulesConfig;
  isCancelled: () => boolean;
}): Promise<PlannedAIShot | null> {
  const { context, table, physicsConfig, rulesConfig, isCancelled } = params;
  const profile = AI_PROFILES[context.difficulty];

  // Handle opening break with natural difficulty-scaled control
  if (context.isBreakShot) {
    const spreadDeg =
      profile.id === 'beginner'
        ? (Math.random() - 0.5) * 4.5
        : profile.id === 'intermediate'
          ? (Math.random() - 0.5) * 2.2
          : (Math.random() - 0.5) * 0.8;
    const basePower =
      profile.id === 'beginner'
        ? 0.72 + Math.random() * 0.18
        : profile.id === 'intermediate'
          ? 0.82 + Math.random() * 0.12
          : 0.90 + Math.random() * 0.08;
    return {
      aimDir: rotateVec({ x: 1, z: 0 }, (spreadDeg * Math.PI) / 180),
      power: Math.min(1, basePower),
      cuePlacementPos: null,
      kind: 'break',
      targetBallId: 1,
      reason: 'Opening break',
      estimatedScore: 0.5,
    };
  }

  // Handle legal ball-in-hand cue ball placement first
  let workingBalls = context.balls;
  let chosenCuePlacement: Vec2 | null = null;
  if (context.ballInHand) {
    chosenCuePlacement = chooseBallInHandPlacement({
      balls: context.balls,
      player: context.player,
      groups: context.groups,
      tableOpen: context.tableOpen,
      kitchenOnly: context.kitchenOnly,
      profile,
      table,
      physicsConfig,
    });
    if (chosenCuePlacement) {
      workingBalls = context.balls.map((b) =>
        b.id === 0 ? { ...b, pos: { ...chosenCuePlacement! }, pocketed: false, pocketId: null } : b,
      );
    }
  }

  if (isCancelled()) return null;

  const candidates = buildCandidates({
    balls: workingBalls,
    player: context.player,
    groups: context.groups,
    tableOpen: context.tableOpen,
    profile,
    table,
    physicsConfig,
  });

  // For Beginner, occasionally overlook the single best candidate (believable human choice)
  const pool =
    profile.id === 'beginner' && candidates.length >= 2 && Math.random() < 0.35
      ? [candidates[1], ...candidates.slice(0, 1), ...candidates.slice(2)]
      : candidates;

  let bestScore = -Infinity;
  let bestCandidate: CandidateShot = pool[0];
  let bestOutcome: SimOutcome | null = null;
  let batchStart = performance.now();

  for (let i = 0; i < pool.length; i++) {
    if (isCancelled()) return null;

    const cand = pool[i];
    const outcome = simulateShotExact({
      startingBalls: workingBalls,
      player: context.player,
      groups: context.groups,
      tableOpen: context.tableOpen,
      ballInHand: context.ballInHand,
      kitchenOnly: context.kitchenOnly,
      isBreakShot: false,
      aimDir: cand.aimDir,
      power: cand.power,
      table,
      physicsConfig,
      rulesConfig,
    });

    // Hard rule check: never voluntarily pick an instant loss
    if (outcome.turnOutcome === 'loss' && bestOutcome !== null) {
      continue;
    }

    let score = scoreLookahead({
      outcome,
      player: context.player,
      profile,
      table,
      physicsConfig,
      rulesConfig,
    });

    // Reward genuine legal pots proportionally to difficulty's risk appetite
    if (cand.kind === 'pot' || cand.kind === 'bank' || cand.kind === 'combo' || cand.kind === 'eight_win') {
      const actuallyMade =
        !outcome.fouled && (outcome.pocketedOwnIds.length > 0 || outcome.nextState.winner === context.player);
      if (!actuallyMade) {
        score -= 0.14 * (1 - profile.riskTolerance * 0.5);
      } else if (profile.id === 'beginner') {
        score += 0.12;
      }
    }

    // Master robustness check: test slight ±0.7° perturbation on pot shots so brittle flukes lose to smart plays
    if (
      profile.checksRobustness &&
      !outcome.fouled &&
      (cand.kind === 'pot' || cand.kind === 'bank' || cand.kind === 'combo' || cand.kind === 'eight_win') &&
      (outcome.pocketedOwnIds.length > 0 || outcome.nextState.winner === context.player)
    ) {
      const perturbs = [rotateVec(cand.aimDir, (0.7 * Math.PI) / 180), rotateVec(cand.aimDir, (-0.7 * Math.PI) / 180)];
      let robustHits = 0;
      for (const pDir of perturbs) {
        const pRes = simulateShotExact({
          startingBalls: workingBalls,
          player: context.player,
          groups: context.groups,
          tableOpen: context.tableOpen,
          ballInHand: context.ballInHand,
          kitchenOnly: context.kitchenOnly,
          isBreakShot: false,
          aimDir: pDir,
          power: cand.power,
          table,
          physicsConfig,
          rulesConfig,
          maxSimSeconds: 5,
        });
        if (!pRes.fouled && (pRes.pocketedOwnIds.length > 0 || pRes.nextState.winner === context.player)) {
          robustHits++;
        } else if (pRes.fouled || pRes.turnOutcome === 'loss') {
          score -= 0.16; // Avoid shots where a tiny miss scratches or loses the 8-ball!
        }
      }
      score += robustHits * 0.03;
    }

    // Small difficulty-scaled evaluation noise so Beginner/Intermediate vary naturally
    if (profile.evalQuality < 0.95) {
      score += gaussianNoise() * (1 - profile.evalQuality) * 0.08;
    }

    if (score > bestScore || bestOutcome === null) {
      bestScore = score;
      bestCandidate = cand;
      bestOutcome = outcome;
    }

    // Cooperatively yield every ~6ms to keep 60fps UI & rendering responsive
    if (performance.now() - batchStart >= 6) {
      await yieldToBrowser();
      batchStart = performance.now();
    }
  }

  if (isCancelled()) return null;

  // Apply believable human-like execution inaccuracy at shot commitment
  const aimErrRad = (gaussianNoise() * profile.aimErrorStdDeg * Math.PI) / 180;
  const clampedErr = Math.max(-0.22, Math.min(0.22, aimErrRad));
  const finalAim = rotateVec(bestCandidate.aimDir, clampedErr);
  const powerErr = gaussianNoise() * profile.powerErrorStd;
  const finalPower = Math.max(0.14, Math.min(0.98, bestCandidate.power + powerErr));

  return {
    aimDir: finalAim,
    power: finalPower,
    cuePlacementPos: chosenCuePlacement,
    kind: bestCandidate.kind,
    targetBallId: bestCandidate.targetBallId,
    reason: bestCandidate.label,
    estimatedScore: bestScore,
  };
}
