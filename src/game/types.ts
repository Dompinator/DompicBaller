export interface Vec2 {
  x: number;
  z: number;
}

export interface Quat4 {
  x: number;
  y: number;
  z: number;
  w: number;
}

export type BallGroup = 'solid' | 'stripe' | 'eight' | 'cue';

export type PlayerId = 1 | 2;

export type PlayerGroup = 'solids' | 'stripes' | null;

export interface BallSpec {
  id: number; // 0 = cue ball, 1..7 = solids, 8 = eight ball, 9..15 = stripes
  number: number;
  group: BallGroup;
  color: string;
  label: string;
}

export interface BallState {
  id: number;
  group: BallGroup;
  pos: Vec2;
  vel: Vec2;
  /** Physical Y height (0 when resting on felt, drops negative when sinking into pocket) */
  y: number;
  /** Unit quaternion representing cumulative rolling orientation */
  orientation: Quat4;
  /** True once captured by a pocket */
  pocketed: boolean;
  /** Pocket id where the ball fell (null if still on table) */
  pocketId: string | null;
  /** 0..1 progress of visual pocket drop animation */
  sinkProgress: number;
  /** Last pocket center toward which the ball smoothly drops */
  sinkTarget: Vec2 | null;
}

export interface BallSnapshot {
  id: number;
  group: BallGroup;
  pos: Vec2;
  vel: Vec2;
  orientation: Quat4;
  pocketed: boolean;
  pocketId: string | null;
}

export interface PhysicsConfig {
  ballRadius: number;
  ballMass: number;
  /** Coulomb rolling resistance coefficient (typical tournament cloth: 0.015 - 0.03) */
  rollingResistance: number;
  /** Additional light viscous/aerodynamic linear friction (1/s) */
  friction: number;
  /** Coefficient of restitution between two balls (phenolic resin: 0.92 - 0.96) */
  ballRestitution: number;
  /** Coefficient of restitution against rubber cushions (0.70 - 0.82) */
  cushionRestitution: number;
  /** Tangential velocity retention on cushion contact (0.88 - 0.98) */
  cushionTangentialRetention: number;
  /** Maximum cue strike launch speed (m/s) */
  maxShotPower: number;
  /** Minimum cue strike launch speed at 1% power (m/s) */
  minShotPower: number;
  /** Slight tangential throw factor on ball-ball contact */
  ballFrictionThrow: number;
  /** Gravity constant for rolling resistance (m/s^2) */
  gravity: number;
  /** Speed below which a ball is considered stopped (m/s) */
  stopSpeedThreshold: number;
  /** Fixed simulation timestep (seconds) */
  fixedTimestep: number;
  /** Max sub-steps per fixed tick to prevent tunneling */
  maxSubSteps: number;
  /** Minimum displacement fraction of radius per sub-step */
  maxStepRadiusFraction: number;
  /** Consecutive quiet ticks before declaring the table settled */
  settleTicksRequired: number;
}

export interface Segment2D {
  id: string;
  a: Vec2;
  b: Vec2;
  kind: 'rail' | 'jaw';
  /** Outward normal pointing into the playing bed (informational) */
  normal: Vec2;
}

export interface PocketDef {
  id: string;
  kind: 'corner' | 'side';
  /** Center of the pocket drop hole */
  center: Vec2;
  /** Visual hole opening radius */
  visualRadius: number;
  /** Physics capture trigger radius */
  captureRadius: number;
  /** Approximate mouth center along the playing bed edge for visual trim */
  mouthPos: Vec2;
}

export interface TableGeometry {
  halfLength: number; // X extent from center (-halfLength .. +halfLength)
  halfWidth: number; // Z extent from center (-halfWidth .. +halfWidth)
  headStringX: number; // X coordinate of the head string (kitchen line)
  footSpotX: number; // X coordinate of the foot spot (rack apex)
  cornerCut: number; // Distance along rail edge from corner to jaw corner
  sideMouthHalf: number; // Half-width of side pocket mouth
  jawLength: number; // Length of angled jaw walls into the pocket well
  jawDepthOffset: number; // Subtle angle offset for corner/side jaws
  railHeight: number;
  feltY: number;
  segments: Segment2D[];
  pockets: PocketDef[];
}

export interface RulesConfig {
  /** Break requires either pocketing a ball or driving at least N object balls to a rail */
  breakMinRails: number;
  /** On break scratch, restrict cue ball placement behind head string */
  kitchenOnlyOnBreakScratch: boolean;
  /** Standard WPA: pocketing 8-ball on legal break re-spots it; set true to win immediately */
  eightBallBreakWins: boolean;
  /** Standard WPA: hitting the 8-ball first on an open table is a foul */
  eightBallFoulOnOpenTable: boolean;
  /** Standard WPA: after initial legal contact, at least one ball must hit a rail or drop */
  requireRailAfterContact: boolean;
  /** Standard WPA: open table persists after the break even if balls are pocketed */
  openTableAfterBreak: boolean;
}

// ---------- Physics Events (structured for deterministic replay & future analyzer) ----------

export interface BallCollisionEvent {
  type: 'ball_collision';
  order: number;
  time: number;
  ballA: number;
  ballB: number;
  posA: Vec2;
  posB: Vec2;
  normal: Vec2;
  impactSpeed: number;
}

export interface CushionCollisionEvent {
  type: 'cushion_collision';
  order: number;
  time: number;
  ballId: number;
  segmentId: string;
  segmentKind: 'rail' | 'jaw';
  pos: Vec2;
  normal: Vec2;
  impactSpeed: number;
}

export interface PocketEvent {
  type: 'pocket';
  order: number;
  time: number;
  ballId: number;
  pocketId: string;
  pocketKind: 'corner' | 'side';
  entrySpeed: number;
  pos: Vec2;
}

export type PhysicsEvent = BallCollisionEvent | CushionCollisionEvent | PocketEvent;

// ---------- Aiming Preview ----------

export interface AimPreview {
  direction: Vec2;
  /** Start point (cue ball center) */
  origin: Vec2;
  /** Point where ghost cue ball hits object ball or cushion */
  impactPoint: Vec2;
  hitKind: 'ball' | 'cushion' | 'none';
  hitBallId: number | null;
  hitSegmentId: string | null;
  /** Predicted initial tangent direction of the target object ball (if hitting a ball) */
  objectBallDir: Vec2 | null;
  /** Predicted post-impact direction hint for the cue ball */
  cueDeflectDir: Vec2 | null;
  /** Short hint length along the cue deflect or cushion bounce */
  cueDeflectLength: number;
}

// ---------- Game Rules & Match State ----------

export type MatchPhase =
  | 'aiming'
  | 'shooting'
  | 'placing_cue'
  | 'match_over';

export type FoulCode =
  | 'scratch'
  | 'no_hit'
  | 'wrong_first_ball'
  | 'no_rail'
  | 'illegal_break'
  | 'eight_ball_early'
  | 'eight_ball_scratch'
  | 'eight_ball_foul';

export interface FoulRecord {
  code: FoulCode;
  message: string;
}

export type TurnOutcome =
  | 'continue_turn'
  | 'switch_turn'
  | 'foul_ball_in_hand'
  | 'foul_kitchen_ball_in_hand'
  | 'respot_eight_continue'
  | 'win'
  | 'loss';

export interface MatchState {
  phase: MatchPhase;
  currentPlayer: PlayerId;
  groups: Record<PlayerId, PlayerGroup>;
  tableOpen: boolean;
  isBreakShot: boolean;
  shotNumber: number;
  ballInHand: boolean;
  kitchenOnly: boolean;
  winner: PlayerId | null;
  winReason: string | null;
  lastEventMessage: string;
  lastFoul: FoulRecord | null;
  pocketedOrder: number[];
  rackSeed: number;
}

// ---------- Analyzer-Ready Shot History ----------

/**
 * Future Dompic Billiards Analyzer classification schema.
 * Reserved for Stage 4 — NOT actively computed or displayed in Stage 1.
 */
export type MoveClassificationCode =
  | 'TOTAL_FUCK_UP'
  | 'BLUNDER'
  | 'GOOD'
  | 'CLEVER'
  | 'AMAZING'
  | 'BRILLIANT';

export interface ShotRecord {
  shotNumber: number;
  player: PlayerId;
  timestamp: number;
  isBreakShot: boolean;
  wasBallInHand: boolean;
  /** Full table state immediately before the strike */
  startingBalls: BallSnapshot[];
  startingCuePos: Vec2;
  startingGameState: {
    tableOpen: boolean;
    groups: Record<PlayerId, PlayerGroup>;
  };
  /** Player input parameters */
  aimDirection: Vec2;
  shotPower: number; // 0..1 normalized
  launchSpeed: number; // m/s
  /** Exact ordered physics event stream */
  events: PhysicsEvent[];
  ballCollisions: BallCollisionEvent[];
  collisionOrder: Array<{ ballA: number; ballB: number; time: number; order: number }>;
  cushionCollisions: CushionCollisionEvent[];
  pocketedBalls: Array<{ ballId: number; pocketId: string; time: number }>;
  /** Rules evaluation */
  firstBallContact: number | null;
  fouls: FoulRecord[];
  assignedGroupOnShot: PlayerGroup;
  /** Full table state after the table fully settled */
  finalBalls: BallSnapshot[];
  resultingGameState: {
    phase: MatchPhase;
    currentPlayer: PlayerId;
    tableOpen: boolean;
    groups: Record<PlayerId, PlayerGroup>;
    ballInHand: boolean;
    kitchenOnly: boolean;
    winner: PlayerId | null;
  };
  turnOutcome: TurnOutcome;
  summary: string;
  /** Physics configuration hash/copy for deterministic replay */
  physicsConfig: PhysicsConfig;
  /** Reserved slot for future Stage 4 Analyzer evaluation */
  analysis: {
    classification: MoveClassificationCode | null;
    symbol: string | null;
    note: string | null;
  } | null;
}

// ---------- Rendering Theme & HUD Snapshot ----------

export type FeltThemeId = 'emerald' | 'tournament_blue' | 'slate';

export interface FeltTheme {
  id: FeltThemeId;
  label: string;
  feltHex: string;
  feltDarkHex: string;
  cushionHex: string;
  swatchHex: string;
}

export type CameraMode = 'perspective' | 'overhead';

export interface HudSnapshot {
  phase: MatchPhase;
  currentPlayer: PlayerId;
  groups: Record<PlayerId, PlayerGroup>;
  remainingSolids: number[];
  remainingStripes: number[];
  eightBallOnTable: boolean;
  tableOpen: boolean;
  isBreakShot: boolean;
  shotNumber: number;
  power: number; // 0..1 selected / charging power
  isCharging: boolean;
  ballInHand: boolean;
  kitchenOnly: boolean;
  isCuePlacementValid: boolean;
  targetBallHint: string;
  lastEventMessage: string;
  lastFoul: FoulRecord | null;
  winner: PlayerId | null;
  winReason: string | null;
  feltTheme: FeltThemeId;
  cameraMode: CameraMode;
  muted: boolean;
  recordedShots: number;
  opponentMode: 'local_2p' | 'ai' | 'online';
  aiDifficulty: 'beginner' | 'intermediate' | 'advanced' | 'master';
  aiPlayer: PlayerId | null;
  isAIThinking: boolean;
  aiStatusText: string | null;
  onlineRoomId: string | null;
  onlineLocalPlayer: PlayerId | null;
  onlineHostName: string | null;
  onlineGuestName: string | null;
  onlineWaitingForGuest: boolean;
  onlineOpponentLeft: boolean;
  matchStarted: boolean;
  recentShots: Array<{
    shotNumber: number;
    player: PlayerId;
    summary: string;
    pocketedCount: number;
    hasFoul: boolean;
  }>;
}
