import { describe, it, expect } from 'vitest';
import { getEffectiveRole, ROLE_ADMIN } from './roles.js';

describe('Role & RLS Matrix Expectations', () => {
  it('recognizes only single admin role (never superadmin)', () => {
    expect(getEffectiveRole({ app_metadata: { role: 'admin' } })).toBe(ROLE_ADMIN);
    expect(getEffectiveRole({ app_metadata: { role: 'superadmin' } })).toBeNull();
    expect(getEffectiveRole({ app_metadata: { role: 'teacher' } })).toBe('teacher');
    expect(getEffectiveRole({ app_metadata: { role: 'parent' } })).toBe('student');
  });
});
