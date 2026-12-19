import { useCallback, useEffect, useRef, useState } from 'react';
import { MatchAnalyzer } from './components/analyzer/MatchAnalyzer';
import { GameCanvas } from './components/GameCanvas';
import { MatchHistoryModal } from './components/MatchHistoryModal';
import { MatchHUD } from './components/MatchHUD';
import { RulesModal } from './components/RulesModal';
import { useFirebase } from './firebase/FirebaseProvider';
import {
  attachAnalysisToSavedMatch,
  loadSavedMatchShots,
  saveCompletedMatch,
  type SavedMatchSummary,
} from './firebase/matchStore';
import { analyzeMatch } from './game/analyzer/analyzeMatch';
import type { MatchAnalysisReport } from './game/analyzer/types';
import { DEFAULT_RULES_CONFIG, TABLE_GEOMETRY } from './game/config';
import type { BilliardsMatchController } from './game/matchController';
import type { FeltThemeId, HudSnapshot } from './game/types';

const INITIAL_HUD: HudSnapshot = {
  phase: 'aiming',
  currentPlayer: 1,
  groups: { 1: null, 2: null },
  remainingSolids: [1, 2, 3, 4, 5, 6, 7],
  remainingStripes: [9, 10, 11, 12, 13, 14, 15],
  eightBallOnTable: true,
  tableOpen: true,
  isBreakShot: true,
  shotNumber: 0,
  power: 0.72,
  isCharging: false,
  ballInHand: false,
  kitchenOnly: false,
  isCuePlacementValid: true,
  targetBallHint: '—',
  lastEventMessage: 'Opening break — Player 1 to shoot.',
  lastFoul: null,
  winner: null,
  winReason: null,
  feltTheme: 'emerald',
  cameraMode: 'perspective',
  muted: false,
  recordedShots: 0,
  opponentMode: 'ai',
  aiDifficulty: 'intermediate',
  aiPlayer: 2,
  isAIThinking: false,
  aiStatusText: null,
  matchStarted: false,
  recentShots: [],
};

export default function App() {
  const { user, profile, refreshProfile } = useFirebase();
  const controllerRef = useRef<BilliardsMatchController | null>(null);
  const savedMatchKeyRef = useRef<string | null>(null);
  const savedMatchIdRef = useRef<string | null>(null);
  const analyzedAttachedRef = useRef<boolean>(false);

  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [guideOpen, setGuideOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [cloudSaveState, setCloudSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [analysisReport, setAnalysisReport] = useState<MatchAnalysisReport | null>(null);
  const [analysisPlayerNames, setAnalysisPlayerNames] = useState<Record<1 | 2, string>>({
    1: 'Player 1',
    2: 'Player 2',
  });
  const [analyzing, setAnalyzing] = useState(false);

  const handleControllerReady = useCallback((controller: BilliardsMatchController) => {
    controllerRef.current = controller;
  }, []);

  const handleHudUpdate = useCallback((snapshot: HudSnapshot) => {
    setHud(snapshot);
  }, []);

  // Automatically save a completed match once when signed in
  useEffect(() => {
    if (hud.phase !== 'match_over' || hud.winner === null || !user) return;
    const controller = controllerRef.current;
    if (!controller) return;
    const input = controller.getAnalysisInput();
    const matchKey = `${user.uid}_${input.rackSeed}_${input.records.length}`;
    if (savedMatchKeyRef.current === matchKey) return;
    savedMatchKeyRef.current = matchKey;
    analyzedAttachedRef.current = false;
    setCloudSaveState('saving');

    void saveCompletedMatch({
      user,
      rackSeed: input.rackSeed,
      opponentMode: hud.opponentMode,
      aiDifficulty: hud.aiDifficulty,
      player1Name: input.playerNames[1],
      player2Name: input.playerNames[2],
      winner: hud.winner,
      winReason: input.winReason || 'Match complete.',
      feltTheme: hud.feltTheme,
      records: input.records,
    })
      .then((matchId) => {
        savedMatchIdRef.current = matchId;
        setCloudSaveState('saved');
        void refreshProfile();
      })
      .catch((err) => {
        console.error('Auto-save match failed:', err);
        setCloudSaveState('error');
      });
  }, [hud.phase, hud.winner, hud.opponentMode, hud.aiDifficulty, hud.feltTheme, user, refreshProfile]);

  const handleAnalyzeMatch = useCallback(() => {
    const controller = controllerRef.current;
    if (!controller) return;
    setAnalyzing(true);
    // Defer one frame so the loading state renders immediately before physics replay runs
    window.setTimeout(() => {
      try {
        const input = controller.getAnalysisInput();
        setAnalysisPlayerNames(input.playerNames);
        const report = analyzeMatch({
          records: input.records,
          rackSeed: input.rackSeed,
          winner: input.winner,
          winReason: input.winReason,
          table: input.table,
          rulesConfig: input.rulesConfig,
        });
        setAnalysisReport(report);

        // One-time cloud attach of analyzer scores & Brilliant counts for the saved match
        if (user && savedMatchIdRef.current && !analyzedAttachedRef.current) {
          analyzedAttachedRef.current = true;
          void attachAnalysisToSavedMatch(user, savedMatchIdRef.current, report)
            .then(() => refreshProfile())
            .catch((err) => console.error('Failed to attach analysis:', err));
        }
      } finally {
        setAnalyzing(false);
      }
    }, 30);
  }, [user, refreshProfile]);

  const handleOpenSavedMatch = useCallback(
    async (match: SavedMatchSummary) => {
      if (!user) return;
      setHistoryOpen(false);
      setAnalyzing(true);
      try {
        const shots = await loadSavedMatchShots(user, match.id);
        setAnalysisPlayerNames({ 1: match.player1Name, 2: match.player2Name });
        const report = analyzeMatch({
          records: shots,
          rackSeed: match.rackSeed,
          winner: match.winner,
          winReason: match.winReason,
          table: TABLE_GEOMETRY,
          rulesConfig: DEFAULT_RULES_CONFIG,
        });
        setAnalysisReport(report);
      } finally {
        setAnalyzing(false);
      }
    },
    [user],
  );

  const handleRestart = useCallback(() => {
    savedMatchKeyRef.current = null;
    savedMatchIdRef.current = null;
    analyzedAttachedRef.current = false;
    setCloudSaveState('idle');
    setAnalysisReport(null);
    controllerRef.current?.restartMatch();
  }, []);

  const handleExportLog = useCallback(() => {
    const json = controllerRef.current?.exportShotLog();
    if (!json) return;
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `dompic-billiards-match-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, []);

  const handleExportReport = useCallback(() => {
    if (!analysisReport) return;
    const json = JSON.stringify(analysisReport, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `dompic-billiards-analysis-${analysisReport.rackSeed}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, [analysisReport]);

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-[#101518]">
      <GameCanvas
        onControllerReady={handleControllerReady}
        onHudUpdate={handleHudUpdate}
      />

      {!analysisReport && (
        <MatchHUD
          hud={hud}
          onPowerChange={(p) => controllerRef.current?.setPower(p)}
          onShoot={() => controllerRef.current?.shootCurrentPower()}
          onRepositionCue={() => controllerRef.current?.enableRepositionCue()}
          onFeltChange={(theme: FeltThemeId) => controllerRef.current?.setFeltTheme(theme)}
          onToggleCamera={() => controllerRef.current?.toggleCameraMode()}
          onToggleMute={() => controllerRef.current?.toggleMute()}
          onRestart={handleRestart}
          onOpenSetup={() => {
            savedMatchKeyRef.current = null;
            savedMatchIdRef.current = null;
            analyzedAttachedRef.current = false;
            setCloudSaveState('idle');
            setAnalysisReport(null);
            controllerRef.current?.reopenSetup();
          }}
          onConfigureOpponent={(mode, diff) => controllerRef.current?.configureOpponent(mode, diff)}
          onStartMatch={(mode, diff) => {
            savedMatchKeyRef.current = null;
            savedMatchIdRef.current = null;
            analyzedAttachedRef.current = false;
            setCloudSaveState('idle');
            setAnalysisReport(null);
            controllerRef.current?.startNewMatch({ opponentMode: mode, aiDifficulty: diff });
          }}
          onOpenGuide={() => setGuideOpen(true)}
          onAnalyzeMatch={handleAnalyzeMatch}
          onOpenHistory={() => setHistoryOpen(true)}
          cloudUserLabel={user ? profile?.displayName || user.displayName || user.email?.split('@')[0] || 'Account' : null}
          cloudSaveState={cloudSaveState}
        />
      )}

      {analyzing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-6">
          <div className="border border-[#00e5c7]/40 bg-[#11171b] px-7 py-5 text-center">
            <p className="font-display text-base font-semibold text-white">
              Analyzing Match…
            </p>
            <p className="mt-1 text-xs text-slate-400">
              Re-simulating shots and checking alternative sequences
            </p>
          </div>
        </div>
      )}

      {analysisReport && (
        <MatchAnalyzer
          report={analysisReport}
          table={TABLE_GEOMETRY}
          feltTheme={hud.feltTheme}
          playerNames={analysisPlayerNames}
          onPlayBrilliantSound={() => controllerRef.current?.playBrilliantSound()}
          onStepSound={(pos) => controllerRef.current?.playStepSound(pos)}
          onCloseToTable={() => setAnalysisReport(null)}
          onPlayAgain={handleRestart}
          onExportReport={handleExportReport}
        />
      )}

      <RulesModal
        open={guideOpen}
        onClose={() => setGuideOpen(false)}
        recentShots={hud.recentShots}
        recordedShots={hud.recordedShots}
        onExportLog={handleExportLog}
      />

      <MatchHistoryModal
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        onOpenMatchAnalysis={handleOpenSavedMatch}
      />
    </main>
  );
}
