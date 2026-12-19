import { BALL_SPECS } from '../config';
import type { BallSnapshot, TableGeometry, Vec2 } from '../types';
import { buildReplayTrace } from './replayEngine';
import type { AlternativeShot, AnalyzedShot, ReplayTrace } from './types';

export type StoryBeatKind =
  | 'start'
  | 'collision'
  | 'foul_contact'
  | 'cushion'
  | 'pocket'
  | 'scratch'
  | 'outcome';

export type StoryTone = 'neutral' | 'positive' | 'warning' | 'danger' | 'brilliant';

export interface StoryBeat {
  id: string;
  time: number;
  kind: StoryBeatKind;
  ballId: number;
  secondaryBallId?: number;
  pos: Vec2;
  headline: string;
  detail: string;
  tone: StoryTone;
  /** Window around event timestamp (seconds) where auto-slow-motion activates */
  slowMoWindow: number;
  /** Whether Story Mode pauses at this moment to show the explanation */
  pauseOnBeat: boolean;
}

export interface ActionFocusBox {
  centerX: number;
  centerZ: number;
  /** Zoom scale relative to full table (1 = full table, 1.38 = gentle action zoom) */
  zoom: number;
}

export interface ShotStoryline {
  primaryBallId: number;
  relevantBallIds: number[];
  beats: StoryBeat[];
  focusBox: ActionFocusBox;
  originalOutcomeLine: string;
  alternativeOutcomeLine: string | null;
}

function ballName(id: number): string {
  if (id === 0) return 'Cue ball';
  if (id === 8) return '8-ball';
  const spec = BALL_SPECS[id];
  return spec ? `Ball ${spec.number} (${spec.group})` : `Ball ${id}`;
}

function otherPlayer(p: 1 | 2): 1 | 2 {
  return p === 1 ? 2 : 1;
}

function findPosAtTime(trace: ReplayTrace, ballId: number, time: number): Vec2 {
  const frames = trace.frames;
  if (frames.length === 0) return { x: 0, z: 0 };
  let best = frames[0];
  for (const f of frames) {
    if (f.time <= time) best = f;
    else break;
  }
  const b = best.balls.find((x) => x.id === ballId);
  return b ? { x: b.x, z: b.z } : { x: 0, z: 0 };
}

function computeActionFocus(
  points: Vec2[],
  table: TableGeometry,
): ActionFocusBox {
  if (points.length === 0) {
    return { centerX: 0, centerZ: 0, zoom: 1 };
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }
  const spanX = Math.max(0.35, maxX - minX + 0.52);
  const spanZ = Math.max(0.25, maxZ - minZ + 0.40);
  const fullW = table.halfLength * 2;
  const fullH = table.halfWidth * 2;
  const ratio = Math.max(spanX / fullW, spanZ / fullH);
  // Keep gentle readable zoom (never overly cropped)
  const zoom = ratio < 0.72 ? Math.min(1.42, Math.max(1.08, 0.92 / Math.max(ratio, 0.58))) : 1;
  return {
    centerX: (minX + maxX) * 0.5,
    centerZ: (minZ + maxZ) * 0.5,
    zoom,
  };
}

/**
 * Identifies the single most important ball, builds chronological slow-motion
 * explanation beats grounded STRICTLY in recorded physics events, and computes
 * a gentle camera focus box around the action.
 */
export function buildShotStoryline(
  shot: AnalyzedShot,
  table: TableGeometry,
): ShotStoryline {
  const rec = shot.record;
  const trace = shot.replay;
  const events = trace.events.length > 0 ? trace.events : rec.events;
  const opp = otherPlayer(rec.player);
  const cueStart = rec.startingCuePos;

  // 1. Choose the SINGLE most important ball for this classification
  let primaryBallId = 0;
  if (shot.facts.hasFoul) {
    // For fouls (scratch, wrong ball first, no hit, no rail), the cue ball tells the story
    primaryBallId = 0;
    if (rec.turnOutcome === 'loss' && shot.facts.pocketedEight && !shot.facts.pocketedCue) {
      primaryBallId = 8;
    }
  } else if (shot.facts.pocketedEight) {
    primaryBallId = 8;
  } else if (shot.facts.opponentPocketedIds.length > 0) {
    primaryBallId = shot.facts.opponentPocketedIds[0];
  } else if (shot.facts.legalPocketedIds.length > 0) {
    primaryBallId = shot.facts.legalPocketedIds[0];
  } else if (rec.firstBallContact !== null) {
    primaryBallId = shot.facts.isEffectiveSafety ? 0 : rec.firstBallContact;
  } else {
    primaryBallId = 0;
  }

  // 2. Gather small set of relevant balls (avoid highlighting the entire table)
  const relevantSet = new Set<number>([primaryBallId, 0]);
  if (rec.firstBallContact !== null) relevantSet.add(rec.firstBallContact);
  for (const id of shot.facts.legalPocketedIds) relevantSet.add(id);
  for (const id of shot.facts.opponentPocketedIds) relevantSet.add(id);
  if (shot.facts.pocketedEight) relevantSet.add(8);

  const beats: StoryBeat[] = [];
  const focusPoints: Vec2[] = [cueStart];

  // Opening start beat (no pause, sets the scene)
  const startLabel = rec.isBreakShot
    ? 'Opening break'
    : rec.startingGameState.tableOpen
      ? `Player ${rec.player} breaks open the table`
      : `Player ${rec.player} aims (${Math.round(rec.shotPower * 100)}% power)`;
  beats.push({
    id: 'start',
    time: 0,
    kind: 'start',
    ballId: 0,
    pos: cueStart,
    headline: startLabel,
    detail: `Watch ${ballName(primaryBallId).toLowerCase()} as the shot unfolds.`,
    tone: 'neutral',
    slowMoWindow: 0,
    pauseOnBeat: false,
  });

  // Track key event beats from the real ordered physics stream
  const hasWrongFirstFoul = rec.fouls.some((f) => f.code === 'wrong_first_ball');
  const hasNoRailFoul = rec.fouls.some((f) => f.code === 'no_rail');
  const hasNoHitFoul = rec.fouls.some((f) => f.code === 'no_hit');

  let firstCueHitAdded = false;
  let cueCushionAdded = false;
  let comboAdded = false;
  let bankAdded = false;
  const pocketedBallsSeen = new Set<number>();

  for (const ev of events) {
    if (ev.type === 'ball_collision') {
      const involvesCue = ev.ballA === 0 || ev.ballB === 0;
      const otherId = ev.ballA === 0 ? ev.ballB : ev.ballA;
      const midPos = { x: (ev.posA.x + ev.posB.x) * 0.5, z: (ev.posA.z + ev.posB.z) * 0.5 };

      if (involvesCue && !firstCueHitAdded) {
        firstCueHitAdded = true;
        focusPoints.push(midPos);

        if (hasWrongFirstFoul) {
          const expected = rec.startingGameState.tableOpen
            ? 'a solid or stripe'
            : rec.startingGameState.groups[rec.player] === 'solids'
              ? 'a solid (1–7)'
              : 'a stripe (9–15)';
          beats.push({
            id: `wrong_hit_${ev.order}`,
            time: ev.time,
            kind: 'foul_contact',
            ballId: 0,
            secondaryBallId: otherId,
            pos: midPos,
            headline: `Wrong ball hit first`,
            detail: `The cue ball struck ${ballName(otherId)} first instead of ${expected}. That commits an immediate foul.`,
            tone: 'danger',
            slowMoWindow: 0.34,
            pauseOnBeat: true,
          });
        } else if (shot.facts.isCombo || shot.facts.isBank || shot.facts.hasFoul) {
          beats.push({
            id: `first_hit_${ev.order}`,
            time: ev.time,
            kind: 'collision',
            ballId: 0,
            secondaryBallId: otherId,
            pos: midPos,
            headline: `First contact: ${ballName(otherId)}`,
            detail: shot.facts.isCombo
              ? `Cue ball sends ${ballName(otherId)} into the combination chain.`
              : `Cue ball strikes ${ballName(otherId)} first.`,
            tone: 'neutral',
            slowMoWindow: 0.25,
            pauseOnBeat: shot.facts.isCombo,
          });
        }
      } else if (!involvesCue && !comboAdded && shot.facts.isCombo) {
        comboAdded = true;
        focusPoints.push(midPos);
        relevantSet.add(ev.ballA);
        relevantSet.add(ev.ballB);
        beats.push({
          id: `combo_${ev.order}`,
          time: ev.time,
          kind: 'collision',
          ballId: ev.ballB,
          secondaryBallId: ev.ballA,
          pos: midPos,
          headline: `Combination transfer`,
          detail: `${ballName(ev.ballA)} relays energy into ${ballName(ev.ballB)} toward the pocket.`,
          tone: shot.classification === 'BRILLIANT' ? 'brilliant' : 'positive',
          slowMoWindow: 0.32,
          pauseOnBeat: true,
        });
      }
    } else if (ev.type === 'cushion_collision') {
      if (ev.ballId === 0 && !cueCushionAdded && (shot.facts.hasFoul || shot.facts.isEffectiveSafety)) {
        cueCushionAdded = true;
        focusPoints.push(ev.pos);
        beats.push({
          id: `cue_rail_${ev.order}`,
          time: ev.time,
          kind: 'cushion',
          ballId: 0,
          pos: ev.pos,
          headline: `Cue ball hits cushion`,
          detail: shot.facts.pocketedCue
            ? `After striking the rail, the cue ball drifts toward the pocket.`
            : `The cue ball rebounds off the cushion toward its resting spot.`,
          tone: shot.facts.pocketedCue ? 'warning' : 'neutral',
          slowMoWindow: 0.24,
          pauseOnBeat: false,
        });
      } else if (
        ev.ballId !== 0 &&
        !bankAdded &&
        shot.facts.bankPocketIds.includes(ev.ballId)
      ) {
        bankAdded = true;
        focusPoints.push(ev.pos);
        beats.push({
          id: `bank_rail_${ev.order}`,
          time: ev.time,
          kind: 'cushion',
          ballId: ev.ballId,
          pos: ev.pos,
          headline: `Bank off the cushion`,
          detail: `${ballName(ev.ballId)} rebounds cleanly off the rail on line for the pocket.`,
          tone: shot.classification === 'BRILLIANT' ? 'brilliant' : 'positive',
          slowMoWindow: 0.36,
          pauseOnBeat: true,
        });
      }
    } else if (ev.type === 'pocket') {
      if (pocketedBallsSeen.has(ev.ballId)) continue;
      pocketedBallsSeen.add(ev.ballId);
      focusPoints.push(ev.pos);
      relevantSet.add(ev.ballId);

      if (ev.ballId === 0) {
        beats.push({
          id: `scratch_${ev.order}`,
          time: ev.time,
          kind: 'scratch',
          ballId: 0,
          pos: ev.pos,
          headline: `Scratch — cue ball pocketed`,
          detail:
            rec.turnOutcome === 'loss'
              ? `Scratching while the 8-ball dropped hands victory straight to Player ${opp}.`
              : `This awards Player ${opp} ball-in-hand${rec.resultingGameState.kitchenOnly ? ' behind the head string' : ' anywhere on the table'}.`,
          tone: 'danger',
          slowMoWindow: 0.42,
          pauseOnBeat: true,
        });
      } else if (ev.ballId === 8) {
        const won = rec.resultingGameState.winner === rec.player;
        beats.push({
          id: `eight_${ev.order}`,
          time: ev.time,
          kind: 'pocket',
          ballId: 8,
          pos: ev.pos,
          headline: won ? `8-ball pocketed — Victory` : `8-ball pocketed early`,
          detail: won
            ? `Player ${rec.player} legally sinks the 8-ball to win the rack.`
            : `Dropping the 8-ball before clearing the group hands the match to Player ${opp}.`,
          tone: won ? (shot.classification === 'BRILLIANT' ? 'brilliant' : 'positive') : 'danger',
          slowMoWindow: 0.42,
          pauseOnBeat: true,
        });
      } else if (shot.facts.opponentPocketedIds.includes(ev.ballId)) {
        beats.push({
          id: `opp_pot_${ev.order}`,
          time: ev.time,
          kind: 'pocket',
          ballId: ev.ballId,
          pos: ev.pos,
          headline: `Opponent's ball pocketed`,
          detail: `${ballName(ev.ballId)} dropped for Player ${opp}, shrinking their remaining count.`,
          tone: 'warning',
          slowMoWindow: 0.36,
          pauseOnBeat: true,
        });
      } else {
        beats.push({
          id: `pot_${ev.order}`,
          time: ev.time,
          kind: 'pocket',
          ballId: ev.ballId,
          pos: ev.pos,
          headline: `${ballName(ev.ballId)} pocketed`,
          detail: shot.classification === 'BRILLIANT'
            ? `This pocket set up the decisive winning shift.`
            : `Clean legal pot — Player ${rec.player} keeps control of the table.`,
          tone: shot.classification === 'BRILLIANT' ? 'brilliant' : 'positive',
          slowMoWindow: 0.32,
          pauseOnBeat: true,
        });
      }
    }
  }

  // Handle non-collision fouls (no hit / no rail)
  if (hasNoHitFoul) {
    beats.push({
      id: 'no_hit',
      time: Math.min(trace.duration * 0.65, trace.duration),
      kind: 'foul_contact',
      ballId: 0,
      pos: findPosAtTime(trace, 0, Math.min(trace.duration * 0.65, trace.duration)),
      headline: `Missed all object balls`,
      detail: `The cue ball failed to hit any ball. Foul — Player ${opp} receives ball-in-hand.`,
      tone: 'danger',
      slowMoWindow: 0.3,
      pauseOnBeat: true,
    });
  } else if (hasNoRailFoul) {
    beats.push({
      id: 'no_rail',
      time: Math.max(0.2, trace.duration - 0.35),
      kind: 'foul_contact',
      ballId: 0,
      pos: findPosAtTime(trace, 0, Math.max(0.2, trace.duration - 0.35)),
      headline: `No rail after contact`,
      detail: `After hitting ball ${rec.firstBallContact}, no ball reached a cushion or pocket. Foul — ball-in-hand to Player ${opp}.`,
      tone: 'danger',
      slowMoWindow: 0.3,
      pauseOnBeat: true,
    });
  }

  // Final outcome beat explaining resulting position & WHY it mattered
  const finalPos = findPosAtTime(trace, primaryBallId, trace.duration);
  focusPoints.push(finalPos);

  const swingPct = Math.round(shot.swing * 100);
  const swingText = `${swingPct >= 0 ? '+' : ''}${swingPct}% win probability`;

  let outcomeHeadline = `Final position (${swingText})`;
  let outcomeDetail = shot.coachCommentary;
  let outcomeTone: StoryTone = 'neutral';

  if (shot.classification === 'BRILLIANT') {
    outcomeHeadline = `BRILLIANT !! (${swingText})`;
    outcomeDetail = shot.brilliantProof ?? shot.coachCommentary;
    outcomeTone = 'brilliant';
  } else if (shot.classification === 'TOTAL_FUCK_UP') {
    outcomeHeadline = `Catastrophic outcome (${swingText})`;
    outcomeDetail =
      rec.turnOutcome === 'loss'
        ? `The rack ends immediately in Player ${opp}'s favor.`
        : `Player ${opp} gains commanding control with ball-in-hand and a favorable table.`;
    outcomeTone = 'danger';
  } else if (shot.classification === 'BLUNDER') {
    outcomeHeadline = `Opponent gains advantage (${swingText})`;
    outcomeDetail = shot.facts.hasFoul
      ? `Resulting layout gives Player ${opp} free placement to pick their easiest shot.`
      : `After this stop, Player ${opp} faces a much stronger opening layout.`;
    outcomeTone = 'warning';
  } else if (shot.facts.isEffectiveSafety) {
    outcomeHeadline = `Strong defensive leave`;
    outcomeDetail = `Player ${opp}'s best open shot ease fell to ${Math.round(shot.facts.oppPotEaseAfter * 100)}%.`;
    outcomeTone = 'positive';
  } else if (shot.facts.legalPocketedIds.length > 0) {
    outcomeHeadline = `Table control kept (${swingText})`;
    outcomeDetail = `Player ${rec.player} stays at the table with the next angle lined up.`;
    outcomeTone = 'positive';
  }

  beats.push({
    id: 'outcome',
    time: trace.duration,
    kind: 'outcome',
    ballId: primaryBallId,
    pos: finalPos,
    headline: outcomeHeadline,
    detail: outcomeDetail,
    tone: outcomeTone,
    slowMoWindow: 0,
    pauseOnBeat: false,
  });

  // Sort strictly chronologically
  beats.sort((a, b) => a.time - b.time);

  // Build concise 1-line comparison strings for Original vs Alternative toggle
  const originalOutcomeLine = shot.facts.hasFoul
    ? `Foul (${rec.fouls[0]?.code.replace(/_/g, ' ')}) · ${swingText}`
    : rec.turnOutcome === 'loss'
      ? `Lost the rack`
      : shot.facts.legalPocketedIds.length > 0
        ? `Pocketed ${shot.facts.legalPocketedIds.join(', ')} · ${swingText}`
        : shot.facts.opponentPocketedIds.length > 0
          ? `Pocketed opponent ball ${shot.facts.opponentPocketedIds.join(', ')} · ${swingText}`
          : `No ball pocketed · ${swingText}`;

  const alt = shot.bestAlternative;
  const alternativeOutcomeLine = alt
    ? alt.pocketedEight
      ? `Wins the rack cleanly on the 8-ball`
      : alt.pocketedOwnIds.length > 0
        ? `Pockets ball ${alt.pocketedOwnIds.join(', ')} · ${Math.round(alt.evalSwing * 100) >= 0 ? '+' : ''}${Math.round(alt.evalSwing * 100)}% swing`
        : `Legal safety · ${Math.round(alt.evalSwing * 100) >= 0 ? '+' : ''}${Math.round(alt.evalSwing * 100)}% swing`
    : null;

  return {
    primaryBallId,
    relevantBallIds: Array.from(relevantSet),
    beats,
    focusBox: computeActionFocus(focusPoints, table),
    originalOutcomeLine,
    alternativeOutcomeLine,
  };
}

/**
 * Re-simulates a verified alternative shot into a full animated ReplayTrace
 * so players can watch it as a completely separate, clean replay.
 */
export function buildAlternativeReplayTrace(
  startingBalls: BallSnapshot[],
  alternative: AlternativeShot,
  physicsConfig: AnalyzedShot['record']['physicsConfig'],
  table: TableGeometry,
): ReplayTrace {
  return buildReplayTrace(
    startingBalls,
    alternative.aimDir,
    alternative.power,
    physicsConfig,
    table,
    alternative.endBalls,
    3,
  );
}

/**
 * Builds an educational storyline strictly for the recommended alternative shot
 * replay, with slow-motion highlights at contact and pocket events and a final
 * explanation of why the alternative was better.
 */
export function buildAlternativeStoryline(params: {
  alternative: AlternativeShot;
  replay: ReplayTrace;
  startingBalls: BallSnapshot[];
  originalOutcomeLine: string;
  outcomeLine: string;
}): ShotStoryline {
  const { alternative: alt, replay, startingBalls, originalOutcomeLine, outcomeLine } = params;
  const focusBallId = alt.targetBallId ?? 0;
  const cueStart = startingBalls.find((b) => b.id === 0)?.pos ?? { x: 0, z: 0 };
  const targetStart = alt.targetStartPos ?? startingBalls.find((b) => b.id === focusBallId)?.pos ?? cueStart;
  const endPos =
    alt.endBalls.find((b) => b.id === focusBallId)?.pos ??
    alt.endBalls.find((b) => b.id === 0)?.pos ??
    cueStart;

  const beats: StoryBeat[] = [
    {
      id: 'alt_start',
      time: 0,
      kind: 'start',
      ballId: 0,
      secondaryBallId: focusBallId !== 0 ? focusBallId : undefined,
      pos: cueStart,
      headline: alt.coachHeadline,
      detail: alt.coachWhyBetter,
      tone: 'warning',
      slowMoWindow: 0,
      pauseOnBeat: false,
    },
  ];

  // Add real contact beat from the simulated alternative trace
  const firstCueHit = replay.events.find(
    (ev) => ev.type === 'ball_collision' && (ev.ballA === 0 || ev.ballB === 0),
  );
  if (firstCueHit && firstCueHit.type === 'ball_collision') {
    const otherId = firstCueHit.ballA === 0 ? firstCueHit.ballB : firstCueHit.ballA;
    const mid = {
      x: (firstCueHit.posA.x + firstCueHit.posB.x) * 0.5,
      z: (firstCueHit.posA.z + firstCueHit.posB.z) * 0.5,
    };
    beats.push({
      id: `alt_hit_${firstCueHit.order}`,
      time: firstCueHit.time,
      kind: 'collision',
      ballId: otherId,
      secondaryBallId: 0,
      pos: mid,
      headline: `Recommended contact: ${ballName(otherId)}`,
      detail:
        alt.kind === 'safety'
          ? `Legal contact sends ${ballName(otherId)} to a rail while keeping the cue ball protected.`
          : `Cue ball strikes this exact point on ${ballName(otherId)} to send it along the winning angle.`,
      tone: 'warning',
      slowMoWindow: 0.32,
      pauseOnBeat: false,
    });
  }

  // Add pocket beat when the simulated alternative pockets a target ball
  const potEvent = replay.events.find(
    (ev) => ev.type === 'pocket' && ev.ballId !== 0 && (ev.ballId === 8 || alt.pocketedOwnIds.includes(ev.ballId)),
  );
  if (potEvent && potEvent.type === 'pocket') {
    beats.push({
      id: `alt_pot_${potEvent.order}`,
      time: potEvent.time,
      kind: 'pocket',
      ballId: potEvent.ballId,
      pos: potEvent.pos,
      headline: potEvent.ballId === 8 ? `8-ball drops cleanly!` : `${ballName(potEvent.ballId)} pocketed`,
      detail:
        potEvent.ballId === 8
          ? `Legal game-winning finish verified by the physics engine.`
          : `Clean legal pot — you stay at the table in control.`,
      tone: 'positive',
      slowMoWindow: 0.34,
      pauseOnBeat: false,
    });
  }

  const gainPct = Math.round(alt.gainOverActual * 100);
  beats.push({
    id: 'alt_outcome',
    time: replay.duration,
    kind: 'outcome',
    ballId: focusBallId,
    pos: endPos,
    headline:
      alt.pocketedEight
        ? `Why this wins the rack`
        : gainPct > 0
          ? `Result: +${gainPct}% better position`
          : `Result: stronger table layout`,
    detail: alt.coachWhyBetter,
    tone: 'positive',
    slowMoWindow: 0,
    pauseOnBeat: false,
  });

  beats.sort((a, b) => a.time - b.time);

  return {
    primaryBallId: focusBallId,
    relevantBallIds: Array.from(new Set([0, focusBallId, ...alt.pocketedOwnIds])),
    focusBox: {
      centerX: (cueStart.x + targetStart.x + endPos.x) / 3,
      centerZ: (cueStart.z + targetStart.z + endPos.z) / 3,
      zoom: 1.15,
    },
    originalOutcomeLine,
    alternativeOutcomeLine: outcomeLine,
    beats,
  };
}
