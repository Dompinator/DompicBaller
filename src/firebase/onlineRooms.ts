import {
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
  type Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { TABLE_GEOMETRY } from '../game/config';
import type { PlayerId, Vec2 } from '../game/types';
import { db } from './config';
import { handleFirestoreError, OperationType } from './errors';

export type OnlineRoomStatus = 'waiting' | 'active' | 'finished' | 'closed';

export interface OnlineShotAction {
  seq: number;
  player: PlayerId;
  aimDir: Vec2;
  power: number;
  cuePos: Vec2 | null;
  ts: number;
}

export interface OnlineRoomDoc {
  roomId: string;
  status: OnlineRoomStatus;
  hostUid: string;
  hostName: string;
  guestUid: string;
  guestName: string;
  rackSeed: number;
  startingPlayer: PlayerId;
  currentTurnPlayer: PlayerId;
  shotSeq: number;
  lastAction: OnlineShotAction | null;
  rematchSeq: number;
  aimDir: Vec2;
  aimPower: number;
  aimCuePos: Vec2 | null;
  aimUpdatedBy: string;
  winner: 0 | 1 | 2;
  winReason: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateRoomCode(): string {
  let code = '';
  const bytes = new Uint8Array(6);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
    for (let i = 0; i < 6; i++) {
      code += ROOM_CODE_ALPHABET[bytes[i] % ROOM_CODE_ALPHABET.length];
    }
  } else {
    for (let i = 0; i < 6; i++) {
      code += ROOM_CODE_ALPHABET[Math.floor(Math.random() * ROOM_CODE_ALPHABET.length)];
    }
  }
  return code;
}

export function normalizeRoomCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
}

export function isValidRoomCode(code: string): boolean {
  return /^[A-Z0-9]{6}$/.test(code);
}

function clampName(user: User, fallback: string): string {
  const raw = (user.displayName || user.email?.split('@')[0] || fallback).trim();
  return (raw || fallback).slice(0, 60);
}

function pickRandomStarter(): PlayerId {
  return Math.random() < 0.5 ? 1 : 2;
}

function makeSeed(): number {
  return Math.floor(Math.random() * 1_000_000_000);
}

/** Creates a new waiting 1v1 online room owned by the current signed-in user (Player 1). */
export async function createOnlineRoom(user: User): Promise<OnlineRoomDoc> {
  let roomId = generateRoomCode();
  // Avoid rare room code collisions
  for (let attempt = 0; attempt < 4; attempt++) {
    const existingSnap = await getDoc(doc(db, 'rooms', roomId)).catch(() => null);
    if (!existingSnap || !existingSnap.exists()) break;
    roomId = generateRoomCode();
  }

  const hostName = clampName(user, 'Player 1');
  const rackSeed = makeSeed();
  const startingPlayer = pickRandomStarter();

  const payload = {
    roomId,
    status: 'waiting' as const,
    hostUid: user.uid,
    hostName,
    guestUid: '',
    guestName: '',
    rackSeed,
    startingPlayer,
    currentTurnPlayer: startingPlayer,
    shotSeq: 0,
    lastAction: null,
    rematchSeq: 0,
    aimDir: { x: 1, z: 0 },
    aimPower: 0.72,
    aimCuePos: { x: TABLE_GEOMETRY.headStringX, z: 0 },
    aimUpdatedBy: user.uid,
    winner: 0 as const,
    winReason: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const path = `rooms/${roomId}`;
  try {
    await setDoc(doc(db, 'rooms', roomId), payload);
    return {
      ...payload,
      createdAt: undefined,
      updatedAt: undefined,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

/** Joins an existing waiting room by 6-character code (or rejoins if already host/guest). */
export async function joinOnlineRoom(
  user: User,
  rawCode: string,
): Promise<{ room: OnlineRoomDoc; localPlayer: PlayerId }> {
  const roomId = normalizeRoomCode(rawCode);
  if (!isValidRoomCode(roomId)) {
    throw new Error('Enter a valid 6-character room code.');
  }

  const path = `rooms/${roomId}`;
  const ref = doc(db, 'rooms', roomId);
  let snap;
  try {
    snap = await getDoc(ref);
  } catch (error) {
    throw new Error('Room not found or already in progress.');
  }

  if (!snap.exists()) {
    throw new Error(`Room "${roomId}" was not found. Double-check the code.`);
  }

  const data = snap.data() as OnlineRoomDoc;

  if (data.hostUid === user.uid) {
    return { room: data, localPlayer: 1 };
  }
  if (data.guestUid === user.uid) {
    return { room: data, localPlayer: 2 };
  }
  if (data.status !== 'waiting' || data.guestUid !== '') {
    throw new Error('That room is already full or finished.');
  }

  const guestName = clampName(user, 'Player 2');
  try {
    await updateDoc(ref, {
      status: 'active',
      guestUid: user.uid,
      guestName,
      updatedAt: serverTimestamp(),
    });
    return {
      room: {
        ...data,
        status: 'active',
        guestUid: user.uid,
        guestName,
      },
      localPlayer: 2,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/** Subscribes to live state changes for one room (always unsubscribed on leave/unmount). */
export function subscribeOnlineRoom(
  roomId: string,
  onData: (room: OnlineRoomDoc | null) => void,
  onError: (err: Error) => void,
): Unsubscribe {
  const ref = doc(db, 'rooms', roomId);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      onData(snap.data() as OnlineRoomDoc);
    },
    (error) => {
      console.error('Online room sync error:', error);
      onError(error instanceof Error ? error : new Error(String(error)));
    },
  );
}

/** Broadcasts the active player's live cue aim & ball-in-hand drag position. */
export async function pushOnlineAim(
  roomId: string,
  uid: string,
  aimDir: Vec2,
  aimPower: number,
  aimCuePos: Vec2 | null,
): Promise<void> {
  const path = `rooms/${roomId}`;
  try {
    await updateDoc(doc(db, 'rooms', roomId), {
      aimDir: { x: aimDir.x, z: aimDir.z },
      aimPower: Math.max(0.06, Math.min(1, aimPower)),
      aimCuePos: aimCuePos ? { x: aimCuePos.x, z: aimCuePos.z } : null,
      aimUpdatedBy: uid,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal: transient aim preview frames can be safely dropped
  }
}

/** Submits a deterministic shot action that both clients simulate identically. */
export async function submitOnlineShot(
  roomId: string,
  uid: string,
  action: OnlineShotAction,
): Promise<void> {
  const path = `rooms/${roomId}`;
  try {
    await updateDoc(doc(db, 'rooms', roomId), {
      shotSeq: action.seq,
      lastAction: {
        seq: action.seq,
        player: action.player,
        aimDir: { x: action.aimDir.x, z: action.aimDir.z },
        power: Math.max(0.06, Math.min(1, action.power)),
        cuePos: action.cuePos ? { x: action.cuePos.x, z: action.cuePos.z } : null,
        ts: Math.round(action.ts),
      },
      aimDir: { x: action.aimDir.x, z: action.aimDir.z },
      aimPower: Math.max(0.06, Math.min(1, action.power)),
      aimCuePos: action.cuePos ? { x: action.cuePos.x, z: action.cuePos.z } : null,
      aimUpdatedBy: uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/** Updates whose turn is next after deterministic physics simulation settles. */
export async function publishOnlineTurn(
  roomId: string,
  currentTurnPlayer: PlayerId,
): Promise<void> {
  try {
    await updateDoc(doc(db, 'rooms', roomId), {
      currentTurnPlayer,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Safe to ignore if opponent already closed or updated identically
  }
}

/** Marks the online room as finished when the match concludes. */
export async function finishOnlineRoom(
  roomId: string,
  winner: PlayerId,
  winReason: string,
): Promise<void> {
  try {
    await updateDoc(doc(db, 'rooms', roomId), {
      status: 'finished',
      winner,
      winReason: winReason.slice(0, 240),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Safe to ignore if already marked finished
  }
}

/** Starts a synchronized rematch with a fresh random rack seed and coin-toss starter. */
export async function startOnlineRematch(
  roomId: string,
  uid: string,
  nextRematchSeq: number,
): Promise<void> {
  const rackSeed = makeSeed();
  const startingPlayer = pickRandomStarter();
  const path = `rooms/${roomId}`;
  try {
    await updateDoc(doc(db, 'rooms', roomId), {
      status: 'active',
      rackSeed,
      startingPlayer,
      currentTurnPlayer: startingPlayer,
      shotSeq: 0,
      lastAction: null,
      rematchSeq: nextRematchSeq,
      winner: 0,
      winReason: '',
      aimDir: { x: 1, z: 0 },
      aimPower: 0.72,
      aimCuePos: { x: TABLE_GEOMETRY.headStringX, z: 0 },
      aimUpdatedBy: uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/** Closes a room cleanly when a player leaves. Deletes if the host closes a waiting room. */
export async function leaveOnlineRoom(
  roomId: string,
  isHost: boolean,
  isWaiting: boolean,
): Promise<void> {
  try {
    if (isHost && isWaiting) {
      await deleteDoc(doc(db, 'rooms', roomId));
    } else {
      await updateDoc(doc(db, 'rooms', roomId), {
        status: 'closed',
        updatedAt: serverTimestamp(),
      });
    }
  } catch {
    // Best-effort cleanup on leave
  }
}
