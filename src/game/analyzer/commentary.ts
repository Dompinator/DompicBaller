import type { MoveClassificationCode, ShotRecord } from '../types';
import type { AlternativeShot, MissedBrilliantInfo, ShotTacticalFacts } from './types';

function pickVariant(options: string[], seed: number): string {
  return options[Math.abs(seed) % options.length];
}

function fmtPct(swing: number): string {
  const pct = Math.round(Math.abs(swing) * 100);
  return `${swing >= 0 ? '+' : '-'}${pct}%`;
}

/**
 * Generates concise, natural, knowledgeable billiards coach commentary
 * grounded strictly in the recorded shot events, physics facts, and verified alternatives.
 */
export function generateCoachCommentary(params: {
  record: ShotRecord;
  classification: MoveClassificationCode;
  facts: ShotTacticalFacts;
  bestAlternative: AlternativeShot | null;
  missedBrilliant: MissedBrilliantInfo | null;
  brilliantProof: string | null;
  swing: number;
}): { commentary: string; tip: string | null } {
  const { record, classification, facts, bestAlternative, missedBrilliant, brilliantProof, swing } = params;
  const seed = record.shotNumber * 31 + record.player * 17 + record.ballCollisions.length * 7;
  const madeList = facts.legalPocketedIds.join(', ');

  if (classification === 'BRILLIANT') {
    const commentary =
      facts.isSacrificeOrControl
        ? `INCREDIBLE! That controlled safety was pure vision. You refused the reckless shot, put the table on your terms, and cashed in when it came back.`
        : facts.isBank
          ? `INCREDIBLE! What a bank shot—and more importantly, you turned it into a decisive swing (${fmtPct(facts.realizedSequenceSwing)}). That's match-defining pool.`
          : `INCREDIBLE! This decision completely changed the match. You set up the advantage and backed it up with disciplined follow-up execution.`;
    return {
      commentary,
      tip: brilliantProof,
    };
  }

  if (classification === 'TOTAL_FUCK_UP') {
    if (record.turnOutcome === 'loss' && facts.pocketedEight) {
      return {
        commentary: facts.pocketedCue
          ? `Disaster on the money ball! You dropped the 8-ball and scratched at the same time, handing the rack straight away.`
          : `Heartbreaker! Dropping the 8-ball before clearing your group ends the rack immediately.`,
        tip: `Slow down your pre-shot check whenever the 8-ball sits anywhere near a pocket line.`,
      };
    }
    if (facts.pocketedCue) {
      return {
        commentary: `Catastrophic scratch (${fmtPct(swing)}). Handing over ball-in-hand right here practically gave your opponent total control of the rack.`,
        tip: bestAlternative
          ? `A verified cleaner option was: ${bestAlternative.label}.`
          : `Check the tangent deflection line off the ghost ball before pulling the trigger.`,
      };
    }
    return {
      commentary: `A devastating mistake (${fmtPct(swing)}) that surrendered both the table and all your momentum in a single shot.`,
      tip: bestAlternative ? `Safer verified play: ${bestAlternative.label}.` : `Protect the table before forcing a low-percentage shot.`,
    };
  }

  if (classification === 'BLUNDER') {
    if (facts.pocketedCue) {
      return {
        commentary: pickVariant(
          [
            `Costly scratch! Sending the cue ball down gives Player ${record.player === 1 ? 2 : 1} ball-in-hand (${fmtPct(swing)}).`,
            `That was a painful scratch—even a defensive miss is far safer than handing over free placement.`,
          ],
          seed,
        ),
        tip: bestAlternative
          ? `Verified alternative: ${bestAlternative.label}.`
          : `Use less power or adjust your cut angle to keep the cue ball off the pocket path.`,
      };
    }
    if (facts.opponentPocketedIds.length > 0) {
      return {
        commentary: `Tough break—pocketing opponent ball ${facts.opponentPocketedIds.join(', ')} cleared their work for them (${fmtPct(swing)}).`,
        tip: bestAlternative ? `Better option: ${bestAlternative.label}.` : `Watch secondary contact paths around crowded opponent balls.`,
      };
    }
    if (facts.hasFoul) {
      const foulMsg = record.fouls[0]?.message ?? 'illegal contact';
      return {
        commentary: `That foul (${foulMsg.toLowerCase()}) was a costly gift, giving away ball-in-hand (${fmtPct(swing)}).`,
        tip: bestAlternative ? `Cleaner verified line: ${bestAlternative.label}.` : `Verify your first contact ball before committing power.`,
      };
    }
    if (bestAlternative?.kind === 'eight_win') {
      return {
        commentary: `Big missed chance—you had a clean match-winning shot on the 8-ball and let the table slip back.`,
        tip: `Verified shot: ${bestAlternative.label}.`,
      };
    }
    return {
      commentary: pickVariant(
        [
          `That was a costly mistake (${fmtPct(swing)}). You missed the key shot and left your opponent a much easier table.`,
          `A serious swing the wrong way (${fmtPct(swing)}). This shot gave up control when stronger options were sitting open.`,
        ],
        seed,
      ),
      tip: bestAlternative ? `Stronger verified option: ${bestAlternative.label}.` : `Prioritize keeping the cue ball safe if you aren't confident on the pot.`,
    };
  }

  if (classification === 'AMAZING') {
    if (facts.isBank) {
      return {
        commentary: `What a shot! Banking ball ${facts.bankPocketIds.join(', ')} cleanly off the cushion required sharp angle control and nerve.`,
        tip: `Shot difficulty: ${Math.round(facts.difficulty * 100)}/100 · Swing ${fmtPct(swing)}.`,
      };
    }
    if (facts.isCombo) {
      return {
        commentary: `Brilliant execution on that combination! Threading the contact chain to pocket ball ${madeList || '8'} took real precision.`,
        tip: `Combo chain verified across ${facts.comboChainLength} object-ball collision${facts.comboChainLength === 1 ? '' : 's'}.`,
      };
    }
    return {
      commentary: pickVariant(
        [
          `What a shot! That tight cut on ball ${madeList || '8'} demanded serious precision and paid off (${fmtPct(swing)}).`,
          `Outstanding execution! Not many players pull off that angle cleanly under pressure.`,
        ],
        seed,
      ),
      tip: `Difficulty ${Math.round(facts.difficulty * 100)}/100 with solid table outcome.`,
    };
  }

  if (classification === 'CLEVER') {
    if (missedBrilliant) {
      return {
        commentary: `This was a very clever setup! You engineered a real turning point—however, you missed the opportunity to capitalize on Shot #${missedBrilliant.missedFollowUpShotNumber}.`,
        tip: `See the verified follow-up shot below to see how it could have become !! BRILLIANT.`,
      };
    }
    if (facts.isEffectiveSafety) {
      return {
        commentary: pickVariant(
          [
            `Smart thinking! Instead of forcing a reckless pot, you played a tight safety and starved your opponent of easy angles.`,
            `Disciplined pool. That defensive roll protected the rack and put the pressure right back across the table.`,
          ],
          seed,
        ),
        tip: `Opponent's best open shot ease after this play dropped to ${Math.round(facts.oppPotEaseAfter * 100)}%.`,
      };
    }
    if (facts.legalPocketedIds.length >= 2) {
      return {
        commentary: `Clever clearance! Dropping balls ${madeList} in one stroke opened up the table decisively (${fmtPct(swing)}).`,
        tip: `Multi-ball shots save turns and break down opponent cover.`,
      };
    }
    if (facts.isCarom) {
      return {
        commentary: `Sharp cue-ball awareness! Using secondary contact to score ball ${madeList} showed great table vision.`,
        tip: `Watch how the cluster opened up for the next turn.`,
      };
    }
    return {
      commentary: pickVariant(
        [
          `Smart positional play! Pocketing ball ${madeList} left you a noticeably better angle for your next shot.`,
          `Clever choice—you didn't just make the ball, you improved the layout for the follow-up.`,
        ],
        seed,
      ),
      tip: `Next-shot ease improved from ${Math.round(facts.potEaseBefore * 100)}% to ${Math.round(facts.potEaseAfter * 100)}%.`,
    };
  }

  // GOOD (✪)
  if (record.isBreakShot) {
    return {
      commentary:
        facts.legalPocketedIds.length > 0
          ? `Strong opening break! You spread the pack cleanly and dropped ball ${madeList} to keep control.`
          : `Clean legal break. The rack opened fairly and the table is wide open.`,
      tip: `At least 4 balls hitting cushions or a pocket keeps the break legal.`,
    };
  }
  if (record.resultingGameState.winner === record.player) {
    return {
      commentary: `Clean finish! You stayed composed and sank the 8-ball cleanly to seal the rack.`,
      tip: null,
    };
  }
  if (facts.legalPocketedIds.length > 0) {
    return {
      commentary: pickVariant(
        [
          `Nice shot! You cleanly pocketed ball ${madeList} and maintained control of the table.`,
          `Solid execution—ball ${madeList} drops cleanly and your turn keeps rolling.`,
          `Textbook finish on ball ${madeList}. Good speed and control.`,
        ],
        seed,
      ),
      tip: bestAlternative ? `Better shot available: ${bestAlternative.coachHeadline}.` : null,
    };
  }
  return {
    commentary: pickVariant(
      [
        `Sensible attempt. You kept it legal and didn't hand over a cheap foul.`,
        `Reasonable shot—no ball dropped, but the table stays competitive.`,
      ],
      seed,
    ),
    tip: bestAlternative ? `Better shot available: ${bestAlternative.coachHeadline}.` : null,
  };
}
