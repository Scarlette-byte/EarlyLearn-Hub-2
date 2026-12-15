import { describe, it, expect } from 'vitest';
import {
  ROLE_ADMIN,
  ROLE_TEACHER,
  ROLE_STUDENT,
  getEffectiveRole,
  getRoleDashboardPath,
} from '../src/lib/roles.js';
import { isPathAllowedForRole } from '../src/lib/routes.js';

describe('Role resolution & route matrix (server-trusted app_metadata)', () => {
  it('returns null when app_metadata is absent (never trusts user_metadata)', () => {
    expect(getEffectiveRole(null)).toBeNull();
    expect(getEffectiveRole({})).toBeNull();
    expect(getEffectiveRole({ user_metadata: { role: 'admin' } })).toBeNull();
  });

  it('resolves admin, teacher, and student/parent from app_metadata and rejects superadmin', () => {
    expect(getEffectiveRole({ app_metadata: { role: 'superadmin' } })).toBeNull();
    expect(getEffectiveRole({ app_metadata: { role: 'admin' } })).toBe(ROLE_ADMIN);
    expect(getEffectiveRole({ app_metadata: { role: 'teacher' } })).toBe(ROLE_TEACHER);
    expect(getEffectiveRole({ app_metadata: { role: 'student' } })).toBe(ROLE_STUDENT);
    expect(getEffectiveRole({ app_metadata: { role: 'parent' } })).toBe(ROLE_STUDENT);
  });

  it('maps each role to its canonical dashboard route', () => {
    expect(getRoleDashboardPath(ROLE_ADMIN)).toBe('/admin/overview');
    expect(getRoleDashboardPath(ROLE_TEACHER)).toBe('/teacher/overview');
    expect(getRoleDashboardPath(ROLE_STUDENT)).toBe('/parent/home');
    expect(getRoleDashboardPath('superadmin')).toBe('/login');
    expect(getRoleDashboardPath(null)).toBe('/login');
  });

  it('restricts /admin/audit-logs strictly to admin role', () => {
    expect(isPathAllowedForRole('/admin/audit-logs', ROLE_ADMIN)).toBe('/admin/audit-logs');
    expect(isPathAllowedForRole('/admin/audit-logs', ROLE_TEACHER)).toBeNull();
    expect(isPathAllowedForRole('/admin/audit-logs', ROLE_STUDENT)).toBeNull();
    expect(isPathAllowedForRole('/admin/audit-logs', null)).toBeNull();
  });
});
