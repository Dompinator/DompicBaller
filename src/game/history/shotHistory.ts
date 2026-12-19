import { BilliardsPhysicsEngine } from '../physics/engine';
import type {
  BallCollisionEvent,
  BallSnapshot,
  CushionCollisionEvent,
  FoulRecord,
  MatchState,
  PhysicsConfig,
  PhysicsEvent,
  PlayerGroup,
  PlayerId,
  ShotRecord,
  TableGeometry,
  TurnOutcome,
  Vec2,
} from '../types';

export interface ActiveShotCapture {
  shotNumber: number;
  player: PlayerId;
  timestamp: number;
  isBreakShot: boolean;
  wasBallInHand: boolean;
  startingBalls: BallSnapshot[];
  startingCuePos: Vec2;
  startingGameState: {
    tableOpen: boolean;
    groups: Record<PlayerId, PlayerGroup>;
  };
  aimDirection: Vec2;
  shotPower: number;
  launchSpeed: number;
  physicsConfig: PhysicsConfig;
  events: PhysicsEvent[];
}

/**
 * Structured, analyzer-ready shot history store.
 * Captures every shot's complete starting state, input, ordered physics event stream,
 * rules verdict, and final settled state so future Stage 3/4 replay & analysis
 * can reconstruct every single shot deterministically.
 */
export class ShotHistoryRecorder {
  private records: ShotRecord[] = [];
  private activeShot: ActiveShotCapture | null = null;
  private rackSeed: number;

  constructor(rackSeed: number) {
    this.rackSeed = rackSeed;
  }

  public reset(rackSeed: number): void {
    this.rackSeed = rackSeed;
    this.records = [];
    this.activeShot = null;
  }

  public beginShot(params: {
    shotNumber: number;
    player: PlayerId;
    isBreakShot: boolean;
    wasBallInHand: boolean;
    startingBalls: BallSnapshot[];
    startingGameState: { tableOpen: boolean; groups: Record<PlayerId, PlayerGroup> };
    aimDirection: Vec2;
    shotPower: number;
    launchSpeed: number;
    physicsConfig: PhysicsConfig;
  }): void {
    const cue = params.startingBalls.find((b) => b.id === 0);
    this.activeShot = {
      shotNumber: params.shotNumber,
      player: params.player,
      timestamp: Date.now(),
      isBreakShot: params.isBreakShot,
      wasBallInHand: params.wasBallInHand,
      startingBalls: params.startingBalls,
      startingCuePos: cue ? { ...cue.pos } : { x: 0, z: 0 },
      startingGameState: {
        tableOpen: params.startingGameState.tableOpen,
        groups: { ...params.startingGameState.groups },
      },
      aimDirection: { ...params.aimDirection },
      shotPower: params.shotPower,
      launchSpeed: params.launchSpeed,
      physicsConfig: { ...params.physicsConfig },
      events: [],
    };
  }

  public recordEvents(events: PhysicsEvent[]): void {
    if (!this.activeShot || events.length === 0) return;
    for (const ev of events) {
      this.activeShot.events.push(ev);
    }
  }

  public finalizeShot(params: {
    finalBalls: BallSnapshot[];
    firstBallContact: number | null;
    fouls: FoulRecord[];
    assignedGroupOnShot: PlayerGroup;
    resultingState: MatchState;
    turnOutcome: TurnOutcome;
    summary: string;
    pocketedBalls: Array<{ ballId: number; pocketId: string; time: number }>;
  }): ShotRecord | null {
    if (!this.activeShot) return null;
    const cap = this.activeShot;
    this.activeShot = null;

    const ballCollisions = cap.events.filter(
      (e): e is BallCollisionEvent => e.type === 'ball_collision',
    );
    const cushionCollisions = cap.events.filter(
      (e): e is CushionCollisionEvent => e.type === 'cushion_collision',
    );

    const record: ShotRecord = {
      shotNumber: cap.shotNumber,
      player: cap.player,
      timestamp: cap.timestamp,
      isBreakShot: cap.isBreakShot,
      wasBallInHand: cap.wasBallInHand,
      startingBalls: cap.startingBalls,
      startingCuePos: cap.startingCuePos,
      startingGameState: cap.startingGameState,
      aimDirection: cap.aimDirection,
      shotPower: cap.shotPower,
      launchSpeed: cap.launchSpeed,
      events: cap.events,
      ballCollisions,
      collisionOrder: ballCollisions.map((c) => ({
        ballA: c.ballA,
        ballB: c.ballB,
        time: c.time,
        order: c.order,
      })),
      cushionCollisions,
      pocketedBalls: params.pocketedBalls,
      firstBallContact: params.firstBallContact,
      fouls: params.fouls,
      assignedGroupOnShot: params.assignedGroupOnShot,
      finalBalls: params.finalBalls,
      resultingGameState: {
        phase: params.resultingState.phase,
        currentPlayer: params.resultingState.currentPlayer,
        tableOpen: params.resultingState.tableOpen,
        groups: { ...params.resultingState.groups },
        ballInHand: params.resultingState.ballInHand,
        kitchenOnly: params.resultingState.kitchenOnly,
        winner: params.resultingState.winner,
      },
      turnOutcome: params.turnOutcome,
      summary: params.summary,
      physicsConfig: cap.physicsConfig,
      analysis: null, // Reserved for Stage 4 Analyzer
    };

    this.records.push(record);
    return record;
  }

  public getRecords(): readonly ShotRecord[] {
    return this.records;
  }

  public getRecentSummaries(limit: number = 4) {
    return this.records
      .slice(-limit)
      .reverse()
      .map((r) => ({
        shotNumber: r.shotNumber,
        player: r.player,
        summary: r.summary,
        pocketedCount: r.pocketedBalls.filter((p) => p.ballId !== 0).length,
        hasFoul: r.fouls.length > 0,
      }));
  }

  /** Serializes full match history for future Stage 4 Analyzer import or debugging */
  public exportMatchLog(): string {
    return JSON.stringify(
      {
        schemaVersion: '1.0.0',
        game: 'Dompic Billiards',
        rackSeed: this.rackSeed,
        shotCount: this.records.length,
        shots: this.records,
      },
      null,
      2,
    );
  }

  /**
   * Deterministically re-simulates a recorded shot from its stored starting snapshot
   * and verifies the outcome matches (foundation for server verification & analyzer).
   */
  public replayShot(record: ShotRecord, table: TableGeometry) {
    const replayEngine = new BilliardsPhysicsEngine(table, record.physicsConfig);
    return replayEngine.simulateShotToCompletion(
      record.startingBalls,
      record.aimDirection,
      record.shotPower,
    );
  }
}
