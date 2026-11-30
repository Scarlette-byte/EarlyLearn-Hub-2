import { supabase, normalizeAuthIdentifier } from './supabaseClient.js';
import {
  realTeachersList,
  cleanTeacherDisplayName,
  fetchSyncedTeachersList,
} from './curriculumData.js';
import { isValidUuid, parseTeacherContactAndCode } from './learnersService.js';

/**
 * Formats a clean display Teacher ID from a teacher object.
 */
export function formatDisplayTeacherId(t) {
  if (!t) return '-';
  if (t.teacher_id) return String(t.teacher_id).toUpperCase();
  if (t.teacher_code) return String(t.teacher_code).toUpperCase();
  if (t.email && t.email.endsWith('@earlylearn.ph')) {
    const prefix = t.email.split('@')[0];
    if (/[a-zA-Z]/.test(prefix)) return prefix.toUpperCase();
  }
  if (t.id && String(t.id).startsWith('tch-')) return String(t.id).toUpperCase();
  if (t.full_name) {
    const parts = cleanTeacherDisplayName(t.full_name)
      .split(/\s+/)
      .filter((p) => !/^(teacher|ma'am|sir|aide|cdt|cdw)$/i.test(p));
    if (parts.length >= 2) {
      return `${parts[0]}.${parts[parts.length - 1]}`.toUpperCase();
    }
  }
  return t.id ? `TCH-${String(t.id).slice(0, 6).toUpperCase()}` : '-';
}

/**
 * Resolves an entered login identifier (Teacher ID, email, mobile phone, or full name)
 * against the teacher roster to return the official teacher record and candidate login email.
 */
export async function resolveTeacherForLogin(identifier) {
  if (!identifier) return null;
  const raw = String(identifier).trim();
  if (!raw) return null;

  const rawLower = raw.toLowerCase();
  const rawDigits = raw.replace(/\D/g, '');
  const rawClean = rawLower.replace(/[^a-z0-9]/g, ' ').replace(/\s+/g, ' ').trim();
  const rawTokens = rawClean.split(' ').filter((w) => w.length >= 2);

  // 1. Narrow RPC lookup (anon-safe, returns only auth email)
  try {
    const { data: rpcRows, error: rpcErr } = await supabase.rpc('lookup_teacher_login_email', {
      p_identifier: raw,
    });
    if (!rpcErr && Array.isArray(rpcRows) && rpcRows[0]?.email) {
      return { email: rpcRows[0].email };
    }
  } catch {}

  // 2. Fallback to baseline/synced roster
  let roster = realTeachersList;
  try {
    const synced = await fetchSyncedTeachersList(supabase);
    if (Array.isArray(synced) && synced.length > 0) {
      roster = synced;
    }
  } catch {}

  const match = roster.find((t) => {
    if (!t) return false;
    const tId = String(t.id || '').toLowerCase();
    const tBaseId = String(t.baseline_id || '').toLowerCase();
    const tTeacherId = String(t.teacher_id || '').toLowerCase();
    const tEmail = String(t.email || '').toLowerCase();
    const tEmailPrefix = tEmail.split('@')[0];
    const tBaseEmail = String(t.baseline_email || '').toLowerCase();
    const tContact = String(t.contact_number || '');
    const tDigits = tContact.replace(/\D/g, '');
    const tName = (cleanTeacherDisplayName(t.full_name) || t.full_name || '').toLowerCase();
    const tDisplayId = formatDisplayTeacherId(t).toLowerCase();

    if (tId && (tId === rawLower || tId.replace('tch-', '') === rawLower)) return true;
    if (tBaseId && (tBaseId === rawLower || tBaseId.replace('tch-', '') === rawLower)) return true;
    if (tTeacherId && (tTeacherId === rawLower || tTeacherId.replace(/[^a-z0-9]/g, '') === rawLower.replace(/[^a-z0-9]/g, ''))) return true;
    if (tDisplayId && (tDisplayId === rawLower || tDisplayId.replace(/[^a-z0-9]/g, '') === rawLower.replace(/[^a-z0-9]/g, ''))) return true;
    if (tEmail && (tEmail === rawLower || tEmailPrefix === rawLower)) return true;
    if (tBaseEmail && (tBaseEmail === rawLower || tBaseEmail.split('@')[0] === rawLower)) return true;
    const baseEntry = realTeachersList.find((r) => r.id === t.id || r.id === t.baseline_id);
    if (baseEntry && baseEntry.email && (baseEntry.email.toLowerCase() === rawLower || baseEntry.email.toLowerCase().split('@')[0] === rawLower)) {
      return true;
    }
    if (rawDigits.length >= 7 && tDigits.length >= 7) {
      if (tDigits.endsWith(rawDigits) || rawDigits.endsWith(tDigits)) return true;
    }
    if (tContact.toLowerCase().includes(rawLower) && rawLower.length >= 6) return true;
    if (rawTokens.length >= 2 && rawTokens.every((token) => tName.includes(token))) return true;
    if (rawClean.length >= 4 && tName.length >= 4) {
      if (tName === rawClean || tName.includes(rawClean) || rawClean.includes(tName)) return true;
    }
    return false;
  });

  return match || null;
}

/**
 * Issues a server-generated, single-use, expiring temporary password reset via `admin-reset-password`.
 * Enforces the server-side scope matrix:
 *   - Admin -> teachers & parents
 *   - Teacher -> own approved parents only
 *   - Nobody -> admins or self
 */
export async function issuePasswordReset({ userId, email, reason }) {
  const cleanReason = String(reason || '').trim();
  if (cleanReason.length < 5) {
    throw new Error('Please provide a reset reason (at least 5 characters).');
  }
  if (!userId && !email) {
    throw new Error('A target user ID or email is required.');
  }

  const { data, error } = await supabase.functions.invoke('admin-reset-password', {
    body: {
      userId: userId && isValidUuid(userId) ? userId : undefined,
      email: email || undefined,
      reason: cleanReason,
    },
  });

  if (error) {
    let detail = error.message || 'Failed to issue password reset.';
    try {
      if (error.context && typeof error.context.json === 'function') {
        const errJson = await error.context.json();
        if (errJson?.error) detail = errJson.error;
      }
    } catch {}
    throw new Error(detail);
  }
  if (data?.error) {
    throw new Error(data.error);
  }

  return {
    userId: data?.userId || userId,
    temporaryPassword: data?.temporaryPassword,
    expiresAt: data?.expiresAt,
  };
}

/**
 * Compatibility wrapper for resetting a teacher's password via `issuePasswordReset`.
 */
export async function adminSetTeacherPassword(teacher, reason = 'Admin-assisted password reset') {
  if (!teacher) throw new Error('Teacher record is required.');
  const rawContact = teacher.contact_number || '';
  const cleanContact = parseTeacherContactAndCode(rawContact).contactNumber || rawContact;
  const rawDigits = cleanContact.replace(/\D/g, '');
  const displayTeacherId = formatDisplayTeacherId(teacher);
  const fallbackEmail =
    (teacher.email && !teacher.email.startsWith('admin@') ? teacher.email.toLowerCase().trim() : null) ||
    (rawDigits.length >= 7 ? `${rawDigits}@earlylearn.ph` : null) ||
    (displayTeacherId && displayTeacherId !== '-'
      ? `${displayTeacherId.toLowerCase().replace(/[^a-z0-9._-]/g, '')}@earlylearn.ph`
      : null);

  const res = await issuePasswordReset({
    userId: isValidUuid(teacher.id) ? teacher.id : undefined,
    email: fallbackEmail || undefined,
    reason,
  });

  return {
    email: fallbackEmail,
    teacherId: displayTeacherId,
    userId: res.userId,
    temporaryPassword: res.temporaryPassword,
    expiresAt: res.expiresAt,
  };
}

/**
 * Resolves a parent/learner identifier (mobile number, email, or child name) to an official authEmail.
 */
export async function resolveParentForLogin(identifier) {
  if (!identifier) return null;
  const raw = String(identifier).trim();
  if (!raw) return null;

  const rawLower = raw.toLowerCase();
  const rawDigits = raw.replace(/\D/g, '');

  try {
    const { data: learners } = await supabase
      .from('learners')
      .select('*')
      .limit(100);

    if (Array.isArray(learners)) {
      const match = learners.find((l) => {
        const lName = String(l.full_name || '').toLowerCase();
        const pName = String(l.parent_name || '').toLowerCase();
        const pContact = String(l.parent_contact || '').replace(/\D/g, '');

        if (lName === rawLower || (rawLower.length >= 4 && lName.includes(rawLower))) return true;
        if (pName === rawLower || (rawLower.length >= 4 && pName.includes(rawLower))) return true;
        if (rawDigits.length >= 7 && pContact.length >= 7) {
          if (pContact.endsWith(rawDigits) || rawDigits.endsWith(pContact)) return true;
        }
        return false;
      });

      if (match) {
        const { authEmail } = normalizeAuthIdentifier(match.parent_contact || match.id);
        return {
          authEmail,
          childName: match.full_name,
          parentName: match.parent_name,
          approval_status: 'approved',
        };
      }
    }
  } catch {}

  return null;
}
