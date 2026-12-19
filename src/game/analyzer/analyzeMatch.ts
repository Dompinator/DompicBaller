import type {
  MoveClassificationCode,
  PlayerId,
  RulesConfig,
  ShotRecord,
  TableGeometry,
} from '../types';
import { findVerifiedBestAlternative } from './alternativeFinder';
import { classifyShotRetrospectively, extractShotTacticalFacts } from './classifier';
import { generateCoachCommentary } from './commentary';
import { evaluateTablePosition } from './positionEvaluator';
import { buildShotReplay } from './replayEngine';
import type {
  AnalyzedShot,
  MatchAnalysisReport,
  PlayerAnalysisSummary,
  PositionEvaluation,
} from './types';

function emptyCounts(): Record<MoveClassificationCode, number> {
  return {
    TOTAL_FUCK_UP: 0,
    BLUNDER: 0,
    GOOD: 0,
    CLEVER: 0,
    AMAZING: 0,
    BRILLIANT: 0,
  };
}

/**
 * Full retrospective post-match analyzer.
 * Runs deterministically on the completed match's recorded ShotRecord array:
 * 1. Re-simulates every shot to verify deterministic replay & build smooth frames.
 * 2. Evaluates table position before & after every shot (and initial rack).
 * 3. Generates & physics-verifies candidate alternatives for meaningful shots.
 * 4. Applies the strict 6-tier classifier using actual follow-up sequence outcomes.
 * 5. Detects verified Missed Brilliant Opportunities & generates coach commentary.
 */
export function analyzeMatch(params: {
  records: readonly ShotRecord[];
  rackSeed: number;
  winner: PlayerId | null;
  winReason: string | null;
  table: TableGeometry;
  rulesConfig: RulesConfig;
}): MatchAnalysisReport {
  const { records, rackSeed, winner, winReason, table, rulesConfig } = params;

  if (records.length === 0) {
    const emptySummary = (player: PlayerId): PlayerAnalysisSummary => ({
      player,
      group: null,
      shotsPlayed: 0,
      ballsPocketed: 0,
      foulsCommitted: 0,
      counts: emptyCounts(),
      missedBrilliants: 0,
      decisionScore: 0,
      strongestShotNumber: null,
      weakestShotNumber: null,
    });
    return {
      analyzedAt: Date.now(),
      rackSeed,
      winner,
      winReason,
      totalShots: 0,
      initialPlayer1WinProb: 0.5,
      shots: [],
      playerSummaries: { 1: emptySummary(1), 2: emptySummary(2) },
      brilliantShotNumbers: [],
      keyMomentShotNumbers: [],
      missedBrilliantCount: 0,
      matchHeadline: 'No Shots Recorded',
      matchSummary: 'Complete a match to generate a full post-match review.',
      deterministicVerifiedCount: 0,
    };
  }

  // Pass 1: Evaluate position BEFORE and AFTER every shot & build replay traces
  const evalBeforeList: PositionEvaluation[] = [];
  const evalAfterList: PositionEvaluation[] = [];
  const p1WinProbAfterList: number[] = [];
  const replayTraces = records.map((rec) => buildShotReplay(rec, table));

  const first = records[0];
  const initialEvalP1 = evaluateTablePosition({
    balls: first.startingBalls,
    perspectivePlayer: 1,
    turnPlayer: first.player,
    groups: first.startingGameState.groups,
    tableOpen: first.startingGameState.tableOpen,
    ballInHandForTurn: first.wasBallInHand,
    table,
    ballRadius: first.physicsConfig.ballRadius,
  });

  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    const evalBefore = evaluateTablePosition({
      balls: rec.startingBalls,
      perspectivePlayer: rec.player,
      turnPlayer: rec.player,
      groups: rec.startingGameState.groups,
      tableOpen: rec.startingGameState.tableOpen,
      ballInHandForTurn: rec.wasBallInHand,
      table,
      ballRadius: rec.physicsConfig.ballRadius,
    });
    const evalAfter = evaluateTablePosition({
      balls: rec.finalBalls,
      perspectivePlayer: rec.player,
      turnPlayer: rec.resultingGameState.currentPlayer,
      groups: rec.resultingGameState.groups,
      tableOpen: rec.resultingGameState.tableOpen,
      ballInHandForTurn: rec.resultingGameState.ballInHand,
      table,
      ballRadius: rec.physicsConfig.ballRadius,
      winner: rec.resultingGameState.winner,
    });

    evalBeforeList.push(evalBefore);
    evalAfterList.push(evalAfter);
    p1WinProbAfterList.push(rec.player === 1 ? evalAfter.winProbability : 1 - evalAfter.winProbability);
  }

  // Pass 2: Extract tactical facts, verify alternatives via headless physics, classify with follow-up lookahead
  const analyzedShots: AnalyzedShot[] = [];
  let deterministicVerifiedCount = 0;

  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    const replay = replayTraces[i];
    if (replay.verifiedDeterministic) deterministicVerifiedCount++;

    const evalBefore = evalBeforeList[i];
    const evalAfter = evalAfterList[i];
    const facts = extractShotTacticalFacts(rec, evalBefore, evalAfter);

    // Run verified alternative search on non-break shots where the shooter didn't already win the rack
    const shouldSearchAlternatives =
      !rec.isBreakShot && rec.resultingGameState.winner !== rec.player;

    const bestAltRaw = shouldSearchAlternatives
      ? findVerifiedBestAlternative({
          startingBalls: rec.startingBalls,
          player: rec.player,
          groups: rec.startingGameState.groups,
          tableOpen: rec.startingGameState.tableOpen,
          isBreakShot: rec.isBreakShot,
          ballInHand: rec.wasBallInHand,
          kitchenOnly: false,
          evalBefore: evalBefore.winProbability,
          physicsConfig: rec.physicsConfig,
          rulesConfig,
          table,
          maxSimulated: facts.hasFoul || facts.legalPocketedIds.length === 0 ? 9 : 6,
          actualAimDir: rec.aimDirection,
          actualFirstBallContact: rec.firstBallContact,
          actualHadFoul: facts.hasFoul,
          actualPocketedOwn: facts.legalPocketedIds.length > 0,
          actualPocketedOpp: facts.opponentPocketedIds.length > 0,
          actualEvalAfter: evalAfter.winProbability,
          actualOppEaseAfter: evalAfter.oppBestPotEase,
          actualNextPotEaseAfter: evalAfter.bestPotEase,
        })
      : null;

    // Only surface an alternative if it is genuinely better — never force one!
    const isMateriallyBetter = Boolean(
      bestAltRaw &&
        (bestAltRaw.resultingWinProb > evalAfter.winProbability + 0.06 ||
          bestAltRaw.kind === 'eight_win' ||
          (facts.hasFoul && !bestAltRaw.fouled) ||
          (facts.legalPocketedIds.length > 0 &&
            bestAltRaw.pocketedOwnIds.length > 0 &&
            bestAltRaw.nextPotEase > evalAfter.bestPotEase + 0.14 &&
            bestAltRaw.resultingWinProb >= evalAfter.winProbability + 0.03) ||
          (facts.legalPocketedIds.length === 0 &&
            bestAltRaw.kind === 'safety' &&
            bestAltRaw.oppBestPotEaseAfter < evalAfter.oppBestPotEase - 0.18 &&
            bestAltRaw.resultingWinProb >= evalAfter.winProbability + 0.03)),
    );
    const bestAlternative = isMateriallyBetter ? bestAltRaw : null;

    const { classification, shotTag, missedBrilliant, brilliantProof } =
      classifyShotRetrospectively({
        index: i,
        allRecords: records,
        allEvalBefore: evalBeforeList,
        allEvalAfter: evalAfterList,
        allPlayer1WinAfter: p1WinProbAfterList,
        facts,
        bestAlternative,
        table,
        rulesConfig,
      });

    const { commentary, tip } = generateCoachCommentary({
      record: rec,
      classification,
      facts,
      bestAlternative,
      missedBrilliant,
      brilliantProof,
      swing: facts.immediateSwing,
    });

    analyzedShots.push({
      shotNumber: rec.shotNumber,
      player: rec.player,
      record: rec,
      classification,
      evalBefore: evalBefore.winProbability,
      evalAfter: evalAfter.winProbability,
      player1WinProbAfter: p1WinProbAfterList[i],
      swing: facts.immediateSwing,
      shotTag,
      facts,
      bestAlternative,
      missedBrilliant,
      brilliantProof,
      coachCommentary: commentary,
      coachTip: tip,
      replay,
    });
  }

  // Pass 3: Aggregate per-player summaries & key match moments
  const lastGroups = records[records.length - 1].resultingGameState.groups;

  const buildSummary = (player: PlayerId): PlayerAnalysisSummary => {
    const pShots = analyzedShots.filter((s) => s.player === player);
    const counts = emptyCounts();
    let ballsPocketed = 0;
    let foulsCommitted = 0;
    let missedBrilliants = 0;
    let scoreTotal = 0;

    let strongest: AnalyzedShot | null = null;
    let weakest: AnalyzedShot | null = null;

    const classScoreMap: Record<MoveClassificationCode, number> = {
      BRILLIANT: 100,
      AMAZING: 96,
      CLEVER: 90,
      GOOD: 78,
      BLUNDER: 34,
      TOTAL_FUCK_UP: 8,
    };

    for (const s of pShots) {
      counts[s.classification]++;
      ballsPocketed += s.facts.legalPocketedIds.length;
      if (s.record.resultingGameState.winner === player && s.facts.pocketedEight) {
        ballsPocketed++;
      }
      if (s.facts.hasFoul) foulsCommitted++;
      if (s.missedBrilliant) missedBrilliants++;
      scoreTotal += classScoreMap[s.classification];

      if (!strongest || s.swing > strongest.swing) strongest = s;
      if (!weakest || s.swing < weakest.swing) weakest = s;
    }

    return {
      player,
      group: lastGroups[player],
      shotsPlayed: pShots.length,
      ballsPocketed,
      foulsCommitted,
      counts,
      missedBrilliants,
      decisionScore: pShots.length > 0 ? Math.round(scoreTotal / pShots.length) : 0,
      strongestShotNumber: strongest?.shotNumber ?? null,
      weakestShotNumber: weakest?.shotNumber ?? null,
    };
  };

  const p1Summary = buildSummary(1);
  const p2Summary = buildSummary(2);

  const brilliantShotNumbers = analyzedShots
    .filter((s) => s.classification === 'BRILLIANT')
    .map((s) => s.shotNumber);

  const missedBrilliantCount = analyzedShots.filter((s) => s.missedBrilliant !== null).length;

  // Pick top turning points by absolute win probability swing
  const keyMomentShotNumbers = [...analyzedShots]
    .sort((a, b) => Math.abs(b.swing) - Math.abs(a.swing))
    .slice(0, 3)
    .map((s) => s.shotNumber)
    .sort((a, b) => a - b);

  // Coach match headline & summary
  let matchHeadline: string;
  if (brilliantShotNumbers.length > 0) {
    matchHeadline = `A Brilliant Performance — Player ${winner ?? 1} Claims the Rack`;
  } else if (missedBrilliantCount > 0) {
    matchHeadline = `Missed Opportunities Decided the Match`;
  } else if (p1Summary.counts.BLUNDER + p2Summary.counts.BLUNDER + p1Summary.counts.TOTAL_FUCK_UP + p2Summary.counts.TOTAL_FUCK_UP >= 4) {
    matchHeadline = `A Tense Rack of Momentum Swings`;
  } else {
    matchHeadline = `Clean Tactical Play — Player ${winner ?? 1} Takes the Win`;
  }

  const winLine = winReason ?? `Completed in ${records.length} shots.`;
  const extraParts: string[] = [];
  if (brilliantShotNumbers.length > 0) {
    extraParts.push(
      `${brilliantShotNumbers.length} verified BRILLIANT sequence${brilliantShotNumbers.length === 1 ? '' : 's'} (#${brilliantShotNumbers.join(', #')}).`,
    );
  }
  if (missedBrilliantCount > 0) {
    extraParts.push(
      `${missedBrilliantCount} missed Brilliant opportunit${missedBrilliantCount === 1 ? 'y' : 'ies'} found.`,
    );
  }
  const matchSummary = `${winLine} ${extraParts.join(' ')}`.trim();

  return {
    analyzedAt: Date.now(),
    rackSeed,
    winner,
    winReason,
    totalShots: records.length,
    initialPlayer1WinProb: initialEvalP1.winProbability,
    shots: analyzedShots,
    playerSummaries: { 1: p1Summary, 2: p2Summary },
    brilliantShotNumbers,
    keyMomentShotNumbers,
    missedBrilliantCount,
    matchHeadline,
    matchSummary,
    deterministicVerifiedCount,
  };
}
