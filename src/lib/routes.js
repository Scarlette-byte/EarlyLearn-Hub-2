// Canonical URL-based routing map, legacy redirects, and role route guards
import { ROLE_ADMIN, ROLE_TEACHER, ROLE_STUDENT } from './roles.js';

export const ADMIN_TAB_TO_PATH = {
  overview: '/admin/overview',
  enrollees: '/admin/enrollees',
  centers: '/admin/daycare-centers',
  reports: '/admin/reports',
  programs: '/admin/activity-monitoring',
  curriculum: '/admin/curriculum',
  users: '/admin/users/teachers',
  email_log: '/admin/email-log',
  audit_logs: '/admin/audit-logs',
  categories: '/admin/categories',
};

export const TEACHER_TAB_TO_PATH = {
  overview: '/teacher/overview',
  assigned_topics: '/teacher/assigned-topics',
  curriculum: '/teacher/assigned-topics',
  mylearners: '/teacher/learners',
  child_development: '/teacher/child-development',
  upload: '/teacher/materials',
  announcements: '/teacher/announcements',
  submissions: '/teacher/submissions',
  progress: '/teacher/progress',
  reports: '/teacher/reports',
  profile: '/teacher/profile',
};

export const PARENT_TAB_TO_PATH = {
  home: '/parent/home',
  my_child: '/parent/my-child',
  activities: '/parent/activities',
  progress: '/parent/progress',
  resources: '/parent/resources',
  messages: '/parent/messages',
  settings: '/parent/settings',
};

export function resolveAdminRoute(pathname = '') {
  const clean = pathname.replace(/\/+$/, '');
  if (clean === '/admin' || clean === '') {
    return { tabKey: 'overview', redirectTo: '/admin/overview', valid: true };
  }
  if (clean === '/admin/overview') return { tabKey: 'overview', valid: true };
  if (
    clean === '/admin/enrollees' ||
    clean === '/admin/enrollees/census' ||
    clean === '/admin/enrollees/learners'
  ) {
    const subView = clean.endsWith('/learners')
      ? 'roster'
      : clean.endsWith('/census')
        ? 'population'
        : null;
    return { tabKey: 'enrollees', subView, valid: true };
  }
  if (clean === '/admin/daycare-centers' || clean === '/admin/centers') {
    return {
      tabKey: 'centers',
      redirectTo: clean === '/admin/centers' ? '/admin/daycare-centers' : null,
      valid: true,
    };
  }
  if (clean === '/admin/reports') return { tabKey: 'reports', valid: true };
  if (clean === '/admin/activity-monitoring' || clean === '/admin/programs') {
    return {
      tabKey: 'programs',
      redirectTo: clean === '/admin/programs' ? '/admin/activity-monitoring' : null,
      valid: true,
    };
  }
  if (
    clean === '/admin/curriculum' ||
    clean === '/admin/curriculum/matrix' ||
    clean === '/admin/curriculum/assignments'
  ) {
    const subView = clean.endsWith('/assignments')
      ? 'assignments'
      : clean.endsWith('/matrix')
        ? 'matrix'
        : null;
    return { tabKey: 'curriculum', subView, valid: true };
  }
  if (clean === '/admin/users') {
    return { tabKey: 'users', segment: 'teachers', redirectTo: '/admin/users/teachers', valid: true };
  }
  if (
    clean === '/admin/users/teachers' ||
    clean === '/admin/users/parents' ||
    clean === '/admin/users/admins'
  ) {
    const segment = clean.split('/')[3];
    return { tabKey: 'users', segment, valid: true };
  }
  if (clean === '/admin/email-log') return { tabKey: 'email_log', valid: true };
  if (clean === '/admin/audit-logs') return { tabKey: 'audit_logs', valid: true };
  if (clean === '/admin/categories') return { tabKey: 'categories', valid: true };

  return { tabKey: 'overview', redirectTo: '/admin/overview', valid: false };
}

export function resolveTeacherRoute(pathname = '') {
  const clean = pathname.replace(/\/+$/, '');
  if (clean === '/teacher' || clean === '') {
    return { tabKey: 'overview', redirectTo: '/teacher/overview', valid: true };
  }
  const map = {
    '/teacher/overview': 'overview',
    '/teacher/assigned-topics': 'assigned_topics',
    '/teacher/curriculum': 'assigned_topics',
    '/teacher/learners': 'mylearners',
    '/teacher/mylearners': 'mylearners',
    '/teacher/child-development': 'child_development',
    '/teacher/materials': 'upload',
    '/teacher/upload': 'upload',
    '/teacher/announcements': 'announcements',
    '/teacher/submissions': 'submissions',
    '/teacher/progress': 'progress',
    '/teacher/reports': 'reports',
    '/teacher/profile': 'profile',
  };
  const tabKey = map[clean];
  if (!tabKey) {
    return { tabKey: 'overview', redirectTo: '/teacher/overview', valid: false };
  }
  const canonical = TEACHER_TAB_TO_PATH[tabKey];
  return {
    tabKey,
    redirectTo: canonical !== clean ? canonical : null,
    valid: true,
  };
}

export function resolveParentRoute(pathname = '') {
  const clean = pathname.replace(/\/+$/, '');
  if (clean === '/parent' || clean === '') {
    return { tabKey: 'home', redirectTo: '/parent/home', valid: true };
  }
  const map = {
    '/parent/home': 'home',
    '/parent/my-child': 'my_child',
    '/parent/activities': 'activities',
    '/parent/progress': 'progress',
    '/parent/resources': 'resources',
    '/parent/messages': 'messages',
    '/parent/settings': 'settings',
  };
  const tabKey = map[clean];
  if (!tabKey) {
    return { tabKey: 'home', redirectTo: '/parent/home', valid: false };
  }
  return { tabKey, valid: true };
}

export function translateLegacyRoute(pathname = '', search = '') {
  const clean = pathname.replace(/\/+$/, '');
  const params = new URLSearchParams(search || '');
  const tab = params.get('tab') || '';

  if (clean === '/admin-dashboard') {
    params.delete('tab');
    const target = ADMIN_TAB_TO_PATH[tab] || '/admin/overview';
    const qs = params.toString();
    return `${target}${qs ? `?${qs}` : ''}`;
  }
  if (clean === '/manage-users' || clean === '/manage-teachers') {
    return '/admin/users/teachers';
  }
  if (clean === '/teacher-dashboard') {
    params.delete('tab');
    const target = TEACHER_TAB_TO_PATH[tab] || '/teacher/overview';
    const qs = params.toString();
    return `${target}${qs ? `?${qs}` : ''}`;
  }
  if (clean === '/student-dashboard') {
    params.delete('tab');
    const target = PARENT_TAB_TO_PATH[tab] || '/parent/home';
    const qs = params.toString();
    return `${target}${qs ? `?${qs}` : ''}`;
  }
  return null;
}

export function isPathAllowedForRole(rawTarget, role) {
  if (!rawTarget || typeof rawTarget !== 'string') return false;
  if (!rawTarget.startsWith('/') || rawTarget.startsWith('//')) return false;

  const [pathname, search = ''] = rawTarget.split('?');
  const translated = translateLegacyRoute(pathname, search ? `?${search}` : '');
  const effectiveTarget = translated || rawTarget;
  const [effPath] = effectiveTarget.split('?');

  if (role === ROLE_ADMIN && effPath.startsWith('/admin')) {
    return resolveAdminRoute(effPath).valid ? effectiveTarget : null;
  }
  if (role === ROLE_TEACHER && effPath.startsWith('/teacher')) {
    return resolveTeacherRoute(effPath).valid ? effectiveTarget : null;
  }
  if ((role === ROLE_STUDENT || role === 'parent') && effPath.startsWith('/parent')) {
    return resolveParentRoute(effPath).valid ? effectiveTarget : null;
  }
  return null;
}
