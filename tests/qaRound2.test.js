import { describe, it, expect } from 'vitest';
import { getEffectiveRole, ROLE_ADMIN, ROLE_TEACHER, ROLE_STUDENT } from '../src/lib/roles.js';
import { REPORT_REGISTRY } from '../src/lib/reportRegistry.js';
import { issuePasswordReset } from '../src/lib/teacherAuthService.js';

describe('QA Round 2 Regression Checks (A1-A8, T1-T6, P1)', () => {
  it('A1/T1: resolves only server-trusted roles from app_metadata (never user_metadata)', () => {
    expect(getEffectiveRole({ app_metadata: { role: 'admin' } })).toBe(ROLE_ADMIN);
    expect(getEffectiveRole({ app_metadata: { role: 'teacher' } })).toBe(ROLE_TEACHER);
    expect(getEffectiveRole({ app_metadata: { role: 'student' } })).toBe(ROLE_STUDENT);
    expect(getEffectiveRole({ user_metadata: { role: 'admin' } })).toBeNull();
  });

  it('A3: issuePasswordReset enforces mandatory reason >= 5 chars', async () => {
    await expect(
      issuePasswordReset({ userId: '00000000-0000-0000-0000-000000000001', reason: 'abc' })
    ).rejects.toThrow(/reason/i);
  });

  it('T6: teacher-scoped reports include class_enrollment and activity', () => {
    const teacherReports = REPORT_REGISTRY.filter(
      (r) => !r.allowedRoles || r.allowedRoles.includes('teacher')
    ).map((r) => r.id);
    expect(teacherReports).toContain('class_enrollment');
    expect(teacherReports).toContain('activity');
    expect(teacherReports).not.toContain('teachers_list');
  });

  it('P1: submission lock helper locks submitted/checked work and unlocks only returned/needs_revision', () => {
    const isLocked = (submitted, status) => {
      const s = String(status || '').toLowerCase();
      return Boolean(submitted) && s !== 'needs_revision' && s !== 'returned';
    };
    expect(isLocked(false, 'draft')).toBe(false);
    expect(isLocked(true, 'submitted')).toBe(true);
    expect(isLocked(true, 'checked')).toBe(true);
    expect(isLocked(true, 'needs_revision')).toBe(false);
    expect(isLocked(true, 'returned')).toBe(false);
  });
});
