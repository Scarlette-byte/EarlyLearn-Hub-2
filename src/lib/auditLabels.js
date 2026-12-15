/**
 * Central Audit Trail Label & Description Mapping.
 * Keyed strictly from `TABLES` so table renames require changing one place only.
 */
import { TABLES } from './tableNames.js';

export const AUDIT_TABLE_LABELS = {
  [TABLES.APP_SETTINGS]: 'System Settings',
  [TABLES.BARANGAYS]: 'Barangays',
  [TABLES.CHILD_DEVELOPMENT_CENTERS]: 'Child Development Centers',
  cdcs: 'Child Development Centers',
  [TABLES.PROFILES]: 'User Profiles',
  [TABLES.TEACHERS]: 'Teachers',
  [TABLES.PARENTS]: 'Parents / Guardians',
  [TABLES.STUDENTS]: 'Learners',
  learners: 'Learners',
  [TABLES.STUDENT_PARENTS]: 'Parent-Child Links',
  [TABLES.CLASSES]: 'Classes',
  [TABLES.ENROLLMENTS]: 'Enrollments',
  [TABLES.CATEGORIES]: 'Learning Categories',
  [TABLES.CURRICULA]: 'Curriculum Guides',
  [TABLES.CURRICULUM_GUIDE_ASSIGNMENTS]: 'Curriculum Assignments',
  [TABLES.MSWD_TOPIC_ASSIGNMENTS]: 'MSWD Topic Tasks',
  [TABLES.MSWD_TOPIC_ASSIGNMENT_ITEMS]: 'MSWD Topic Task Items',
  [TABLES.TOPICS]: 'Curriculum Topics',
  [TABLES.TOPIC_SKILLS]: 'Topic Skills',
  [TABLES.ASSIGNMENTS]: 'Class Assignments',
  [TABLES.MATERIALS]: 'Learning Materials',
  [TABLES.SUBMISSIONS]: 'Submissions',
  [TABLES.SUBMISSION_FILES]: 'Submission Files',
  [TABLES.SUBMISSION_TEACHER_FEEDBACK]: 'Teacher Feedback',
  [TABLES.TOPIC_SKILL_RATINGS]: 'Skill Ratings',
  [TABLES.STUDENT_BADGES]: 'Learner Badges',
  [TABLES.ECCD_ASSESSMENTS]: 'ECCD Evaluations',
  [TABLES.ECCD_DOMAIN_SCORES]: 'ECCD Domain Scores',
  [TABLES.ANNOUNCEMENTS]: 'Announcements',
  [TABLES.CONSENTS]: 'Parent Consents',
  [TABLES.CDC_MONITORING_REPORTS]: 'CDC Monitoring Reports',
  [TABLES.GENERATED_REPORTS]: 'Generated Reports',
  [TABLES.ADMIN_INVITES]: 'Admin Invites',
  [TABLES.USER_NOTIFICATION_SETTINGS]: 'Email Notification Settings',
  [TABLES.AUTH_USERS]: 'Authentication',
  [TABLES.APP_EVENT]: 'Application Event',
};

export const AUDIT_ACTION_LABELS = {
  INSERT: 'Created record',
  UPDATE: 'Updated record',
  DELETE: 'Deleted record',
  EVENT: 'Application event',
  login_success: 'Signed in',
  google_oauth_login_success: 'Signed in with Google',
  login_failed: 'Failed sign-in attempt',
  login_rate_limited: 'Sign-in rate-limited',
  login_unconfirmed: 'Unconfirmed email sign-in attempt',
  logout: 'Signed out',
  password_reset_requested: 'Requested password reset',
  password_reset: 'Issued temporary password reset',
  password_reset_link_sent: 'Sent password reset email',
  password_changed: 'Changed password',
  teacher_registered: 'Submitted teacher registration',
  teacher_registered_google: 'Registered teacher via Google',
  teacher_signup_attempt: 'Teacher signup attempt',
  teacher_approved: 'Approved teacher account',
  teacher_reactivated: 'Reactivated teacher account',
  teacher_rejected: 'Rejected teacher account',
  teacher_suspended: 'Suspended teacher account',
  teacher_cdc_assigned: 'Assigned teacher to CDC',
  teacher_reg_code_regenerated: 'Regenerated registration code',
  teacher_reg_code_enabled: 'Enabled registration code',
  teacher_reg_code_disabled: 'Disabled registration code',
  reg_code_fallback_updated: 'Updated registration code',
  parent_registered: 'Registered parent account',
  parent_account_created: 'Created parent account',
  parent_link_requested: 'Requested child link',
  child_link_approved: 'Approved child link request',
  child_link_declined: 'Declined child link request',
  child_birthdate_corrected: 'Updated child birthdate',
  learner_profile_updated: 'Updated learner profile',
  learner_withdrawn: 'Withdrew learner from class',
  admin_deactivated: 'Deactivated admin account',
  admin_reactivated: 'Reactivated admin account',
  account_archived: 'Archived account',
  account_deleted: 'Permanently deleted account',
  admin_invite_issued: 'Issued admin invite',
  admin_invite_resent: 'Resent admin invite',
  admin_invite_sent: 'Sent admin invite email',
  admin_invite_accepted: 'Accepted admin invite',
  admin_invite_revoked: 'Revoked admin invite',
  admin_invite_deleted: 'Deleted admin invite',
  admin_invite_expired: 'Admin invite expired',
  admin_invite_failed: 'Admin invite verification failed',
  curriculum_created: 'Created curriculum guide',
  curriculum_updated: 'Updated curriculum guide',
  curriculum_archived: 'Archived curriculum guide',
  curriculum_permanently_deleted: 'Deleted curriculum guide',
  curriculum_guide_assigned: 'Assigned curriculum guide',
  curriculum_guide_unassigned: 'Unassigned curriculum guide',
  topic_assigned_to_class: 'Assigned topic to class',
  topic_created: 'Created curriculum topic',
  topic_updated: 'Updated curriculum topic',
  topic_skill_saved: 'Saved topic skill',
  topic_skill_archived: 'Archived topic skill',
  topic_skill_deleted: 'Deleted topic skill',
  mswd_task_assigned: 'Assigned MSWD topic tasks',
  mswd_task_updated: 'Updated MSWD topic task',
  mswd_task_deleted: 'Deleted MSWD topic task',
  activity_submitted: 'Submitted child activity',
  submission_checked_and_rated: 'Checked submission & rated skills',
  submission_redo_requested: 'Requested submission redo',
  eccd_assessment_saved: 'Saved ECCD evaluation',
  cdc_created: 'Created CDC',
  cdc_updated: 'Updated CDC',
  cdc_deleted: 'Deleted CDC',
  material_uploaded: 'Uploaded learning material',
  material_approved: 'Approved material',
  material_rejected: 'Rejected material',
  material_deleted: 'Deleted material',
  file_uploaded: 'Uploaded file to storage',
  file_deleted: 'Deleted file from storage',
  announcement_created: 'Posted announcement',
  announcement_deleted: 'Deleted announcement',
  category_created: 'Created category',
  category_deleted: 'Deleted category',
  report_export: 'Downloaded report',
  report_exported: 'Downloaded CDC monitoring report',
  report_export_docx: 'Downloaded official template report',
  report_setting_updated: 'Updated report signatory setting',
  audit_logs_exported_csv: 'Exported audit logs (CSV)',
  notification_email_verification_sent: 'Sent verification email',
  notification_verification_sent: 'Sent verification email',
  notification_email_verified: 'Verified notification email',
  notification_email_unsubscribed: 'Unsubscribed from email alerts',
  notification_email_prefs_updated: 'Updated email notification preferences',
  notification_email_cleared: 'Cleared notification email',
  email_notification_sent: 'Sent notification email',
  email_notification_failed: 'Failed notification email',
  email_daily_cap_reached: 'Daily email cap reached',
};

const ROLE_DISPLAY = {
  admin: 'Admin',
  superadmin: 'Admin',
  teacher: 'Teacher',
  student: 'Parent',
  parent: 'Parent',
  system: 'System',
  anon: 'Visitor',
  user: 'User',
};

export function getTableLabel(tableName) {
  const key = String(tableName || '').trim();
  return AUDIT_TABLE_LABELS[key] || key || 'System';
}

export function getRoleLabel(role) {
  const r = String(role || '').toLowerCase().trim();
  return ROLE_DISPLAY[r] || (r ? r.charAt(0).toUpperCase() + r.slice(1) : 'System');
}

export function formatAuditSummary(row = {}) {
  const actorLabel = row.actor_name ? `${getRoleLabel(row.actor_role)} (${row.actor_name})` : getRoleLabel(row.actor_role);
  const action = String(row.action || row.event_type || row.op || '').trim();
  const meta = row.metadata && typeof row.metadata === 'object' ? row.metadata : {};
  const tblLabel = getTableLabel(row.table_name);

  if (action === 'report_export' || action === 'report_exported' || action === 'report_export_docx') {
    const repName = meta.report_title || meta.report_id || meta.report_key || meta.template || 'Report';
    const modeLabel = meta.mode ? ` (${String(meta.mode).toLowerCase() === 'overview' ? 'Overview' : 'Detailed'})` : '';
    return `${actorLabel}: Downloaded '${repName}'${modeLabel}`;
  }
  if (action === 'report_setting_updated') {
    return `${actorLabel}: Updated report signatory to '${meta.new_value || '[updated]'}'`;
  }
  if (action === 'audit_logs_exported_csv') {
    return `${actorLabel}: Exported ${meta.row_count ?? 0} audit log entries (CSV)`;
  }
  if (action === 'login_failed' || action === 'login_rate_limited' || action === 'login_unconfirmed') {
    const label = AUDIT_ACTION_LABELS[action] || action;
    return `${label}${meta.identifier_masked ? ` (${meta.identifier_masked})` : ''}`;
  }

  if (action === 'INSERT' || action === 'UPDATE' || action === 'DELETE') {
    const verb = action === 'INSERT' ? 'created' : action === 'UPDATE' ? 'updated' : 'deleted';
    const singular = row.entity_label ? String(row.entity_label).replace(/_/g, ' ') : tblLabel;
    return `${actorLabel} ${verb} ${singular}`;
  }

  const friendly = AUDIT_ACTION_LABELS[action] || action.replace(/_/g, ' ');
  return `${actorLabel}: ${friendly}`;
}

export function formatChangedFields(changedFields) {
  if (!changedFields || typeof changedFields !== 'object') return [];
  return Object.entries(changedFields).map(([field, delta]) => {
    const isDeltaObj = delta && typeof delta === 'object' && ('old' in delta || 'new' in delta);
    const oldVal = isDeltaObj ? delta.old : null;
    const newVal = isDeltaObj ? delta.new : delta;
    const stringify = (v) => {
      if (v === null || v === undefined) return '—';
      if (typeof v === 'object') return JSON.stringify(v);
      return String(v);
    };
    return {
      field,
      oldValue: stringify(oldVal),
      newValue: stringify(newVal),
      redacted: stringify(oldVal) === '[REDACTED]' || stringify(newVal) === '[REDACTED]',
    };
  });
}
