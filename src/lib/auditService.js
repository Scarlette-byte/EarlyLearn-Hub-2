/**
 * Non-blocking Audit Logging & Admin Audit Query Helpers
 */
import { supabase } from './supabaseClient.js';
import { formatAuditSummary, getRoleLabel, getTableLabel } from './auditLabels.js';

function getBrowserContext() {
  try {
    return {
      route: typeof window !== 'undefined' ? window.location?.pathname || '/' : '/',
      user_agent: typeof navigator !== 'undefined' ? String(navigator.userAgent || '').slice(0, 200) : '',
    };
  } catch {
    return {};
  }
}

export function maskAuthIdentifierClient(raw = '') {
  const s = String(raw || '').trim();
  if (!s) return '***';
  if (s.includes('@')) {
    const [local, domain] = s.split('@');
    return `${(local || '').slice(0, 2) || '*'}***@${domain || '***'}`;
  }
  const clean = s.replace(/\s+/g, '');
  return clean.length >= 4 ? `${clean.slice(0, 2)}***${clean.slice(-2)}` : `${clean.slice(0, 1) || '*'}***`;
}

/**
 * Fires an authenticated app-level audit event via `public.log_event`.
 * Never throws or blocks user actions on failure.
 */
export async function safeLogEvent(eventType, metadata = {}) {
  try {
    if (!eventType) return;
    await supabase.rpc('log_event', {
      p_event_type: String(eventType),
      p_metadata: metadata && typeof metadata === 'object' ? metadata : {},
      p_context: getBrowserContext(),
    });
  } catch {
    // Non-blocking audit logging
  }
}

/**
 * Fires a rate-limited unauthenticated auth failure / password-reset log via Edge Function.
 * Never receives passwords; masks identifiers before transmission.
 */
export async function safeLogAuthAttempt({ eventType, identifier = '', route = '/login', reason = '' } = {}) {
  try {
    if (!eventType) return;
    await supabase.functions.invoke('log-auth-attempt', {
      body: {
        event_type: eventType,
        identifier_masked: maskAuthIdentifierClient(identifier),
        route,
        reason,
      },
    });
  } catch {
    // Non-blocking auth audit logging
  }
}

export async function fetchAuditLogs({
  limit = 30,
  beforeOccurredAt = null,
  beforeId = null,
  dateFrom = '',
  dateTo = '',
  actorId = '',
  actorRole = '',
  action = '',
  tableName = '',
  recordId = '',
  source = '',
  search = '',
} = {}) {
  const { data, error } = await supabase.rpc('get_audit_logs', {
    p_limit: limit,
    p_before_occurred_at: beforeOccurredAt || null,
    p_before_id: beforeId || null,
    p_date_from: dateFrom ? new Date(`${dateFrom}T00:00:00`).toISOString() : null,
    p_date_to: dateTo ? new Date(`${dateTo}T23:59:59.999`).toISOString() : null,
    p_actor_id: actorId || null,
    p_actor_role: actorRole || null,
    p_action: action || null,
    p_table_name: tableName || null,
    p_record_id: recordId || null,
    p_source: source || null,
    p_search: search || null,
  });
  if (error) throw error;
  return Array.isArray(data) ? data : [];
}

export async function fetchAuditFilterOptions() {
  const { data, error } = await supabase.rpc('get_audit_filter_options');
  if (error) throw error;
  return data && typeof data === 'object'
    ? data
    : { actors: [], actions: [], tables: [] };
}

export async function checkAuditNewEvents(sinceIso) {
  if (!sinceIso) return 0;
  const { data, error } = await supabase.rpc('check_audit_new_events', {
    p_since: sinceIso,
  });
  if (error) return 0;
  return Number(data || 0);
}

export async function exportAuditLogsCsv(rows = [], activeFilters = {}) {
  const columns = [
    { key: 'occurred_at', label: 'Timestamp (ISO)' },
    { key: 'actor', label: 'Actor' },
    { key: 'role', label: 'Role' },
    { key: 'source', label: 'Source' },
    { key: 'action', label: 'Action' },
    { key: 'module', label: 'Table / Module' },
    { key: 'record_id', label: 'Record ID' },
    { key: 'summary', label: 'Summary' },
    { key: 'status', label: 'Status' },
  ];

  const escape = (v) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };

  const formatted = rows.map((r) => ({
    occurred_at: r.occurred_at || '',
    actor: r.actor_name || getRoleLabel(r.actor_role),
    role: getRoleLabel(r.actor_role),
    source: r.source || 'app',
    action: r.action || '',
    module: getTableLabel(r.table_name),
    record_id: r.record_id || '',
    summary: formatAuditSummary(r),
    status: r.status || 'success',
  }));

  const header = columns.map((c) => escape(c.label)).join(',');
  const body = formatted.map((r) => columns.map((c) => escape(r[c.key])).join(',')).join('\n');
  const blob = new Blob([`${header}\n${body}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `audit_logs_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);

  await safeLogEvent('audit_logs_exported_csv', {
    table_name: 'audit.logs',
    row_count: rows.length,
    filters: activeFilters,
  });
}
