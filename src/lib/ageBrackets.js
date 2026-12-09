// Canonical ECCD Age-Bracket Computation (mirrors SQL `public.compute_eccd_age_bracket`)
// Used across all dashboard stat cards, rosters, charts, and reports so figures never disagree.

import { computeChildAge } from './age.js';

export const AGE_BRACKET_ITED = 'ITED (0-2 y/o)';
export const AGE_BRACKET_PREK1 = 'Pre-K1 (3-3.11 y/o)';
export const AGE_BRACKET_PREK2 = 'Pre-K2 (4-4.11 y/o)';
export const AGE_BRACKET_KINDER = 'Kindergarten (5+ y/o)';

export const AGE_BRACKET_DISPLAY_LABELS = {
  [AGE_BRACKET_ITED]: 'Infants & Toddlers (0-2 y/o)',
  [AGE_BRACKET_PREK1]: 'Pre-K 1 (3-3.11 y/o)',
  [AGE_BRACKET_PREK2]: 'Pre-K 2 (4-4.11 y/o)',
  [AGE_BRACKET_KINDER]: '5 Yrs Old & Above (Transition)',
};

export function getAgeBracketDisplayLabel(bracket) {
  return AGE_BRACKET_DISPLAY_LABELS[bracket] || bracket || AGE_BRACKET_PREK1;
}

/**
 * Computes exact completed calendar months since `birthdate` (matching PostgreSQL `age(current_date, birthdate)`),
 * or returns `null` when `birthdate` is missing or not a valid local YYYY-MM-DD date.
 */
export function computeAgeMonths(birthdate, referenceDate = new Date()) {
  const info = computeChildAge(birthdate, referenceDate);
  return info.valid ? info.totalMonths : null;
}

/**
 * Returns the canonical ECCD age-bracket label:
 *   - < 36 months  -> 'ITED (0-2 y/o)'
 *   - 36..47 mos   -> 'Pre-K1 (3-3.11 y/o)'
 *   - 48..59 mos   -> 'Pre-K2 (4-4.11 y/o)'
 *   - >= 60 months -> 'Kindergarten (5+ y/o)'
 * Falls back to `fallbackLevel` when `birthdate` is null/non-date.
 */
export function computeAgeBracket(birthdate, fallbackLevel = '', referenceDate = new Date()) {
  const months = computeAgeMonths(birthdate, referenceDate);
  if (months !== null) {
    if (months < 36) return AGE_BRACKET_ITED;
    if (months <= 47) return AGE_BRACKET_PREK1;
    if (months <= 59) return AGE_BRACKET_PREK2;
    return AGE_BRACKET_KINDER;
  }

  const lvl = String(fallbackLevel || '').toLowerCase().trim();
  if (lvl.includes('ited') || lvl.includes('0-2') || lvl.includes('infant') || lvl.includes('toddler')) {
    return AGE_BRACKET_ITED;
  }
  if (lvl.includes('pre-k2') || lvl.includes('pre-k 2') || lvl.includes('4-4.11') || lvl === '4') {
    return AGE_BRACKET_PREK2;
  }
  if (lvl.includes('kinder') || lvl.includes('5')) return AGE_BRACKET_KINDER;
  return AGE_BRACKET_PREK1;
}

export function computeAgeYears(birthdate, fallbackLevel = '', referenceDate = new Date()) {
  const months = computeAgeMonths(birthdate, referenceDate);
  if (months !== null) return Math.floor(months / 12);
  const bracket = computeAgeBracket(null, fallbackLevel);
  if (bracket === AGE_BRACKET_ITED) return 2;
  if (bracket === AGE_BRACKET_PREK2) return 4;
  if (bracket === AGE_BRACKET_KINDER) return 5;
  return 3;
}

export function isPreK3To4Bracket(bracket) {
  return bracket === AGE_BRACKET_PREK1 || bracket === AGE_BRACKET_PREK2;
}
