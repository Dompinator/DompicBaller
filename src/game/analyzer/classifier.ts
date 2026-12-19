import { BALL_SPECS } from '../config';
import type { MoveClassificationCode, ShotRecord, TableGeometry } from '../types';
import { findVerifiedBestAlternative } from './alternativeFinder';
import { evaluateTablePosition } from './positionEvaluator';
import type {
  AlternativeShot,
  MissedBrilliantInfo,
  PositionEvaluation,
  ShotTacticalFacts,
} from './types';
import type { RulesConfig } from '../types';

function isLegalObjectGroup(ballId: number, record: ShotRecord): boolean {
  const g = BALL_SPECS[ballId]?.group;
  if (g === 'cue' || g === 'eight') return false;
  if (record.startingGameState.tableOpen) return true;
  const myGroup = record.startingGameState.groups[record.player];
  if (myGroup === 'solids') return g === 'solid';
  if (myGroup === 'stripes') return g === 'stripe';
  return false;
}

/** Extracts real tactical facts directly from the recorded physics event stream */
export function extractShotTacticalFacts(
  record: ShotRecord,
  evalBefore: PositionEvaluation,
  evalAfter: PositionEvaluation,
): ShotTacticalFacts {
  const legalPocketedIds: number[] = [];
  const opponentPocketedIds: number[] = [];
  let pocketedCue = false;
  let pocketedEight = false;

  for (const p of record.pocketedBalls) {
    if (p.ballId === 0) pocketedCue = true;
    else if (p.ballId === 8) pocketedEight = true;
    else if (isLegalObjectGroup(p.ballId, record)) legalPocketedIds.push(p.ballId);
    else opponentPocketedIds.push(p.ballId);
  }

  // Analyze exact collision order for combo / carom / bank detection
  const objectBallsHit = new Set<number>();
  const ballCushionBeforePocket = new Set<number>();
  const bankPocketIds: number[] = [];
  let comboChainLength = 0;

  // Walk the ordered physics event stream up to each pocket event
  for (const ev of record.events) {
    if (ev.type === 'ball_collision') {
      if (ev.ballA !== 0 && ev.ballB !== 0) {
        comboChainLength++;
      }
      if (ev.ballA !== 0) objectBallsHit.add(ev.ballA);
      if (ev.ballB !== 0) objectBallsHit.add(ev.ballB);
    } else if (ev.type === 'cushion_collision') {
      if (ev.ballId !== 0) {
        ballCushionBeforePocket.add(ev.ballId);
      }
    } else if (ev.type === 'pocket') {
      if (
        ev.ballId !== 0 &&
        ballCushionBeforePocket.has(ev.ballId) &&
        (isLegalObjectGroup(ev.ballId, record) || ev.ballId === 8)
      ) {
        bankPocketIds.push(ev.ballId);
      }
    }
  }

  const isBank = bankPocketIds.length > 0 && !record.isBreakShot;
  const isCombo =
    !record.isBreakShot &&
    (legalPocketedIds.length > 0 || pocketedEight) &&
    comboChainLength >= 1 &&
    record.firstBallContact !== null &&
    !legalPocketedIds.includes(record.firstBallContact) &&
    !(pocketedEight && record.firstBallContact === 8);
  const isCarom =
    !record.isBreakShot &&
    !isCombo &&
    comboChainLength >= 1 &&
    (legalPocketedIds.length > 0 || pocketedEight);

  // Measure technical difficulty of the executed shot from real starting geometry
  let difficulty = 0.25;
  if (evalBefore.bestTarget && record.firstBallContact !== null) {
    const cue = record.startingBalls.find((b) => b.id === 0);
    const hitBall = record.startingBalls.find((b) => b.id === record.firstBallContact);
    if (cue && hitBall) {
      const dist = Math.hypot(hitBall.pos.x - cue.pos.x, hitBall.pos.z - cue.pos.z);
      const distDiff = Math.min(0.45, dist / 2.2 * 0.45);
      // Compare actual aim direction against straight line cue->ball (approximates cut thinness)
      const cbx = hitBall.pos.x - cue.pos.x;
      const cbz = hitBall.pos.z - cue.pos.z;
      const cbLen = Math.hypot(cbx, cbz) || 1;
      const alignDot = Math.abs(
        (record.aimDirection.x * cbx + record.aimDirection.z * cbz) / cbLen,
      );
      const cutDiff = Math.min(0.35, (1 - alignDot) * 1.4);
      difficulty = Math.min(1, 0.2 + distDiff + cutDiff);
    }
  }
  if (isBank) difficulty = Math.min(1, difficulty + 0.34);
  if (isCombo) difficulty = Math.min(1, difficulty + 0.28);
  if (evalBefore.bestPotEase < 0.22 && (legalPocketedIds.length > 0 || pocketedEight)) {
    difficulty = Math.min(1, difficulty + 0.22);
  }
  if (record.isBreakShot) difficulty = 0.25;

  const hasFoul = record.fouls.length > 0;
  const madeNothing = legalPocketedIds.length === 0 && !pocketedEight;
  const immediateSwing = evalAfter.winProbability - evalBefore.winProbability;

  // Detect effective safety: clean legal hit, didn't pocket, left opponent with poor pot ease or snookered
  const isEffectiveSafety =
    !record.isBreakShot &&
    !hasFoul &&
    madeNothing &&
    opponentPocketedIds.length === 0 &&
    evalAfter.oppBestPotEase < 0.28 &&
    (evalBefore.bestPotEase < 0.34 || immediateSwing >= -0.02);

  // Sacrifice / control setup: deliberately gave up a low-value shot or chose position over greedy pot
  const isSacrificeOrControl =
    !record.isBreakShot &&
    !hasFoul &&
    (isEffectiveSafety ||
      (legalPocketedIds.length === 0 &&
        !evalBefore.hasClearLegalHit &&
        evalAfter.oppBestPotEase < 0.25));

  return {
    isBreakShot: record.isBreakShot,
    isCombo,
    isBank,
    isCarom,
    isEffectiveSafety,
    isSacrificeOrControl,
    difficulty,
    legalPocketedIds,
    opponentPocketedIds,
    pocketedCue,
    pocketedEight,
    hasFoul,
    bankPocketIds,
    comboChainLength,
    potEaseBefore: evalBefore.bestPotEase,
    potEaseAfter: evalAfter.bestPotEase,
    oppPotEaseAfter: evalAfter.oppBestPotEase,
    immediateSwing,
    realizedSequenceSwing: immediateSwing,
    provenSequenceShotNumbers: [],
  };
}

export interface ClassificationOutput {
  classification: MoveClassificationCode;
  shotTag: string;
  missedBrilliant: MissedBrilliantInfo | null;
  brilliantProof: string | null;
}

/**
 * Classifies a shot strictly according to Dompic Billiards' 6-tier retrospective system.
 * GOLDEN RULE: A BRILLIANT (!!) is NEVER awarded for potential alone. It MUST be proven
 * by actual successful follow-up gameplay recorded in the match.
 */
export function classifyShotRetrospectively(params: {
  index: number;
  allRecords: readonly ShotRecord[];
  allEvalBefore: PositionEvaluation[];
  allEvalAfter: PositionEvaluation[];
  allPlayer1WinAfter: number[];
  facts: ShotTacticalFacts;
  bestAlternative: AlternativeShot | null;
  table: TableGeometry;
  rulesConfig: RulesConfig;
}): ClassificationOutput {
  const {
    index,
    allRecords,
    allEvalBefore,
    allEvalAfter,
    allPlayer1WinAfter,
    facts,
    bestAlternative,
    table,
    rulesConfig,
  } = params;

  const record = allRecords[index];
  const shooter = record.player;
  const evalBefore = allEvalBefore[index];
  const evalAfter = allEvalAfter[index];
  const swing = facts.immediateSwing;

  const gapToBestAlt = bestAlternative
    ? bestAlternative.resultingWinProb - evalAfter.winProbability
    : 0;

  const nextRec = allRecords[index + 1] ?? null;
  const next2Rec = allRecords[index + 2] ?? null;

  // ---------- Measure ACTUAL follow-up outcome from shooter's perspective ----------
  const p1ProbOf = (p1Prob: number) => (shooter === 1 ? p1Prob : 1 - p1Prob);

  // Look up to 3 plies ahead to see what the shooter ACTUALLY achieved after this shot
  let realizedSeqSwing = swing;
  const provenSeq: number[] = [];
  let shooterCapitalizedLater = false;
  let shooterWonSoon = record.resultingGameState.winner === shooter;
  let opponentFailedNext = false;
  let opponentPunishedNext = false;

  if (nextRec) {
    const nextIsShooter = nextRec.player === shooter;
    const nextPocketedLegal = nextRec.pocketedBalls.some((p) =>
      p.ballId !== 0 && isLegalObjectGroup(p.ballId, nextRec),
    );
    const nextWonByNext = nextRec.resultingGameState.winner === nextRec.player;

    if (nextIsShooter) {
      // Continuing turn: did the shooter actually pocket or win on the follow-up?
      if (nextRec.fouls.length === 0 && (nextPocketedLegal || nextWonByNext)) {
        shooterCapitalizedLater = true;
        provenSeq.push(nextRec.shotNumber);
        realizedSeqSwing = Math.max(
          realizedSeqSwing,
          p1ProbOf(allPlayer1WinAfter[index + 1]) - evalBefore.winProbability,
        );
        if (nextWonByNext) shooterWonSoon = true;

        // Check one further continuing shot in the run
        if (next2Rec && next2Rec.player === shooter && next2Rec.fouls.length === 0) {
          const n2Made = next2Rec.pocketedBalls.some((p) =>
            p.ballId !== 0 && isLegalObjectGroup(p.ballId, next2Rec),
          );
          if (n2Made || next2Rec.resultingGameState.winner === shooter) {
            provenSeq.push(next2Rec.shotNumber);
            realizedSeqSwing = Math.max(
              realizedSeqSwing,
              p1ProbOf(allPlayer1WinAfter[index + 2]) - evalBefore.winProbability,
            );
            if (next2Rec.resultingGameState.winner === shooter) shooterWonSoon = true;
          }
        }
      }
    } else {
      // Safety / turn switch: did the opponent actually struggle or foul?
      const oppScored = nextRec.pocketedBalls.some((p) =>
        p.ballId !== 0 && isLegalObjectGroup(p.ballId, nextRec),
      );
      if (nextRec.fouls.length > 0 || !oppScored) {
        opponentFailedNext = true;
        // And did the shooter then capitalize when regaining the table?
        if (next2Rec && next2Rec.player === shooter && next2Rec.fouls.length === 0) {
          const s2Made = next2Rec.pocketedBalls.some((p) =>
            p.ballId !== 0 && isLegalObjectGroup(p.ballId, next2Rec),
          );
          const s2Won = next2Rec.resultingGameState.winner === shooter;
          if (s2Made || s2Won) {
            shooterCapitalizedLater = true;
            provenSeq.push(nextRec.shotNumber, next2Rec.shotNumber);
            realizedSeqSwing = Math.max(
              realizedSeqSwing,
              p1ProbOf(allPlayer1WinAfter[index + 2]) - evalBefore.winProbability,
            );
            if (s2Won) shooterWonSoon = true;
          }
        }
      } else {
        opponentPunishedNext = oppScored && (allEvalAfter[index + 1].winProbability >= 0.65 || nextWonByNext);
      }
    }
  }

  facts.realizedSequenceSwing = realizedSeqSwing;
  facts.provenSequenceShotNumbers = provenSeq;

  // ---------- 1. TOTAL FUCK UP (??? / BLACK) — Rare catastrophic errors ----------
  if (record.turnOutcome === 'loss') {
    if (evalBefore.winProbability >= 0.25) {
      return {
        classification: 'TOTAL_FUCK_UP',
        shotTag: facts.pocketedEight ? 'Catastrophic 8-Ball Error' : 'Game-Losing Foul',
        missedBrilliant: null,
        brilliantProof: null,
      };
    }
    return {
      classification: 'BLUNDER',
      shotTag: 'Decisive Loss',
      missedBrilliant: null,
      brilliantProof: null,
    };
  }

  if (
    facts.hasFoul &&
    (swing <= -0.32 ||
      (opponentPunishedNext && swing <= -0.20) ||
      (facts.opponentPocketedIds.length > 0 && swing <= -0.24))
  ) {
    return {
      classification: 'TOTAL_FUCK_UP',
      shotTag: facts.pocketedCue ? 'Catastrophic Scratch' : 'Catastrophic Foul',
      missedBrilliant: null,
      brilliantProof: null,
    };
  }

  if (!record.isBreakShot && swing <= -0.36 && opponentPunishedNext) {
    return {
      classification: 'TOTAL_FUCK_UP',
      shotTag: 'Game-Throwing Mistake',
      missedBrilliant: null,
      brilliantProof: null,
    };
  }

  // ---------- 2. BLUNDER (?? / RED) — Serious mistakes ----------
  if (facts.hasFoul && swing <= -0.11) {
    return {
      classification: 'BLUNDER',
      shotTag: facts.pocketedCue
        ? 'Scratch Foul'
        : record.fouls[0]?.code === 'wrong_first_ball'
          ? 'Wrong Ball First'
          : record.fouls[0]?.code === 'no_hit'
            ? 'Missed All Balls'
            : 'Table Foul',
      missedBrilliant: null,
      brilliantProof: null,
    };
  }

  if (facts.opponentPocketedIds.length > 0 && !facts.hasFoul && swing <= -0.10) {
    return {
      classification: 'BLUNDER',
      shotTag: 'Pocketed Opponent Ball',
      missedBrilliant: null,
      brilliantProof: null,
    };
  }

  if (!record.isBreakShot && !facts.hasFoul) {
    const missedEasyWin =
      bestAlternative?.kind === 'eight_win' && bestAlternative.verified && evalAfter.winProbability < 0.72;
    if (missedEasyWin) {
      return {
        classification: 'BLUNDER',
        shotTag: 'Missed Match Winner',
        missedBrilliant: null,
        brilliantProof: null,
      };
    }
    if (swing <= -0.22 && gapToBestAlt >= 0.16) {
      return {
        classification: 'BLUNDER',
        shotTag: 'Costly Position Mistake',
        missedBrilliant: null,
        brilliantProof: null,
      };
    }
    if (facts.legalPocketedIds.length === 0 && !facts.isEffectiveSafety && opponentPunishedNext && gapToBestAlt >= 0.22) {
      return {
        classification: 'BLUNDER',
        shotTag: 'Left Easy Runout',
        missedBrilliant: null,
        brilliantProof: null,
      };
    }
  }

  // ---------- 3. BRILLIANT (!! / BRIGHT TURQUOISE) — BETTER THAN BEST ----------
  // Strict rules:
  //   • A BRILLIANT can NEVER have a better alternative (no SHOW BETTER SHOT!).
  //   • Hitting the final 8-ball is just a normal WIN (GOOD), never BRILLIANT.
  //   • It must truly turn the game around or create an unstoppable win through:
  //     (a) an extraordinary multi-ball chain/clearance (>=2 balls dropped or multi-bounce combo/carom)
  //         that flips a real deficit or locks the game into a commanding/unstoppable win,
  //     (b) an OP defensive sacrifice that leaves the opponent helpless (< 0.16 ease), forces a miss/foul,
  //         and leads straight into a decisive winning swing, OR
  //     (c) a truly hidden multi-ball combination or bank shot from a losing/tight position
  //         that leaves the opponent unable to stop the victory.
  const noBetterAlternative = bestAlternative === null;
  const isFinalEightWin = record.resultingGameState.winner === shooter && facts.pocketedEight;
  const wasBehindOrTight =
    evalBefore.winProbability <= 0.48 || evalBefore.remainingOwn > evalBefore.remainingOpp;
  const opponentCannotStop =
    evalAfter.winProbability >= 0.80 ||
    shooterWonSoon ||
    (evalAfter.oppBestPotEase < 0.18 && evalAfter.winProbability >= 0.72);
  const bigMultiBallChain =
    facts.legalPocketedIds.length >= 3 ||
    (facts.legalPocketedIds.length >= 2 && (facts.comboChainLength >= 1 || facts.isBank || wasBehindOrTight));

  const isOpSacrificeLockout =
    !record.isBreakShot &&
    !facts.hasFoul &&
    noBetterAlternative &&
    facts.isSacrificeOrControl &&
    evalAfter.oppBestPotEase < 0.16 &&
    opponentFailedNext &&
    shooterCapitalizedLater &&
    realizedSeqSwing >= 0.28 &&
    (opponentCannotStop || evalAfter.winProbability >= 0.70);

  const isExtraordinaryTurnaround =
    !record.isBreakShot &&
    !facts.hasFoul &&
    noBetterAlternative &&
    !isFinalEightWin &&
    (bigMultiBallChain ||
      ((facts.isCombo || facts.isBank || facts.isCarom) &&
        facts.comboChainLength >= 1 &&
        wasBehindOrTight)) &&
    (realizedSeqSwing >= 0.34 || (bigMultiBallChain && opponentCannotStop)) &&
    (opponentCannotStop || evalAfter.winProbability >= 0.76);

  // Only a genuinely hidden multi-ball combination or bank winner from behind/tight spot (never a normal 8-ball pot)
  const isUnstoppableHiddenWinner =
    isFinalEightWin &&
    !record.isBreakShot &&
    !facts.hasFoul &&
    noBetterAlternative &&
    (facts.comboChainLength >= 2 || (facts.isCombo && wasBehindOrTight) || (facts.isBank && evalBefore.winProbability <= 0.42));

  // Keep missed-Brilliant detection strictly focused on genuinely clever setups (not routine pots)
  const isSuperWellDoneSetup =
    !record.isBreakShot &&
    !facts.hasFoul &&
    !isFinalEightWin &&
    facts.legalPocketedIds.length > 0 &&
    (facts.legalPocketedIds.length >= 2 ||
      facts.isCombo ||
      facts.isBank ||
      evalAfter.bestPotEase - evalBefore.bestPotEase >= 0.22);
  const strategicSetupQualifies =
    isSuperWellDoneSetup || (facts.isSacrificeOrControl && evalAfter.oppBestPotEase < 0.22);

  if (isOpSacrificeLockout || isExtraordinaryTurnaround || isUnstoppableHiddenWinner) {
    const madeCount = facts.legalPocketedIds.length;
    const proofText = isUnstoppableHiddenWinner
      ? `An unstoppable hidden ${facts.isCombo ? 'chain combination' : 'bank'} turned the table straight into victory with no answer left.`
      : isOpSacrificeLockout
        ? `An extraordinary sacrifice locked out your opponent on Shot #${provenSeq[0]} and set up a decisive +${Math.round(realizedSeqSwing * 100)}% turnaround.`
        : `A game-turning ${madeCount >= 2 ? `${madeCount}-ball chain` : facts.isCombo ? 'combination' : 'bank'} cleared the pressure and left an unstoppable finish (+${Math.round(realizedSeqSwing * 100)}% swing).`;

    return {
      classification: 'BRILLIANT',
      shotTag: isUnstoppableHiddenWinner
        ? 'Unstoppable Hidden Winner'
        : isOpSacrificeLockout
          ? 'Lockout Sacrifice'
          : madeCount >= 2
            ? `${madeCount}-Ball Turnaround`
            : 'Unstoppable Sequence',
      missedBrilliant: null,
      brilliantProof: proofText,
    };
  }

  // ---------- 4. Check MISSED BRILLIANT OPPORTUNITY on a Clever setup ----------
  // If the shot created a strong strategic setup, but the shooter MISSED the winning/decisive follow-up!
  let missedBrilliant: MissedBrilliantInfo | null = null;
  if (
    strategicSetupQualifies &&
    !shooterCapitalizedLater &&
    nextRec &&
    nextRec.player === shooter &&
    !record.resultingGameState.winner
  ) {
    const nextEvalBefore = allEvalBefore[index + 1];
    const nextEvalAfter = allEvalAfter[index + 1];
    const nextMissedAlt = findVerifiedBestAlternative({
      startingBalls: nextRec.startingBalls,
      player: shooter,
      groups: nextRec.startingGameState.groups,
      tableOpen: nextRec.startingGameState.tableOpen,
      isBreakShot: false,
      ballInHand: nextRec.wasBallInHand,
      kitchenOnly: false,
      evalBefore: nextEvalBefore.winProbability,
      physicsConfig: nextRec.physicsConfig,
      rulesConfig,
      table,
      maxSimulated: 6,
      actualAimDir: nextRec.aimDirection,
      actualFirstBallContact: nextRec.firstBallContact,
      actualHadFoul: nextRec.fouls.length > 0,
      actualPocketedOwn: nextRec.pocketedBalls.some((p) => p.ballId !== 0 && isLegalObjectGroup(p.ballId, nextRec)),
      actualEvalAfter: nextEvalAfter.winProbability,
      actualOppEaseAfter: nextEvalAfter.oppBestPotEase,
      actualNextPotEaseAfter: nextEvalAfter.bestPotEase,
    });

    if (
      nextMissedAlt &&
      nextMissedAlt.verified &&
      (nextMissedAlt.pocketedEight ||
        (nextMissedAlt.pocketedOwnIds.length > 0 &&
          nextMissedAlt.resultingWinProb - nextEvalAfter.winProbability >= 0.14 &&
          nextMissedAlt.resultingWinProb - evalBefore.winProbability >= 0.20))
    ) {
      missedBrilliant = {
        headline: 'Missed Brilliant (!!)',
        explanation: `Clever setup! This could have been a Brilliant (!!) move if you had followed up with "${nextMissedAlt.label}" on Shot #${nextRec.shotNumber}. That would have turned the game around.`,
        missedFollowUpShotNumber: nextRec.shotNumber,
        alternative: nextMissedAlt,
      };
    }
  }

  // ---------- 5. AMAZING (! / BLUE) — Rare, difficult, high-precision executed shot ----------
  if (
    !record.isBreakShot &&
    !facts.hasFoul &&
    (facts.legalPocketedIds.length > 0 || (facts.pocketedEight && record.resultingGameState.winner === shooter)) &&
    (facts.isCombo ||
      facts.isBank ||
      (facts.difficulty >= 0.61 && swing >= 0.06))
  ) {
    return {
      classification: 'AMAZING',
      shotTag: facts.isBank
        ? 'Bank Shot'
        : facts.isCombo
          ? 'Combination Shot'
          : 'Precision Cut Shot',
      missedBrilliant,
      brilliantProof: null,
    };
  }

  // ---------- 6. CLEVER (C! / YELLOW) — Strategic thinking, positioning, or missed Brilliant setup ----------
  const positionGain = evalAfter.bestPotEase - evalBefore.bestPotEase;
  if (
    missedBrilliant !== null ||
    (!record.isBreakShot &&
      !facts.hasFoul &&
      (facts.isEffectiveSafety ||
        facts.isCarom ||
        facts.legalPocketedIds.length >= 2 ||
        (facts.legalPocketedIds.length > 0 && positionGain >= 0.11) ||
        (facts.isSacrificeOrControl && opponentFailedNext)))
  ) {
    const tag = missedBrilliant
      ? 'Setup (Missed Follow-Up)'
      : facts.isEffectiveSafety
        ? 'Smart Safety'
        : facts.legalPocketedIds.length >= 2
          ? 'Multi-Ball Clearance'
          : facts.isCarom
            ? 'Cluster / Carom Play'
            : 'Positional Setup';
    return {
      classification: 'CLEVER',
      shotTag: tag,
      missedBrilliant,
      brilliantProof: null,
    };
  }

  // ---------- 7. GOOD (✪ / GREEN) — Solid, sensible execution ----------
  if (record.isBreakShot) {
    return {
      classification: facts.hasFoul ? 'BLUNDER' : 'GOOD',
      shotTag: facts.hasFoul
        ? 'Break Foul'
        : facts.legalPocketedIds.length > 0
          ? 'Productive Break'
          : 'Legal Break',
      missedBrilliant: null,
      brilliantProof: null,
    };
  }

  if (facts.legalPocketedIds.length > 0 || record.resultingGameState.winner === shooter) {
    return {
      classification: 'GOOD',
      shotTag: record.resultingGameState.winner === shooter ? 'Winning 8-Ball' : 'Clean Pocket',
      missedBrilliant: null,
      brilliantProof: null,
    };
  }

  // Tough non-foul miss that didn't hand away a massive swing
  if (facts.hasFoul) {
    return {
      classification: 'BLUNDER',
      shotTag: 'Foul',
      missedBrilliant: null,
      brilliantProof: null,
    };
  }

  return {
    classification: 'GOOD',
    shotTag: swing >= -0.05 ? 'Solid Attempt' : 'Controlled Turn',
    missedBrilliant: null,
    brilliantProof: null,
  };
}
