import type {
  BallSnapshot,
  MoveClassificationCode,
  PhysicsEvent,
  PlayerGroup,
  PlayerId,
  ShotRecord,
  Vec2,
} from '../types';

export interface ReplayBallFrame {
  id: number;
  x: number;
  z: number;
  pocketed: boolean;
  sinkProgress: number;
}

export interface ReplayFrame {
  time: number;
  balls: ReplayBallFrame[];
}

export interface ReplayTrace {
  duration: number;
  frames: ReplayFrame[];
  /** Per-ball simplified polyline points for trajectory overlay */
  paths: Record<number, Vec2[]>;
  events: PhysicsEvent[];
  finalBalls: BallSnapshot[];
  /** True if deterministic replay matches the recorded shot's pocketed outcome */
  verifiedDeterministic: boolean;
}

export interface TargetOpportunity {
  ballId: number;
  pocketId: string;
  ghostPoint: Vec2;
  aimDir: Vec2;
  cutAngleDeg: number;
  cueToObjectDist: number;
  objectToPocketDist: number;
  /** 0 (impossible/blocked) to 1 (straight-in hanger) */
  easeScore: number;
  blockedCuePath: boolean;
  blockedObjectPath: boolean;
}

export interface PositionEvaluation {
  /** Perspective player evaluated */
  player: PlayerId;
  /** Estimated win probability for `player` in [0, 1] */
  winProbability: number;
  remainingOwn: number;
  remainingOpp: number;
  shootingForEight: boolean;
  oppShootingForEight: boolean;
  /** Best unobstructed legal shot ease (0..1) */
  bestPotEase: number;
  /** Count of reasonably open legal pots (ease > 0.28) */
  openLegalPots: number;
  /** Whether the cue ball has an unobstructed path to at least one legal target ball */
  hasClearLegalHit: boolean;
  /** Average clustering around remaining own balls (lower = better open layout) */
  ownClusterPenalty: number;
  /** Opponent's best open shot ease (0..1) */
  oppBestPotEase: number;
  bestTarget: TargetOpportunity | null;
}

export type RecommendationReasonTag =
  | 'angle'
  | 'safety'
  | 'opponent_threat'
  | 'position'
  | 'foul_avoidance'
  | 'eight_win';

export interface AlternativeShot {
  kind: 'pot' | 'bank' | 'safety' | 'eight_win';
  label: string;
  targetBallId: number | null;
  pocketId: string | null;
  aimDir: Vec2;
  power: number;
  /** Exact ghost-ball center where the cue ball should meet the object ball */
  ghostPoint: Vec2 | null;
  /** Intended contact point on the target object ball surface */
  contactPoint: Vec2 | null;
  /** Target object ball starting center */
  targetStartPos: Vec2 | null;
  /** Target pocket mouth/center when aiming to pocket a ball */
  pocketPos: Vec2 | null;
  /** Angular difference between the player's actual aim and the recommended aim (degrees) */
  aimOffsetDeg: number | null;
  /** Which way the player missed relative to their own line of sight */
  aimOffsetSide: 'left' | 'right' | null;
  /** Primary tactical reason this alternative was recommended */
  reasonTag: RecommendationReasonTag;
  /** Short headline explaining what the recommendation accomplishes */
  coachHeadline: string;
  /** Natural, simulation-grounded explanation of why this alternative is better */
  coachWhyBetter: string;
  /** Verified via actual headless physics simulation */
  verified: boolean;
  pocketedOwnIds: number[];
  pocketedEight: boolean;
  fouled: boolean;
  /** Shooter's resulting win probability from the simulated end state */
  resultingWinProb: number;
  /** Shooter's next-shot ease after the simulated alternative */
  nextPotEase: number;
  /** Opponent's best open shot ease after the simulated alternative */
  oppBestPotEaseAfter: number;
  /** Swing relative to position before the shot */
  evalSwing: number;
  /** Net gain over the actual shot's resulting win probability */
  gainOverActual: number;
  /** Simplified replay trace for visual ghost preview on the replay board */
  previewPaths: Record<number, Vec2[]>;
  endBalls: BallSnapshot[];
}

export interface MissedBrilliantInfo {
  headline: string;
  explanation: string;
  /** Shot number of the follow-up shot that missed the chance (null if same-shot missed alternative) */
  missedFollowUpShotNumber: number | null;
  alternative: AlternativeShot;
}

export interface ShotTacticalFacts {
  isBreakShot: boolean;
  isCombo: boolean;
  isBank: boolean;
  isCarom: boolean;
  isEffectiveSafety: boolean;
  isSacrificeOrControl: boolean;
  /** Calculated technical difficulty 0..1 */
  difficulty: number;
  legalPocketedIds: number[];
  opponentPocketedIds: number[];
  pocketedCue: boolean;
  pocketedEight: boolean;
  hasFoul: boolean;
  /** Object ball IDs that hit a cushion before dropping (for bank detection) */
  bankPocketIds: number[];
  /** Number of object balls contacted in sequence before a pocket */
  comboChainLength: number;
  /** Best open pot ease before vs after */
  potEaseBefore: number;
  potEaseAfter: number;
  oppPotEaseAfter: number;
  /** Swing from this shot alone (shooter perspective) */
  immediateSwing: number;
  /** Realized swing including actual follow-up sequence (for Brilliant verification) */
  realizedSequenceSwing: number;
  /** Shot numbers of subsequent shots that actually capitalized on this setup */
  provenSequenceShotNumbers: number[];
}

export interface AnalyzedShot {
  shotNumber: number;
  player: PlayerId;
  record: ShotRecord;
  classification: MoveClassificationCode;
  /** Win probability for the shooter BEFORE this shot */
  evalBefore: number;
  /** Win probability for the shooter AFTER this shot */
  evalAfter: number;
  /** Win probability for Player 1 after this shot (used for global match graph) */
  player1WinProbAfter: number;
  /** Immediate swing for shooter (evalAfter - evalBefore) */
  swing: number;
  /** Primary short label explaining what kind of shot it was */
  shotTag: string;
  facts: ShotTacticalFacts;
  /** Best verified alternative shot when a noticeably better shot existed */
  bestAlternative: AlternativeShot | null;
  /** Present when a Clever setup created a verified Brilliant sequence the player missed */
  missedBrilliant: MissedBrilliantInfo | null;
  /** Genuine Brilliant proof summary (only populated when classification === 'BRILLIANT') */
  brilliantProof: string | null;
  /** Natural coach-style commentary */
  coachCommentary: string;
  /** Concise secondary coaching takeaway */
  coachTip: string | null;
  /** Full deterministic replay frames + trajectories */
  replay: ReplayTrace;
}

export interface PlayerAnalysisSummary {
  player: PlayerId;
  group: PlayerGroup;
  shotsPlayed: number;
  ballsPocketed: number;
  foulsCommitted: number;
  counts: Record<MoveClassificationCode, number>;
  missedBrilliants: number;
  /** Score derived strictly from actual swings & classifications (0..100) */
  decisionScore: number;
  strongestShotNumber: number | null;
  weakestShotNumber: number | null;
}

export interface MatchAnalysisReport {
  analyzedAt: number;
  rackSeed: number;
  winner: PlayerId | null;
  winReason: string | null;
  totalShots: number;
  /** Starting Player 1 win probability before Shot 1 */
  initialPlayer1WinProb: number;
  shots: AnalyzedShot[];
  playerSummaries: Record<PlayerId, PlayerAnalysisSummary>;
  brilliantShotNumbers: number[];
  keyMomentShotNumbers: number[];
  missedBrilliantCount: number;
  /** Overall match headline written by the coach */
  matchHeadline: string;
  matchSummary: string;
  /** Count of shots verified bit-for-bit against physics replay */
  deterministicVerifiedCount: number;
}
