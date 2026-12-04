/**
 * Canonical Birthdate & Age Utility (local calendar dates, no UTC shift).
 * Matches PostgreSQL `age(current_date, birthdate)` and ECCD Pre-K bounds (3y0m – 4y11m).
 */

export const BIRTHDATE_NEEDED_LABEL = 'Birthdate needed';
export const MIN_CHILD_BIRTHDATE = '2010-01-01';
export const PREK_MIN_MONTHS = 36; // 3 years, 0 months
export const PREK_MAX_MONTHS = 59; // 4 years, 11 months

export function getTodayLocalIso(refDate = new Date()) {
  const y = refDate.getFullYear();
  const m = String(refDate.getMonth() + 1).padStart(2, '0');
  const d = String(refDate.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isLeapYear(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonth(year, month) {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  if ([4, 6, 9, 11].includes(month)) return 30;
  if (month >= 1 && month <= 12) return 31;
  return 0;
}

/**
 * Parses an ISO YYYY-MM-DD (or YYYY-MM-DDTHH...) date into plain local calendar parts,
 * verifying it is a real calendar date (including Feb 29 leap day). Returns null if invalid.
 */
export function parsePlainIsoDate(raw) {
  if (!raw) return null;
  const str = String(raw).trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:$|T|\s)/.exec(str);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (year < 1900 || month < 1 || month > 12) return null;
  const maxDay = daysInMonth(year, month);
  if (day < 1 || day > maxDay) return null;

  const iso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return { year, month, day, iso };
}

/**
 * Computes age from a birthdate string using local calendar arithmetic (no UTC shift).
 * Returns structured validation, years/months, Pre-K (3y0m–4y11m) eligibility, and formatted labels.
 */
export function computeChildAge(rawBirthdate, referenceDate = new Date()) {
  const parsed = parsePlainIsoDate(rawBirthdate);
  if (!parsed) {
    return {
      valid: false,
      reason: rawBirthdate ? 'invalid_date' : 'missing',
      birthdate: null,
      years: null,
      months: null,
      totalMonths: null,
      label: BIRTHDATE_NEEDED_LABEL,
      longLabel: BIRTHDATE_NEEDED_LABEL,
      inPreKRange: false,
      eligibilityStatus: 'invalid',
      eligibilityMessage: 'Please enter a valid child birthdate (YYYY-MM-DD).',
      needsReview: true,
    };
  }

  const refY = referenceDate.getFullYear();
  const refM = referenceDate.getMonth() + 1;
  const refD = referenceDate.getDate();

  const isFuture =
    parsed.year > refY ||
    (parsed.year === refY && parsed.month > refM) ||
    (parsed.year === refY && parsed.month === refM && parsed.day > refD);

  if (isFuture) {
    return {
      valid: false,
      reason: 'future_date',
      birthdate: parsed.iso,
      years: null,
      months: null,
      totalMonths: null,
      label: BIRTHDATE_NEEDED_LABEL,
      longLabel: BIRTHDATE_NEEDED_LABEL,
      inPreKRange: false,
      eligibilityStatus: 'invalid',
      eligibilityMessage: 'Birthdate cannot be in the future.',
      needsReview: true,
    };
  }

  const minParsed = parsePlainIsoDate(MIN_CHILD_BIRTHDATE);
  if (
    minParsed &&
    (parsed.year < minParsed.year ||
      (parsed.year === minParsed.year && parsed.month < minParsed.month) ||
      (parsed.year === minParsed.year && parsed.month === minParsed.month && parsed.day < minParsed.day))
  ) {
    return {
      valid: false,
      reason: 'impossible_date',
      birthdate: parsed.iso,
      years: null,
      months: null,
      totalMonths: null,
      label: BIRTHDATE_NEEDED_LABEL,
      longLabel: BIRTHDATE_NEEDED_LABEL,
      inPreKRange: false,
      eligibilityStatus: 'invalid',
      eligibilityMessage: `Birthdate must be on or after ${MIN_CHILD_BIRTHDATE}.`,
      needsReview: true,
    };
  }

  let totalMonths = (refY - parsed.year) * 12 + (refM - parsed.month);
  if (refD < parsed.day) {
    totalMonths -= 1;
  }
  totalMonths = Math.max(0, totalMonths);

  const years = Math.floor(totalMonths / 12);
  const months = totalMonths % 12;

  const shortLabel =
    years === 0
      ? `${months} ${months === 1 ? 'mo' : 'mos'}`
      : months === 0
        ? `${years} ${years === 1 ? 'yr' : 'yrs'}`
        : `${years} ${years === 1 ? 'yr' : 'yrs'} ${months} ${months === 1 ? 'mo' : 'mos'}`;

  const longLabel =
    years === 0
      ? `${months} ${months === 1 ? 'month' : 'months'}`
      : `${years} ${years === 1 ? 'year' : 'years'}, ${months} ${months === 1 ? 'month' : 'months'}`;

  let inPreKRange = true;
  let eligibilityStatus = 'ok';
  let eligibilityMessage = '';

  if (totalMonths < PREK_MIN_MONTHS) {
    inPreKRange = false;
    eligibilityStatus = 'too_young';
    eligibilityMessage =
      'This child is under 3 years old. EarlyLearn Hub serves Pre-K children aged 3 years to 4 years 11 months. Please contact your Day Care Center or MSWDO office for early care guidance.';
  } else if (totalMonths > PREK_MAX_MONTHS) {
    inPreKRange = false;
    eligibilityStatus = 'too_old';
    eligibilityMessage =
      'This child is 5 years old or older. EarlyLearn Hub serves Pre-K children aged 3 years to 4 years 11 months. Please contact your Day Care Center or MSWDO office regarding Kindergarten placement.';
  }

  return {
    valid: true,
    reason: null,
    birthdate: parsed.iso,
    years,
    months,
    totalMonths,
    label: shortLabel,
    longLabel,
    inPreKRange,
    eligibilityStatus,
    eligibilityMessage,
    needsReview: !inPreKRange,
  };
}

export function formatAgeLabel(rawBirthdate, referenceDate = new Date()) {
  return computeChildAge(rawBirthdate, referenceDate).label;
}

export function formatAgeLongLabel(rawBirthdate, referenceDate = new Date()) {
  return computeChildAge(rawBirthdate, referenceDate).longLabel;
}

export function formatBirthdateDisplay(rawBirthdate) {
  const parsed = parsePlainIsoDate(rawBirthdate);
  return parsed ? parsed.iso : BIRTHDATE_NEEDED_LABEL;
}
