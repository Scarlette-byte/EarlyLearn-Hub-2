// Canonical ECCD Age-Bracket Computation (mirrors SQL `public.compute_eccd_age_bracket`)
// Used across all dashboard stat cards, rosters, charts, and reports so figures never disagree.

export const AGE_BRACKET_ITED = 'ITED (0-2 y/o)';
export const AGE_BRACKET_PREK1 = 'Pre-K1 (3-3.11 y/o)';
export const AGE_BRACKET_PREK2 = 'Pre-K2 (4-4.11 y/o)';
export const AGE_BRACKET_KINDER = 'Kindergarten (5+ y/o)';

/**
 * Computes exact completed calendar months since `birthdate` (matching PostgreSQL `age(current_date, birthdate)`),
 * or returns `null` when `birthdate` is missing or not an ISO/parseable date.
 */
export function computeAgeMonths(birthdate, referenceDate = new Date()) {
  if (!birthdate) return null;
  const str = String(birthdate).trim();
  if (!/^\d{4}-\d{2}-\d{2}/.test(str)) return null;
  const [y, m, d] = str.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return null;

  const refY = referenceDate.getFullYear();
  const refM = referenceDate.getMonth() + 1;
  const refD = referenceDate.getDate();

  let months = (refY - y) * 12 + (refM - m);
  if (refD < d) months -= 1;
  return Math.max(0, months);
}

/**
 * Returns the canonical ECCD age-bracket label:
 *   - < 36 months  -> 'ITED (0-2 y/o)'
 *   - 36..47 mos   -> 'Pre-K1 (3-3.11 y/o)'
 *   - 48..59 mos   -> 'Pre-K2 (4-4.11 y/o)'
 *   - >= 60 months -> 'Kindergarten (5+ y/o)'
 * Falls back to `fallbackLevel` when `birthdate` is null/non-date.
 */
export function computeAgeBracket(birthdate, fallbackLevel = '') {
  const months = computeAgeMonths(birthdate);
  if (months !== null) {
    if (months < 36) return AGE_BRACKET_ITED;
    if (months <= 47) return AGE_BRACKET_PREK1;
    if (months <= 59) return AGE_BRACKET_PREK2;
    return AGE_BRACKET_KINDER;
  }

  const lvl = String(fallbackLevel || '').toLowerCase().trim();
  if (lvl.includes('ited') || lvl.includes('0-2')) return AGE_BRACKET_ITED;
  if (lvl.includes('pre-k2') || lvl.includes('pre-k 2') || lvl.includes('4-4.11') || lvl === '4') {
    return AGE_BRACKET_PREK2;
  }
  if (lvl.includes('kinder') || lvl.includes('5')) return AGE_BRACKET_KINDER;
  return AGE_BRACKET_PREK1;
}

export function computeAgeYears(birthdate, fallbackLevel = '') {
  const months = computeAgeMonths(birthdate);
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
