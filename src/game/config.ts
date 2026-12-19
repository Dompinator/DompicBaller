import type {
  BallSpec,
  FeltTheme,
  FeltThemeId,
  PhysicsConfig,
  PocketDef,
  RulesConfig,
  Segment2D,
  TableGeometry,
  Vec2,
} from './types';

export const DEFAULT_PHYSICS_CONFIG: PhysicsConfig = {
  ballRadius: 0.031,
  ballMass: 0.17, // Standard pool ball ~170g
  rollingResistance: 0.022,
  friction: 0.28,
  ballRestitution: 0.945,
  cushionRestitution: 0.77,
  cushionTangentialRetention: 0.955,
  maxShotPower: 4.85,
  minShotPower: 0.35,
  ballFrictionThrow: 0.035,
  gravity: 9.81,
  stopSpeedThreshold: 0.011,
  fixedTimestep: 1 / 120,
  maxSubSteps: 16,
  maxStepRadiusFraction: 0.22,
  settleTicksRequired: 18,
};

export const DEFAULT_RULES_CONFIG: RulesConfig = {
  breakMinRails: 4,
  kitchenOnlyOnBreakScratch: true,
  eightBallBreakWins: false,
  eightBallFoulOnOpenTable: true,
  requireRailAfterContact: true,
  openTableAfterBreak: true,
};

function makeSegment(id: string, ax: number, az: number, bx: number, bz: number, kind: 'rail' | 'jaw'): Segment2D {
  const dx = bx - ax;
  const dz = bz - az;
  const len = Math.hypot(dx, dz) || 1;
  // Normal pointing left of AB
  const normal: Vec2 = { x: -dz / len, z: dx / len };
  return {
    id,
    a: { x: ax, z: az },
    b: { x: bx, z: bz },
    kind,
    normal,
  };
}

export function buildTableGeometry(ballRadius: number = DEFAULT_PHYSICS_CONFIG.ballRadius): TableGeometry {
  // Standard 2:1 regulation 9-foot playing surface proportions (2.54m x 1.27m)
  const halfLength = 1.27;
  const halfWidth = 0.635;
  const headStringX = -halfLength * 0.5;
  const footSpotX = halfLength * 0.5;

  // Pocket mouth openings sized cleanly relative to ball radius
  const cornerCut = ballRadius * 2.38; // ~0.0738m
  const sideMouthHalf = ballRadius * 2.08; // ~0.0645m
  const jawLength = 0.11;
  const jawDepthOffset = 0.022;

  const segments: Segment2D[] = [
    // Main flat playing rails (6 segments)
    makeSegment('top_left', -halfLength + cornerCut, -halfWidth, -sideMouthHalf, -halfWidth, 'rail'),
    makeSegment('top_right', sideMouthHalf, -halfWidth, halfLength - cornerCut, -halfWidth, 'rail'),
    makeSegment('bottom_left', -halfLength + cornerCut, halfWidth, -sideMouthHalf, halfWidth, 'rail'),
    makeSegment('bottom_right', sideMouthHalf, halfWidth, halfLength - cornerCut, halfWidth, 'rail'),
    makeSegment('left_rail', -halfLength, -halfWidth + cornerCut, -halfLength, halfWidth - cornerCut, 'rail'),
    makeSegment('right_rail', halfLength, -halfWidth + cornerCut, halfLength, halfWidth - cornerCut, 'rail'),

    // Corner pocket jaws (45° funnels angled into each corner pocket well)
    // Top-left corner (-L, -W)
    makeSegment('jaw_tl_a', -halfLength + cornerCut, -halfWidth, -halfLength + cornerCut - jawLength * 0.62, -halfWidth - jawLength * 0.78, 'jaw'),
    makeSegment('jaw_tl_b', -halfLength, -halfWidth + cornerCut, -halfLength - jawLength * 0.78, -halfWidth + cornerCut - jawLength * 0.62, 'jaw'),
    // Top-right corner (+L, -W)
    makeSegment('jaw_tr_a', halfLength - cornerCut, -halfWidth, halfLength - cornerCut + jawLength * 0.62, -halfWidth - jawLength * 0.78, 'jaw'),
    makeSegment('jaw_tr_b', halfLength, -halfWidth + cornerCut, halfLength + jawLength * 0.78, -halfWidth + cornerCut - jawLength * 0.62, 'jaw'),
    // Bottom-left corner (-L, +W)
    makeSegment('jaw_bl_a', -halfLength + cornerCut, halfWidth, -halfLength + cornerCut - jawLength * 0.62, halfWidth + jawLength * 0.78, 'jaw'),
    makeSegment('jaw_bl_b', -halfLength, halfWidth - cornerCut, -halfLength - jawLength * 0.78, halfWidth - cornerCut + jawLength * 0.62, 'jaw'),
    // Bottom-right corner (+L, +W)
    makeSegment('jaw_br_a', halfLength - cornerCut, halfWidth, halfLength - cornerCut + jawLength * 0.62, halfWidth + jawLength * 0.78, 'jaw'),
    makeSegment('jaw_br_b', halfLength, halfWidth - cornerCut, halfLength + jawLength * 0.78, halfWidth - cornerCut + jawLength * 0.62, 'jaw'),

    // Side pocket jaws (gently splayed into side pocket wells)
    // Top-middle (0, -W)
    makeSegment('jaw_tm_l', -sideMouthHalf, -halfWidth, -sideMouthHalf + jawDepthOffset, -halfWidth - jawLength, 'jaw'),
    makeSegment('jaw_tm_r', sideMouthHalf, -halfWidth, sideMouthHalf - jawDepthOffset, -halfWidth - jawLength, 'jaw'),
    // Bottom-middle (0, +W)
    makeSegment('jaw_bm_l', -sideMouthHalf, halfWidth, -sideMouthHalf + jawDepthOffset, halfWidth + jawLength, 'jaw'),
    makeSegment('jaw_bm_r', sideMouthHalf, halfWidth, sideMouthHalf - jawDepthOffset, halfWidth + jawLength, 'jaw'),
  ];

  // Exact pocket capture centers aligned with the mouth cuts & visual pocket wells
  const cornerWellOffset = ballRadius * 0.34;
  const sideWellOffset = ballRadius * 0.98;
  const cornerCaptureRadius = ballRadius * 2.18;
  const sideCaptureRadius = ballRadius * 2.12;

  const pockets: PocketDef[] = [
    {
      id: 'corner_tl',
      kind: 'corner',
      center: { x: -halfLength - cornerWellOffset, z: -halfWidth - cornerWellOffset },
      mouthPos: { x: -halfLength, z: -halfWidth },
      visualRadius: ballRadius * 2.15,
      captureRadius: cornerCaptureRadius,
    },
    {
      id: 'corner_tr',
      kind: 'corner',
      center: { x: halfLength + cornerWellOffset, z: -halfWidth - cornerWellOffset },
      mouthPos: { x: halfLength, z: -halfWidth },
      visualRadius: ballRadius * 2.15,
      captureRadius: cornerCaptureRadius,
    },
    {
      id: 'corner_bl',
      kind: 'corner',
      center: { x: -halfLength - cornerWellOffset, z: halfWidth + cornerWellOffset },
      mouthPos: { x: -halfLength, z: halfWidth },
      visualRadius: ballRadius * 2.15,
      captureRadius: cornerCaptureRadius,
    },
    {
      id: 'corner_br',
      kind: 'corner',
      center: { x: halfLength + cornerWellOffset, z: halfWidth + cornerWellOffset },
      mouthPos: { x: halfLength, z: halfWidth },
      visualRadius: ballRadius * 2.15,
      captureRadius: cornerCaptureRadius,
    },
    {
      id: 'side_tm',
      kind: 'side',
      center: { x: 0, z: -halfWidth - sideWellOffset },
      mouthPos: { x: 0, z: -halfWidth },
      visualRadius: ballRadius * 2.02,
      captureRadius: sideCaptureRadius,
    },
    {
      id: 'side_bm',
      kind: 'side',
      center: { x: 0, z: halfWidth + sideWellOffset },
      mouthPos: { x: 0, z: halfWidth },
      visualRadius: ballRadius * 2.02,
      captureRadius: sideCaptureRadius,
    },
  ];

  return {
    halfLength,
    halfWidth,
    headStringX,
    footSpotX,
    cornerCut,
    sideMouthHalf,
    jawLength,
    jawDepthOffset,
    railHeight: 0.044,
    feltY: 0,
    segments,
    pockets,
  };
}

export const TABLE_GEOMETRY = buildTableGeometry(DEFAULT_PHYSICS_CONFIG.ballRadius);

export const FELT_THEMES: Record<FeltThemeId, FeltTheme> = {
  emerald: {
    id: 'emerald',
    label: 'Emerald',
    feltHex: '#0f6841',
    feltDarkHex: '#0a4a2e',
    cushionHex: '#0c5937',
    swatchHex: '#158051',
  },
  tournament_blue: {
    id: 'tournament_blue',
    label: 'Tour Blue',
    feltHex: '#1a5a8f',
    feltDarkHex: '#113e64',
    cushionHex: '#144b78',
    swatchHex: '#2570ad',
  },
  slate: {
    id: 'slate',
    label: 'Slate',
    feltHex: '#35414a',
    feltDarkHex: '#242d34',
    cushionHex: '#2c363e',
    swatchHex: '#4b5a66',
  },
};

export const BALL_SPECS: Record<number, BallSpec> = {
  0: { id: 0, number: 0, group: 'cue', color: '#f5f2e9', label: 'Cue' },
  1: { id: 1, number: 1, group: 'solid', color: '#ecc01c', label: '1' },
  2: { id: 2, number: 2, group: 'solid', color: '#1b4f9c', label: '2' },
  3: { id: 3, number: 3, group: 'solid', color: '#c62828', label: '3' },
  4: { id: 4, number: 4, group: 'solid', color: '#5b2d82', label: '4' },
  5: { id: 5, number: 5, group: 'solid', color: '#e06319', label: '5' },
  6: { id: 6, number: 6, group: 'solid', color: '#166a3c', label: '6' },
  7: { id: 7, number: 7, group: 'solid', color: '#7a1f28', label: '7' },
  8: { id: 8, number: 8, group: 'eight', color: '#141619', label: '8' },
  9: { id: 9, number: 9, group: 'stripe', color: '#ecc01c', label: '9' },
  10: { id: 10, number: 10, group: 'stripe', color: '#1b4f9c', label: '10' },
  11: { id: 11, number: 11, group: 'stripe', color: '#c62828', label: '11' },
  12: { id: 12, number: 12, group: 'stripe', color: '#5b2d82', label: '12' },
  13: { id: 13, number: 13, group: 'stripe', color: '#e06319', label: '13' },
  14: { id: 14, number: 14, group: 'stripe', color: '#166a3c', label: '14' },
  15: { id: 15, number: 15, group: 'stripe', color: '#7a1f28', label: '15' },
};

export const SOLID_IDS = [1, 2, 3, 4, 5, 6, 7];
export const STRIPE_IDS = [9, 10, 11, 12, 13, 14, 15];
