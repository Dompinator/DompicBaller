import { useState } from 'react';
import {
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  Cloud,
  Copy,
  Eye,
  Globe,
  HelpCircle,
  History,
  Loader2,
  LogOut,
  Move,
  RotateCcw,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { AI_DIFFICULTY_ORDER, AI_PROFILES } from '../game/ai/profiles';
import type { AIDifficulty, OpponentMode } from '../game/ai/types';
import { FELT_THEMES } from '../game/config';
import type { FeltThemeId, HudSnapshot, PlayerId } from '../game/types';
import { BallIcon } from './BallIcon';

interface MatchHUDProps {
  hud: HudSnapshot;
  onPowerChange: (power: number) => void;
  onShoot: () => void;
  onRepositionCue: () => void;
  onFeltChange: (theme: FeltThemeId) => void;
  onToggleCamera: () => void;
  onToggleMute: () => void;
  onRestart: () => void;
  onOpenSetup: () => void;
  onConfigureOpponent: (mode: OpponentMode, difficulty?: AIDifficulty) => void;
  onStartMatch: (mode: OpponentMode, difficulty: AIDifficulty) => void;
  onOpenGuide: () => void;
  onAnalyzeMatch: () => void;
  onOpenHistory: () => void;
  cloudUserLabel: string | null;
  cloudSaveState: 'idle' | 'saving' | 'saved' | 'error';
  onlineBusy: boolean;
  onlineError: string | null;
  joinCodeInput: string;
  onJoinCodeChange: (code: string) => void;
  onSignInForOnline: () => void;
  onCreateOnlineRoom: () => void;
  onJoinOnlineRoom: (code: string) => void;
  onLeaveOnlineRoom: () => void;
  onOnlineRematch: () => void;
}

const FELT_ORDER: FeltThemeId[] = ['emerald', 'tournament_blue', 'slate'];

function getPlayerLabel(player: PlayerId, hud: HudSnapshot): string {
  if (hud.opponentMode === 'online') {
    const name = player === 1 ? hud.onlineHostName : hud.onlineGuestName;
    if (name) return name;
  }
  if (player === 2 && hud.opponentMode === 'ai' && hud.aiPlayer === 2) {
    return `AI · ${AI_PROFILES[hud.aiDifficulty].label}`;
  }
  return `Player ${player}`;
}

function PlayerPanel({
  player,
  hud,
}: {
  player: PlayerId;
  hud: HudSnapshot;
}) {
  const isActive = hud.currentPlayer === player && hud.phase !== 'match_over' && hud.matchStarted;
  const group = hud.groups[player];
  const remainingIds =
    group === 'solids'
      ? hud.remainingSolids
      : group === 'stripes'
        ? hud.remainingStripes
        : [];
  const allPossibleIds =
    group === 'solids'
      ? [1, 2, 3, 4, 5, 6, 7]
      : group === 'stripes'
        ? [9, 10, 11, 12, 13, 14, 15]
        : [];
  const onEightBall = !hud.tableOpen && group !== null && remainingIds.length === 0;
  const isBot = player === 2 && hud.opponentMode === 'ai' && hud.aiPlayer === 2;

  return (
    <div
      className={`flex items-center gap-3 px-3 py-1.5 rounded-md transition-colors border ${
        isActive
          ? 'bg-[#1a2228]/95 border-[#d9a043]/70 text-white'
          : 'bg-transparent border-transparent text-slate-400'
      }`}
    >
      <div className="flex flex-col leading-tight min-w-[84px]">
        <div className="flex items-center gap-1.5 whitespace-nowrap">
          {isBot && <Bot className="h-3.5 w-3.5 text-[#00e5c7] shrink-0" />}
          <span className={`font-display text-sm font-semibold ${isActive ? 'text-white' : 'text-slate-300'}`}>
            {getPlayerLabel(player, hud)}
          </span>
        </div>
        <div className="text-[11px] text-slate-400 whitespace-nowrap">
          {hud.tableOpen
            ? 'Open table'
            : onEightBall
              ? 'On 8-ball'
              : group === 'solids'
                ? 'Solids · 1–7'
                : 'Stripes · 9–15'}
        </div>
      </div>

      {/* Remaining balls visual strip */}
      <div className="hidden sm:flex items-center gap-1 min-w-[136px]">
        {hud.tableOpen ? (
          <span className="text-[11px] text-slate-500 whitespace-nowrap">—</span>
        ) : onEightBall ? (
          <div className="flex items-center gap-1.5">
            <BallIcon id={8} size={18} dimmed={!hud.eightBallOnTable} />
            <span className="text-[11px] font-medium text-[#d9a043] whitespace-nowrap">Target</span>
          </div>
        ) : (
          allPossibleIds.map((id) => (
            <BallIcon key={id} id={id} size={17} dimmed={!remainingIds.includes(id)} />
          ))
        )}
      </div>

      {/* Remaining numeric count */}
      {!hud.tableOpen && (
        <span className="font-mono text-xs font-semibold tabular-nums text-slate-200 min-w-[14px] text-right">
          {onEightBall ? (hud.eightBallOnTable ? '8' : '0') : remainingIds.length}
        </span>
      )}
    </div>
  );
}

export function MatchHUD({
  hud,
  onPowerChange,
  onShoot,
  onRepositionCue,
  onFeltChange,
  onToggleCamera,
  onToggleMute,
  onRestart,
  onOpenSetup,
  onConfigureOpponent,
  onStartMatch,
  onOpenGuide,
  onAnalyzeMatch,
  onOpenHistory,
  cloudUserLabel,
  cloudSaveState,
  onlineBusy,
  onlineError,
  joinCodeInput,
  onJoinCodeChange,
  onSignInForOnline,
  onCreateOnlineRoom,
  onJoinOnlineRoom,
  onLeaveOnlineRoom,
  onOnlineRematch,
}: MatchHUDProps) {
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);

  const isOnline = hud.opponentMode === 'online';
  const isHumanActive = isOnline
    ? !hud.onlineWaitingForGuest &&
      !hud.onlineOpponentLeft &&
      hud.onlineLocalPlayer !== null &&
      hud.currentPlayer === hud.onlineLocalPlayer
    : !(hud.opponentMode === 'ai' && hud.aiPlayer === hud.currentPlayer);
  const canShoot = hud.matchStarted && hud.phase === 'aiming' && isHumanActive && !hud.isAIThinking;
  const powerPercent = Math.round(hud.power * 100);

  const handleCopyInvite = async () => {
    if (!hud.onlineRoomId) return;
    const url = `${window.location.origin}${window.location.pathname}?room=${hud.onlineRoomId}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedInvite(true);
      window.setTimeout(() => setCopiedInvite(false), 2000);
    } catch {
      // Fallback: copy plain code
      try {
        await navigator.clipboard.writeText(hud.onlineRoomId);
        setCopiedInvite(true);
        window.setTimeout(() => setCopiedInvite(false), 2000);
      } catch {
        // Ignore clipboard errors in restricted browsers
      }
    }
  };

  return (
    <div className="pointer-events-none fixed inset-0 z-10 flex flex-col justify-between">
      {/* Slim Top Scoreboard Bar (solid/alpha backing, zero backdrop-blur over WebGL) */}
      <header className="pointer-events-auto flex items-center justify-between gap-4 border-b border-white/10 bg-[#0f1418]/92 px-4 py-2 sm:px-6">
        {/* Brand Zone */}
        <div className="flex items-center shrink-0">
          <span className="font-display text-base sm:text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0">
            Dompic Billiards
          </span>
        </div>

        {/* Center Match Scoreboard */}
        <div className="flex items-center gap-2 sm:gap-4 overflow-hidden">
          <PlayerPanel player={1} hud={hud} />
          <div className="flex flex-col items-center px-1 shrink-0">
            <span className="font-mono text-[10px] text-slate-500 tabular-nums whitespace-nowrap">
              Shot {hud.shotNumber}
            </span>
            <span className="text-[11px] font-medium text-[#d9a043] whitespace-nowrap">
              {!hud.matchStarted
                ? hud.onlineWaitingForGuest
                  ? `Room ${hud.onlineRoomId}`
                  : 'Setup'
                : hud.phase === 'match_over'
                  ? `${getPlayerLabel(hud.winner ?? 1, hud)} won`
                  : hud.onlineOpponentLeft
                    ? 'Opponent left'
                    : hud.isAIThinking
                      ? 'AI thinking'
                      : hud.isBreakShot
                        ? isOnline && isHumanActive
                          ? 'Your break'
                          : 'Break'
                        : hud.phase === 'shooting'
                          ? 'Rolling'
                          : hud.phase === 'placing_cue'
                            ? isOnline && !isHumanActive
                              ? 'Opp placing'
                              : 'Ball in hand'
                            : isOnline
                              ? isHumanActive
                                ? 'Your turn'
                                : 'Opp turn'
                              : `P${hud.currentPlayer} turn`}
            </span>
          </div>
          <PlayerPanel player={2} hud={hud} />
        </div>

        {/* Utility Actions */}
        <div className="flex items-center gap-1.5 shrink-0">
          {isOnline && hud.onlineRoomId && (
            <button
              type="button"
              onClick={onLeaveOnlineRoom}
              className="flex items-center gap-1.5 rounded-md border border-red-500/30 bg-red-950/35 px-2.5 py-1.5 text-xs font-medium text-red-200 transition-colors hover:bg-red-900/45 cursor-pointer whitespace-nowrap shrink-0"
              title="Leave online room"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Leave</span>
            </button>
          )}
          <button
            type="button"
            onClick={onOpenSetup}
            className="flex items-center gap-1.5 rounded-md border border-white/12 bg-white/5 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-white/12 hover:text-white cursor-pointer whitespace-nowrap shrink-0"
            title="Select opponent & AI difficulty"
          >
            {hud.opponentMode === 'ai' ? (
              <Bot className="h-3.5 w-3.5 text-[#00e5c7]" />
            ) : hud.opponentMode === 'online' ? (
              <Globe className="h-3.5 w-3.5 text-[#00e5c7]" />
            ) : (
              <Users className="h-3.5 w-3.5" />
            )}
            <span className="hidden md:inline">
              {hud.opponentMode === 'ai'
                ? AI_PROFILES[hud.aiDifficulty].label
                : hud.opponentMode === 'online'
                  ? hud.onlineRoomId || 'Online'
                  : '2 Players'}
            </span>
          </button>
          <button
            type="button"
            onClick={onOpenHistory}
            className="flex items-center gap-1.5 rounded-md border border-white/12 bg-white/5 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-white/12 hover:text-white cursor-pointer whitespace-nowrap shrink-0"
            title={cloudUserLabel ? `Signed in as ${cloudUserLabel} — Match History` : 'Sign in & Match History'}
            aria-label="Cloud Match History"
          >
            <Cloud className={`h-3.5 w-3.5 ${cloudUserLabel ? 'text-[#00e5c7]' : 'text-slate-400'}`} />
            <span className="hidden lg:inline max-w-[96px] truncate">
              {cloudUserLabel ?? 'Sign in'}
            </span>
          </button>
          <button
            type="button"
            onClick={onOpenGuide}
            className="flex h-8 w-8 items-center justify-center rounded-md text-slate-300 transition-colors hover:bg-white/10 hover:text-white cursor-pointer"
            title="Rules & Controls"
            aria-label="Rules and Controls"
          >
            <HelpCircle className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onToggleMute}
            className="flex h-8 w-8 items-center justify-center rounded-md text-slate-300 transition-colors hover:bg-white/10 hover:text-white cursor-pointer"
            title={hud.muted ? 'Unmute Audio' : 'Mute Audio'}
            aria-label={hud.muted ? 'Unmute Audio' : 'Mute Audio'}
          >
            {hud.muted ? <VolumeX className="h-4 w-4 text-slate-500" /> : <Volume2 className="h-4 w-4" />}
          </button>
          {!isOnline && (
            <button
              type="button"
              onClick={onRestart}
              className="flex items-center gap-1.5 rounded-md border border-white/12 bg-white/5 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-white/12 hover:text-white cursor-pointer whitespace-nowrap shrink-0"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Restart</span>
            </button>
          )}
        </div>
      </header>

      {/* Bottom Status Message + Collapsible Control Dock */}
      <div className="flex flex-col items-center gap-2 px-3 pb-3 sm:pb-4">
        {/* Quiet single-line event notice right above the dock */}
        {hud.phase !== 'match_over' && (
          <div
            className={`pointer-events-none flex items-center gap-2 rounded-md border px-3.5 py-1 text-xs font-medium max-w-[92vw] truncate ${
              hud.lastFoul
                ? 'border-red-500/40 bg-[#2a1215]/92 text-red-200'
                : hud.phase === 'placing_cue'
                  ? 'border-[#d9a043]/50 bg-[#241e12]/92 text-[#f3d189]'
                  : 'border-white/10 bg-[#0f1418]/88 text-slate-200'
            }`}
          >
            <span className="truncate">{hud.lastEventMessage}</span>
            {hud.phase === 'placing_cue' && !hud.isCuePlacementValid && (
              <span className="text-red-300 shrink-0">· Blocked spot</span>
            )}
          </div>
        )}

        {/* Dock collapse toggle */}
        <div className="pointer-events-auto flex flex-col items-center">
          <button
            type="button"
            onClick={() => setDockCollapsed((v) => !v)}
            className="flex items-center gap-1 rounded-t-md border border-b-0 border-white/12 bg-[#0f1418]/92 px-3 py-0.5 text-[11px] font-medium text-slate-400 transition-colors hover:text-white cursor-pointer"
          >
            {dockCollapsed ? (
              <>
                <ChevronUp className="h-3 w-3" />
                <span>Show controls</span>
              </>
            ) : (
              <>
                <ChevronDown className="h-3 w-3" />
                <span>Hide</span>
              </>
            )}
          </button>

          {!dockCollapsed && (
            <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 rounded-lg border border-white/12 bg-[#0f1418]/92 px-4 py-2.5 max-w-[95vw]">
              {/* Shot Power Control */}
              <div className="flex items-center gap-2.5">
                <label
                  htmlFor="power-slider"
                  className="text-xs font-medium text-slate-400 whitespace-nowrap"
                >
                  Power
                </label>
                <div className="relative flex items-center w-28 sm:w-36">
                  <div
                    className="pointer-events-none absolute left-0 h-1.5 rounded-full bg-gradient-to-r from-emerald-500 via-amber-400 to-red-500"
                    style={{ width: `${powerPercent}%` }}
                  />
                  <input
                    id="power-slider"
                    type="range"
                    min={8}
                    max={100}
                    value={powerPercent}
                    disabled={!canShoot}
                    onChange={(e) => onPowerChange(Number(e.target.value) / 100)}
                    className="dompic-slider relative z-10 w-full bg-transparent"
                  />
                </div>
                <span className="font-mono text-xs font-semibold tabular-nums text-white w-9 text-right">
                  {powerPercent}%
                </span>
              </div>

              {/* Shoot Button */}
              <button
                type="button"
                onClick={onShoot}
                disabled={!canShoot}
                className={`rounded-md px-4 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  canShoot
                    ? 'bg-[#d9a043] text-[#111518] hover:bg-[#e5b15a]'
                    : 'bg-white/10 text-slate-500 cursor-not-allowed'
                }`}
              >
                {hud.isCharging ? 'Release' : 'Shoot'}
              </button>

              {/* Optional Reposition Cue button when holding Ball-in-Hand */}
              {hud.ballInHand && hud.phase === 'aiming' && (
                <button
                  type="button"
                  onClick={onRepositionCue}
                  className="flex items-center gap-1 rounded-md border border-[#d9a043]/50 bg-[#d9a043]/15 px-2.5 py-1.5 text-xs font-medium text-[#f3d189] hover:bg-[#d9a043]/25 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Move className="h-3.5 w-3.5" />
                  <span>Move cue</span>
                </button>
              )}

              <div className="hidden sm:block h-4 w-px bg-white/12" />

              {/* Aiming Target Metadata (clean unboxed text) */}
              <div className="hidden md:flex items-center gap-1.5 text-xs text-slate-400 whitespace-nowrap min-w-[100px]">
                <span>Aim:</span>
                <span className="font-medium text-slate-200 truncate max-w-[96px]">
                  {hud.targetBallHint}
                </span>
              </div>

              <div className="hidden md:block h-4 w-px bg-white/12" />

              {/* Felt Color Selector */}
              <div className="flex items-center gap-1.5" role="group" aria-label="Table felt color">
                {FELT_ORDER.map((id) => {
                  const theme = FELT_THEMES[id];
                  const active = hud.feltTheme === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => onFeltChange(id)}
                      title={`${theme.label} felt`}
                      aria-label={`${theme.label} felt`}
                      className={`h-5 w-5 rounded-full transition-transform cursor-pointer ${
                        active
                          ? 'ring-2 ring-white ring-offset-2 ring-offset-[#0f1418] scale-105'
                          : 'opacity-75 hover:opacity-100'
                      }`}
                      style={{ backgroundColor: theme.swatchHex }}
                    />
                  );
                })}
              </div>

              {/* Camera Angle Toggle */}
              <button
                type="button"
                onClick={onToggleCamera}
                className="flex items-center gap-1 rounded-md border border-white/12 bg-white/5 px-2.5 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:bg-white/12 hover:text-white cursor-pointer whitespace-nowrap shrink-0"
                title="Switch camera angle"
              >
                <Eye className="h-3.5 w-3.5" />
                <span>{hud.cameraMode === 'perspective' ? '2.5D' : 'Top'}</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Pre-Match Opponent / AI Difficulty / Online 1v1 Lobby */}
      {!hud.matchStarted && (
        <div className="pointer-events-auto fixed inset-0 z-30 flex items-center justify-center bg-black/68 p-4">
          {hud.opponentMode === 'online' && hud.onlineWaitingForGuest && hud.onlineRoomId ? (
            <div className="w-full max-w-md rounded-lg border border-[#00e5c7]/40 bg-[#11171b] p-6 text-center shadow-2xl">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full border border-[#00e5c7]/35 bg-[#082420] text-[#00e5c7]">
                <Loader2 className="h-5 w-5 animate-spin" />
              </div>
              <h2 className="mt-3 font-display text-xl font-bold text-white">
                Waiting for Opponent
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                Share this room code or invite link with your friend.
              </p>

              <div className="mt-4 rounded-md border border-white/14 bg-[#0b1014] px-4 py-3">
                <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-slate-400">
                  Room Code
                </p>
                <p className="mt-1 font-mono text-3xl font-bold tracking-[0.28em] text-[#00e5c7]">
                  {hud.onlineRoomId}
                </p>
              </div>

              <div className="mt-4 flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyInvite()}
                  className="flex w-full items-center justify-center gap-2 rounded-md bg-[#00e5c7] px-4 py-2.5 text-sm font-bold text-[#051815] transition-colors hover:bg-[#49f3dc] cursor-pointer"
                >
                  {copiedInvite ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                  <span>{copiedInvite ? 'Invite Link Copied!' : 'Copy Invite Link'}</span>
                </button>
                <button
                  type="button"
                  onClick={onLeaveOnlineRoom}
                  className="w-full rounded-md border border-white/15 bg-white/5 px-4 py-2 text-xs font-medium text-slate-300 transition-colors hover:bg-white/10 cursor-pointer"
                >
                  Cancel Room
                </button>
              </div>
            </div>
          ) : (
            <div className="w-full max-w-lg rounded-lg border border-white/14 bg-[#11171b] p-6 shadow-2xl">
              <div className="text-center">
                <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#d9a043]">
                  Dompic Entertainment
                </p>
                <h1 className="mt-1 font-display text-2xl sm:text-3xl font-bold text-white">
                  Dompic Billiards
                </h1>
                <p className="mt-1 text-xs text-slate-400">
                  Play against AI, pass-and-play locally, or challenge a friend online.
                </p>
              </div>

              {/* Opponent Mode Switch */}
              <div className="mt-5 grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => onConfigureOpponent('ai', hud.aiDifficulty)}
                  className={`flex flex-col sm:flex-row items-center justify-center gap-1.5 rounded-md border px-2 py-2.5 text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                    hud.opponentMode === 'ai'
                      ? 'border-[#00e5c7]/70 bg-[#082420] text-[#5fffe8]'
                      : 'border-white/12 bg-white/4 text-slate-300 hover:bg-white/8'
                  }`}
                >
                  <Bot className="h-4 w-4 shrink-0" />
                  <span>vs AI</span>
                </button>
                <button
                  type="button"
                  onClick={() => onConfigureOpponent('local_2p')}
                  className={`flex flex-col sm:flex-row items-center justify-center gap-1.5 rounded-md border px-2 py-2.5 text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                    hud.opponentMode === 'local_2p'
                      ? 'border-[#d9a043]/70 bg-[#231b0e] text-[#f3d189]'
                      : 'border-white/12 bg-white/4 text-slate-300 hover:bg-white/8'
                  }`}
                >
                  <Users className="h-4 w-4 shrink-0" />
                  <span>Local 2P</span>
                </button>
                <button
                  type="button"
                  onClick={() => onConfigureOpponent('online')}
                  className={`flex flex-col sm:flex-row items-center justify-center gap-1.5 rounded-md border px-2 py-2.5 text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                    hud.opponentMode === 'online'
                      ? 'border-[#00e5c7]/70 bg-[#082420] text-[#5fffe8]'
                      : 'border-white/12 bg-white/4 text-slate-300 hover:bg-white/8'
                  }`}
                >
                  <Globe className="h-4 w-4 shrink-0" />
                  <span>Online 1v1</span>
                </button>
              </div>

              {/* Four Selectable AI Difficulty Levels */}
              {hud.opponentMode === 'ai' && (
                <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {AI_DIFFICULTY_ORDER.map((id) => {
                    const prof = AI_PROFILES[id];
                    const selected = hud.aiDifficulty === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => onConfigureOpponent('ai', id)}
                        className={`flex flex-col items-start rounded-md border px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                          selected
                            ? 'border-[#d9a043] bg-[#211b11] text-white'
                            : 'border-white/10 bg-[#151c22] text-slate-300 hover:border-white/25 hover:bg-[#192229]'
                        }`}
                      >
                        <span className="font-display text-sm font-bold">{prof.label}</span>
                        <span className="mt-0.5 text-[11px] leading-snug text-slate-400">
                          {prof.tagline}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Online 1v1 Room Create / Join */}
              {hud.opponentMode === 'online' && (
                <div className="mt-4 space-y-3 rounded-md border border-white/10 bg-[#151c22] p-4">
                  {!cloudUserLabel ? (
                    <div className="text-center">
                      <p className="text-xs leading-relaxed text-slate-300">
                        Sign in with Google to create or join a live online 8-ball room.
                      </p>
                      <button
                        type="button"
                        onClick={onSignInForOnline}
                        className="mt-3 w-full rounded-md bg-[#00e5c7] px-4 py-2.5 text-sm font-bold text-[#051815] transition-colors hover:bg-[#49f3dc] cursor-pointer"
                      >
                        Sign in with Google
                      </button>
                    </div>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={onCreateOnlineRoom}
                        disabled={onlineBusy}
                        className="flex w-full items-center justify-center gap-2 rounded-md bg-[#00e5c7] px-4 py-2.5 font-display text-sm font-bold text-[#051815] transition-colors hover:bg-[#49f3dc] disabled:opacity-60 cursor-pointer"
                      >
                        {onlineBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Globe className="h-4 w-4" />}
                        <span>Create Room</span>
                      </button>

                      <div className="flex items-center gap-2 text-[11px] text-slate-500">
                        <div className="h-px flex-1 bg-white/10" />
                        <span>or join with code</span>
                        <div className="h-px flex-1 bg-white/10" />
                      </div>

                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={joinCodeInput}
                          onChange={(e) =>
                            onJoinCodeChange(
                              e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6),
                            )
                          }
                          placeholder="ABC234"
                          maxLength={6}
                          className="flex-1 rounded-md border border-white/15 bg-[#0c1115] px-3 py-2 font-mono text-sm font-bold uppercase tracking-[0.22em] text-white placeholder:text-slate-600 focus:border-[#00e5c7] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => onJoinOnlineRoom(joinCodeInput)}
                          disabled={onlineBusy || joinCodeInput.length !== 6}
                          className="rounded-md bg-[#d9a043] px-4 py-2 text-sm font-bold text-[#111518] transition-colors hover:bg-[#e5b15a] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
                        >
                          Join
                        </button>
                      </div>

                      {onlineError && (
                        <p className="rounded-md border border-red-500/35 bg-red-950/40 px-3 py-2 text-xs text-red-200">
                          {onlineError}
                        </p>
                      )}
                    </>
                  )}
                </div>
              )}

              {hud.opponentMode !== 'online' && (
                <button
                  type="button"
                  onClick={() => onStartMatch(hud.opponentMode, hud.aiDifficulty)}
                  className="mt-5 w-full rounded-md bg-[#d9a043] px-5 py-2.5 font-display text-sm font-bold text-[#111518] transition-colors hover:bg-[#e5b15a] cursor-pointer"
                >
                  {hud.opponentMode === 'ai'
                    ? `Start Match vs ${AI_PROFILES[hud.aiDifficulty].label} AI`
                    : 'Start Local 2-Player Match'}
                </button>
              )}

              <button
                type="button"
                onClick={onOpenHistory}
                className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-md border border-white/12 bg-white/4 px-4 py-2 text-xs font-medium text-slate-300 transition-colors hover:bg-white/8 hover:text-white cursor-pointer"
              >
                <History className="h-3.5 w-3.5 text-[#00e5c7]" />
                <span>{cloudUserLabel ? 'View Cloud Match History' : 'Sign in with Google to Sync Matches'}</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Match Over Overlay */}
      {hud.phase === 'match_over' && hud.winner !== null && (
        <div className="pointer-events-auto fixed inset-0 z-30 flex items-center justify-center bg-black/65 p-4">
          <div className="w-full max-w-sm border border-[#d9a043]/40 bg-[#141a1f] p-7 text-center shadow-2xl">
            <p className="text-xs font-medium text-[#d9a043]">Match Complete</p>
            <h2 className="mt-1 font-display text-3xl font-bold text-white">
              {getPlayerLabel(hud.winner, hud)} Wins
            </h2>
            <p className="mt-2.5 text-sm leading-relaxed text-slate-300">
              {hud.winReason}
            </p>
            <div className="mt-4 flex flex-col items-center gap-1 text-xs font-mono text-slate-400">
              <span>{hud.shotNumber} shots played</span>
              {cloudSaveState === 'saving' && (
                <span className="font-sans text-[11px] text-slate-400">Saving match to cloud…</span>
              )}
              {cloudSaveState === 'saved' && (
                <span className="font-sans text-[11px] text-[#00e5c7]">Saved to Cloud Match History</span>
              )}
              {cloudSaveState === 'error' && (
                <span className="font-sans text-[11px] text-red-300">Could not save to cloud</span>
              )}
              {cloudSaveState === 'idle' && !cloudUserLabel && (
                <button
                  type="button"
                  onClick={onOpenHistory}
                  className="font-sans text-[11px] text-[#00e5c7] hover:underline cursor-pointer"
                >
                  Sign in with Google to save this match
                </button>
              )}
            </div>
            <div className="mt-6 flex flex-col gap-2.5">
              <button
                type="button"
                onClick={onAnalyzeMatch}
                className="w-full rounded-md bg-[#00e5c7] px-5 py-2.5 text-sm font-bold text-[#051815] transition-colors hover:bg-[#49f3dc] cursor-pointer whitespace-nowrap"
              >
                Analyze Match
              </button>
              <div className="flex items-center justify-center gap-2.5">
                {isOnline ? (
                  <>
                    <button
                      type="button"
                      onClick={onOnlineRematch}
                      disabled={onlineBusy || hud.onlineOpponentLeft}
                      className="flex-1 rounded-md bg-[#d9a043] px-4 py-2 text-sm font-semibold text-[#111518] transition-colors hover:bg-[#e5b15a] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                    >
                      Rematch
                    </button>
                    <button
                      type="button"
                      onClick={onLeaveOnlineRoom}
                      className="flex-1 rounded-md border border-white/15 bg-white/5 px-4 py-2 text-sm font-medium text-slate-200 transition-colors hover:bg-white/10 cursor-pointer whitespace-nowrap"
                    >
                      Leave Room
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={onRestart}
                      className="flex-1 rounded-md bg-[#d9a043] px-4 py-2 text-sm font-semibold text-[#111518] transition-colors hover:bg-[#e5b15a] cursor-pointer whitespace-nowrap"
                    >
                      Play Again
                    </button>
                    <button
                      type="button"
                      onClick={onOpenSetup}
                      className="flex-1 rounded-md border border-white/15 bg-white/5 px-4 py-2 text-sm font-medium text-slate-200 transition-colors hover:bg-white/10 cursor-pointer whitespace-nowrap"
                    >
                      Change Mode
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
