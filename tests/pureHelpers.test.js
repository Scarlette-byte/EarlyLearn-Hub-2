import { describe, it, expect } from 'vitest';
import {
  SKILL_LEVELS,
  formatFriendlyProgressError,
  getSkillLevelMeta,
} from '../src/lib/progressFlowService.js';
import {
  ROLE_ADMIN,
  ROLE_STUDENT,
  ROLE_TEACHER,
  decodeJwtAppMetadata,
  formatRoleLabel,
  getDbRole,
  getEffectiveRole,
  getRoleDashboardPath,
} from '../src/lib/roles.js';
import {
  isPathAllowedForRole,
  resolveAdminRoute,
  resolveParentRoute,
  resolveTeacherRoute,
  translateLegacyRoute,
} from '../src/lib/routes.js';
import { normalizeAuthIdentifier } from '../src/lib/supabaseClient.js';
import {
  detectMediaCategory,
  formatFileSize,
  getEmbeddedVideoUrl,
  isSafeMediaUrl,
  validateActivityFile,
} from '../src/lib/mediaStorage.js';
import { parseTeacherContactAndCode } from '../src/lib/learnersService.js';
import { getChildDisplayName } from '../src/lib/childNameHelper.js';

function makeFakeJwt(payloadObj) {
  const b64 = (obj) =>
    Buffer.from(JSON.stringify(obj), 'utf8')
      .toString('base64')
      .replace(/=/g, '')
      .replace(/\+/g, '-')
      .replace(/\//g, '_');
  return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payloadObj)}.sig`;
}

describe('Progress Flow Pure Helpers & Error Mappers', () => {
  it('defines deterministic 0..3 skill levels matching SQL progression scores', () => {
    expect(SKILL_LEVELS.map((l) => [l.code, l.score, l.label])).toEqual([
      ['not_yet', 0, 'Not yet'],
      ['emerging', 1, 'Emerging'],
      ['developing', 2, 'Developing'],
      ['mastered', 3, 'Mastered'],
    ]);
    expect(getSkillLevelMeta('MASTERED').score).toBe(3);
    expect(getSkillLevelMeta('').code).toBe('unrated');
  });

  it('maps technical errors to plain-language user messages', () => {
    expect(formatFriendlyProgressError(new Error('Failed to fetch'))).toMatch(/offline/i);
    expect(formatFriendlyProgressError(new Error('JWT expired'))).toMatch(/session expired/i);
    expect(formatFriendlyProgressError(new Error('new row violates row-level security policy'))).toMatch(/permission/i);
    expect(formatFriendlyProgressError(new Error('Forbidden: Custom reason'))).toBe('Forbidden: Custom reason');
    expect(formatFriendlyProgressError(new Error('Payload too large'))).toMatch(/25 MB/i);
    expect(formatFriendlyProgressError(new Error('Invalid mime type'))).toMatch(/file type is not supported/i);
    expect(formatFriendlyProgressError(null, 'Fallback msg')).toBe('Fallback msg');
  });
});

describe('Role Resolution, Routing Guards & Legacy Redirects', () => {
  it('decodes JWT app_metadata safely without trusting user_metadata', () => {
    const token = makeFakeJwt({ sub: '123', app_metadata: { role: 'teacher' }, user_metadata: { role: 'admin' } });
    expect(decodeJwtAppMetadata(token)).toEqual({ role: 'teacher' });
    expect(decodeJwtAppMetadata('bad.token')).toBeNull();
    expect(getEffectiveRole({ access_token: token })).toBe(ROLE_TEACHER);
    expect(getDbRole('parent')).toBe(ROLE_STUDENT);
    expect(formatRoleLabel(ROLE_ADMIN)).toBe('MSWD Administrator');
  });

  it('resolves canonical role routes and blocks cross-role or open-redirect paths', () => {
    expect(resolveAdminRoute('/admin')).toMatchObject({ tabKey: 'overview', redirectTo: '/admin/overview', valid: true });
    expect(resolveAdminRoute('/admin/users/admins')).toMatchObject({ tabKey: 'users', segment: 'admins', valid: true });
    expect(resolveTeacherRoute('/teacher/learners')).toMatchObject({ tabKey: 'mylearners', valid: true });
    expect(resolveParentRoute('/parent/progress')).toMatchObject({ tabKey: 'progress', valid: true });

    expect(translateLegacyRoute('/admin-dashboard', '?tab=curriculum')).toBe('/admin/curriculum');
    expect(translateLegacyRoute('/manage-users')).toBe('/admin/users/teachers');
    expect(translateLegacyRoute('/teacher-dashboard', '?tab=submissions')).toBe('/teacher/submissions');
    expect(translateLegacyRoute('/student-dashboard', '?tab=progress')).toBe('/parent/progress');

    expect(isPathAllowedForRole('//evil.com', ROLE_ADMIN)).toBe(false);
    expect(isPathAllowedForRole('https://evil.com', ROLE_ADMIN)).toBe(false);
    expect(isPathAllowedForRole('/admin/overview', ROLE_TEACHER)).toBeNull();
    expect(isPathAllowedForRole('/teacher-dashboard?tab=mylearners', ROLE_TEACHER)).toBe('/teacher/learners');
    expect(isPathAllowedForRole('/parent/progress', ROLE_STUDENT)).toBe('/parent/progress');
    expect(getRoleDashboardPath(ROLE_STUDENT)).toBe('/parent/home');
  });
});

describe('Auth Identifier Normalization & Media Safety Helpers', () => {
  it('normalizes Philippine mobile numbers, Teacher IDs, and emails consistently', () => {
    expect(normalizeAuthIdentifier('0917 123 4567')).toMatchObject({
      authEmail: '09171234567@earlylearn.ph',
      isPhone: true,
      isTeacherId: false,
      display: '09171234567',
    });
    expect(normalizeAuthIdentifier('+639171234567')).toMatchObject({
      authEmail: '09171234567@earlylearn.ph',
      isPhone: true,
      display: '09171234567',
    });
    expect(normalizeAuthIdentifier('9171234567')).toMatchObject({
      authEmail: '09171234567@earlylearn.ph',
      isPhone: true,
      display: '09171234567',
    });
    expect(normalizeAuthIdentifier('TCH-2026-001')).toMatchObject({
      authEmail: 'tch-2026-001@earlylearn.ph',
      isPhone: false,
      isTeacherId: true,
      teacherId: 'TCH-2026-001',
    });
    expect(normalizeAuthIdentifier('Parent@Example.COM')).toMatchObject({
      authEmail: 'parent@example.com',
      isPhone: false,
      isTeacherId: false,
    });
    expect(normalizeAuthIdentifier('  ').authEmail).toBe('');
  });

  it('blocks unsafe URLs while allowing safe media, storage refs, and embeds', () => {
    expect(isSafeMediaUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeMediaUrl('  vbscript:msgbox(1)')).toBe(false);
    expect(isSafeMediaUrl('data:text/html;base64,PHNjcmlwdD4=')).toBe(false);
    expect(isSafeMediaUrl('//evil.example/a.png')).toBe(false);
    expect(isSafeMediaUrl('https://cdn.example.com/photo.png')).toBe(true);
    expect(isSafeMediaUrl('storage://student-submissions/u1/file.jpg')).toBe(true);
    expect(isSafeMediaUrl('/templates/reports/sample.pdf')).toBe(true);

    expect(getEmbeddedVideoUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe(
      'https://www.youtube.com/embed/dQw4w9WgXcQ'
    );
    expect(getEmbeddedVideoUrl('https://vimeo.com/12345678')).toBe(
      'https://player.vimeo.com/video/12345678'
    );
    expect(detectMediaCategory({ fileName: 'lesson.pdf' })).toBe('pdf');
    expect(formatFileSize(1536)).toBe('1.5 KB');

    expect(validateActivityFile({ name: 'big.png', type: 'image/png', size: 11 * 1024 * 1024 }).valid).toBe(false);
    expect(validateActivityFile({ name: 'clip.mp4', type: 'video/mp4', size: 15 * 1024 * 1024 })).toEqual({
      valid: true,
      category: 'video',
    });
  });

  it('extracts clean teacher contacts and builds child names strictly from student fields', () => {
    expect(parseTeacherContactAndCode('09268900411 ||CODE:ELH-DALIRIG-327F')).toEqual({
      contactNumber: '09268900411',
      registrationCode: 'ELH-DALIRIG-327F',
    });
    expect(getChildDisplayName({ first_name: 'Ana', middle_name: 'Reyes', last_name: 'Cruz' })).toBe('Ana Reyes Cruz');
    expect(getChildDisplayName({}, 'Child fallback')).toBe('Child fallback');
  });
});
