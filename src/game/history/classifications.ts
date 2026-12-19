import type { MoveClassificationCode } from '../types';

/**
 * Reserved schema for the future Dompic Billiards Analyzer (Stage 4).
 * Intentionally NOT wired into the Stage 1 gameplay UI.
 */
export interface ClassificationMeta {
  code: MoveClassificationCode;
  label: string;
  symbol: string;
  color: string;
  textColor: string;
  borderColor: string;
}

export const MOVE_CLASSIFICATION_SCHEMA: Record<MoveClassificationCode, ClassificationMeta> = {
  TOTAL_FUCK_UP: {
    code: 'TOTAL_FUCK_UP',
    label: 'TOTAL FUCK UP',
    symbol: '???',
    color: '#0b0c0e',
    textColor: '#f8fafc',
    borderColor: '#525866',
  },
  BLUNDER: {
    code: 'BLUNDER',
    label: 'BLUNDER',
    symbol: '??',
    color: '#dc2626',
    textColor: '#ffffff',
    borderColor: '#f87171',
  },
  GOOD: {
    code: 'GOOD',
    label: 'GOOD',
    symbol: '✪',
    color: '#16a34a',
    textColor: '#ffffff',
    borderColor: '#4ade80',
  },
  CLEVER: {
    code: 'CLEVER',
    label: 'CLEVER',
    symbol: 'C!',
    color: '#eab308',
    textColor: '#111315',
    borderColor: '#fde047',
  },
  AMAZING: {
    code: 'AMAZING',
    label: 'AMAZING',
    symbol: '!',
    color: '#2563eb',
    textColor: '#ffffff',
    borderColor: '#60a5fa',
  },
  BRILLIANT: {
    code: 'BRILLIANT',
    label: 'BRILLIANT',
    symbol: '!!',
    color: '#00e5c7',
    textColor: '#071c19',
    borderColor: '#5fffe8',
  },
};
