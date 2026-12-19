import { BALL_SPECS } from '../config';
import type {
  BallState,
  FoulRecord,
  MatchState,
  PhysicsEvent,
  PlayerGroup,
  PlayerId,
  RulesConfig,
  TurnOutcome,
} from '../types';

export interface ShotEvaluationResult {
  nextState: MatchState;
  fouls: FoulRecord[];
  firstBallContact: number | null;
  assignedGroupOnShot: PlayerGroup;
  turnOutcome: TurnOutcome;
  summary: string;
  needsCueRespot: boolean;
  needsEightRespot: boolean;
  pocketedBalls: Array<{ ballId: number; pocketId: string; time: number }>;
}

function otherPlayer(player: PlayerId): PlayerId {
  return player === 1 ? 2 : 1;
}

function matchesGroup(ballId: number, group: PlayerGroup): boolean {
  const g = BALL_SPECS[ballId]?.group;
  if (group === 'solids') return g === 'solid';
  if (group === 'stripes') return g === 'stripe';
  return false;
}

function countRemainingForGroup(balls: BallState[], group: PlayerGroup): number {
  if (!group) return 7;
  let count = 0;
  for (const b of balls) {
    if (!b.pocketed && matchesGroup(b.id, group)) count++;
  }
  return count;
}

/**
 * Evaluates a completed shot according to standard 8-ball pool rules.
 * Pure & deterministic so it can run identically on client, server, or analyzer.
 */
export function evaluateEightBallShot(
  prevState: MatchState,
  ballsBefore: BallState[],
  ballsAfter: BallState[],
  events: PhysicsEvent[],
  config: RulesConfig,
): ShotEvaluationResult {
  const shooter = prevState.currentPlayer;
  const opponent = otherPlayer(shooter);
  const shooterGroupBefore = prevState.groups[shooter];

  // Collect ordered key events from the physics stream
  let firstBallContact: number | null = null;
  let cushionAfterFirstContact = false;
  const railHitObjectBalls = new Set<number>();
  const pocketedBalls: Array<{ ballId: number; pocketId: string; time: number }> = [];

  for (const ev of events) {
    if (ev.type === 'ball_collision') {
      if (firstBallContact === null && (ev.ballA === 0 || ev.ballB === 0)) {
        firstBallContact = ev.ballA === 0 ? ev.ballB : ev.ballA;
      }
    } else if (ev.type === 'cushion_collision') {
      if (firstBallContact !== null) {
        cushionAfterFirstContact = true;
      }
      if (ev.ballId !== 0) {
        railHitObjectBalls.add(ev.ballId);
      }
    } else if (ev.type === 'pocket') {
      pocketedBalls.push({ ballId: ev.ballId, pocketId: ev.pocketId, time: ev.time });
    }
  }

  const cuePocketed = pocketedBalls.some((p) => p.ballId === 0);
  const eightPocketed = pocketedBalls.some((p) => p.ballId === 8);
  const pocketedObjectIds = pocketedBalls
    .map((p) => p.ballId)
    .filter((id) => id !== 0 && id !== 8);
  const pocketedSolids = pocketedObjectIds.filter((id) => BALL_SPECS[id].group === 'solid');
  const pocketedStripes = pocketedObjectIds.filter((id) => BALL_SPECS[id].group === 'stripe');

  // Check how many balls of shooter's group were remaining BEFORE this shot
  const remainingShooterBefore =
    shooterGroupBefore ? countRemainingForGroup(ballsBefore, shooterGroupBefore) : 7;
  const shootingForEight =
    !prevState.tableOpen && shooterGroupBefore !== null && remainingShooterBefore === 0;

  const fouls: FoulRecord[] = [];
  let assignedGroupOnShot: PlayerGroup = null;
  let nextGroups: Record<PlayerId, PlayerGroup> = {
    1: prevState.groups[1],
    2: prevState.groups[2],
  };
  let nextTableOpen = prevState.tableOpen;
  let needsCueRespot = cuePocketed;
  let needsEightRespot = false;

  // ---------- 1. Opening Break Shot ----------
  if (prevState.isBreakShot) {
    if (cuePocketed) {
      fouls.push({
        code: 'scratch',
        message: `Player ${shooter} scratched on the break`,
      });
    }

    const legalBreakMade =
      pocketedObjectIds.length > 0 ||
      eightPocketed ||
      railHitObjectBalls.size >= config.breakMinRails;

    if (!legalBreakMade && firstBallContact === null) {
      fouls.push({
        code: 'no_hit',
        message: `Player ${shooter} missed the rack on the break`,
      });
    } else if (!legalBreakMade) {
      fouls.push({
        code: 'illegal_break',
        message: `Illegal break — fewer than ${config.breakMinRails} object balls reached a cushion`,
      });
    }

    // Handle 8-ball pocketed on break
    if (eightPocketed) {
      if (config.eightBallBreakWins && fouls.length === 0) {
        return {
          nextState: {
            ...prevState,
            phase: 'match_over',
            shotNumber: prevState.shotNumber + 1,
            isBreakShot: false,
            winner: shooter,
            winReason: `Player ${shooter} pocketed the 8-ball on the break.`,
            lastEventMessage: `Player ${shooter} wins on the break!`,
            lastFoul: null,
            pocketedOrder: [...prevState.pocketedOrder, ...pocketedBalls.map((p) => p.ballId)],
          },
          fouls,
          firstBallContact,
          assignedGroupOnShot: null,
          turnOutcome: 'win',
          summary: `P${shooter} pocketed the 8-ball on the break — Win`,
          needsCueRespot: false,
          needsEightRespot: false,
          pocketedBalls,
        };
      }
      // Standard WPA rule: re-spot the 8-ball on the foot spot
      needsEightRespot = true;
    }

    // Standard open table after break (unless configured otherwise)
    if (!config.openTableAfterBreak && fouls.length === 0) {
      if (pocketedSolids.length > 0 && pocketedStripes.length === 0) {
        nextGroups[shooter] = 'solids';
        nextGroups[opponent] = 'stripes';
        nextTableOpen = false;
        assignedGroupOnShot = 'solids';
      } else if (pocketedStripes.length > 0 && pocketedSolids.length === 0) {
        nextGroups[shooter] = 'stripes';
        nextGroups[opponent] = 'solids';
        nextTableOpen = false;
        assignedGroupOnShot = 'stripes';
      }
    }

    const kitchen = config.kitchenOnlyOnBreakScratch && fouls.length > 0;
    const hasFoul = fouls.length > 0;
    const madeObject = pocketedObjectIds.length > 0 || (eightPocketed && !hasFoul);

    let nextPlayer: PlayerId = opponent;
    let ballInHand = false;
    let turnOutcome: TurnOutcome = 'switch_turn';
    let message: string;

    if (hasFoul) {
      nextPlayer = opponent;
      ballInHand = true;
      turnOutcome = kitchen ? 'foul_kitchen_ball_in_hand' : 'foul_ball_in_hand';
      message = kitchen
        ? `${fouls[0].message}. Player ${opponent} has ball-in-hand behind the head string.`
        : `${fouls[0].message}. Player ${opponent} has ball-in-hand.`;
    } else if (madeObject) {
      nextPlayer = shooter;
      turnOutcome = needsEightRespot ? 'respot_eight_continue' : 'continue_turn';
      if (needsEightRespot) {
        message = `8-ball pocketed on break and re-spotted. Player ${shooter} continues.`;
      } else {
        const count = pocketedObjectIds.length;
        message = `Solid break — ${count} ball${count === 1 ? '' : 's'} pocketed. Table open, Player ${shooter} shoots again.`;
      }
    } else {
      nextPlayer = opponent;
      turnOutcome = 'switch_turn';
      message = `Dry break. Table is open — Player ${opponent}'s turn.`;
    }

    return {
      nextState: {
        ...prevState,
        phase: ballInHand ? 'placing_cue' : 'aiming',
        currentPlayer: nextPlayer,
        groups: nextGroups,
        tableOpen: nextTableOpen,
        isBreakShot: false,
        shotNumber: prevState.shotNumber + 1,
        ballInHand,
        kitchenOnly: kitchen,
        lastEventMessage: message,
        lastFoul: fouls[0] ?? null,
        pocketedOrder: [...prevState.pocketedOrder, ...pocketedBalls.map((p) => p.ballId)],
      },
      fouls,
      firstBallContact,
      assignedGroupOnShot,
      turnOutcome,
      summary: hasFoul
        ? `Break foul (${fouls[0].code})`
        : pocketedObjectIds.length > 0
          ? `Break: pocketed ${pocketedObjectIds.join(', ')}`
          : 'Dry break',
      needsCueRespot,
      needsEightRespot,
      pocketedBalls,
    };
  }

  // ---------- 2. Regular Shot Foul Detection ----------
  if (cuePocketed) {
    fouls.push({ code: 'scratch', message: `Player ${shooter} scratched` });
  }

  if (firstBallContact === null) {
    fouls.push({ code: 'no_hit', message: `Player ${shooter} did not hit an object ball` });
  } else {
    const hitGroup = BALL_SPECS[firstBallContact].group;
    if (prevState.tableOpen) {
      if (config.eightBallFoulOnOpenTable && hitGroup === 'eight') {
        fouls.push({
          code: 'wrong_first_ball',
          message: `Player ${shooter} hit the 8-ball first on an open table`,
        });
      }
    } else if (shootingForEight) {
      if (hitGroup !== 'eight') {
        fouls.push({
          code: 'wrong_first_ball',
          message: `Player ${shooter} must strike the 8-ball first`,
        });
      }
    } else if (!matchesGroup(firstBallContact, shooterGroupBefore)) {
      const targetName = shooterGroupBefore === 'solids' ? 'solid' : 'stripe';
      fouls.push({
        code: 'wrong_first_ball',
        message: `Player ${shooter} hit the wrong group first (expected ${targetName})`,
      });
    }
  }

  const anyObjectPocketed = pocketedObjectIds.length > 0 || eightPocketed;
  if (
    config.requireRailAfterContact &&
    firstBallContact !== null &&
    !anyObjectPocketed &&
    !cushionAfterFirstContact
  ) {
    fouls.push({
      code: 'no_rail',
      message: `No ball contacted a cushion after hitting ball ${firstBallContact}`,
    });
  }

  const hasFoul = fouls.length > 0;

  // ---------- 3. 8-Ball Resolution (Win / Loss) ----------
  if (eightPocketed) {
    if (!shootingForEight) {
      return {
        nextState: {
          ...prevState,
          phase: 'match_over',
          shotNumber: prevState.shotNumber + 1,
          ballInHand: false,
          kitchenOnly: false,
          winner: opponent,
          winReason: `Player ${shooter} pocketed the 8-ball early before clearing ${shooterGroupBefore ?? 'a group'}.`,
          lastEventMessage: `Early 8-ball! Player ${opponent} wins.`,
          lastFoul: { code: 'eight_ball_early', message: '8-ball pocketed early' },
          pocketedOrder: [...prevState.pocketedOrder, ...pocketedBalls.map((p) => p.ballId)],
        },
        fouls: [...fouls, { code: 'eight_ball_early', message: '8-ball pocketed early' }],
        firstBallContact,
        assignedGroupOnShot: null,
        turnOutcome: 'loss',
        summary: `P${shooter} pocketed the 8-ball early — Loss`,
        needsCueRespot: false,
        needsEightRespot: false,
        pocketedBalls,
      };
    }

    if (hasFoul) {
      const foulCode = cuePocketed ? 'eight_ball_scratch' : 'eight_ball_foul';
      const reason = cuePocketed
        ? `Player ${shooter} scratched while pocketing the 8-ball.`
        : `Player ${shooter} fouled while pocketing the 8-ball (${fouls[0].message}).`;
      return {
        nextState: {
          ...prevState,
          phase: 'match_over',
          shotNumber: prevState.shotNumber + 1,
          ballInHand: false,
          kitchenOnly: false,
          winner: opponent,
          winReason: reason,
          lastEventMessage: `Foul on the 8-ball! Player ${opponent} wins.`,
          lastFoul: { code: foulCode, message: reason },
          pocketedOrder: [...prevState.pocketedOrder, ...pocketedBalls.map((p) => p.ballId)],
        },
        fouls: [...fouls, { code: foulCode, message: reason }],
        firstBallContact,
        assignedGroupOnShot: null,
        turnOutcome: 'loss',
        summary: `P${shooter} fouled on the 8-ball — Loss`,
        needsCueRespot: false,
        needsEightRespot: false,
        pocketedBalls,
      };
    }

    // Legal 8-ball pocket -> Match Victory!
    return {
      nextState: {
        ...prevState,
        phase: 'match_over',
        shotNumber: prevState.shotNumber + 1,
        ballInHand: false,
        kitchenOnly: false,
        winner: shooter,
        winReason: `Player ${shooter} legally pocketed the 8-ball to win the rack.`,
        lastEventMessage: `Player ${shooter} wins the match!`,
        lastFoul: null,
        pocketedOrder: [...prevState.pocketedOrder, ...pocketedBalls.map((p) => p.ballId)],
      },
      fouls: [],
      firstBallContact,
      assignedGroupOnShot: null,
      turnOutcome: 'win',
      summary: `P${shooter} legally pocketed the 8-ball — Win`,
      needsCueRespot: false,
      needsEightRespot: false,
      pocketedBalls,
    };
  }

  // ---------- 4. Group Assignment on Open Table ----------
  let continueTurn = false;

  if (!hasFoul && prevState.tableOpen && pocketedObjectIds.length > 0) {
    // Assign by the first legally pocketed ball (or single group if only one group dropped)
    const firstPocketedObj = pocketedBalls.find((p) => p.ballId !== 0 && p.ballId !== 8);
    if (firstPocketedObj) {
      const grp: PlayerGroup =
        BALL_SPECS[firstPocketedObj.ballId].group === 'solid' ? 'solids' : 'stripes';
      nextGroups[shooter] = grp;
      nextGroups[opponent] = grp === 'solids' ? 'stripes' : 'solids';
      nextTableOpen = false;
      assignedGroupOnShot = grp;
      continueTurn = true;
    }
  } else if (!hasFoul && !prevState.tableOpen && shooterGroupBefore) {
    const madeOwnBall = pocketedObjectIds.some((id) => matchesGroup(id, shooterGroupBefore));
    continueTurn = madeOwnBall;
  }

  // ---------- 5. Determine Next Player & Outcome ----------
  let nextPlayer: PlayerId = continueTurn ? shooter : opponent;
  let ballInHand = hasFoul;
  let turnOutcome: TurnOutcome = hasFoul
    ? 'foul_ball_in_hand'
    : continueTurn
      ? 'continue_turn'
      : 'switch_turn';

  let message: string;
  let summary: string;

  if (hasFoul) {
    message = `Foul: ${fouls[0].message}. Player ${opponent} has ball-in-hand.`;
    summary = `Foul — ${fouls[0].code}`;
  } else if (assignedGroupOnShot) {
    const label = assignedGroupOnShot === 'solids' ? 'Solids (1–7)' : 'Stripes (9–15)';
    message = `Player ${shooter} claims ${label} and continues.`;
    summary = `Claimed ${assignedGroupOnShot} (pocketed ${pocketedObjectIds.join(', ')})`;
  } else if (continueTurn) {
    const leftNow = countRemainingForGroup(ballsAfter, nextGroups[shooter]);
    if (leftNow === 0 && !nextTableOpen) {
      message = `Pocketed ${pocketedObjectIds.join(', ')}. Player ${shooter} is now on the 8-ball.`;
    } else {
      message = `Player ${shooter} pocketed ${pocketedObjectIds.join(', ')} and continues.`;
    }
    summary = `Pocketed ${pocketedObjectIds.join(', ')}`;
  } else {
    const oppGroup = nextGroups[opponent];
    const oppOnEight = !nextTableOpen && oppGroup && countRemainingForGroup(ballsAfter, oppGroup) === 0;
    if (pocketedObjectIds.length > 0) {
      message = `Opponent's ball pocketed. Player ${opponent}'s turn.`;
      summary = `Pocketed opponent ball (${pocketedObjectIds.join(', ')})`;
    } else if (oppOnEight) {
      message = `Player ${opponent}'s turn — shooting for the 8-ball.`;
      summary = firstBallContact !== null ? `Contact ball ${firstBallContact}, no pocket` : 'No pocket';
    } else {
      message = `Player ${opponent}'s turn.`;
      summary = firstBallContact !== null ? `Contact ball ${firstBallContact}, no pocket` : 'No pocket';
    }
  }

  return {
    nextState: {
      ...prevState,
      phase: ballInHand ? 'placing_cue' : 'aiming',
      currentPlayer: nextPlayer,
      groups: nextGroups,
      tableOpen: nextTableOpen,
      isBreakShot: false,
      shotNumber: prevState.shotNumber + 1,
      ballInHand,
      kitchenOnly: false,
      lastEventMessage: message,
      lastFoul: fouls[0] ?? null,
      pocketedOrder: [...prevState.pocketedOrder, ...pocketedBalls.map((p) => p.ballId)],
    },
    fouls,
    firstBallContact,
    assignedGroupOnShot,
    turnOutcome,
    summary,
    needsCueRespot,
    needsEightRespot,
    pocketedBalls,
  };
}
