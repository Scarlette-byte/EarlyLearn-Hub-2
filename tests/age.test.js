import { describe, it, expect } from 'vitest';
import {
  BIRTHDATE_NEEDED_LABEL,
  MIN_CHILD_BIRTHDATE,
  computeChildAge,
  daysInMonth,
  formatAgeLabel,
  formatAgeLongLabel,
  formatBirthdateDisplay,
  getTodayLocalIso,
  isLeapYear,
  parsePlainIsoDate,
} from '../src/lib/age.js';
import {
  AGE_BRACKET_ITED,
  AGE_BRACKET_KINDER,
  AGE_BRACKET_PREK1,
  AGE_BRACKET_PREK2,
  computeAgeBracket,
  computeAgeMonths,
  computeAgeYears,
  isPreK3To4Bracket,
} from '../src/lib/ageBrackets.js';

describe('Age & Calendar Helpers (deterministic referenceDate)', () => {
  it('parses plain ISO dates without UTC timezone shift', () => {
    expect(parsePlainIsoDate('2022-05-01')).toEqual({
      year: 2022,
      month: 5,
      day: 1,
      iso: '2022-05-01',
    });
    expect(parsePlainIsoDate('2022-05-01T23:59:59Z')).toEqual({
      year: 2022,
      month: 5,
      day: 1,
      iso: '2022-05-01',
    });
    expect(parsePlainIsoDate('2023-02-29')).toBeNull(); // 2023 is not a leap year
    expect(parsePlainIsoDate('2024-02-29')).not.toBeNull();
    expect(parsePlainIsoDate('2022-04-31')).toBeNull();
    expect(parsePlainIsoDate('not-a-date')).toBeNull();
  });

  it('handles leap year & daysInMonth calculations cleanly', () => {
    expect(isLeapYear(2000)).toBe(true);
    expect(isLeapYear(1900)).toBe(false);
    expect(isLeapYear(2024)).toBe(true);
    expect(isLeapYear(2025)).toBe(false);
    expect(daysInMonth(2024, 2)).toBe(29);
    expect(daysInMonth(2025, 2)).toBe(28);
    expect(daysInMonth(2025, 11)).toBe(30);
    expect(daysInMonth(2025, 12)).toBe(31);
  });

  it('computes exact years and months on birthday today vs day before birthday', () => {
    const ref = new Date(2026, 5, 15); // June 15, 2026 local
    const onBirthday = computeChildAge('2022-06-15', ref);
    expect(onBirthday.valid).toBe(true);
    expect(onBirthday.years).toBe(4);
    expect(onBirthday.months).toBe(0);
    expect(onBirthday.totalMonths).toBe(48);
    expect(onBirthday.label).toBe('4 yrs');
    expect(onBirthday.longLabel).toBe('4 years, 0 months');
    expect(onBirthday.inPreKRange).toBe(true);
    expect(onBirthday.eligibilityStatus).toBe('ok');

    const dayBefore = computeChildAge('2022-06-16', ref);
    expect(dayBefore.valid).toBe(true);
    expect(dayBefore.years).toBe(3);
    expect(dayBefore.months).toBe(11);
    expect(dayBefore.totalMonths).toBe(47);
    expect(dayBefore.label).toBe('3 yrs 11 mos');
    expect(dayBefore.inPreKRange).toBe(true);
  });

  it('handles Feb 29 leap-day birthdates across leap and non-leap years', () => {
    const leapBirth = '2020-02-29';
    expect(computeChildAge(leapBirth, new Date(2024, 1, 28)).totalMonths).toBe(47);
    expect(computeChildAge(leapBirth, new Date(2024, 1, 29)).totalMonths).toBe(48);
    expect(computeChildAge(leapBirth, new Date(2025, 1, 28)).totalMonths).toBe(59);
    expect(computeChildAge(leapBirth, new Date(2025, 2, 1)).totalMonths).toBe(60);
  });

  it('handles month-end boundaries cleanly', () => {
    expect(computeChildAge('2022-01-31', new Date(2026, 1, 28)).totalMonths).toBe(48);
    expect(computeChildAge('2022-01-31', new Date(2026, 2, 1)).totalMonths).toBe(49);
    expect(computeChildAge('2022-08-31', new Date(2026, 8, 30)).totalMonths).toBe(48);
  });

  it('flags missing, future, invalid, and out-of-range dates consistently', () => {
    const ref = new Date(2026, 11, 4); // Dec 4, 2026
    expect(computeChildAge('', ref)).toMatchObject({
      valid: false,
      reason: 'missing',
      label: BIRTHDATE_NEEDED_LABEL,
      needsReview: true,
    });
    expect(computeChildAge('2027-01-01', ref)).toMatchObject({
      valid: false,
      reason: 'future_date',
      label: BIRTHDATE_NEEDED_LABEL,
      needsReview: true,
    });
    expect(computeChildAge('2009-12-31', ref)).toMatchObject({
      valid: false,
      reason: 'impossible_date',
      label: BIRTHDATE_NEEDED_LABEL,
      needsReview: true,
    });
    expect(MIN_CHILD_BIRTHDATE).toBe('2010-01-01');

    const tooYoung = computeChildAge('2023-12-05', ref); // 35 mos
    expect(tooYoung.valid).toBe(true);
    expect(tooYoung.inPreKRange).toBe(false);
    expect(tooYoung.eligibilityStatus).toBe('too_young');
    expect(tooYoung.needsReview).toBe(true);

    const tooOld = computeChildAge('2021-12-04', ref); // 60 mos
    expect(tooOld.valid).toBe(true);
    expect(tooOld.inPreKRange).toBe(false);
    expect(tooOld.eligibilityStatus).toBe('too_old');
    expect(tooOld.needsReview).toBe(true);
  });

  it('formats local ISO dates, short/long labels, and ECCD age brackets identically', () => {
    const ref = new Date(2026, 11, 4);
    expect(getTodayLocalIso(ref)).toBe('2026-12-04');
    expect(formatBirthdateDisplay('2022-05-12T08:00:00Z')).toBe('2022-05-12');
    expect(formatBirthdateDisplay(null)).toBe(BIRTHDATE_NEEDED_LABEL);
    expect(formatAgeLabel('2026-04-04', ref)).toBe('8 mos');
    expect(formatAgeLongLabel('2026-04-04', ref)).toBe('8 months');

    expect(computeAgeMonths('2022-12-04', ref)).toBe(48);
    expect(computeAgeBracket('2023-12-05', '', ref)).toBe(AGE_BRACKET_ITED);
    expect(computeAgeBracket('2023-12-04', '', ref)).toBe(AGE_BRACKET_PREK1);
    expect(computeAgeBracket('2022-12-04', '', ref)).toBe(AGE_BRACKET_PREK2);
    expect(computeAgeBracket('2021-12-04', '', ref)).toBe(AGE_BRACKET_KINDER);
    expect(computeAgeYears('2022-12-04', '', ref)).toBe(4);
    expect(isPreK3To4Bracket(AGE_BRACKET_PREK1)).toBe(true);
    expect(isPreK3To4Bracket(AGE_BRACKET_PREK2)).toBe(true);
    expect(isPreK3To4Bracket(AGE_BRACKET_ITED)).toBe(false);
  });
});
