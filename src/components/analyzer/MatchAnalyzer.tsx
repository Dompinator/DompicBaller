import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Download,
  Play,
  RotateCcw,
} from 'lucide-react';
import {
  buildAlternativeReplayTrace,
  buildAlternativeStoryline,
  buildShotStoryline,
} from '../../game/analyzer/storyline';
import type { AnalyzedShot, MatchAnalysisReport } from '../../game/analyzer/types';
import { MOVE_CLASSIFICATION_SCHEMA } from '../../game/history/classifications';
import type { FeltThemeId, MoveClassificationCode, PlayerId, TableGeometry } from '../../game/types';
import { BrilliantReveal } from './BrilliantReveal';
import { ClassificationBadge } from './ClassificationBadge';
import { ReplayTable, type ReplayMode } from './ReplayTable';

interface MatchAnalyzerProps {
  report: MatchAnalysisReport;
  table: TableGeometry;
  feltTheme: FeltThemeId;
  playerNames?: Record<PlayerId, string>;
  onPlayBrilliantSound: () => void;
  onStepSound: (positive: boolean) => void;
  onCloseToTable: () => void;
  onPlayAgain: () => void;
  onExportReport: () => void;
}

const CLASS_ORDER: MoveClassificationCode[] = [
  'BRILLIANT',
  'AMAZING',
  'CLEVER',
  'GOOD',
  'BLUNDER',
  'TOTAL_FUCK_UP',
];

function formatSwing(swing: number): string {
  const pct = Math.round(swing * 100);
  return `${pct >= 0 ? '+' : ''}${pct}%`;
}

/** Builds one concise line of real recorded physics facts for a shot */
function buildShotFactsLine(shot: AnalyzedShot): string {
  const rec = shot.record;
  const parts: string[] = [`${Math.round(rec.shotPower * 100)}% power`];
  if (rec.firstBallContact !== null) {
    parts.push(`Hit #${rec.firstBallContact}`);
  }
  if (shot.facts.legalPocketedIds.length > 0) {
    parts.push(`Pocketed #${shot.facts.legalPocketedIds.join(', #')}`);
  }
  if (shot.facts.opponentPocketedIds.length > 0) {
    parts.push(`Opp ball #${shot.facts.opponentPocketedIds.join(', #')}`);
  }
  if (shot.facts.isBank) parts.push('Bank');
  if (shot.facts.isCombo) parts.push('Combo');
  if (shot.facts.isEffectiveSafety) parts.push('Safety');
  if (shot.facts.pocketedEight) parts.push('8-ball');
  if (shot.facts.hasFoul && rec.fouls[0]) {
    parts.push(`Foul: ${rec.fouls[0].code.replace(/_/g, ' ')}`);
  }
  return parts.join(' · ');
}

export function MatchAnalyzer({
  report,
  table,
  feltTheme,
  playerNames = { 1: 'Player 1', 2: 'Player 2' },
  onPlayBrilliantSound,
  onStepSound,
  onCloseToTable,
  onPlayAgain,
  onExportReport,
}: MatchAnalyzerProps) {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [replayMode, setReplayMode] = useState<ReplayMode>('original');
  const [autoPlayKey, setAutoPlayKey] = useState(1);
  const [revealedBrilliants, setRevealedBrilliants] = useState<Set<number>>(() => new Set());
  const [activeRevealShot, setActiveRevealShot] = useState<AnalyzedShot | null>(null);
  const [sequenceQueue, setSequenceQueue] = useState<number[]>([]);

  const shotListRef = useRef<HTMLDivElement | null>(null);
  const selectedShot = report.shots[selectedIndex] ?? null;

  // Build educational storyline for the selected shot (grounded strictly in recorded physics events)
  const originalStoryline = useMemo(() => {
    if (!selectedShot) return null;
    return buildShotStoryline(selectedShot, table);
  }, [selectedShot, table]);

  const missedFollowUpShot = useMemo(() => {
    if (!selectedShot?.missedBrilliant?.missedFollowUpShotNumber) return null;
    return (
      report.shots.find(
        (s) => s.shotNumber === selectedShot.missedBrilliant!.missedFollowUpShotNumber,
      ) ?? null
    );
  }, [selectedShot, report.shots]);

  const activeAltSpec = useMemo(() => {
    if (!selectedShot) return null;
    if (selectedShot.missedBrilliant) {
      return {
        variant: 'brilliant' as const,
        alternative: selectedShot.missedBrilliant.alternative,
        startingBalls: (missedFollowUpShot ?? selectedShot).record.startingBalls,
        physicsConfig: (missedFollowUpShot ?? selectedShot).record.physicsConfig,
        tabLabel: 'Missed Brilliant Follow-Up',
        outcomeLine: `Verified alternative: ${selectedShot.missedBrilliant.alternative.label}`,
      };
    }
    if (selectedShot.bestAlternative && selectedShot.classification !== 'BRILLIANT') {
      return {
        variant: 'recommended' as const,
        alternative: selectedShot.bestAlternative,
        startingBalls: selectedShot.record.startingBalls,
        physicsConfig: selectedShot.record.physicsConfig,
        tabLabel: 'Better Shot',
        outcomeLine: originalStoryline?.alternativeOutcomeLine ?? selectedShot.bestAlternative.label,
      };
    }
    return null;
  }, [selectedShot, missedFollowUpShot, originalStoryline]);

  // Separate animated ReplayTrace for the recommended alternative / missed brilliant follow-up
  const alternativeReplay = useMemo(() => {
    if (replayMode !== 'alternative' || !activeAltSpec) return null;
    return buildAlternativeReplayTrace(
      activeAltSpec.startingBalls,
      activeAltSpec.alternative,
      activeAltSpec.physicsConfig,
      table,
    );
  }, [replayMode, activeAltSpec, table]);

  const alternativeStoryline = useMemo(() => {
    if (!selectedShot || !activeAltSpec || !alternativeReplay) return null;
    return buildAlternativeStoryline({
      alternative: activeAltSpec.alternative,
      replay: alternativeReplay,
      startingBalls: activeAltSpec.startingBalls,
      originalOutcomeLine: originalStoryline?.originalOutcomeLine ?? '',
      outcomeLine: activeAltSpec.outcomeLine,
    });
  }, [selectedShot, activeAltSpec, alternativeReplay, originalStoryline]);

  // Trigger dramatic BRILLIANT !! reveal the FIRST time a user selects a Brilliant shot
  useEffect(() => {
    if (!selectedShot) return;
    if (
      selectedShot.classification === 'BRILLIANT' &&
      !revealedBrilliants.has(selectedShot.shotNumber)
    ) {
      setRevealedBrilliants((prev) => {
        const next = new Set(prev);
        next.add(selectedShot.shotNumber);
        return next;
      });
      setActiveRevealShot(selectedShot);
      onPlayBrilliantSound();
    }
  }, [selectedShot, revealedBrilliants, onPlayBrilliantSound]);

  // Keyboard navigation across moves
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (activeRevealShot) setActiveRevealShot(null);
        else onCloseToTable();
        return;
      }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        e.preventDefault();
        goToShot(Math.max(0, selectedIndex - 1));
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        e.preventDefault();
        goToShot(Math.min(report.shots.length - 1, selectedIndex + 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  useEffect(() => {
    const el = shotListRef.current?.querySelector(`[data-shot-idx="${selectedIndex}"]`) as HTMLElement | null;
    el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [selectedIndex]);

  const goToShot = (idx: number, mode: ReplayMode = 'original') => {
    if (idx < 0 || idx >= report.shots.length) return;
    setSequenceQueue([]);
    setReplayMode(mode);
    setSelectedIndex(idx);
    setAutoPlayKey((k) => k + 1);
    const s = report.shots[idx];
    if (s && s.classification !== 'BRILLIANT') {
      onStepSound(s.classification !== 'BLUNDER' && s.classification !== 'TOTAL_FUCK_UP');
    }
  };

  const playBrilliantSequence = (shot: AnalyzedShot) => {
    setActiveRevealShot(null);
    setReplayMode('original');
    const followIndices = shot.facts.provenSequenceShotNumbers
      .map((num) => report.shots.findIndex((s) => s.shotNumber === num))
      .filter((i) => i >= 0);
    const startIdx = report.shots.findIndex((s) => s.shotNumber === shot.shotNumber);
    if (startIdx < 0) return;
    setSequenceQueue(followIndices);
    setSelectedIndex(startIdx);
    setAutoPlayKey((k) => k + 1);
  };

  const handleSequenceShotDone = () => {
    if (sequenceQueue.length === 0) return;
    const [nextIdx, ...rest] = sequenceQueue;
    setTimeout(() => {
      setSequenceQueue(rest);
      setSelectedIndex(nextIdx);
      setAutoPlayKey((k) => k + 1);
    }, 650);
  };

  // Win probability sparkline graph
  const graphData = useMemo(() => {
    const w = 640;
    const h = 62;
    const pts = [report.initialPlayer1WinProb, ...report.shots.map((s) => s.player1WinProbAfter)];
    const xOf = (i: number) => (pts.length <= 1 ? 0 : (i / (pts.length - 1)) * w);
    const yOf = (p: number) => h - Math.max(0.03, Math.min(0.97, p)) * h;
    const linePath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${xOf(i).toFixed(1)} ${yOf(p).toFixed(1)}`).join(' ');
    const areaPath = `${linePath} L ${w} ${h} L 0 ${h} Z`;
    return { w, h, xOf, yOf, linePath, areaPath };
  }, [report]);

  const p1 = report.playerSummaries[1];
  const p2 = report.playerSummaries[2];

  const displayedReplay =
    replayMode === 'alternative' && alternativeReplay ? alternativeReplay : selectedShot?.replay ?? null;
  const displayedStoryline =
    replayMode === 'alternative' && alternativeStoryline ? alternativeStoryline : originalStoryline;
  const displayedAim =
    replayMode === 'alternative' && activeAltSpec
      ? activeAltSpec.alternative.aimDir
      : selectedShot?.record.aimDirection ?? { x: 1, z: 0 };
  const displayedPower =
    replayMode === 'alternative' && activeAltSpec
      ? activeAltSpec.alternative.power
      : selectedShot?.record.shotPower ?? 0.5;

  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-[#0d1215] text-slate-100 overflow-hidden">
      {/* Slim Header */}
      <header className="flex items-center justify-between gap-4 border-b border-white/10 bg-[#11171b] px-4 py-2.5 sm:px-6 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onCloseToTable}
            className="flex items-center gap-1 rounded-md border border-white/12 bg-white/5 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/12 cursor-pointer whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Table</span>
          </button>
          <div className="min-w-0">
            <h1 className="font-display text-sm sm:text-base font-bold text-white truncate">
              Dompic Billiards · Match Review
            </h1>
            <p className="text-[11px] text-slate-400 truncate">
              {report.matchHeadline}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onExportReport}
            className="hidden sm:flex items-center gap-1.5 rounded-md border border-white/12 bg-white/5 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/12 cursor-pointer whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export JSON</span>
          </button>
          <button
            type="button"
            onClick={onPlayAgain}
            className="flex items-center gap-1.5 rounded-md bg-[#d9a043] px-3.5 py-1.5 text-xs font-semibold text-[#111518] hover:bg-[#e5b15a] cursor-pointer whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Play Again</span>
          </button>
        </div>
      </header>

      {/* Main Layout */}
      <div className="flex-1 overflow-y-auto lg:overflow-hidden grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_420px]">
        {/* Left Dominant Column: Summary + Replay Table + Momentum Graph */}
        <section className="flex flex-col gap-3 p-4 sm:p-5 lg:overflow-y-auto">
          {/* Player Summary Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {[p1, p2].map((sum) => {
              const isWinner = report.winner === sum.player;
              return (
                <div
                  key={sum.player}
                  className={`flex items-center justify-between gap-3 rounded-lg border px-4 py-2.5 ${
                    isWinner
                      ? 'border-[#d9a043]/45 bg-[#191d1c]'
                      : 'border-white/10 bg-[#13191e]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-display text-sm font-bold text-white whitespace-nowrap">
                        {playerNames[sum.player]}
                      </span>
                      <span className="text-[11px] text-slate-400 truncate">
                        · {sum.group ? (sum.group === 'solids' ? 'Solids' : 'Stripes') : 'Open'}
                        {isWinner ? ' · Winner' : ''}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] font-mono text-slate-300">
                      {CLASS_ORDER.map((code) => {
                        const count = sum.counts[code];
                        if (count === 0) return null;
                        const meta = MOVE_CLASSIFICATION_SCHEMA[code];
                        return (
                          <span key={code} className="inline-flex items-center gap-0.5">
                            <span
                              className="font-bold"
                              style={{
                                color:
                                  code === 'TOTAL_FUCK_UP'
                                    ? '#e2e8f0'
                                    : code === 'BRILLIANT'
                                      ? '#00e5c7'
                                      : meta.borderColor,
                              }}
                            >
                              {meta.symbol}
                            </span>
                            <span className="tabular-nums text-slate-200">{count}</span>
                          </span>
                        );
                      })}
                    </div>
                  </div>
                  <span className="font-mono text-sm font-semibold tabular-nums text-white shrink-0">
                    {sum.decisionScore}<span className="text-[11px] font-normal text-slate-400">/100</span>
                  </span>
                </div>
              );
            })}
          </div>

          {/* Interactive Replay Table (preserves single-ball spotlight, orange aiming arrow, Advanced Paths) */}
          {displayedReplay && displayedStoryline && selectedShot ? (
            <ReplayTable
              table={table}
              feltTheme={feltTheme}
              mode={replayMode}
              onModeChange={(nextMode) => {
                setReplayMode(nextMode);
                setAutoPlayKey((k) => k + 1);
              }}
              hasAlternative={Boolean(activeAltSpec)}
              alternativeTabLabel={activeAltSpec?.tabLabel}
              alternativeVariant={activeAltSpec?.variant}
              alternativeShot={activeAltSpec?.alternative ?? null}
              originalOutcomeLine={originalStoryline?.originalOutcomeLine ?? ''}
              alternativeOutcomeLine={activeAltSpec?.outcomeLine ?? null}
              replay={displayedReplay}
              storyline={displayedStoryline}
              aimDirection={displayedAim}
              shotPower={displayedPower}
              autoPlayKey={autoPlayKey}
              onSequenceDone={replayMode === 'original' ? handleSequenceShotDone : undefined}
            />
          ) : (
            <div className="flex h-64 items-center justify-center rounded-lg border border-white/10 bg-[#13191e] text-sm text-slate-400">
              No shots recorded in this match.
            </div>
          )}

          {/* Match Momentum Sparkline + Prev/Next */}
          {report.shots.length > 0 && (
            <div className="rounded-lg border border-white/10 bg-[#13191e] px-4 py-2.5">
              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400 mb-1.5">
                <span className="font-medium text-slate-300 truncate">
                  Match Momentum · {playerNames[1]} Win Probability
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={selectedIndex === 0}
                    onClick={() => goToShot(selectedIndex - 1)}
                    className="flex h-6 w-6 items-center justify-center rounded border border-white/10 bg-white/5 text-slate-200 hover:bg-white/12 disabled:opacity-30 cursor-pointer"
                    aria-label="Previous move"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <span className="font-mono text-[11px] tabular-nums text-slate-300">
                    {selectedIndex + 1}/{report.shots.length}
                  </span>
                  <button
                    type="button"
                    disabled={selectedIndex >= report.shots.length - 1}
                    onClick={() => goToShot(selectedIndex + 1)}
                    className="flex h-6 w-6 items-center justify-center rounded border border-white/10 bg-white/5 text-slate-200 hover:bg-white/12 disabled:opacity-30 cursor-pointer"
                    aria-label="Next move"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <svg
                viewBox={`0 0 ${graphData.w} ${graphData.h}`}
                className="w-full h-[58px] overflow-visible cursor-pointer"
                aria-label="Match momentum graph"
              >
                <line
                  x1={0}
                  y1={graphData.h / 2}
                  x2={graphData.w}
                  y2={graphData.h / 2}
                  stroke="rgba(255,255,255,0.14)"
                  strokeDasharray="4 4"
                />
                <path d={graphData.areaPath} fill="rgba(217, 160, 67, 0.14)" />
                <path
                  d={graphData.linePath}
                  fill="none"
                  stroke="#d9a043"
                  strokeWidth={2}
                  strokeLinejoin="round"
                />
                {report.shots.map((s, i) => {
                  const meta = MOVE_CLASSIFICATION_SCHEMA[s.classification];
                  const cx = graphData.xOf(i + 1);
                  const cy = graphData.yOf(s.player1WinProbAfter);
                  const active = i === selectedIndex;
                  return (
                    <g key={s.shotNumber} onClick={() => goToShot(i)}>
                      <circle cx={cx} cy={cy} r={10} fill="transparent" />
                      <circle
                        cx={cx}
                        cy={cy}
                        r={active ? 5.5 : s.classification === 'BRILLIANT' ? 5 : 3.2}
                        fill={s.classification === 'TOTAL_FUCK_UP' ? '#111111' : meta.color}
                        stroke={active ? '#ffffff' : meta.borderColor}
                        strokeWidth={active ? 2 : 1}
                      />
                    </g>
                  );
                })}
              </svg>
            </div>
          )}
        </section>

        {/* Right Panel: UNIFIED MOVE LIST — STRICTLY ONE SECTION PER MOVE */}
        <aside className="flex flex-col border-t lg:border-t-0 lg:border-l border-white/10 bg-[#11171b] lg:overflow-hidden">
          <div className="flex items-center justify-between px-4 py-2.5 text-xs font-medium text-slate-300 border-b border-white/10 shrink-0">
            <span>Moves ({report.shots.length})</span>
            <span className="font-mono text-[11px] text-slate-400">
              {report.deterministicVerifiedCount}/{report.totalShots} verified
            </span>
          </div>

          <div
            ref={shotListRef}
            className="flex-1 overflow-y-auto divide-y divide-white/8"
          >
            {report.shots.map((shot, idx) => {
              const active = idx === selectedIndex;
              const isBrilliant = shot.classification === 'BRILLIANT';
              const hasMissedBrilliant = shot.missedBrilliant !== null;
              const hasBetterMove = shot.bestAlternative !== null && !hasMissedBrilliant;
              const factsLine = buildShotFactsLine(shot);

              // One unified coach explanation directly inside the move's single section
              const unifiedExplanation = hasMissedBrilliant
                ? shot.missedBrilliant!.explanation
                : isBrilliant && shot.brilliantProof
                  ? shot.brilliantProof
                  : shot.coachCommentary;

              const suggestedText = hasMissedBrilliant
                ? `Suggested follow-up (Shot #${shot.missedBrilliant!.missedFollowUpShotNumber}): ${shot.missedBrilliant!.alternative.label}.`
                : hasBetterMove
                  ? `Better move: ${shot.bestAlternative!.coachHeadline} (${formatSwing(shot.bestAlternative!.gainOverActual)} vs played) — ${shot.bestAlternative!.coachWhyBetter}`
                  : null;

              return (
                <article
                  key={shot.shotNumber}
                  data-shot-idx={idx}
                  onClick={() => {
                    if (!active) goToShot(idx);
                  }}
                  className={`px-4 py-3.5 transition-colors cursor-pointer ${
                    active
                      ? isBrilliant
                        ? 'bg-[#07211d] border-l-2 border-l-[#00e5c7]'
                        : 'bg-white/[0.06] border-l-2 border-l-[#d9a043]'
                      : 'hover:bg-white/[0.03] border-l-2 border-l-transparent'
                  }`}
                >
                  {/* Row 1: Move #, Player name, Classification badge, Swing */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono text-xs font-semibold tabular-nums text-slate-400 shrink-0">
                        #{shot.shotNumber}
                      </span>
                      <span className="font-display text-xs font-bold text-white truncate">
                        {playerNames[shot.player]}
                      </span>
                      <ClassificationBadge code={shot.classification} size="sm" showLabel />
                    </div>
                    <span
                      className={`font-mono text-[11px] font-semibold tabular-nums shrink-0 ${
                        shot.swing >= 0.04
                          ? 'text-emerald-400'
                          : shot.swing <= -0.08
                            ? 'text-red-400'
                            : 'text-slate-400'
                      }`}
                    >
                      {formatSwing(shot.swing)}
                    </span>
                  </div>

                  {/* Row 2: Short coach explanation (includes Brilliant proof or Missed Brilliant directly) */}
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-200">
                    {unifiedExplanation}
                  </p>

                  {/* Row 3: Relevant shot information */}
                  <p className="mt-1 text-[11px] font-mono text-slate-400">
                    {factsLine}
                  </p>

                  {/* Row 4: Suggested better move (inline inside this SAME single section, no nested box) */}
                  {suggestedText && (
                    <p
                      className={`mt-1.5 text-xs leading-relaxed ${
                        hasMissedBrilliant ? 'text-[#fde047]' : 'text-[#fdba74]'
                      }`}
                    >
                      {suggestedText}
                    </p>
                  )}

                  {/* Row 5: Inline Replay & Action controls */}
                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        goToShot(idx, 'original');
                      }}
                      className="inline-flex items-center gap-1 rounded border border-white/14 bg-white/6 px-2.5 py-1 text-[11px] font-medium text-slate-100 hover:bg-white/14 cursor-pointer whitespace-nowrap"
                    >
                      <Play className="h-3 w-3" />
                      <span>Replay</span>
                    </button>

                    {(hasBetterMove || hasMissedBrilliant) && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          goToShot(idx, active && replayMode === 'alternative' ? 'original' : 'alternative');
                        }}
                        className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-[11px] font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                          hasMissedBrilliant
                            ? 'bg-[#00e5c7] text-[#051815] hover:bg-[#49f3dc]'
                            : 'bg-[#f97316] text-[#1a0d04] hover:bg-[#fb923c]'
                        }`}
                      >
                        <ArrowUpRight className="h-3 w-3" />
                        <span>
                          {active && replayMode === 'alternative' ? 'Original Shot' : 'SHOW BETTER SHOT'}
                        </span>
                      </button>
                    )}

                    {isBrilliant && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          playBrilliantSequence(shot);
                        }}
                        className="inline-flex items-center gap-1 rounded bg-[#00e5c7] px-2.5 py-1 text-[11px] font-semibold text-[#051815] hover:bg-[#49f3dc] cursor-pointer whitespace-nowrap"
                      >
                        <Play className="h-3 w-3" />
                        <span>Replay Sequence</span>
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </aside>
      </div>

      {/* Special BRILLIANT !! Reveal Overlay */}
      {activeRevealShot && (
        <BrilliantReveal
          shotNumber={activeRevealShot.shotNumber}
          player={activeRevealShot.player}
          proof={activeRevealShot.brilliantProof ?? activeRevealShot.coachCommentary}
          onWatchSequence={() => playBrilliantSequence(activeRevealShot)}
          onClose={() => setActiveRevealShot(null)}
        />
      )}
    </div>
  );
}
