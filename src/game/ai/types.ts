import type { BallSnapshot, PlayerGroup, PlayerId, Vec2 } from '../types';

export type AIDifficulty = 'beginner' | 'intermediate' | 'advanced' | 'master';

export type OpponentMode = 'local_2p' | 'ai' | 'online';

export interface AIDifficultyProfile {
  id: AIDifficulty;
  label: string;
  tagline: string;
  /** Max candidate shots fully simulated via the real physics engine per turn */
  maxCandidates: number;
  /** Multi-shot tactical lookahead depth (0 = greedy, 1..3 = continuation / opponent reply) */
  lookaheadDepth: number;
  /** Weight given to positional & defensive evaluation (0..1) */
  evalQuality: number;
  /** Realistic angular execution inaccuracy in degrees (standard deviation) */
  aimErrorStdDeg: number;
  /** Realistic power execution inaccuracy (standard deviation, 0..1 scale) */
  powerErrorStd: number;
  /** Higher = prefers aggressive pots; lower = strongly favors safety when risky */
  riskTolerance: number;
  /** How carefully the bot places the cue ball on ball-in-hand */
  positionalAccuracy: number;
  /** Enables rail bank shot candidate discovery */
  considersBanks: boolean;
  /** Enables legal object-ball combination candidate discovery */
  considersCombos: boolean;
  /** Enables deliberate legal safety/snooker candidate discovery */
  considersSafeties: boolean;
  /** Enables robustness perturbation check against thin/brittle pots */
  checksRobustness: boolean;
  /** Natural pause before cue starts rotating into final aim */
  thinkingDelayMs: number;
  /** Duration of smooth animated cue aiming sweep */
  aimSweepMs: number;
}

export interface PlannedAIShot {
  aimDir: Vec2;
  power: number;
  cuePlacementPos: Vec2 | null;
  kind: 'break' | 'pot' | 'bank' | 'combo' | 'safety' | 'eight_win' | 'escape';
  targetBallId: number | null;
  reason: string;
  estimatedScore: number;
}

export interface AIPlanningContext {
  balls: BallSnapshot[];
  player: PlayerId;
  groups: Record<PlayerId, PlayerGroup>;
  tableOpen: boolean;
  isBreakShot: boolean;
  ballInHand: boolean;
  kitchenOnly: boolean;
  difficulty: AIDifficulty;
}
