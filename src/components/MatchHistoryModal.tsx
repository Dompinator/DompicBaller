import { useCallback, useEffect, useState } from 'react';
import {
  Bot,
  Cloud,
  Globe,
  Loader2,
  LogOut,
  Play,
  Trash2,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import { useFirebase } from '../firebase/FirebaseProvider';
import {
  deleteSavedMatch,
  listSavedMatches,
  type SavedMatchSummary,
} from '../firebase/matchStore';
import { AI_PROFILES } from '../game/ai/profiles';

interface MatchHistoryModalProps {
  open: boolean;
  onClose: () => void;
  onOpenMatchAnalysis: (match: SavedMatchSummary) => Promise<void>;
}

function formatDate(ms: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return '';
  }
}

export function MatchHistoryModal({
  open,
  onClose,
  onOpenMatchAnalysis,
}: MatchHistoryModalProps) {
  const { user, profile, authBusy, authError, signInWithGoogle, signOutUser, refreshProfile } =
    useFirebase();
  const [matches, setMatches] = useState<SavedMatchSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const loadHistory = useCallback(async () => {
    if (!user) {
      setMatches([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const items = await listSavedMatches(user, 25);
      setMatches(items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load saved matches.');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (open && user) {
      void loadHistory();
      void refreshProfile();
    }
  }, [open, user, loadHistory, refreshProfile]);

  if (!open) return null;

  const handleDelete = async (matchId: string) => {
    if (!user) return;
    setDeletingId(matchId);
    setError(null);
    try {
      await deleteSavedMatch(user, matchId);
      setMatches((prev) => prev.filter((m) => m.id !== matchId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete match.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleOpen = async (match: SavedMatchSummary) => {
    setOpeningId(match.id);
    setError(null);
    try {
      await onOpenMatchAnalysis(match);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to open match analysis.');
    } finally {
      setOpeningId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/72 p-4">
      <div className="flex max-h-[86vh] w-full max-w-2xl flex-col rounded-lg border border-white/14 bg-[#11171b] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <Cloud className="h-4 w-4 text-[#00e5c7]" />
            <h2 className="font-display text-base font-bold text-white">
              Cloud Match History
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-md text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
            aria-label="Close match history"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {!user ? (
            <div className="flex flex-col items-center py-8 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-full border border-[#00e5c7]/30 bg-[#082420] text-[#00e5c7]">
                <Cloud className="h-6 w-6" />
              </div>
              <h3 className="mt-4 font-display text-lg font-bold text-white">
                Sync Your Matches & Analysis
              </h3>
              <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-slate-400">
                Sign in with Google to save completed matches, track decision scores and Brilliant shots, and replay past games from any device.
              </p>
              {authError && (
                <p className="mt-3 rounded-md border border-red-500/35 bg-red-950/40 px-3 py-2 text-xs text-red-200">
                  {authError}
                </p>
              )}
              <button
                type="button"
                onClick={() => void signInWithGoogle()}
                disabled={authBusy}
                className="mt-5 flex items-center gap-2 rounded-md bg-[#00e5c7] px-5 py-2.5 text-sm font-bold text-[#051815] transition-colors hover:bg-[#49f3dc] disabled:opacity-60 cursor-pointer"
              >
                {authBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                <span>Sign in with Google</span>
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Signed-in profile bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-white/10 bg-[#161e24] px-4 py-3">
                <div className="flex items-center gap-3 min-w-0">
                  {user.photoURL ? (
                    <img
                      src={user.photoURL}
                      alt=""
                      referrerPolicy="no-referrer"
                      className="h-9 w-9 rounded-full border border-white/15 object-cover shrink-0"
                    />
                  ) : (
                    <div className="flex h-9 w-9 items-center justify-center rounded-full bg-[#00e5c7]/20 font-display text-sm font-bold text-[#00e5c7] shrink-0">
                      {(profile?.displayName || user.displayName || 'P')[0]?.toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="truncate font-display text-sm font-bold text-white">
                      {profile?.displayName || user.displayName || 'Player'}
                    </p>
                    <p className="truncate text-[11px] text-slate-400">{user.email}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void signOutUser()}
                  disabled={authBusy}
                  className="flex items-center gap-1.5 rounded-md border border-white/12 bg-white/5 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>Sign out</span>
                </button>
              </div>

              {/* Career Stats */}
              {profile && (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <div className="rounded-md border border-white/10 bg-[#151c22] px-3 py-2.5 text-center">
                    <p className="font-mono text-lg font-bold tabular-nums text-white">
                      {profile.matchesPlayed}
                    </p>
                    <p className="text-[11px] text-slate-400">Matches</p>
                  </div>
                  <div className="rounded-md border border-white/10 bg-[#151c22] px-3 py-2.5 text-center">
                    <p className="font-mono text-lg font-bold tabular-nums text-[#d9a043]">
                      {profile.matchesWon}
                    </p>
                    <p className="text-[11px] text-slate-400">P1 Wins</p>
                  </div>
                  <div className="rounded-md border border-white/10 bg-[#151c22] px-3 py-2.5 text-center">
                    <p className="font-mono text-lg font-bold tabular-nums text-[#00e5c7]">
                      {profile.brilliantsFound}
                    </p>
                    <p className="text-[11px] text-slate-400">Brilliants</p>
                  </div>
                  <div className="rounded-md border border-white/10 bg-[#151c22] px-3 py-2.5 text-center">
                    <p className="font-mono text-lg font-bold tabular-nums text-white">
                      {profile.bestDecisionScore}
                    </p>
                    <p className="text-[11px] text-slate-400">Best Score</p>
                  </div>
                </div>
              )}

              {error && (
                <p className="rounded-md border border-red-500/35 bg-red-950/40 px-3 py-2 text-xs text-red-200">
                  {error}
                </p>
              )}

              {/* Saved Matches List */}
              <div className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Saved Matches
                </h3>
                {loading ? (
                  <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-400">
                    <Loader2 className="h-4 w-4 animate-spin text-[#00e5c7]" />
                    <span>Loading saved matches…</span>
                  </div>
                ) : matches.length === 0 ? (
                  <div className="rounded-md border border-dashed border-white/12 px-4 py-8 text-center text-xs text-slate-400">
                    No saved matches yet. Finish a match while signed in to save it here automatically.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {matches.map((m) => {
                      const p1Won = m.winner === 1;
                      const opponentLabel =
                        m.opponentMode === 'ai' && m.aiDifficulty !== 'none'
                          ? `AI · ${AI_PROFILES[m.aiDifficulty].label}`
                          : m.player2Name;
                      return (
                        <div
                          key={m.id}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-white/10 bg-[#151c22] px-4 py-3"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              {m.opponentMode === 'ai' ? (
                                <Bot className="h-3.5 w-3.5 text-[#00e5c7] shrink-0" />
                              ) : m.opponentMode === 'online' ? (
                                <Globe className="h-3.5 w-3.5 text-[#00e5c7] shrink-0" />
                              ) : (
                                <Users className="h-3.5 w-3.5 text-[#d9a043] shrink-0" />
                              )}
                              <span className="truncate font-display text-sm font-bold text-white">
                                {m.player1Name} vs {opponentLabel}
                              </span>
                              <span
                                className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold shrink-0 ${
                                  p1Won
                                    ? 'bg-[#00e5c7]/15 text-[#5fffe8]'
                                    : 'bg-[#d9a043]/15 text-[#f3d189]'
                                }`}
                              >
                                <Trophy className="h-2.5 w-2.5" />
                                {p1Won ? 'P1 Win' : 'P2 Win'}
                              </span>
                            </div>
                            <p className="mt-1 text-[11px] text-slate-400">
                              {m.totalShots} shots
                              {m.analyzed ? ` · P1 ${m.p1Score}/100 · P2 ${m.p2Score}/100` : ''}
                              {m.brilliantCount > 0 ? ` · ${m.brilliantCount} Brilliant` : ''}
                              {m.createdAtMs ? ` · ${formatDate(m.createdAtMs)}` : ''}
                            </p>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            {m.hasFullReplay && (
                              <button
                                type="button"
                                onClick={() => void handleOpen(m)}
                                disabled={openingId === m.id}
                                className="flex items-center gap-1.5 rounded-md bg-[#00e5c7] px-3 py-1.5 text-xs font-bold text-[#051815] transition-colors hover:bg-[#49f3dc] disabled:opacity-60 cursor-pointer"
                              >
                                {openingId === m.id ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Play className="h-3.5 w-3.5" />
                                )}
                                <span>Review</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void handleDelete(m.id)}
                              disabled={deletingId === m.id}
                              className="flex h-8 w-8 items-center justify-center rounded-md border border-white/10 text-slate-400 hover:border-red-500/40 hover:bg-red-950/40 hover:text-red-300 disabled:opacity-50 cursor-pointer"
                              title="Delete saved match"
                              aria-label="Delete saved match"
                            >
                              {deletingId === m.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Trash2 className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
