import { planAIShotAsync } from './ai/billiardsAI';
import { AI_PROFILES } from './ai/profiles';
import type { AIDifficulty, OpponentMode, PlannedAIShot } from './ai/types';
import { SoundEngine } from './audio/soundEngine';
import {
  BALL_SPECS,
  DEFAULT_PHYSICS_CONFIG,
  DEFAULT_RULES_CONFIG,
  SOLID_IDS,
  STRIPE_IDS,
  TABLE_GEOMETRY,
} from './config';
import { ShotHistoryRecorder } from './history/shotHistory';
import { BilliardsInputController } from './input/inputController';
import { computeAimPreview } from './physics/aiming';
import { BilliardsPhysicsEngine, cloneBallSnapshots } from './physics/engine';
import { createStandardEightBallRack } from './physics/rack';
import { BilliardsSceneController, type SceneRenderState } from './render/sceneController';
import { evaluateEightBallShot } from './rules/eightBallRules';
import type {
  BallSnapshot,
  BallState,
  CameraMode,
  FeltThemeId,
  HudSnapshot,
  MatchState,
  PhysicsConfig,
  PhysicsEvent,
  PlayerId,
  RulesConfig,
  Vec2,
} from './types';

function pickRandomStarter(): PlayerId {
  return Math.random() < 0.5 ? 1 : 2;
}

function createInitialMatchState(
  rackSeed: number,
  startingPlayer: PlayerId,
  starterLabel: string,
): MatchState {
  return {
    phase: 'aiming',
    currentPlayer: startingPlayer,
    groups: { 1: null, 2: null },
    tableOpen: true,
    isBreakShot: true,
    shotNumber: 0,
    ballInHand: false,
    kitchenOnly: false,
    winner: null,
    winReason: null,
    lastEventMessage: `Coin toss: ${starterLabel} breaks first.`,
    lastFoul: null,
    pocketedOrder: [],
    rackSeed,
  };
}

/**
 * Top-level game coordinator keeping physics, rules, shot history, audio,
 * input handling, and Three.js rendering cleanly separated from React UI.
 */
export class BilliardsMatchController {
  private physicsConfig: PhysicsConfig;
  private rulesConfig: RulesConfig;
  private physics: BilliardsPhysicsEngine;
  private history: ShotHistoryRecorder;
  private sound: SoundEngine;
  private scene: BilliardsSceneController;
  private input: BilliardsInputController;

  private balls: BallState[] = [];
  private matchState: MatchState;
  private shotStartingBalls: BallSnapshot[] = [];
  private shotEvents: PhysicsEvent[] = [];

  private aimDirection: Vec2 = { x: 1, z: 0 };
  private presetPower = 0.68; // Slider/button default power
  private chargePower = 0; // Active drag-back charge power
  private isCharging = false;

  private cuePlacementPos: Vec2 = { x: TABLE_GEOMETRY.headStringX, z: 0 };
  private isCuePlacementValid = true;

  private feltTheme: FeltThemeId = 'emerald';
  private cameraMode: CameraMode = 'perspective';
  private accumulator = 0;

  private onHudUpdate: (snapshot: HudSnapshot) => void;
  private lastHudPush = 0;

  // Opponent & AI turn coordination
  private opponentMode: OpponentMode = 'ai';
  private aiDifficulty: AIDifficulty = 'intermediate';
  private aiPlayer: PlayerId | null = 2;
  private matchStarted = false;
  private aiTurnToken = 0;
  private isAIThinking = false;
  private aiStatusText: string | null = null;
  private aiAnimState: {
    stage: 'delay' | 'placing' | 'aiming' | 'charging';
    elapsed: number;
    duration: number;
    plan: PlannedAIShot;
    startAngle: number;
    targetAngle: number;
    startCuePos: Vec2;
    token: number;
  } | null = null;

  // Online 1v1 multiplayer coordination
  private onlineRoomId: string | null = null;
  private onlineLocalPlayer: PlayerId | null = null;
  private onlineHostName: string | null = null;
  private onlineGuestName: string | null = null;
  private onlineWaitingForGuest = false;
  private onlineOpponentLeft = false;
  private onlineLastSentAimMs = 0;
  private lastShotWasRemote = false;
  private onlineShotPlacedCuePos: Vec2 | null = null;
  private pendingRemoteShot: { aimDir: Vec2; power: number; cuePos: Vec2 | null } | null = null;
  private onlineCallbacks: {
    onAim?: (aimDir: Vec2, power: number, cuePos: Vec2 | null) => void;
    onShot?: (aimDir: Vec2, power: number, cuePos: Vec2 | null) => void;
    onSettled?: (
      nextTurnPlayer: PlayerId,
      winner: PlayerId | null,
      winReason: string | null,
      shooterWasLocal: boolean,
    ) => void;
  } = {};

  constructor(options: {
    container: HTMLElement;
    onHudUpdate: (snapshot: HudSnapshot) => void;
    onContextLost?: () => void;
    onContextRestored?: () => void;
  }) {
    this.onHudUpdate = options.onHudUpdate;
    this.physicsConfig = { ...DEFAULT_PHYSICS_CONFIG };
    this.rulesConfig = { ...DEFAULT_RULES_CONFIG };

    const seed = Math.floor(Date.now() % 1_000_000_000);
    this.physics = new BilliardsPhysicsEngine(TABLE_GEOMETRY, this.physicsConfig);
    this.history = new ShotHistoryRecorder(seed);
    this.sound = new SoundEngine();

    const starter = pickRandomStarter();
    this.matchState = createInitialMatchState(seed, starter, this.getPlayerLabel(starter));
    this.balls = createStandardEightBallRack(TABLE_GEOMETRY, this.physicsConfig, seed);
    this.resetAimTowardRack();

    this.scene = new BilliardsSceneController({
      container: options.container,
      table: TABLE_GEOMETRY,
      ballRadius: this.physicsConfig.ballRadius,
      feltTheme: this.feltTheme,
      onFrameTick: (dt) => this.stepFrame(dt),
      onContextLost: options.onContextLost,
      onContextRestored: options.onContextRestored,
    });

    this.input = new BilliardsInputController(this.scene.getDomElement(), {
      screenToTable: (x, y) => this.scene.screenToTable(x, y),
      getCuePos: () => {
        const cue = this.balls.find((b) => b.id === 0 && !b.pocketed);
        return cue ? cue.pos : null;
      },
      isAimingAllowed: () =>
        this.matchStarted &&
        this.matchState.phase === 'aiming' &&
        !this.physics.running &&
        this.isHumanTurn(),
      isPlacingCue: () =>
        this.matchStarted &&
        this.matchState.phase === 'placing_cue' &&
        !this.physics.running &&
        this.isHumanTurn(),
      onAimChange: (dir) => {
        this.aimDirection = dir;
        this.emitOnlineAimThrottled();
        this.pushHudThrottled();
      },
      onPowerChargeChange: (power, charging) => {
        this.isCharging = charging;
        if (charging) {
          this.chargePower = power;
        } else if (power >= 0.06) {
          this.presetPower = Math.max(0.08, Math.min(1, power));
          this.chargePower = 0;
        } else {
          this.chargePower = 0;
        }
        this.emitOnlineAimThrottled();
        this.pushHudImmediate();
      },
      onShoot: (power) => {
        this.executeShot(power, false);
      },
      onCueDragMove: (pos) => {
        const clamped = this.physics.clampCuePlacement(pos, this.matchState.kitchenOnly);
        this.cuePlacementPos = clamped;
        this.isCuePlacementValid = this.physics.isCuePlacementValid(
          this.balls,
          clamped,
          this.matchState.kitchenOnly,
        );
        const cue = this.balls.find((b) => b.id === 0);
        if (cue) {
          cue.pocketed = false;
          cue.pocketId = null;
          cue.y = 0;
          cue.sinkProgress = 0;
          cue.vel.x = 0;
          cue.vel.z = 0;
          cue.pos.x = clamped.x;
          cue.pos.z = clamped.z;
        }
        this.emitOnlineAimThrottled(clamped);
        this.pushHudThrottled();
      },
      onCuePlaceConfirm: (pos) => {
        const clamped = this.physics.clampCuePlacement(pos, this.matchState.kitchenOnly);
        if (!this.physics.isCuePlacementValid(this.balls, clamped, this.matchState.kitchenOnly)) {
          return;
        }
        const cue = this.balls.find((b) => b.id === 0);
        if (!cue) return;
        cue.pocketed = false;
        cue.pocketId = null;
        cue.y = 0;
        cue.sinkProgress = 0;
        cue.vel.x = 0;
        cue.vel.z = 0;
        cue.pos.x = clamped.x;
        cue.pos.z = clamped.z;
        this.cuePlacementPos = clamped;
        this.onlineShotPlacedCuePos = { ...clamped };
        this.matchState.phase = 'aiming';
        this.matchState.lastEventMessage = `Cue ball placed. ${this.getPlayerLabel(this.matchState.currentPlayer)} to shoot.`;
        this.resetAimTowardNearestLegalTarget();
        this.emitOnlineAimImmediate(clamped);
        this.pushHudImmediate();
      },
      onFineAimStep: (deltaRad) => {
        const cos = Math.cos(deltaRad);
        const sin = Math.sin(deltaRad);
        const nx = this.aimDirection.x * cos - this.aimDirection.z * sin;
        const nz = this.aimDirection.x * sin + this.aimDirection.z * cos;
        const len = Math.hypot(nx, nz) || 1;
        this.aimDirection = { x: nx / len, z: nz / len };
        this.emitOnlineAimThrottled();
        this.pushHudThrottled();
      },
      onPowerStep: (delta) => {
        this.presetPower = Math.max(0.08, Math.min(1, this.presetPower + delta));
        this.emitOnlineAimThrottled();
        this.pushHudImmediate();
      },
      onSpaceShoot: () => {
        this.executeShot(this.presetPower, false);
      },
    });

    this.pushHudImmediate();
  }

  // ---------- Public UI Commands ----------

  public setPower(power: number): void {
    if (!this.isHumanTurn()) return;
    this.presetPower = Math.max(0.08, Math.min(1, power));
    this.emitOnlineAimThrottled();
    this.pushHudImmediate();
  }

  public shootCurrentPower(): void {
    if (!this.matchStarted || !this.isHumanTurn()) return;
    if (this.matchState.phase !== 'aiming' || this.physics.running) return;
    this.executeShot(this.presetPower, false);
  }

  public enableRepositionCue(): void {
    if (!this.matchStarted || !this.isHumanTurn()) return;
    if (!this.matchState.ballInHand || this.matchState.phase !== 'aiming') return;
    this.matchState.phase = 'placing_cue';
    const cue = this.balls.find((b) => b.id === 0);
    if (cue) {
      this.cuePlacementPos = { ...cue.pos };
      this.isCuePlacementValid = this.physics.isCuePlacementValid(
        this.balls,
        cue.pos,
        this.matchState.kitchenOnly,
      );
    }
    this.pushHudImmediate();
  }

  public setFeltTheme(themeId: FeltThemeId): void {
    this.feltTheme = themeId;
    this.scene.setFeltTheme(themeId);
    this.pushHudImmediate();
  }

  public toggleCameraMode(): void {
    this.cameraMode = this.cameraMode === 'perspective' ? 'overhead' : 'perspective';
    this.pushHudImmediate();
  }

  public toggleMute(): void {
    this.sound.toggleMute();
    this.pushHudImmediate();
  }

  public configureOpponent(mode: OpponentMode, difficulty?: AIDifficulty): void {
    this.opponentMode = mode;
    if (difficulty) this.aiDifficulty = difficulty;
    this.aiPlayer = mode === 'ai' ? 2 : null;
    this.pushHudImmediate();
  }

  public setOnlineCallbacks(callbacks: {
    onAim?: (aimDir: Vec2, power: number, cuePos: Vec2 | null) => void;
    onShot?: (aimDir: Vec2, power: number, cuePos: Vec2 | null) => void;
    onSettled?: (
      nextTurnPlayer: PlayerId,
      winner: PlayerId | null,
      winReason: string | null,
      shooterWasLocal: boolean,
    ) => void;
  }): void {
    this.onlineCallbacks = callbacks;
  }

  public startOnlineMatch(options: {
    roomId: string;
    localPlayer: PlayerId;
    hostName: string;
    guestName: string;
    rackSeed: number;
    startingPlayer: PlayerId;
    waiting: boolean;
  }): void {
    this.cancelAITurn();
    this.opponentMode = 'online';
    this.aiPlayer = null;
    this.onlineRoomId = options.roomId;
    this.onlineLocalPlayer = options.localPlayer;
    this.onlineHostName = options.hostName || 'Player 1';
    this.onlineGuestName = options.guestName || 'Waiting…';
    this.onlineWaitingForGuest = options.waiting;
    this.onlineOpponentLeft = false;
    this.onlineShotPlacedCuePos = null;
    this.pendingRemoteShot = null;
    this.lastShotWasRemote = false;

    this.physics.reset();
    this.history.reset(options.rackSeed);
    this.accumulator = 0;
    this.isCharging = false;
    this.chargePower = 0;
    this.presetPower = 0.72;
    this.shotEvents = [];
    this.shotStartingBalls = [];
    this.matchState = createInitialMatchState(
      options.rackSeed,
      options.startingPlayer,
      this.getPlayerLabel(options.startingPlayer),
    );
    if (options.waiting) {
      this.matchState.lastEventMessage = `Room ${options.roomId} ready — waiting for opponent to join…`;
    } else {
      const turnHint =
        options.startingPlayer === options.localPlayer
          ? 'Your break!'
          : `${this.getPlayerLabel(options.startingPlayer)} breaks first.`;
      this.matchState.lastEventMessage = `Coin toss: ${turnHint}`;
    }
    this.balls = createStandardEightBallRack(TABLE_GEOMETRY, this.physicsConfig, options.rackSeed);
    this.resetAimTowardRack();
    this.matchStarted = !options.waiting;
    this.pushHudImmediate();
  }

  public setOnlinePlayersReady(hostName: string, guestName: string, waiting: boolean): void {
    if (this.opponentMode !== 'online') return;
    const wasWaiting = this.onlineWaitingForGuest;
    this.onlineHostName = hostName || this.onlineHostName;
    this.onlineGuestName = guestName || this.onlineGuestName;
    this.onlineWaitingForGuest = waiting;
    if (wasWaiting && !waiting) {
      this.matchStarted = true;
      const starterLabel = this.getPlayerLabel(this.matchState.currentPlayer);
      this.matchState.lastEventMessage =
        this.matchState.currentPlayer === this.onlineLocalPlayer
          ? `Opponent joined! Coin toss: your break.`
          : `Opponent joined! Coin toss: ${starterLabel} breaks first.`;
    }
    this.pushHudImmediate();
  }

  public applyRemoteOnlineAim(aimDir: Vec2, power: number, cuePos: Vec2 | null): void {
    if (this.opponentMode !== 'online' || this.physics.running || this.isHumanTurn()) return;
    const len = Math.hypot(aimDir.x, aimDir.z) || 1;
    this.aimDirection = { x: aimDir.x / len, z: aimDir.z / len };
    this.presetPower = Math.max(0.08, Math.min(1, power));
    if (cuePos && (this.matchState.ballInHand || this.matchState.phase === 'placing_cue')) {
      const cue = this.balls.find((b) => b.id === 0);
      if (cue) {
        cue.pocketed = false;
        cue.pocketId = null;
        cue.y = 0;
        cue.sinkProgress = 0;
        cue.vel.x = 0;
        cue.vel.z = 0;
        cue.pos.x = cuePos.x;
        cue.pos.z = cuePos.z;
        this.cuePlacementPos = { ...cuePos };
      }
    }
    this.pushHudThrottled();
  }

  public applyRemoteOnlineShot(aimDir: Vec2, power: number, cuePos: Vec2 | null): void {
    if (this.opponentMode !== 'online') return;
    if (this.physics.running || this.matchState.phase === 'shooting') {
      this.pendingRemoteShot = { aimDir, power, cuePos };
      return;
    }
    if (this.matchState.phase === 'match_over') return;

    const len = Math.hypot(aimDir.x, aimDir.z) || 1;
    this.aimDirection = { x: aimDir.x / len, z: aimDir.z / len };
    if (cuePos) {
      const cue = this.balls.find((b) => b.id === 0);
      if (cue) {
        cue.pocketed = false;
        cue.pocketId = null;
        cue.y = 0;
        cue.sinkProgress = 0;
        cue.vel.x = 0;
        cue.vel.z = 0;
        cue.pos.x = cuePos.x;
        cue.pos.z = cuePos.z;
        this.cuePlacementPos = { ...cuePos };
      }
    }
    if (this.matchState.phase === 'placing_cue') {
      this.matchState.phase = 'aiming';
    }
    this.executeShot(power, true);
  }

  public markOnlineOpponentLeft(): void {
    if (this.opponentMode !== 'online') return;
    this.onlineOpponentLeft = true;
    this.matchState.lastEventMessage = 'Opponent left the room.';
    this.pushHudImmediate();
  }

  public exitOnlineMatch(): void {
    this.onlineRoomId = null;
    this.onlineLocalPlayer = null;
    this.onlineHostName = null;
    this.onlineGuestName = null;
    this.onlineWaitingForGuest = false;
    this.onlineOpponentLeft = false;
    this.onlineShotPlacedCuePos = null;
    this.pendingRemoteShot = null;
    this.lastShotWasRemote = false;
    this.opponentMode = 'ai';
    this.aiPlayer = 2;
    this.matchStarted = false;
    this.pushHudImmediate();
  }

  public startNewMatch(options?: { opponentMode?: OpponentMode; aiDifficulty?: AIDifficulty }): void {
    if (options?.opponentMode && options.opponentMode !== 'online') {
      this.onlineRoomId = null;
      this.onlineLocalPlayer = null;
      this.onlineWaitingForGuest = false;
      this.onlineOpponentLeft = false;
      this.opponentMode = options.opponentMode;
      this.aiPlayer = options.opponentMode === 'ai' ? 2 : null;
    }
    if (options?.aiDifficulty) {
      this.aiDifficulty = options.aiDifficulty;
    }
    this.matchStarted = true;
    this.restartMatch();
  }

  public reopenSetup(): void {
    this.cancelAITurn();
    this.matchStarted = false;
    this.pushHudImmediate();
  }

  public restartMatch(): void {
    this.cancelAITurn();
    const newSeed = Math.floor(Date.now() % 1_000_000_000);
    this.physics.reset();
    this.history.reset(newSeed);
    this.accumulator = 0;
    this.isCharging = false;
    this.chargePower = 0;
    this.presetPower = 0.72;
    this.shotEvents = [];
    this.shotStartingBalls = [];
    const starter = pickRandomStarter();
    this.matchState = createInitialMatchState(newSeed, starter, this.getPlayerLabel(starter));
    this.balls = createStandardEightBallRack(TABLE_GEOMETRY, this.physicsConfig, newSeed);
    this.resetAimTowardRack();
    this.pushHudImmediate();
    this.maybeTriggerAITurn();
  }

  private getPlayerLabel(player: PlayerId): string {
    if (this.opponentMode === 'online') {
      return player === 1
        ? this.onlineHostName || 'Player 1'
        : this.onlineGuestName || 'Player 2';
    }
    if (player === 2 && this.opponentMode === 'ai' && this.aiPlayer === 2) {
      return `AI · ${AI_PROFILES[this.aiDifficulty].label}`;
    }
    return `Player ${player}`;
  }

  public exportShotLog(): string {
    return this.history.exportMatchLog();
  }

  public getAnalysisInput() {
    return {
      records: this.history.getRecords(),
      rackSeed: this.matchState.rackSeed,
      winner: this.matchState.winner,
      winReason: this.matchState.winReason,
      table: TABLE_GEOMETRY,
      rulesConfig: this.rulesConfig,
      feltTheme: this.feltTheme,
      playerNames: {
        1: this.getPlayerLabel(1),
        2: this.getPlayerLabel(2),
      } as Record<PlayerId, string>,
    };
  }

  public playBrilliantSound(): void {
    this.sound.playBrilliantReveal();
  }

  public playStepSound(positive: boolean): void {
    this.sound.playClassificationTick(positive);
  }

  public getHudSnapshot(): HudSnapshot {
    const remainingSolids = SOLID_IDS.filter((id) => {
      const b = this.balls.find((ball) => ball.id === id);
      return b && !b.pocketed;
    });
    const remainingStripes = STRIPE_IDS.filter((id) => {
      const b = this.balls.find((ball) => ball.id === id);
      return b && !b.pocketed;
    });
    const eightBall = this.balls.find((b) => b.id === 8);
    const eightBallOnTable = Boolean(eightBall && !eightBall.pocketed);

    const activePower = this.isCharging ? this.chargePower : this.presetPower;
    const preview =
      this.matchState.phase === 'aiming'
        ? computeAimPreview(this.balls, this.aimDirection, TABLE_GEOMETRY, this.physicsConfig)
        : null;

    let targetBallHint = '—';
    if (this.matchState.phase === 'placing_cue') {
      targetBallHint = this.matchState.kitchenOnly ? 'Place behind line' : 'Place cue ball';
    } else if (preview?.hitKind === 'ball' && preview.hitBallId !== null) {
      const spec = BALL_SPECS[preview.hitBallId];
      targetBallHint = spec.group === 'eight' ? '8-Ball' : `${spec.number} (${spec.group})`;
    } else if (preview?.hitKind === 'cushion') {
      targetBallHint = 'Cushion';
    }

    return {
      phase: this.matchState.phase,
      currentPlayer: this.matchState.currentPlayer,
      groups: { ...this.matchState.groups },
      remainingSolids,
      remainingStripes,
      eightBallOnTable,
      tableOpen: this.matchState.tableOpen,
      isBreakShot: this.matchState.isBreakShot,
      shotNumber: this.matchState.shotNumber,
      power: activePower,
      isCharging: this.isCharging,
      ballInHand: this.matchState.ballInHand,
      kitchenOnly: this.matchState.kitchenOnly,
      isCuePlacementValid: this.isCuePlacementValid,
      targetBallHint,
      lastEventMessage: this.matchState.lastEventMessage,
      lastFoul: this.matchState.lastFoul,
      winner: this.matchState.winner,
      winReason: this.matchState.winReason,
      feltTheme: this.feltTheme,
      cameraMode: this.cameraMode,
      muted: this.sound.isMuted,
      recordedShots: this.history.getRecords().length,
      opponentMode: this.opponentMode,
      aiDifficulty: this.aiDifficulty,
      aiPlayer: this.aiPlayer,
      isAIThinking: this.isAIThinking,
      aiStatusText: this.aiStatusText,
      onlineRoomId: this.onlineRoomId,
      onlineLocalPlayer: this.onlineLocalPlayer,
      onlineHostName: this.onlineHostName,
      onlineGuestName: this.onlineGuestName,
      onlineWaitingForGuest: this.onlineWaitingForGuest,
      onlineOpponentLeft: this.onlineOpponentLeft,
      matchStarted: this.matchStarted,
      recentShots: this.history.getRecentSummaries(5),
    };
  }

  // ---------- Internal Frame & Simulation Loop ----------

  private executeShot(normalizedPower: number, isRemote: boolean = false): void {
    if (this.matchState.phase !== 'aiming' || this.physics.running) return;
    if (this.opponentMode === 'online' && !isRemote && !this.isHumanTurn()) return;
    const p = Math.max(0.06, Math.min(1, normalizedPower));
    this.presetPower = p;
    this.isCharging = false;
    this.chargePower = 0;
    this.lastShotWasRemote = isRemote;

    // Capture full pre-shot state for rules engine & future Stage 4 analyzer
    this.shotStartingBalls = cloneBallSnapshots(this.balls);
    this.shotEvents = [];

    const placedCueForOnline = this.onlineShotPlacedCuePos;
    this.onlineShotPlacedCuePos = null;

    if (this.opponentMode === 'online' && !isRemote) {
      const cue = this.balls.find((b) => b.id === 0);
      const cuePosToSend = placedCueForOnline ?? (this.matchState.ballInHand && cue ? { ...cue.pos } : null);
      this.onlineCallbacks.onShot?.({ ...this.aimDirection }, p, cuePosToSend);
    }

    const launchSpeed = this.physics.startShot(this.balls, this.aimDirection, p);
    if (launchSpeed <= 0) return;

    this.history.beginShot({
      shotNumber: this.matchState.shotNumber + 1,
      player: this.matchState.currentPlayer,
      isBreakShot: this.matchState.isBreakShot,
      wasBallInHand: this.matchState.ballInHand,
      startingBalls: this.shotStartingBalls,
      startingGameState: {
        tableOpen: this.matchState.tableOpen,
        groups: { ...this.matchState.groups },
      },
      aimDirection: this.aimDirection,
      shotPower: p,
      launchSpeed,
      physicsConfig: this.physicsConfig,
    });

    this.matchState.phase = 'shooting';
    this.matchState.ballInHand = false;
    this.matchState.kitchenOnly = false;
    this.matchState.lastFoul = null;
    this.matchState.lastEventMessage = `${this.getPlayerLabel(this.matchState.currentPlayer)} shoots (${Math.round(p * 100)}%)...`;
    this.sound.playCueStrike(p);
    this.pushHudImmediate();
  }

  private stepFrame(frameDt: number): SceneRenderState {
    // Advance smooth AI turn animation (delay -> cue placement -> aim sweep -> charge -> execute)
    this.stepAIAnimation(frameDt);

    // Fixed timestep accumulator keeps physics completely independent of frame rate
    const fixedDt = this.physicsConfig.fixedTimestep;
    this.accumulator += frameDt;
    let steps = 0;
    const maxStepsPerFrame = 8;

    while (this.accumulator >= fixedDt && steps < maxStepsPerFrame) {
      const result = this.physics.stepTick(this.balls, fixedDt);
      this.accumulator -= fixedDt;
      steps++;

      if (result.events.length > 0) {
        this.shotEvents.push(...result.events);
        this.history.recordEvents(result.events);
        this.triggerEventAudio(result.events);
      }

      if (this.matchState.phase === 'shooting' && result.allSettled) {
        this.finalizeCompletedShot();
        break;
      }
    }

    const showCue =
      this.matchStarted &&
      this.matchState.phase === 'aiming' &&
      !this.physics.running &&
      (!this.isAIThinking || this.aiAnimState?.stage === 'aiming' || this.aiAnimState?.stage === 'charging');
    const aimPreview =
      showCue && this.isHumanTurn()
        ? computeAimPreview(this.balls, this.aimDirection, TABLE_GEOMETRY, this.physicsConfig)
        : showCue && this.aiAnimState && (this.aiAnimState.stage === 'aiming' || this.aiAnimState.stage === 'charging')
          ? computeAimPreview(this.balls, this.aimDirection, TABLE_GEOMETRY, this.physicsConfig)
          : showCue && this.opponentMode === 'online'
            ? computeAimPreview(this.balls, this.aimDirection, TABLE_GEOMETRY, this.physicsConfig)
            : null;

    return {
      balls: this.balls,
      aimPreview,
      aimDirection: this.aimDirection,
      power: this.isCharging ? this.chargePower : this.presetPower,
      isCharging: this.isCharging,
      showCue,
      placingCue: this.matchState.phase === 'placing_cue' && this.isHumanTurn(),
      kitchenOnly: this.matchState.kitchenOnly,
      cuePlacementPos: this.cuePlacementPos,
      isCuePlacementValid: this.isCuePlacementValid,
      cameraMode: this.cameraMode,
    };
  }

  private triggerEventAudio(events: PhysicsEvent[]): void {
    for (const ev of events) {
      if (ev.type === 'ball_collision') {
        this.sound.playBallCollision(ev.impactSpeed);
      } else if (ev.type === 'cushion_collision') {
        this.sound.playCushionHit(ev.impactSpeed);
      } else if (ev.type === 'pocket') {
        this.sound.playPocketDrop();
      }
    }
  }

  private finalizeCompletedShot(): void {
    const ballsBeforeStates: BallState[] = this.shotStartingBalls.map((s) => ({
      id: s.id,
      group: s.group,
      pos: s.pos,
      vel: s.vel,
      y: 0,
      orientation: s.orientation,
      pocketed: s.pocketed,
      pocketId: s.pocketId,
      sinkProgress: s.pocketed ? 1 : 0,
      sinkTarget: null,
    }));

    const evaluation = evaluateEightBallShot(
      this.matchState,
      ballsBeforeStates,
      this.balls,
      this.shotEvents,
      this.rulesConfig,
    );

    // Handle re-spotting the 8-ball (e.g., if pocketed on the break)
    if (evaluation.needsEightRespot) {
      const eight = this.balls.find((b) => b.id === 8);
      if (eight) {
        const spot = this.physics.findOpenSpot(this.balls, { x: TABLE_GEOMETRY.footSpotX, z: 0 }, false);
        eight.pocketed = false;
        eight.pocketId = null;
        eight.y = 0;
        eight.sinkProgress = 0;
        eight.vel.x = 0;
        eight.vel.z = 0;
        eight.pos = spot;
      }
    }

    // Handle cue ball re-spot after scratch (ready for ball-in-hand placement)
    if (evaluation.needsCueRespot || evaluation.nextState.ballInHand) {
      const cue = this.balls.find((b) => b.id === 0);
      if (cue && cue.pocketed) {
        const openSpot = this.physics.findOpenSpot(
          this.balls,
          { x: TABLE_GEOMETRY.headStringX, z: 0 },
          evaluation.nextState.kitchenOnly,
        );
        cue.pocketed = false;
        cue.pocketId = null;
        cue.y = 0;
        cue.sinkProgress = 0;
        cue.vel.x = 0;
        cue.vel.z = 0;
        cue.pos = openSpot;
        this.cuePlacementPos = { ...openSpot };
        this.isCuePlacementValid = true;
      } else if (cue && evaluation.nextState.kitchenOnly && cue.pos.x > TABLE_GEOMETRY.headStringX) {
        const openSpot = this.physics.findOpenSpot(
          this.balls,
          { x: TABLE_GEOMETRY.headStringX - 0.12, z: 0 },
          true,
        );
        cue.pos = openSpot;
        this.cuePlacementPos = { ...openSpot };
        this.isCuePlacementValid = true;
      } else if (cue) {
        this.cuePlacementPos = { ...cue.pos };
        this.isCuePlacementValid = true;
      }
    }

    this.matchState = evaluation.nextState;

    // Record complete shot into analyzer-ready history store
    this.history.finalizeShot({
      finalBalls: cloneBallSnapshots(this.balls),
      firstBallContact: evaluation.firstBallContact,
      fouls: evaluation.fouls,
      assignedGroupOnShot: evaluation.assignedGroupOnShot,
      resultingState: this.matchState,
      turnOutcome: evaluation.turnOutcome,
      summary: evaluation.summary,
      pocketedBalls: evaluation.pocketedBalls,
    });

    // Audio feedback for foul or match victory
    if (this.matchState.phase === 'match_over') {
      this.sound.playVictoryChord();
    } else if (evaluation.fouls.length > 0) {
      this.sound.playFoulTone();
    }

    // Gently orient aim line toward a helpful legal target ball for the next shot
    if (this.matchState.phase === 'aiming') {
      this.resetAimTowardNearestLegalTarget();
    }

    this.pushHudImmediate();

    if (this.opponentMode === 'online') {
      this.onlineCallbacks.onSettled?.(
        this.matchState.currentPlayer,
        this.matchState.winner,
        this.matchState.winReason,
        !this.lastShotWasRemote,
      );
      if (this.pendingRemoteShot && this.matchState.phase !== 'match_over') {
        const queued = this.pendingRemoteShot;
        this.pendingRemoteShot = null;
        this.applyRemoteOnlineShot(queued.aimDir, queued.power, queued.cuePos);
      }
      return;
    }

    this.maybeTriggerAITurn();
  }

  // ---------- Online Live Aim Throttling ----------

  private emitOnlineAimThrottled(cuePos: Vec2 | null = null): void {
    if (this.opponentMode !== 'online' || !this.isHumanTurn() || this.physics.running) return;
    const now = performance.now();
    if (now - this.onlineLastSentAimMs < 130) return;
    this.emitOnlineAimImmediate(cuePos);
  }

  private emitOnlineAimImmediate(cuePos: Vec2 | null = null): void {
    if (this.opponentMode !== 'online' || !this.isHumanTurn()) return;
    this.onlineLastSentAimMs = performance.now();
    this.onlineCallbacks.onAim?.(
      { ...this.aimDirection },
      this.isCharging ? this.chargePower : this.presetPower,
      cuePos ? { ...cuePos } : null,
    );
  }

  // ---------- AI Turn Coordination (non-blocking, cancellable, exact rules) ----------

  private isHumanTurn(): boolean {
    if (this.opponentMode === 'online') {
      return (
        !this.onlineWaitingForGuest &&
        !this.onlineOpponentLeft &&
        this.onlineLocalPlayer !== null &&
        this.matchState.currentPlayer === this.onlineLocalPlayer
      );
    }
    if (this.opponentMode !== 'ai' || this.aiPlayer === null) return true;
    return this.matchState.currentPlayer !== this.aiPlayer;
  }

  private cancelAITurn(): void {
    this.aiTurnToken++;
    this.isAIThinking = false;
    this.aiStatusText = null;
    this.aiAnimState = null;
  }

  private maybeTriggerAITurn(): void {
    if (!this.matchStarted) return;
    if (this.opponentMode !== 'ai' || this.aiPlayer === null) return;
    if (this.matchState.currentPlayer !== this.aiPlayer) return;
    if (this.matchState.phase !== 'aiming' && this.matchState.phase !== 'placing_cue') return;
    if (this.physics.running || this.isAIThinking) return;

    const token = ++this.aiTurnToken;
    const profile = AI_PROFILES[this.aiDifficulty];
    this.isAIThinking = true;
    this.aiStatusText = `AI · ${profile.label} is thinking…`;
    this.matchState.lastEventMessage = this.aiStatusText;
    this.pushHudImmediate();

    const snapshotBalls = cloneBallSnapshots(this.balls);
    const ctx = {
      balls: snapshotBalls,
      player: this.matchState.currentPlayer,
      groups: { ...this.matchState.groups },
      tableOpen: this.matchState.tableOpen,
      isBreakShot: this.matchState.isBreakShot,
      ballInHand: this.matchState.ballInHand || this.matchState.phase === 'placing_cue',
      kitchenOnly: this.matchState.kitchenOnly,
      difficulty: this.aiDifficulty,
    };

    // Defer slightly so the thinking banner paints before planning starts
    window.setTimeout(async () => {
      if (token !== this.aiTurnToken) return;
      const plan = await planAIShotAsync({
        context: ctx,
        table: TABLE_GEOMETRY,
        physicsConfig: this.physicsConfig,
        rulesConfig: this.rulesConfig,
        isCancelled: () => token !== this.aiTurnToken || !this.matchStarted,
      });

      if (!plan || token !== this.aiTurnToken || !this.matchStarted) return;

      const cue = this.balls.find((b) => b.id === 0);
      const startCuePos = cue ? { ...cue.pos } : { x: TABLE_GEOMETRY.headStringX, z: 0 };
      const startAngle = Math.atan2(this.aimDirection.z, this.aimDirection.x);
      const targetAngle = Math.atan2(plan.aimDir.z, plan.aimDir.x);

      this.aiAnimState = {
        stage: 'delay',
        elapsed: 0,
        duration: profile.thinkingDelayMs / 1000,
        plan,
        startAngle,
        targetAngle,
        startCuePos,
        token,
      };
    }, 60);
  }

  private stepAIAnimation(dt: number): void {
    const anim = this.aiAnimState;
    if (!anim || anim.token !== this.aiTurnToken) return;
    if (!this.matchStarted || this.physics.running) {
      this.cancelAITurn();
      return;
    }

    const profile = AI_PROFILES[this.aiDifficulty];
    anim.elapsed += dt;

    if (anim.stage === 'delay') {
      if (anim.elapsed >= anim.duration) {
        if (anim.plan.cuePlacementPos && (this.matchState.phase === 'placing_cue' || this.matchState.ballInHand)) {
          anim.stage = 'placing';
          anim.elapsed = 0;
          anim.duration = 0.45;
          this.aiStatusText = `AI · ${profile.label} placing cue ball…`;
          this.matchState.lastEventMessage = this.aiStatusText;
          this.pushHudImmediate();
        } else {
          anim.stage = 'aiming';
          anim.elapsed = 0;
          anim.duration = profile.aimSweepMs / 1000;
          anim.startAngle = Math.atan2(this.aimDirection.z, this.aimDirection.x);
          this.aiStatusText = `AI · ${profile.label} lining up ${anim.plan.reason.toLowerCase()}…`;
          this.matchState.lastEventMessage = this.aiStatusText;
          this.pushHudImmediate();
        }
      }
      return;
    }

    if (anim.stage === 'placing') {
      const t = Math.min(1, anim.elapsed / Math.max(0.05, anim.duration));
      const ease = 1 - Math.pow(1 - t, 3);
      const target = anim.plan.cuePlacementPos!;
      const cue = this.balls.find((b) => b.id === 0);
      if (cue) {
        cue.pocketed = false;
        cue.pocketId = null;
        cue.y = 0;
        cue.sinkProgress = 0;
        cue.vel.x = 0;
        cue.vel.z = 0;
        cue.pos.x = anim.startCuePos.x + (target.x - anim.startCuePos.x) * ease;
        cue.pos.z = anim.startCuePos.z + (target.z - anim.startCuePos.z) * ease;
        this.cuePlacementPos = { ...cue.pos };
      }
      if (t >= 1) {
        this.matchState.phase = 'aiming';
        anim.stage = 'aiming';
        anim.elapsed = 0;
        anim.duration = profile.aimSweepMs / 1000;
        anim.startAngle = Math.atan2(this.aimDirection.z, this.aimDirection.x);
        this.aiStatusText = `AI · ${profile.label} lining up shot…`;
        this.matchState.lastEventMessage = this.aiStatusText;
        this.pushHudImmediate();
      }
      return;
    }

    if (anim.stage === 'aiming') {
      const t = Math.min(1, anim.elapsed / Math.max(0.05, anim.duration));
      const ease = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      // Shortest angular interpolation
      let delta = anim.targetAngle - anim.startAngle;
      while (delta > Math.PI) delta -= Math.PI * 2;
      while (delta < -Math.PI) delta += Math.PI * 2;
      const cur = anim.startAngle + delta * ease;
      this.aimDirection = { x: Math.cos(cur), z: Math.sin(cur) };
      this.presetPower = anim.plan.power;
      this.pushHudThrottled();

      if (t >= 1) {
        this.aimDirection = { ...anim.plan.aimDir };
        anim.stage = 'charging';
        anim.elapsed = 0;
        anim.duration = 0.36;
        this.isCharging = true;
        this.chargePower = 0.08;
        this.pushHudImmediate();
      }
      return;
    }

    if (anim.stage === 'charging') {
      const t = Math.min(1, anim.elapsed / Math.max(0.05, anim.duration));
      const ease = 1 - Math.pow(1 - t, 2);
      this.chargePower = 0.08 + (anim.plan.power - 0.08) * ease;
      this.pushHudThrottled();

      if (t >= 1) {
        const finalPower = anim.plan.power;
        this.aiAnimState = null;
        this.isAIThinking = false;
        this.aiStatusText = null;
        this.executeShot(finalPower);
      }
    }
  }

  private resetAimTowardRack(): void {
    this.aimDirection = { x: 1, z: 0 };
  }

  private resetAimTowardNearestLegalTarget(): void {
    const cue = this.balls.find((b) => b.id === 0 && !b.pocketed);
    if (!cue) return;
    const myGroup = this.matchState.groups[this.matchState.currentPlayer];
    const remainingMyGroup = this.balls.filter((b) => {
      if (b.pocketed || b.id === 0 || b.id === 8) return false;
      if (this.matchState.tableOpen || !myGroup) return true;
      return myGroup === 'solids' ? b.group === 'solid' : b.group === 'stripe';
    });
    const candidates =
      remainingMyGroup.length > 0
        ? remainingMyGroup
        : this.balls.filter((b) => b.id === 8 && !b.pocketed);
    if (candidates.length === 0) return;

    let nearest = candidates[0];
    let bestDist = Infinity;
    for (const c of candidates) {
      const d = Math.hypot(c.pos.x - cue.pos.x, c.pos.z - cue.pos.z);
      if (d < bestDist) {
        bestDist = d;
        nearest = c;
      }
    }
    const dx = nearest.pos.x - cue.pos.x;
    const dz = nearest.pos.z - cue.pos.z;
    const len = Math.hypot(dx, dz) || 1;
    this.aimDirection = { x: dx / len, z: dz / len };
  }

  private pushHudImmediate(): void {
    this.lastHudPush = performance.now();
    this.onHudUpdate(this.getHudSnapshot());
  }

  private pushHudThrottled(): void {
    const now = performance.now();
    if (now - this.lastHudPush >= 65) {
      this.pushHudImmediate();
    }
  }

  public dispose(): void {
    this.input.dispose();
    this.scene.dispose();
  }
}
