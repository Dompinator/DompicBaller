import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronRight,
  Focus,
  Layers,
  Pause,
  Play,
  RotateCcw,
  Timer,
} from 'lucide-react';
import { BALL_SPECS, DEFAULT_PHYSICS_CONFIG, FELT_THEMES } from '../../game/config';
import type { ShotStoryline, StoryBeat, StoryTone } from '../../game/analyzer/storyline';
import type { AlternativeShot, ReplayFrame, ReplayTrace } from '../../game/analyzer/types';
import type { FeltThemeId, TableGeometry, Vec2 } from '../../game/types';

export type ReplayMode = 'original' | 'alternative';

interface ReplayTableProps {
  table: TableGeometry;
  feltTheme: FeltThemeId;
  mode: ReplayMode;
  onModeChange?: (mode: ReplayMode) => void;
  hasAlternative: boolean;
  alternativeTabLabel?: string;
  alternativeVariant?: 'recommended' | 'brilliant';
  alternativeShot?: AlternativeShot | null;
  originalOutcomeLine: string;
  alternativeOutcomeLine: string | null;
  replay: ReplayTrace;
  storyline: ShotStoryline;
  aimDirection: Vec2;
  shotPower: number;
  autoPlayKey: number;
  externalSeekBeatId?: string | null;
  onExternalSeekHandled?: () => void;
  onActiveBeatChange?: (beatId: string) => void;
  onSequenceDone?: () => void;
}

const ARROW_PREVIEW_DURATION = 1.75; // seconds to draw & display the orange arrow before slow-mo roll

function interpolateFrame(frames: ReplayFrame[], time: number): ReplayFrame {
  if (frames.length === 0) return { time: 0, balls: [] };
  if (time <= frames[0].time) return frames[0];
  const last = frames[frames.length - 1];
  if (time >= last.time) return last;

  let lo = 0;
  let hi = frames.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].time <= time) lo = mid;
    else hi = mid;
  }
  const f0 = frames[lo];
  const f1 = frames[hi];
  const span = f1.time - f0.time || 1;
  const t = Math.max(0, Math.min(1, (time - f0.time) / span));

  return {
    time,
    balls: f0.balls.map((b0, i) => {
      const b1 = f1.balls[i] ?? b0;
      return {
        id: b0.id,
        x: b0.x + (b1.x - b0.x) * t,
        z: b0.z + (b1.z - b0.z) * t,
        pocketed: b0.pocketed || (t > 0.5 && b1.pocketed),
        sinkProgress: b0.sinkProgress + (b1.sinkProgress - b0.sinkProgress) * t,
      };
    }),
  };
}

/** Builds a smooth progressive polyline of a single ball strictly up to `upToTime` */
function buildProgressiveTrail(
  frames: ReplayFrame[],
  ballId: number,
  upToTime: number,
  toX: (x: number) => number,
  toY: (z: number) => number,
): string {
  const pts: string[] = [];
  let prevX = -9999;
  let prevY = -9999;

  for (const f of frames) {
    if (f.time > upToTime) break;
    const b = f.balls.find((x) => x.id === ballId);
    if (!b) continue;
    const sx = toX(b.x);
    const sy = toY(b.z);
    if (Math.hypot(sx - prevX, sy - prevY) >= 2.2) {
      pts.push(`${sx.toFixed(1)},${sy.toFixed(1)}`);
      prevX = sx;
      prevY = sy;
    }
    if (b.pocketed && b.sinkProgress >= 0.4) break;
  }
  // Ensure tip meets interpolated current ball center cleanly
  const cur = interpolateFrame(frames, upToTime).balls.find((x) => x.id === ballId);
  if (cur) {
    pts.push(`${toX(cur.x).toFixed(1)},${toY(cur.z).toFixed(1)}`);
  }
  return pts.join(' ');
}

function toneColors(tone: StoryTone): { border: string; bg: string; text: string; ring: string } {
  switch (tone) {
    case 'brilliant':
      return {
        border: 'border-[#00e5c7]/55',
        bg: 'bg-[#071f1c]',
        text: 'text-[#5fffe8]',
        ring: '#00e5c7',
      };
    case 'positive':
      return {
        border: 'border-emerald-500/45',
        bg: 'bg-[#0e2017]',
        text: 'text-emerald-300',
        ring: '#4ade80',
      };
    case 'warning':
      return {
        border: 'border-[#f97316]/50',
        bg: 'bg-[#26170b]',
        text: 'text-[#fdba74]',
        ring: '#f97316',
      };
    case 'danger':
      return {
        border: 'border-red-500/50',
        bg: 'bg-[#291114]',
        text: 'text-red-300',
        ring: '#f87171',
      };
    default:
      return {
        border: 'border-white/12',
        bg: 'bg-[#141a1f]',
        text: 'text-slate-200',
        ring: '#fde047',
      };
  }
}

function polylinePoints(pts: Vec2[], toX: (x: number) => number, toY: (z: number) => number): string {
  return pts.map((p) => `${toX(p.x).toFixed(1)},${toY(p.z).toFixed(1)}`).join(' ');
}

export function ReplayTable({
  table,
  feltTheme,
  mode,
  onModeChange,
  hasAlternative,
  alternativeTabLabel = 'Recommended Shot',
  alternativeVariant = 'recommended',
  alternativeShot = null,
  originalOutcomeLine,
  alternativeOutcomeLine,
  replay,
  storyline,
  aimDirection,
  shotPower,
  autoPlayKey,
  externalSeekBeatId,
  onExternalSeekHandled,
  onActiveBeatChange,
  onSequenceDone,
}: ReplayTableProps) {
  const [currentTime, setCurrentTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [baseSpeed, setBaseSpeed] = useState<0.5 | 1>(1);
  const [autoPause, setAutoPause] = useState(true);
  const [focusZoom, setFocusZoom] = useState(true);
  const [advancedPaths, setAdvancedPaths] = useState(false);
  const [focusedBallId, setFocusedBallId] = useState<number>(storyline.primaryBallId);
  const [pausedBeat, setPausedBeat] = useState<StoryBeat | null>(null);
  const [isSlowMoActive, setIsSlowMoActive] = useState(false);
  const [arrowPhase, setArrowPhase] = useState(false);
  const [arrowElapsed, setArrowElapsed] = useState(0);

  const triggeredBeatsRef = useRef<Set<string>>(new Set());
  const rafRef = useRef(0);
  const lastTsRef = useRef(0);
  const doneRef = useRef(onSequenceDone);
  doneRef.current = onSequenceDone;
  const activeBeatCbRef = useRef(onActiveBeatChange);
  activeBeatCbRef.current = onActiveBeatChange;

  const isAltMode = mode === 'alternative';
  const isRecommendedStyle = isAltMode && alternativeVariant === 'recommended';

  // Reset playback cleanly whenever shot, mode, or autoplay trigger changes
  useEffect(() => {
    triggeredBeatsRef.current = new Set();
    setFocusedBallId(storyline.primaryBallId);
    setPausedBeat(null);
    setIsSlowMoActive(false);
    setCurrentTime(0);
    if (isAltMode && alternativeShot) {
      // Stage 1: Reset to original positions and draw the ORANGE arrow before slow-mo launch
      setArrowPhase(true);
      setArrowElapsed(0);
      setPlaying(false);
    } else {
      setArrowPhase(false);
      setArrowElapsed(ARROW_PREVIEW_DURATION);
      setPlaying(true);
    }
    lastTsRef.current = performance.now();
  }, [replay, storyline.primaryBallId, autoPlayKey, mode, isAltMode, alternativeShot]);

  // Allow clicking a beat in the right panel to jump directly to that paused frame
  useEffect(() => {
    if (!externalSeekBeatId) return;
    const target = storyline.beats.find((b) => b.id === externalSeekBeatId);
    if (target) {
      setPlaying(false);
      setCurrentTime(target.time);
      setFocusedBallId(target.ballId);
      setPausedBeat(target.kind === 'start' ? null : target);
      triggeredBeatsRef.current.add(target.id);
      activeBeatCbRef.current?.(target.id);
    }
    onExternalSeekHandled?.();
  }, [externalSeekBeatId, storyline.beats, onExternalSeekHandled]);

  // Stage 1: Progressive ORANGE arrow preview before animating the recommended shot in slow motion
  useEffect(() => {
    if (!arrowPhase) return;
    lastTsRef.current = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTsRef.current) / 1000);
      lastTsRef.current = now;
      setArrowElapsed((prev) => {
        const next = prev + dt;
        if (next >= ARROW_PREVIEW_DURATION) {
          setArrowPhase(false);
          setPlaying(true);
          return ARROW_PREVIEW_DURATION;
        }
        return next;
      });
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [arrowPhase]);

  // Smooth playback loop with automatic slow-motion near important events & teaching pauses
  useEffect(() => {
    if (!playing) return;
    lastTsRef.current = performance.now();

    const tick = (now: number) => {
      const rawDt = Math.min(0.05, (now - lastTsRef.current) / 1000);
      lastTsRef.current = now;

      setCurrentTime((prev) => {
        // Check if we're inside any important beat's slow-motion window
        let insideSlowMo = false;
        if (autoPause) {
          for (const b of storyline.beats) {
            if (b.slowMoWindow > 0 && Math.abs(b.time - prev) <= b.slowMoWindow) {
              insideSlowMo = true;
              break;
            }
          }
        }
        setIsSlowMoActive(insideSlowMo || isAltMode);

        const altScale = isAltMode ? 0.56 : 1;
        const effectiveSpeed = (insideSlowMo ? baseSpeed * 0.3 : baseSpeed) * altScale;
        const next = prev + rawDt * effectiveSpeed;

        // Check if crossing a pause beat
        if (autoPause) {
          for (const b of storyline.beats) {
            if (
              b.pauseOnBeat &&
              !triggeredBeatsRef.current.has(b.id) &&
              prev < b.time &&
              next >= b.time
            ) {
              triggeredBeatsRef.current.add(b.id);
              setPlaying(false);
              setPausedBeat(b);
              setFocusedBallId(b.ballId);
              activeBeatCbRef.current?.(b.id);
              return b.time;
            }
          }
        }

        if (next >= replay.duration) {
          setPlaying(false);
          setIsSlowMoActive(false);
          const outBeat = storyline.beats[storyline.beats.length - 1];
          if (outBeat) {
            setPausedBeat(outBeat);
            activeBeatCbRef.current?.(outBeat.id);
          }
          doneRef.current?.();
          return replay.duration;
        }
        return next;
      });

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [playing, baseSpeed, autoPause, replay.duration, storyline.beats]);

  // Determine the currently active caption beat
  const currentBeat = useMemo(() => {
    if (pausedBeat) return pausedBeat;
    let active = storyline.beats[0];
    for (const b of storyline.beats) {
      if (b.time <= currentTime + 0.02) active = b;
      else break;
    }
    return active ?? null;
  }, [pausedBeat, storyline.beats, currentTime]);

  const theme = FELT_THEMES[feltTheme];
  const rWorld = DEFAULT_PHYSICS_CONFIG.ballRadius;

  // Base SVG table geometry (full table coordinate space)
  const vbW = 1000;
  const vbH = 560;
  const padX = 76;
  const padY = 66;
  const playW = vbW - padX * 2;
  const playH = vbH - padY * 2;
  const scaleX = playW / (table.halfLength * 2);
  const scaleZ = playH / (table.halfWidth * 2);
  const toX = (x: number) => padX + (x + table.halfLength) * scaleX;
  const toY = (z: number) => padY + (z + table.halfWidth) * scaleZ;
  const ballR = rWorld * scaleX;

  // Gentle dynamic camera framing toward action focus (full table during orange arrow preview & outcome)
  const viewBoxStr = useMemo(() => {
    if (!focusZoom || advancedPaths || arrowPhase || storyline.focusBox.zoom <= 1.05) {
      return `0 0 ${vbW} ${vbH}`;
    }
    const isEnd = currentTime >= replay.duration * 0.92;
    const targetZoom = isEnd ? 1.0 : storyline.focusBox.zoom;
    const zW = vbW / targetZoom;
    const zH = vbH / targetZoom;
    const cx = isEnd ? vbW / 2 : toX(storyline.focusBox.centerX);
    const cy = isEnd ? vbH / 2 : toY(storyline.focusBox.centerZ);
    const vx = Math.max(0, Math.min(vbW - zW, cx - zW / 2));
    const vy = Math.max(0, Math.min(vbH - zH, cy - zH / 2));
    return `${vx.toFixed(1)} ${vy.toFixed(1)} ${zW.toFixed(1)} ${zH.toFixed(1)}`;
  }, [focusZoom, advancedPaths, arrowPhase, storyline.focusBox, currentTime, replay.duration]);

  const frame = useMemo(
    () => interpolateFrame(replay.frames, currentTime),
    [replay.frames, currentTime],
  );

  // Build progressive trail ONLY for the focused ball (or all balls if Advanced Paths toggled ON)
  const focusedTrail = useMemo(
    () => buildProgressiveTrail(replay.frames, focusedBallId, currentTime, toX, toY),
    [replay.frames, focusedBallId, currentTime],
  );

  const cueStart = replay.frames[0]?.balls.find((b) => b.id === 0);
  const trailColor = isRecommendedStyle
    ? '#f97316'
    : isAltMode
      ? '#00e5c7'
      : focusedBallId === 0
        ? '#f8fafc'
        : BALL_SPECS[focusedBallId]?.group === 'eight'
          ? '#e2e8f0'
          : BALL_SPECS[focusedBallId]?.color ?? '#f8fafc';

  const handleRestart = () => {
    triggeredBeatsRef.current = new Set();
    setPausedBeat(null);
    setFocusedBallId(storyline.primaryBallId);
    setCurrentTime(0);
    if (isAltMode && alternativeShot) {
      setArrowPhase(true);
      setArrowElapsed(0);
      setPlaying(false);
    } else {
      setArrowPhase(false);
      setPlaying(true);
    }
  };

  const handleNextBeat = () => {
    const next = storyline.beats.find((b) => b.time > currentTime + 0.03);
    if (!next) {
      handleRestart();
      return;
    }
    setPlaying(false);
    setCurrentTime(next.time);
    setFocusedBallId(next.ballId);
    setPausedBeat(next);
    triggeredBeatsRef.current.add(next.id);
    activeBeatCbRef.current?.(next.id);
  };

  const handleResume = () => {
    if (arrowPhase) {
      setArrowPhase(false);
      setArrowElapsed(ARROW_PREVIEW_DURATION);
      setPlaying(true);
      return;
    }
    if (currentTime >= replay.duration) {
      handleRestart();
      return;
    }
    setPausedBeat(null);
    setPlaying(true);
  };

  // Balls user can click directly in the quick-focus chip bar
  const selectableBalls = useMemo(() => {
    const movingIds = Object.entries(replay.paths)
      .filter(([, pts]) => pts.length >= 2)
      .map(([idStr]) => Number(idStr));
    const merged = Array.from(new Set([storyline.primaryBallId, ...storyline.relevantBallIds, ...movingIds]));
    return merged.slice(0, 6);
  }, [replay.paths, storyline.primaryBallId, storyline.relevantBallIds]);

  const beatStyle = currentBeat ? toneColors(currentBeat.tone) : toneColors('neutral');

  return (
    <div className="flex flex-col gap-2">
      {/* Separate Mode Switcher: Original Shot vs Recommended Shot / Missed Brilliant (NEVER mixed!) */}
      {hasAlternative && onModeChange && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#13191e] p-1">
            <button
              type="button"
              onClick={() => onModeChange('original')}
              className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'original'
                  ? 'bg-white/14 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Original Shot
            </button>
            <button
              type="button"
              onClick={() => onModeChange('alternative')}
              className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'alternative'
                  ? isRecommendedStyle
                    ? 'bg-[#f97316] text-[#1a0d04]'
                    : 'bg-[#00e5c7] text-[#051815]'
                  : alternativeVariant === 'recommended'
                    ? 'text-[#fb923c] hover:text-[#fdba74]'
                    : 'text-[#5fffe8]/80 hover:text-[#5fffe8]'
              }`}
            >
              {alternativeTabLabel}
            </button>
          </div>

          <span
            className={`text-xs truncate max-w-[380px] ${
              isRecommendedStyle
                ? 'text-[#fdba74]'
                : isAltMode
                  ? 'text-[#5fffe8]'
                  : 'text-slate-400'
            }`}
          >
            {isAltMode ? alternativeOutcomeLine : originalOutcomeLine}
          </span>
        </div>
      )}

      {/* Clean Interactive Replay Table */}
      <div
        className={`relative overflow-hidden rounded-lg border bg-[#0d1215] transition-colors ${
          isRecommendedStyle
            ? 'border-[#f97316]/60'
            : isAltMode
              ? 'border-[#00e5c7]/50'
              : 'border-white/10'
        }`}
      >
        <svg
          viewBox={viewBoxStr}
          className="block w-full h-auto"
          role="img"
          aria-label={isAltMode ? 'Alternative shot replay table' : 'Original shot replay table'}
        >
          <defs>
            <radialGradient id="analyzer-felt-grad" cx="50%" cy="50%" r="60%">
              <stop offset="0%" stopColor={theme.feltHex} />
              <stop offset="100%" stopColor={theme.feltDarkHex} />
            </radialGradient>
            <marker
              id="orange-aim-arrowhead"
              viewBox="0 0 12 12"
              refX="8.5"
              refY="6"
              markerWidth="7"
              markerHeight="7"
              orient="auto-start-reverse"
            >
              <path d="M 1 1.5 L 10.5 6 L 1 10.5 L 3.2 6 Z" fill="#fb923c" />
            </marker>
            <marker
              id="orange-pocket-arrowhead"
              viewBox="0 0 12 12"
              refX="8.5"
              refY="6"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 1 1.5 L 10.5 6 L 1 10.5 L 3.2 6 Z" fill="#fdba74" />
            </marker>
            <marker
              id="brilliant-aim-arrowhead"
              viewBox="0 0 12 12"
              refX="8.5"
              refY="6"
              markerWidth="7"
              markerHeight="7"
              orient="auto-start-reverse"
            >
              <path d="M 1 1.5 L 10.5 6 L 1 10.5 L 3.2 6 Z" fill="#00e5c7" />
            </marker>
            {Object.values(BALL_SPECS).map((spec) =>
              spec.group === 'stripe' ? (
                <clipPath key={spec.id} id={`rball-clip-${spec.id}`}>
                  <circle cx="0" cy="0" r={ballR} />
                </clipPath>
              ) : null,
            )}
          </defs>

          {/* Outer walnut wood frame */}
          <rect
            x={padX - 38}
            y={padY - 38}
            width={playW + 76}
            height={playH + 76}
            rx={16}
            fill={isRecommendedStyle ? '#241811' : isAltMode ? '#142624' : '#341e13'}
            stroke={isRecommendedStyle ? '#f97316' : isAltMode ? '#00e5c7' : '#593522'}
            strokeWidth={isAltMode ? 2.2 : 2}
            strokeOpacity={isAltMode ? 0.55 : 1}
          />

          {/* Cushion inner border */}
          <rect
            x={padX - 16}
            y={padY - 16}
            width={playW + 32}
            height={playH + 32}
            rx={8}
            fill={isRecommendedStyle ? '#163b2d' : isAltMode ? '#0f3c38' : theme.cushionHex}
          />

          {/* Playing bed felt */}
          <rect
            x={padX}
            y={padY}
            width={playW}
            height={playH}
            fill={isRecommendedStyle ? '#0f4734' : isAltMode ? '#10443e' : 'url(#analyzer-felt-grad)'}
          />

          {/* Head string & spots */}
          <line
            x1={toX(table.headStringX)}
            y1={padY}
            x2={toX(table.headStringX)}
            y2={padY + playH}
            stroke="rgba(255,255,255,0.22)"
            strokeWidth={1.5}
          />
          <circle cx={toX(table.headStringX)} cy={toY(0)} r={3} fill="rgba(255,255,255,0.4)" />
          <circle cx={toX(table.footSpotX)} cy={toY(0)} r={5} fill="rgba(15,18,20,0.6)" />
          <circle cx={toX(table.footSpotX)} cy={toY(0)} r={2} fill="rgba(255,255,255,0.75)" />

          {/* Diamond sights */}
          {[1, 2, 3, 5, 6, 7].map((i) => {
            const dx = padX + (i / 8) * playW;
            return (
              <g key={`dm-${i}`} fill="#e8e0cc" opacity={0.7}>
                <polygon points={`${dx},${padY - 29} ${dx + 3.5},${padY - 25} ${dx},${padY - 21} ${dx - 3.5},${padY - 25}`} />
                <polygon points={`${dx},${padY + playH + 21} ${dx + 3.5},${padY + playH + 25} ${dx},${padY + playH + 29} ${dx - 3.5},${padY + playH + 25}`} />
              </g>
            );
          })}

          {/* 6 Sunken pockets */}
          {table.pockets.map((p) => {
            const px = toX(p.center.x);
            const py = toY(p.center.z);
            const pr = p.visualRadius * scaleX;
            const isTargetPocket = isRecommendedStyle && alternativeShot?.pocketId === p.id;
            return (
              <g key={p.id}>
                <circle
                  cx={px}
                  cy={py}
                  r={pr + (isTargetPocket ? 6 : 4)}
                  fill={isTargetPocket ? '#f97316' : isRecommendedStyle ? '#c2410c' : isAltMode ? '#00a994' : '#8a6c32'}
                  opacity={isTargetPocket ? 0.92 : 0.62}
                />
                <circle cx={px} cy={py} r={pr} fill="#07080a" />
              </g>
            );
          })}

          {/* Advanced Paths (OPT-IN ONLY — hidden by default to prevent visual clutter) */}
          {advancedPaths &&
            Object.entries(replay.paths).map(([idStr, pts]) => {
              if (pts.length < 2) return null;
              const id = Number(idStr);
              const spec = BALL_SPECS[id];
              const isCue = id === 0;
              return (
                <polyline
                  key={`adv-${id}`}
                  points={polylinePoints(pts, toX, toY)}
                  fill="none"
                  stroke={
                    isRecommendedStyle
                      ? '#f97316'
                      : isAltMode
                        ? '#00e5c7'
                        : isCue
                          ? '#f8fafc'
                          : spec.group === 'eight'
                            ? '#cbd5e1'
                            : spec.color
                  }
                  strokeWidth={isCue ? 2.1 : 1.5}
                  strokeOpacity={0.48}
                  strokeDasharray={isAltMode ? '5 4' : undefined}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              );
            })}

          {/* ONE BALL AT A TIME: Progressive trail strictly for the focused ball */}
          {focusedTrail.length > 4 && (
            <polyline
              points={focusedTrail}
              fill="none"
              stroke={trailColor}
              strokeWidth={isAltMode ? 4 : 3.8}
              strokeOpacity={0.9}
              strokeDasharray={isAltMode ? '8 5' : undefined}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          {/* Pocket rim color synced to mode */}
          {/* Subtle starting aim arrow for Original Shot */}
          {!isAltMode && cueStart && currentTime < 0.25 && (
            <line
              x1={toX(cueStart.x)}
              y1={toY(cueStart.z)}
              x2={toX(cueStart.x) + aimDirection.x * (58 + shotPower * 90)}
              y2={toY(cueStart.z) + aimDirection.z * (58 + shotPower * 90)}
              stroke="#ffffff"
              strokeWidth={2.2}
              strokeDasharray="6 5"
              opacity={0.82}
            />
          )}

          {/* CLEAR ORANGE AIMING ARROW for Recommended Alternative Shot (progressive draw + contact point + pocket angle) */}
          {isAltMode && cueStart && (arrowPhase || currentTime < 0.45) && (() => {
            const fadeOut = arrowPhase ? 1 : Math.max(0, 1 - currentTime / 0.45);
            const mainDrawT = arrowPhase ? Math.min(1, arrowElapsed / 0.58) : 1;
            const angleDrawT = arrowPhase ? Math.max(0, Math.min(1, (arrowElapsed - 0.52) / 0.52)) : 1;
            const accent = isRecommendedStyle ? '#f97316' : '#00e5c7';
            const accentBright = isRecommendedStyle ? '#fdba74' : '#5fffe8';
            const arrowMarker = isRecommendedStyle
              ? 'url(#orange-aim-arrowhead)'
              : 'url(#brilliant-aim-arrowhead)';

            const sx = toX(cueStart.x);
            const sy = toY(cueStart.z);
            const endWorld = alternativeShot?.ghostPoint ?? {
              x: cueStart.x + aimDirection.x * (0.28 + shotPower * 0.45),
              z: cueStart.z + aimDirection.z * (0.28 + shotPower * 0.45),
            };
            const ex = toX(endWorld.x);
            const ey = toY(endWorld.z);
            const curX = sx + (ex - sx) * mainDrawT;
            const curY = sy + (ey - sy) * mainDrawT;

            const showContact = Boolean(alternativeShot?.contactPoint) && mainDrawT >= 0.85;
            const cp = alternativeShot?.contactPoint;
            const tp = alternativeShot?.targetStartPos;
            const pp = alternativeShot?.pocketPos;

            return (
              <g opacity={fadeOut}>
                {/* Subtle dark halo under the orange arrow for strong felt contrast */}
                <line
                  x1={sx}
                  y1={sy}
                  x2={curX}
                  y2={curY}
                  stroke="#05080a"
                  strokeWidth={7.8}
                  strokeOpacity={0.55}
                  strokeLinecap="round"
                />
                {/* Primary progressive ORANGE aiming arrow */}
                <line
                  x1={sx}
                  y1={sy}
                  x2={curX}
                  y2={curY}
                  stroke={accent}
                  strokeWidth={4.6}
                  strokeLinecap="round"
                  markerEnd={mainDrawT > 0.12 ? arrowMarker : undefined}
                />
                {/* Crisp origin marker right on cue ball center */}
                <circle cx={sx} cy={sy} r={4.5} fill={accentBright} stroke="#0a0e10" strokeWidth={1.4} />

                {/* Ghost-ball ring showing exact cue-ball impact center */}
                {alternativeShot?.ghostPoint && mainDrawT >= 0.72 && (
                  <circle
                    cx={ex}
                    cy={ey}
                    r={ballR}
                    fill={accent}
                    fillOpacity={0.14}
                    stroke={accentBright}
                    strokeWidth={2}
                    strokeDasharray="4 3"
                  />
                )}

                {/* Intended contact point dot right on the target object ball */}
                {showContact && cp && (
                  <circle
                    cx={toX(cp.x)}
                    cy={toY(cp.z)}
                    r={5.2}
                    fill="#fb923c"
                    stroke="#ffffff"
                    strokeWidth={1.6}
                  />
                )}

                {/* Target ball -> Pocket angle guide so the intended shot angle reads instantly */}
                {tp && pp && angleDrawT > 0 && (() => {
                  const tx = toX(tp.x);
                  const ty = toY(tp.z);
                  const px = toX(pp.x);
                  const py = toY(pp.z);
                  const gx = tx + (px - tx) * angleDrawT;
                  const gy = ty + (py - ty) * angleDrawT;
                  return (
                    <g>
                      <line
                        x1={tx}
                        y1={ty}
                        x2={gx}
                        y2={gy}
                        stroke="#05080a"
                        strokeWidth={5.5}
                        strokeOpacity={0.45}
                        strokeLinecap="round"
                      />
                      <line
                        x1={tx}
                        y1={ty}
                        x2={gx}
                        y2={gy}
                        stroke={accentBright}
                        strokeWidth={3}
                        strokeDasharray="7 5"
                        strokeLinecap="round"
                        markerEnd={angleDrawT > 0.2 ? 'url(#orange-pocket-arrowhead)' : undefined}
                      />
                    </g>
                  );
                })()}
              </g>
            );
          })()}

          {/* Highlighted event beacon right at paused/current collision or pocket */}
          {pausedBeat && pausedBeat.kind !== 'start' && pausedBeat.kind !== 'outcome' && (
            <g>
              <circle
                cx={toX(pausedBeat.pos.x)}
                cy={toY(pausedBeat.pos.z)}
                r={ballR * 2.15}
                fill="none"
                stroke={beatStyle.ring}
                strokeWidth={2.8}
                opacity={0.9}
              />
              <circle
                cx={toX(pausedBeat.pos.x)}
                cy={toY(pausedBeat.pos.z)}
                r={ballR * 1.45}
                fill={beatStyle.ring}
                opacity={0.18}
              />
            </g>
          )}

          {/* Balls (Dim unrelated balls gently so the focused story pops!) */}
          {frame.balls.map((b) => {
            if (b.pocketed && b.sinkProgress >= 0.95) return null;
            const spec = BALL_SPECS[b.id];
            const isPrimary = b.id === focusedBallId;
            const isSecondary =
              pausedBeat?.secondaryBallId === b.id || storyline.relevantBallIds.includes(b.id);
            const scale = b.pocketed ? Math.max(0.28, 1 - b.sinkProgress * 0.65) : 1;
            const baseOpacity = b.pocketed ? Math.max(0, 1 - b.sinkProgress) : 1;
            const focusDim = advancedPaths || isPrimary ? 1 : isSecondary ? 0.72 : 0.30;
            const isStripe = spec.group === 'stripe';

            return (
              <g
                key={b.id}
                transform={`translate(${toX(b.x).toFixed(2)}, ${toY(b.z).toFixed(2)}) scale(${scale.toFixed(3)})`}
                opacity={baseOpacity * focusDim}
                className="cursor-pointer"
                onClick={() => setFocusedBallId(b.id)}
              >
                {/* Luminous spotlight halo strictly around the ONE focused ball */}
                {isPrimary && !b.pocketed && (
                  <circle
                    cx={0}
                    cy={0}
                    r={ballR * 1.48}
                    fill="none"
                    stroke={isRecommendedStyle ? '#f97316' : isAltMode ? '#00e5c7' : '#fde047'}
                    strokeWidth={2.6}
                    opacity={0.92}
                  />
                )}
                {!b.pocketed && (
                  <ellipse cx={2} cy={3} rx={ballR * 0.98} ry={ballR * 0.92} fill="rgba(0,0,0,0.42)" />
                )}
                <circle
                  cx={0}
                  cy={0}
                  r={ballR}
                  fill={isStripe ? '#f4f0e4' : spec.color}
                  stroke={isPrimary ? '#ffffff' : b.id === 8 ? 'rgba(255,255,255,0.28)' : 'rgba(0,0,0,0.3)'}
                  strokeWidth={isPrimary ? 1.4 : 0.8}
                />
                {isStripe && (
                  <rect
                    x={-ballR}
                    y={-ballR * 0.52}
                    width={ballR * 2}
                    height={ballR * 1.04}
                    fill={spec.color}
                    clipPath={`url(#rball-clip-${b.id})`}
                  />
                )}
                {b.id > 0 && (
                  <>
                    <circle cx={0} cy={0} r={ballR * 0.48} fill="#f4f0e4" />
                    <text
                      x={0}
                      y={0.6}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fill="#111315"
                      fontSize={ballR * 0.72}
                      fontWeight="700"
                      fontFamily="Outfit, Arial, sans-serif"
                    >
                      {b.id}
                    </text>
                  </>
                )}
                {b.id === 0 && <circle cx={0} cy={0} r={ballR * 0.22} fill="#b91c1c" />}
                <ellipse
                  cx={-ballR * 0.32}
                  cy={-ballR * 0.34}
                  rx={ballR * 0.28}
                  ry={ballR * 0.16}
                  fill="rgba(255,255,255,0.32)"
                  transform={`rotate(-25 ${-ballR * 0.32} ${-ballR * 0.34})`}
                />
              </g>
            );
          })}
        </svg>

        {/* Quiet Corner Badge: Mode + Arrow / Slow-Mo status */}
        <div className="pointer-events-none absolute left-3 top-2.5 flex items-center gap-2">
          <span
            className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${
              isRecommendedStyle
                ? 'border-[#f97316]/60 bg-[#241306]/92 text-[#fdba74]'
                : isAltMode
                  ? 'border-[#00e5c7]/50 bg-[#061c19]/92 text-[#5fffe8]'
                  : 'border-white/12 bg-[#0e1317]/90 text-slate-200'
            }`}
          >
            {isRecommendedStyle
              ? arrowPhase
                ? 'Recommended Aim'
                : 'Better Shot Replay'
              : isAltMode
                ? 'Missed Brilliant Replay'
                : 'Original Replay'}
          </span>
          {!arrowPhase && isSlowMoActive && playing && (
            <span className="rounded border border-amber-400/45 bg-[#231b0b]/92 px-2 py-0.5 text-[11px] font-medium text-amber-300">
              Slow Motion
            </span>
          )}
        </div>
      </div>

      {/* Story Explanation Bar — explains WHAT happened & WHY it mattered */}
      {currentBeat && (
        <div
          className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-2.5 transition-colors ${beatStyle.border} ${beatStyle.bg}`}
        >
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 text-xs font-semibold">
              <span className={beatStyle.text}>{currentBeat.headline}</span>
              <span className="font-mono text-[10px] font-normal text-slate-400">
                {currentBeat.time.toFixed(1)}s
              </span>
            </div>
            <p className="mt-0.5 text-xs leading-relaxed text-slate-200">
              {currentBeat.detail}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {arrowPhase ? (
              <button
                type="button"
                onClick={handleResume}
                className="flex items-center gap-1 rounded-md bg-[#f97316] px-3 py-1.5 text-xs font-semibold text-[#1a0d04] hover:bg-[#fb923c] cursor-pointer whitespace-nowrap"
              >
                <Play className="h-3 w-3" />
                <span>Roll shot</span>
              </button>
            ) : pausedBeat && currentTime < replay.duration ? (
              <button
                type="button"
                onClick={handleResume}
                className="flex items-center gap-1 rounded-md bg-white/14 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/22 cursor-pointer whitespace-nowrap"
              >
                <Play className="h-3 w-3" />
                <span>Resume</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleNextBeat}
                className="flex items-center gap-1 rounded-md border border-white/14 bg-white/5 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/12 cursor-pointer whitespace-nowrap"
              >
                <span>Next moment</span>
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Simple Controls Strip + One-Ball Selector */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#141a1f] px-3 py-2">
        <div className="flex items-center gap-2 flex-1 min-w-[240px]">
          <button
            type="button"
            onClick={() => (playing ? setPlaying(false) : handleResume())}
            className="flex h-7 w-7 items-center justify-center rounded bg-white/12 text-white hover:bg-white/20 cursor-pointer shrink-0"
            aria-label={playing ? 'Pause replay' : 'Play replay'}
          >
            {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            onClick={handleRestart}
            className="flex h-7 w-7 items-center justify-center rounded bg-white/5 text-slate-300 hover:bg-white/15 hover:text-white cursor-pointer shrink-0"
            title="Replay from start"
            aria-label="Replay from start"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>

          {/* Timeline Scrubber with subtle Beat Markers */}
          <div className="relative flex-1 flex items-center min-w-[100px]">
            <input
              type="range"
              min={0}
              max={Math.max(0.1, replay.duration)}
              step={0.01}
              value={Math.min(replay.duration, currentTime)}
              onChange={(e) => {
                setArrowPhase(false);
                setArrowElapsed(ARROW_PREVIEW_DURATION);
                setPlaying(false);
                setPausedBeat(null);
                setCurrentTime(Number(e.target.value));
              }}
              className="dompic-slider relative z-10 w-full"
              aria-label="Replay timeline"
            />
            {storyline.beats
              .filter((b) => b.pauseOnBeat)
              .map((b) => {
                const pct = Math.max(0, Math.min(100, (b.time / Math.max(0.1, replay.duration)) * 100));
                return (
                  <span
                    key={`mark-${b.id}`}
                    className="pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 h-2.5 w-2.5 rounded-full border border-[#0d1215]"
                    style={{
                      left: `${pct}%`,
                      backgroundColor: toneColors(b.tone).ring,
                    }}
                  />
                );
              })}
          </div>

          <span className="font-mono text-[11px] tabular-nums text-slate-400 whitespace-nowrap">
            {currentTime.toFixed(1)}s
          </span>
        </div>

        {/* Clean Toggle Options */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setBaseSpeed((s) => (s === 1 ? 0.5 : 1))}
            className="rounded border border-white/10 bg-white/5 px-2 py-1 font-mono text-[11px] text-slate-300 hover:text-white cursor-pointer whitespace-nowrap"
            title="Playback speed"
          >
            {baseSpeed}x
          </button>

          <button
            type="button"
            onClick={() => setAutoPause((v) => !v)}
            className={`flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium cursor-pointer transition-colors whitespace-nowrap ${
              autoPause
                ? 'border-amber-400/45 bg-amber-400/12 text-amber-200'
                : 'border-white/10 bg-transparent text-slate-400 hover:text-white'
            }`}
            title="Auto slow-motion & pause at key events"
          >
            <Timer className="h-3 w-3" />
            <span className="hidden sm:inline">Auto-Pause</span>
          </button>

          <button
            type="button"
            onClick={() => setFocusZoom((v) => !v)}
            className={`flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium cursor-pointer transition-colors whitespace-nowrap ${
              focusZoom
                ? 'border-white/25 bg-white/12 text-white'
                : 'border-white/10 bg-transparent text-slate-400 hover:text-white'
            }`}
            title="Toggle camera focus on relevant action"
          >
            <Focus className="h-3 w-3" />
            <span className="hidden sm:inline">Focus</span>
          </button>

          <button
            type="button"
            onClick={() => setAdvancedPaths((v) => !v)}
            className={`flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium cursor-pointer transition-colors whitespace-nowrap ${
              advancedPaths
                ? 'border-[#00e5c7]/55 bg-[#00e5c7]/14 text-[#5fffe8]'
                : 'border-white/10 bg-transparent text-slate-400 hover:text-white'
            }`}
            title="Show all ball trajectories at once"
          >
            <Layers className="h-3 w-3" />
            <span>Advanced Paths</span>
          </button>
        </div>
      </div>

      {/* Quiet Manual Ball Focus Selector (click any ball to spotlight its story) */}
      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
        <span className="mr-0.5">Focus ball:</span>
        {selectableBalls.map((id) => {
          const active = focusedBallId === id && !advancedPaths;
          const label = id === 0 ? 'Cue' : `#${id}`;
          return (
            <button
              key={id}
              type="button"
              onClick={() => {
                setAdvancedPaths(false);
                setFocusedBallId(id);
              }}
              className={`rounded border px-2 py-0.5 font-mono text-[11px] transition-colors cursor-pointer whitespace-nowrap ${
                active
                  ? 'border-[#fde047]/65 bg-[#fde047]/15 text-[#fef08a] font-semibold'
                  : 'border-white/10 bg-white/4 text-slate-300 hover:bg-white/10 hover:text-white'
              }`}
            >
              {label}
            </button>
          );
        })}
        <span className="ml-auto hidden sm:inline text-slate-500">
          Click any ball on the table to track it
        </span>
      </div>
    </div>
  );
}
