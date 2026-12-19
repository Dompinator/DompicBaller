import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import type { AIDifficulty, OpponentMode } from '../game/ai/types';
import type { MatchAnalysisReport } from '../game/analyzer/types';
import { DEFAULT_PHYSICS_CONFIG, TABLE_GEOMETRY } from '../game/config';
import { BilliardsPhysicsEngine } from '../game/physics/engine';
import type {
  BallCollisionEvent,
  CushionCollisionEvent,
  FeltThemeId,
  MoveClassificationCode,
  PlayerId,
  ShotRecord,
} from '../game/types';
import { db } from './config';
import { handleFirestoreError, OperationType } from './errors';

export type ClassificationCounts = Record<MoveClassificationCode, number>;

export interface UserProfileDoc {
  uid: string;
  displayName: string;
  email: string;
  photoURL: string;
  matchesPlayed: number;
  matchesWon: number;
  brilliantsFound: number;
  totalShots: number;
  bestDecisionScore: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface SavedMatchSummary {
  id: string;
  ownerId: string;
  rackSeed: number;
  opponentMode: OpponentMode;
  aiDifficulty: 'none' | AIDifficulty;
  player1Name: string;
  player2Name: string;
  winner: PlayerId;
  winReason: string;
  feltTheme: FeltThemeId;
  totalShots: number;
  analyzed: boolean;
  p1Score: number;
  p2Score: number;
  brilliantCount: number;
  missedBrilliantCount: number;
  p1Counts: ClassificationCounts;
  p2Counts: ClassificationCounts;
  hasFullReplay: boolean;
  createdAtMs: number;
}

export function emptyCounts(): ClassificationCounts {
  return {
    TOTAL_FUCK_UP: 0,
    BLUNDER: 0,
    GOOD: 0,
    CLEVER: 0,
    AMAZING: 0,
    BRILLIANT: 0,
  };
}

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
}

function clampString(val: string, maxLen: number): string {
  return val.trim().slice(0, maxLen);
}

function buildCompactShotPayload(
  uid: string,
  matchId: string,
  shot: ShotRecord,
): Record<string, unknown> {
  return {
    ownerId: uid,
    matchId,
    shotNumber: shot.shotNumber,
    player: shot.player,
    timestamp: Math.round(shot.timestamp),
    isBreakShot: Boolean(shot.isBreakShot),
    wasBallInHand: Boolean(shot.wasBallInHand),
    startingBalls: shot.startingBalls.map((b) => ({
      id: b.id,
      group: b.group,
      pos: { x: b.pos.x, z: b.pos.z },
      vel: { x: b.vel.x, z: b.vel.z },
      orientation: {
        x: b.orientation.x,
        y: b.orientation.y,
        z: b.orientation.z,
        w: b.orientation.w,
      },
      pocketed: Boolean(b.pocketed),
      pocketId: b.pocketId ?? null,
    })),
    startingCuePos: { x: shot.startingCuePos.x, z: shot.startingCuePos.z },
    startingGameState: {
      tableOpen: Boolean(shot.startingGameState.tableOpen),
      groups: {
        1: shot.startingGameState.groups[1] ?? null,
        2: shot.startingGameState.groups[2] ?? null,
      },
    },
    aimDirection: { x: shot.aimDirection.x, z: shot.aimDirection.z },
    shotPower: shot.shotPower,
    launchSpeed: shot.launchSpeed,
    firstBallContact: shot.firstBallContact ?? null,
    fouls: shot.fouls.slice(0, 10).map((f) => ({
      code: clampString(f.code, 40),
      message: clampString(f.message, 200),
    })),
    assignedGroupOnShot: shot.assignedGroupOnShot ?? null,
    pocketedBalls: shot.pocketedBalls.slice(0, 16).map((p) => ({
      ballId: p.ballId,
      pocketId: clampString(p.pocketId, 32),
      time: p.time,
    })),
    finalBalls: shot.finalBalls.map((b) => ({
      id: b.id,
      group: b.group,
      pos: { x: b.pos.x, z: b.pos.z },
      vel: { x: b.vel.x, z: b.vel.z },
      orientation: {
        x: b.orientation.x,
        y: b.orientation.y,
        z: b.orientation.z,
        w: b.orientation.w,
      },
      pocketed: Boolean(b.pocketed),
      pocketId: b.pocketId ?? null,
    })),
    resultingGameState: {
      phase: shot.resultingGameState.phase,
      currentPlayer: shot.resultingGameState.currentPlayer,
      tableOpen: Boolean(shot.resultingGameState.tableOpen),
      groups: {
        1: shot.resultingGameState.groups[1] ?? null,
        2: shot.resultingGameState.groups[2] ?? null,
      },
      ballInHand: Boolean(shot.resultingGameState.ballInHand),
      kitchenOnly: Boolean(shot.resultingGameState.kitchenOnly),
      winner: shot.resultingGameState.winner ?? null,
    },
    turnOutcome: clampString(shot.turnOutcome, 64),
    summary: clampString(shot.summary, 300),
    physicsConfig: { ...DEFAULT_PHYSICS_CONFIG, ...shot.physicsConfig },
  };
}

/** Ensures a private user profile document exists in Firestore and returns its stats. */
export async function ensureUserProfile(user: User): Promise<UserProfileDoc> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const data = snap.data() as UserProfileDoc;
      return {
        uid: data.uid,
        displayName: data.displayName || user.displayName || 'Player',
        email: data.email || user.email || '',
        photoURL: data.photoURL || user.photoURL || '',
        matchesPlayed: typeof data.matchesPlayed === 'number' ? data.matchesPlayed : 0,
        matchesWon: typeof data.matchesWon === 'number' ? data.matchesWon : 0,
        brilliantsFound: typeof data.brilliantsFound === 'number' ? data.brilliantsFound : 0,
        totalShots: typeof data.totalShots === 'number' ? data.totalShots : 0,
        bestDecisionScore:
          typeof data.bestDecisionScore === 'number' ? data.bestDecisionScore : 0,
        createdAt: data.createdAt,
        updatedAt: data.updatedAt,
      };
    }

    const displayName = clampString(user.displayName || user.email?.split('@')[0] || 'Player', 80);
    const email = clampString(user.email || '', 200);
    const photoURL = clampString(user.photoURL || '', 500);

    const payload = {
      uid: user.uid,
      displayName,
      email,
      photoURL,
      matchesPlayed: 0,
      matchesWon: 0,
      brilliantsFound: 0,
      totalShots: 0,
      bestDecisionScore: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, payload);
    return {
      uid: user.uid,
      displayName,
      email,
      photoURL,
      matchesPlayed: 0,
      matchesWon: 0,
      brilliantsFound: 0,
      totalShots: 0,
      bestDecisionScore: 0,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export interface SaveMatchInput {
  user: User;
  rackSeed: number;
  opponentMode: OpponentMode;
  aiDifficulty: AIDifficulty;
  player1Name: string;
  player2Name: string;
  winner: PlayerId;
  winReason: string;
  feltTheme: FeltThemeId;
  records: readonly ShotRecord[];
  report?: MatchAnalysisReport | null;
}

/**
 * Atomically writes a completed match summary and its compact deterministic shot
 * records, and increments the owner's aggregate profile stats.
 */
export async function saveCompletedMatch(input: SaveMatchInput): Promise<string> {
  const uid = input.user.uid;
  const matchId = sanitizeId(`m_${input.rackSeed}_${Date.now()}`);
  const matchPath = `users/${uid}/matches/${matchId}`;

  // Ensure parent user document exists first (required by Master Gate rules)
  const currentProfile = await ensureUserProfile(input.user);

  const report = input.report ?? null;
  const p1Counts = report ? { ...report.playerSummaries[1].counts } : emptyCounts();
  const p2Counts = report ? { ...report.playerSummaries[2].counts } : emptyCounts();
  const p1Score = report ? Math.round(report.playerSummaries[1].decisionScore) : 0;
  const p2Score = report ? Math.round(report.playerSummaries[2].decisionScore) : 0;
  const brilliantCount = report ? report.brilliantShotNumbers.length : 0;
  const missedBrilliantCount = report ? report.missedBrilliantCount : 0;

  const summaryPayload = {
    ownerId: uid,
    rackSeed: Math.round(input.rackSeed),
    opponentMode: input.opponentMode,
    aiDifficulty: input.opponentMode === 'ai' ? input.aiDifficulty : 'none',
    player1Name: clampString(input.player1Name || 'Player 1', 80),
    player2Name: clampString(input.player2Name || 'Player 2', 80),
    winner: input.winner,
    winReason: clampString(input.winReason || 'Match finished.', 240),
    feltTheme: input.feltTheme,
    totalShots: input.records.length,
    analyzed: Boolean(report),
    p1Score,
    p2Score,
    brilliantCount,
    missedBrilliantCount,
    p1Counts,
    p2Counts,
    hasFullReplay: input.records.length > 0,
    createdAt: serverTimestamp(),
  };

  try {
    // Batch 1: match summary + first up to 350 shot records + user stats update
    // (Firestore batch limit is 500 writes; typical 8-ball match is 15-45 shots)
    const firstChunk = input.records.slice(0, 350);
    const batch = writeBatch(db);
    batch.set(doc(db, 'users', uid, 'matches', matchId), summaryPayload);

    for (const shot of firstChunk) {
      const shotId = sanitizeId(`s_${String(shot.shotNumber).padStart(4, '0')}`);
      batch.set(
        doc(db, 'users', uid, 'matches', matchId, 'shots', shotId),
        buildCompactShotPayload(uid, matchId, shot),
      );
    }

    batch.update(doc(db, 'users', uid), {
      matchesPlayed: currentProfile.matchesPlayed + 1,
      matchesWon: currentProfile.matchesWon + (input.winner === 1 ? 1 : 0),
      brilliantsFound: currentProfile.brilliantsFound + brilliantCount,
      totalShots: currentProfile.totalShots + input.records.length,
      bestDecisionScore: Math.max(currentProfile.bestDecisionScore, p1Score),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();

    // Overflow chunks only if an extraordinary match exceeds 350 shots
    for (let i = 350; i < input.records.length; i += 350) {
      const chunk = input.records.slice(i, i + 350);
      const extraBatch = writeBatch(db);
      for (const shot of chunk) {
        const shotId = sanitizeId(`s_${String(shot.shotNumber).padStart(4, '0')}`);
        extraBatch.set(
          doc(db, 'users', uid, 'matches', matchId, 'shots', shotId),
          buildCompactShotPayload(uid, matchId, shot),
        );
      }
      await extraBatch.commit();
    }

    return matchId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, matchPath);
  }
}

/**
 * Attaches post-match analyzer grades to a previously saved un-analyzed match
 * (enforced as a one-time terminal lock: analyzed false -> true).
 */
export async function attachAnalysisToSavedMatch(
  user: User,
  matchId: string,
  report: MatchAnalysisReport,
): Promise<void> {
  const uid = user.uid;
  const path = `users/${uid}/matches/${matchId}`;
  try {
    const profile = await ensureUserProfile(user);
    const p1Score = Math.round(report.playerSummaries[1].decisionScore);
    const p2Score = Math.round(report.playerSummaries[2].decisionScore);
    const brilliantCount = report.brilliantShotNumbers.length;

    await updateDoc(doc(db, 'users', uid, 'matches', matchId), {
      analyzed: true,
      p1Score,
      p2Score,
      brilliantCount,
      missedBrilliantCount: report.missedBrilliantCount,
      p1Counts: { ...report.playerSummaries[1].counts },
      p2Counts: { ...report.playerSummaries[2].counts },
    });

    await updateDoc(doc(db, 'users', uid), {
      brilliantsFound: profile.brilliantsFound + brilliantCount,
      bestDecisionScore: Math.max(profile.bestDecisionScore, p1Score),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/** Lists up to 25 most recent saved matches for the authenticated owner. */
export async function listSavedMatches(user: User, maxItems = 25): Promise<SavedMatchSummary[]> {
  const uid = user.uid;
  const path = `users/${uid}/matches`;
  try {
    const q = query(
      collection(db, 'users', uid, 'matches'),
      where('ownerId', '==', uid),
      limit(Math.min(maxItems * 2, 50)),
    );
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => {
      const data = d.data();
      const ts = data.createdAt as Timestamp | undefined;
      return {
        id: d.id,
        ownerId: data.ownerId as string,
        rackSeed: Number(data.rackSeed) || 0,
        opponentMode:
          data.opponentMode === 'local_2p'
            ? ('local_2p' as const)
            : data.opponentMode === 'online'
              ? ('online' as const)
              : ('ai' as const),
        aiDifficulty: (data.aiDifficulty as 'none' | AIDifficulty) || 'none',
        player1Name: String(data.player1Name || 'Player 1'),
        player2Name: String(data.player2Name || 'Player 2'),
        winner: data.winner === 2 ? (2 as const) : (1 as const),
        winReason: String(data.winReason || ''),
        feltTheme: (data.feltTheme as FeltThemeId) || 'emerald',
        totalShots: Number(data.totalShots) || 0,
        analyzed: Boolean(data.analyzed),
        p1Score: Number(data.p1Score) || 0,
        p2Score: Number(data.p2Score) || 0,
        brilliantCount: Number(data.brilliantCount) || 0,
        missedBrilliantCount: Number(data.missedBrilliantCount) || 0,
        p1Counts: { ...emptyCounts(), ...(data.p1Counts as Partial<ClassificationCounts>) },
        p2Counts: { ...emptyCounts(), ...(data.p2Counts as Partial<ClassificationCounts>) },
        hasFullReplay: Boolean(data.hasFullReplay),
        createdAtMs: ts && typeof ts.toMillis === 'function' ? ts.toMillis() : Date.now(),
      };
    });
    return items.sort((a, b) => b.createdAtMs - a.createdAtMs).slice(0, maxItems);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

/**
 * Loads saved shot documents for a match and deterministically reconstructs
 * their exact physics event streams using BilliardsPhysicsEngine.
 */
export async function loadSavedMatchShots(user: User, matchId: string): Promise<ShotRecord[]> {
  const uid = user.uid;
  const path = `users/${uid}/matches/${matchId}/shots`;
  try {
    const q = query(
      collection(db, 'users', uid, 'matches', matchId, 'shots'),
      where('ownerId', '==', uid),
      limit(300),
    );
    const snap = await getDocs(q);
    const records = snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      const physicsConfig = {
        ...DEFAULT_PHYSICS_CONFIG,
        ...(data.physicsConfig as Partial<ShotRecord['physicsConfig']>),
      };
      const startingBalls = data.startingBalls as ShotRecord['startingBalls'];
      const aimDirection = data.aimDirection as ShotRecord['aimDirection'];
      const shotPower = Number(data.shotPower) || 0;

      // Deterministically re-simulate to restore full physics event log
      const engine = new BilliardsPhysicsEngine(TABLE_GEOMETRY, physicsConfig);
      const sim = engine.simulateShotToCompletion(startingBalls, aimDirection, shotPower);
      const ballCollisions = sim.events.filter(
        (e): e is BallCollisionEvent => e.type === 'ball_collision',
      );
      const cushionCollisions = sim.events.filter(
        (e): e is CushionCollisionEvent => e.type === 'cushion_collision',
      );

      return {
        shotNumber: Number(data.shotNumber) || 1,
        player: data.player === 2 ? (2 as const) : (1 as const),
        timestamp: Number(data.timestamp) || 0,
        isBreakShot: Boolean(data.isBreakShot),
        wasBallInHand: Boolean(data.wasBallInHand),
        startingBalls,
        startingCuePos: data.startingCuePos as ShotRecord['startingCuePos'],
        startingGameState: data.startingGameState as ShotRecord['startingGameState'],
        aimDirection,
        shotPower,
        launchSpeed: Number(data.launchSpeed) || 0,
        events: sim.events,
        ballCollisions,
        collisionOrder: ballCollisions.map((c) => ({
          ballA: c.ballA,
          ballB: c.ballB,
          time: c.time,
          order: c.order,
        })),
        cushionCollisions,
        pocketedBalls: (data.pocketedBalls as ShotRecord['pocketedBalls']) || [],
        firstBallContact:
          typeof data.firstBallContact === 'number' ? data.firstBallContact : null,
        fouls: (data.fouls as ShotRecord['fouls']) || [],
        assignedGroupOnShot:
          (data.assignedGroupOnShot as ShotRecord['assignedGroupOnShot']) ?? null,
        finalBalls: data.finalBalls as ShotRecord['finalBalls'],
        resultingGameState: data.resultingGameState as ShotRecord['resultingGameState'],
        turnOutcome: data.turnOutcome as ShotRecord['turnOutcome'],
        summary: String(data.summary || ''),
        physicsConfig,
        analysis: null,
      };
    });
    return records.sort((a, b) => a.shotNumber - b.shotNumber);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

/** Deletes a saved match and all of its shot documents. */
export async function deleteSavedMatch(user: User, matchId: string): Promise<void> {
  const uid = user.uid;
  const path = `users/${uid}/matches/${matchId}`;
  try {
    const shotsSnap = await getDocs(
      query(
        collection(db, 'users', uid, 'matches', matchId, 'shots'),
        where('ownerId', '==', uid),
        limit(400),
      ),
    );
    const batch = writeBatch(db);
    for (const s of shotsSnap.docs) {
      batch.delete(s.ref);
    }
    batch.delete(doc(db, 'users', uid, 'matches', matchId));
    await batch.commit();
  } catch (error) {
    try {
      await deleteDoc(doc(db, 'users', uid, 'matches', matchId));
    } catch {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  }
}
