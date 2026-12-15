import { useCallback, useEffect, useState } from 'react';
import {
  Button,
  Modal,
  FormField,
  Badge,
  EmptyState,
  Skeleton,
} from '../ui/index.js';
import Icon from '../Icons.jsx';
import { cardBox, table, th, td } from '../../lib/ui.js';
import {
  fetchAuditLogs,
  fetchAuditFilterOptions,
  checkAuditNewEvents,
  exportAuditLogsCsv,
} from '../../lib/auditService.js';
import {
  formatAuditSummary,
  formatChangedFields,
  getRoleLabel,
  getTableLabel,
  AUDIT_ACTION_LABELS,
} from '../../lib/auditLabels.js';

function statusBadgeVariant(status) {
  if (status === 'failed' || status === 'blocked' || status === 'denied') return 'error';
  return 'success';
}

function formatDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  });
}

export default function AdminAuditLogs() {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [pageSize, setPageSize] = useState(30);

  // Keyset pagination stack: cursors[pageIndex] is `{ occurred_at, id }` or `null` for page 0
  const [cursors, setCursors] = useState([null]);
  const [pageIndex, setPageIndex] = useState(0);
  const [hasMore, setHasMore] = useState(false);

  // Filters
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [actorId, setActorId] = useState('');
  const [actorRole, setActorRole] = useState('');
  const [actionFilter, setActionFilter] = useState('');
  const [tableFilter, setTableFilter] = useState('');
  const [recordIdFilter, setRecordIdFilter] = useState('');
  const [sourceFilter, setSourceFilter] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  const [filterOptions, setFilterOptions] = useState({ actors: [], actions: [], tables: [] });
  const [newEventsCount, setNewEventsCount] = useState(0);
  const [selectedRow, setSelectedRow] = useState(null);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchInput.trim()), 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    let active = true;
    fetchAuditFilterOptions()
      .then((opts) => {
        if (active && opts) setFilterOptions(opts);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const currentCursor = cursors[pageIndex] || null;

  const loadPage = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      // Request pageSize + 1 rows to know cleanly whether a next page exists
      const data = await fetchAuditLogs({
        limit: pageSize + 1,
        beforeOccurredAt: currentCursor?.occurred_at || null,
        beforeId: currentCursor?.id || null,
        dateFrom,
        dateTo,
        actorId,
        actorRole,
        action: actionFilter,
        tableName: tableFilter,
        recordId: recordIdFilter.trim(),
        source: sourceFilter,
        search: debouncedSearch,
      });
      const more = data.length > pageSize;
      const slice = more ? data.slice(0, pageSize) : data;
      setRows(slice);
      setHasMore(more);
      if (pageIndex === 0) setNewEventsCount(0);
    } catch (err) {
      setErrorMsg(err?.message || 'Audit logs service is currently unavailable.');
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [
    pageSize,
    currentCursor,
    pageIndex,
    dateFrom,
    dateTo,
    actorId,
    actorRole,
    actionFilter,
    tableFilter,
    recordIdFilter,
    sourceFilter,
    debouncedSearch,
  ]);

  useEffect(() => {
    loadPage();
  }, [loadPage]);

  // Reset to page 0 whenever any filter or pageSize changes
  const resetPagination = useCallback(() => {
    setCursors([null]);
    setPageIndex(0);
    setNewEventsCount(0);
  }, []);

  const topOccurredAt = pageIndex === 0 && rows.length > 0 ? rows[0].occurred_at : null;

  // Lightweight live check for new events while admin is viewing page 0
  useEffect(() => {
    if (!topOccurredAt || errorMsg) return undefined;
    const interval = setInterval(async () => {
      const cnt = await checkAuditNewEvents(topOccurredAt);
      if (cnt > 0) setNewEventsCount(cnt);
    }, 30000);
    return () => clearInterval(interval);
  }, [topOccurredAt, errorMsg]);

  function handleNextPage() {
    if (!hasMore || rows.length === 0) return;
    const last = rows[rows.length - 1];
    const nextCursor = { occurred_at: last.occurred_at, id: last.id };
    setCursors((prev) => {
      const copy = prev.slice(0, pageIndex + 1);
      copy.push(nextCursor);
      return copy;
    });
    setPageIndex((p) => p + 1);
  }

  function handlePrevPage() {
    if (pageIndex === 0) return;
    setPageIndex((p) => Math.max(0, p - 1));
  }

  function handleClearFilters() {
    setDateFrom('');
    setDateTo('');
    setActorId('');
    setActorRole('');
    setActionFilter('');
    setTableFilter('');
    setRecordIdFilter('');
    setSourceFilter('');
    setSearchInput('');
    setDebouncedSearch('');
    resetPagination();
  }

  async function handleExportCsv() {
    if (rows.length === 0) return;
    setExporting(true);
    try {
      await exportAuditLogsCsv(rows, {
        dateFrom,
        dateTo,
        actorId,
        actorRole,
        action: actionFilter,
        tableName: tableFilter,
        recordId: recordIdFilter,
        source: sourceFilter,
        search: debouncedSearch,
      });
    } finally {
      setExporting(false);
    }
  }

  const diffRows = selectedRow ? formatChangedFields(selectedRow.changed_fields) : [];

  return (
    <div className="space-y-4 min-w-0">
      <div className={cardBox}>
        {/* Header & Actions */}
        <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
          <div className="min-w-0">
            <h3 className="text-lg font-extrabold text-ui-ink m-0 break-words flex items-center gap-2">
              <Icon name="shield" size={18} className="text-accent shrink-0" />
              <span>Audit Logs</span>
            </h3>
            <p className="text-xs text-dash-ink-soft mt-1 m-0 break-words">
              Append-only activity and security history across database changes and application events. Sensitive values are automatically redacted.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {newEventsCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  resetPagination();
                  loadPage();
                }}
                className="px-3 py-1.5 rounded-xl bg-amber-50 text-amber-900 border border-amber-200 text-xs font-bold cursor-pointer hover:bg-amber-100 transition-colors"
              >
                {newEventsCount} new event{newEventsCount === 1 ? '' : 's'} — Load latest
              </button>
            )}
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                resetPagination();
                loadPage();
              }}
              disabled={loading}
            >
              Refresh
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={handleExportCsv}
              disabled={loading || rows.length === 0 || exporting}
            >
              {exporting ? 'Exporting...' : 'Download CSV'}
            </Button>
          </div>
        </div>

        {/* Filter Controls (responsive down to 360px) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-3 border-t border-card-border">
          <FormField label="Search" htmlFor="audit-search">
            <input
              id="audit-search"
              type="text"
              value={searchInput}
              onChange={(e) => {
                setSearchInput(e.target.value);
                resetPagination();
              }}
              placeholder="Actor, action, record ID..."
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-ui-border bg-white text-ui-ink"
            />
          </FormField>

          <FormField label="Actor" htmlFor="audit-actor">
            <select
              id="audit-actor"
              value={actorId}
              onChange={(e) => {
                setActorId(e.target.value);
                resetPagination();
              }}
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-ui-border bg-white text-ui-ink"
            >
              <option value="">All Actors</option>
              {(filterOptions.actors || []).map((a) => (
                <option key={a.actor_id} value={a.actor_id}>
                  {a.actor_name} ({getRoleLabel(a.actor_role)})
                </option>
              ))}
            </select>
          </FormField>

          <FormField label="Role" htmlFor="audit-role">
            <select
              id="audit-role"
              value={actorRole}
              onChange={(e) => {
                setActorRole(e.target.value);
                resetPagination();
              }}
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-ui-border bg-white text-ui-ink"
            >
              <option value="">All Roles</option>
              <option value="admin">Admin</option>
              <option value="teacher">Teacher</option>
              <option value="student">Parent</option>
              <option value="anon">Visitor (Unauthenticated)</option>
              <option value="system">System</option>
            </select>
          </FormField>

          <FormField label="Source" htmlFor="audit-source">
            <select
              id="audit-source"
              value={sourceFilter}
              onChange={(e) => {
                setSourceFilter(e.target.value);
                resetPagination();
              }}
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-ui-border bg-white text-ui-ink"
            >
              <option value="">All Sources</option>
              <option value="database">Database Trigger</option>
              <option value="app">Application Event</option>
            </select>
          </FormField>

          <FormField label="Action Type" htmlFor="audit-action">
            <select
              id="audit-action"
              value={actionFilter}
              onChange={(e) => {
                setActionFilter(e.target.value);
                resetPagination();
              }}
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-ui-border bg-white text-ui-ink"
            >
              <option value="">All Actions</option>
              {(filterOptions.actions || []).map((act) => (
                <option key={act} value={act}>
                  {AUDIT_ACTION_LABELS[act] ? `${AUDIT_ACTION_LABELS[act]} (${act})` : act}
                </option>
              ))}
            </select>
          </FormField>

          <FormField label="Table / Module" htmlFor="audit-table">
            <select
              id="audit-table"
              value={tableFilter}
              onChange={(e) => {
                setTableFilter(e.target.value);
                resetPagination();
              }}
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-ui-border bg-white text-ui-ink"
            >
              <option value="">All Modules</option>
              {(filterOptions.tables || []).map((tbl) => (
                <option key={tbl} value={tbl}>
                  {getTableLabel(tbl)} ({tbl})
                </option>
              ))}
            </select>
          </FormField>

          <FormField label="Date From" htmlFor="audit-from">
            <input
              id="audit-from"
              type="date"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                resetPagination();
              }}
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-ui-border bg-white text-ui-ink"
            />
          </FormField>

          <FormField label="Date To" htmlFor="audit-to">
            <input
              id="audit-to"
              type="date"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                resetPagination();
              }}
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-ui-border bg-white text-ui-ink"
            />
          </FormField>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <label htmlFor="audit-rec-id" className="font-semibold text-dash-ink-soft">
              Record ID:
            </label>
            <input
              id="audit-rec-id"
              type="text"
              value={recordIdFilter}
              onChange={(e) => {
                setRecordIdFilter(e.target.value);
                resetPagination();
              }}
              placeholder="UUID or key..."
              className="px-2.5 py-1 text-xs rounded-lg border border-ui-border bg-white text-ui-ink w-44 max-w-full"
            />
            <button
              type="button"
              onClick={handleClearFilters}
              className="px-2.5 py-1 text-xs font-semibold text-accent hover:underline bg-transparent border-none cursor-pointer"
            >
              Clear filters
            </button>
          </div>

          <div className="flex items-center gap-2">
            <label htmlFor="audit-page-size" className="text-dash-ink-soft font-semibold">
              Rows per page:
            </label>
            <select
              id="audit-page-size"
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value) || 30);
                resetPagination();
              }}
              className="px-2 py-1 text-xs rounded-lg border border-ui-border bg-white text-ui-ink"
            >
              <option value={25}>25</option>
              <option value={30}>30</option>
              <option value={50}>50</option>
              <option value={100}>100</option>
            </select>
          </div>
        </div>
      </div>

      {/* Results Area */}
      <div className={cardBox}>
        {loading ? (
          <div className="space-y-2.5" aria-label="Loading audit logs">
            {[1, 2, 3, 4, 5].map((i) => (
              <Skeleton key={i} className="h-12 w-full rounded-xl" />
            ))}
          </div>
        ) : errorMsg ? (
          <EmptyState
            icon="alert-circle"
            title="Audit Logs Unavailable"
            description={errorMsg}
            action={
              <Button variant="secondary" size="sm" onClick={loadPage}>
                Retry
              </Button>
            }
          />
        ) : rows.length === 0 ? (
          <EmptyState
            icon="shield"
            title="No audit events match your filters"
            description="Try widening the date range, clearing search filters, or waiting for new activity."
            action={
              <Button variant="secondary" size="sm" onClick={handleClearFilters}>
                Reset Filters
              </Button>
            }
          />
        ) : (
          <>
            <div className="w-full overflow-x-auto rounded-xl border border-card-border">
              <table className={table}>
                <thead>
                  <tr>
                    <th className={th}>When</th>
                    <th className={th}>Who</th>
                    <th className={th}>Description</th>
                    <th className={th}>Module</th>
                    <th className={th}>Source</th>
                    <th className={th}>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr
                      key={r.id}
                      onClick={() => setSelectedRow(r)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedRow(r);
                        }
                      }}
                      tabIndex={0}
                      role="button"
                      className="hover:bg-ui-bg/80 cursor-pointer transition-colors focus:outline-none focus:bg-ui-bg"
                    >
                      <td className={`${td} whitespace-nowrap text-xs text-dash-ink-soft`}>
                        {formatDateTime(r.occurred_at)}
                      </td>
                      <td className={`${td} text-xs`}>
                        <div className="font-bold text-ui-ink">
                          {r.actor_name || getRoleLabel(r.actor_role)}
                        </div>
                        <div className="text-[11px] text-dash-ink-soft">{getRoleLabel(r.actor_role)}</div>
                      </td>
                      <td className={`${td} text-xs font-semibold text-ui-ink break-words`}>
                        {formatAuditSummary(r)}
                      </td>
                      <td className={`${td} text-xs text-dash-ink-soft whitespace-nowrap`}>
                        {getTableLabel(r.table_name)}
                      </td>
                      <td className={`${td} text-xs whitespace-nowrap`}>
                        <Badge variant={r.source === 'database' ? 'info' : 'neutral'}>
                          {r.source === 'database' ? 'Database' : 'App'}
                        </Badge>
                      </td>
                      <td className={`${td} text-xs whitespace-nowrap`}>
                        <Badge variant={statusBadgeVariant(r.status)}>
                          {r.status || 'success'}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Keyset Pagination Bar */}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-dash-ink-soft">
              <span>
                Page {pageIndex + 1} • Showing {rows.length} entry{rows.length === 1 ? '' : 'ies'} (newest first)
              </span>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={handlePrevPage}
                  disabled={pageIndex === 0 || loading}
                >
                  Previous
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={handleNextPage}
                  disabled={!hasMore || loading}
                >
                  Next
                </Button>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Event Details Modal */}
      <Modal
        open={Boolean(selectedRow)}
        onClose={() => setSelectedRow(null)}
        title="Audit Event Details"
        subtitle={selectedRow ? formatAuditSummary(selectedRow) : ''}
        maxWidth="max-w-2xl"
        footer={
          <Button variant="secondary" size="sm" onClick={() => setSelectedRow(null)}>
            Close
          </Button>
        }
      >
        {selectedRow && (
          <div className="space-y-4 text-xs text-ui-ink">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl bg-ui-bg border border-card-border">
              <div>
                <div className="text-[11px] font-bold uppercase text-dash-ink-soft">Actor</div>
                <div className="font-semibold mt-0.5">
                  {selectedRow.actor_name || getRoleLabel(selectedRow.actor_role)} ({getRoleLabel(selectedRow.actor_role)})
                </div>
              </div>
              <div>
                <div className="text-[11px] font-bold uppercase text-dash-ink-soft">Occurred At</div>
                <div className="font-semibold mt-0.5">{formatDateTime(selectedRow.occurred_at)}</div>
              </div>
              <div>
                <div className="text-[11px] font-bold uppercase text-dash-ink-soft">Module / Action</div>
                <div className="font-semibold mt-0.5">
                  {getTableLabel(selectedRow.table_name)} • {selectedRow.action}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-bold uppercase text-dash-ink-soft">Source &amp; Status</div>
                <div className="mt-0.5 flex items-center gap-2">
                  <Badge variant={selectedRow.source === 'database' ? 'info' : 'neutral'}>
                    {selectedRow.source === 'database' ? 'Database' : 'Application'}
                  </Badge>
                  <Badge variant={statusBadgeVariant(selectedRow.status)}>
                    {selectedRow.status || 'success'}
                  </Badge>
                </div>
              </div>
            </div>

            <div>
              <h4 className="text-xs font-extrabold uppercase tracking-wide text-dash-ink-soft mb-2 m-0">
                Changed Fields (Non-Sensitive)
              </h4>
              {diffRows.length === 0 ? (
                <div className="p-3 rounded-xl border border-card-border bg-white text-dash-ink-soft">
                  No column-level diff recorded (application-level event).
                </div>
              ) : (
                <div className="w-full overflow-x-auto rounded-xl border border-card-border">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-ui-bg border-b border-card-border">
                        <th className="px-3 py-2 font-bold text-dash-ink-soft">Field</th>
                        <th className="px-3 py-2 font-bold text-dash-ink-soft">Before</th>
                        <th className="px-3 py-2 font-bold text-dash-ink-soft">After</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-card-border">
                      {diffRows.map((d) => (
                        <tr key={d.field}>
                          <td className="px-3 py-2 font-mono font-semibold break-all">{d.field}</td>
                          <td className="px-3 py-2 break-all text-dash-ink-soft">{d.oldValue}</td>
                          <td className="px-3 py-2 break-all font-semibold">
                            {d.redacted ? <Badge variant="neutral">[REDACTED]</Badge> : d.newValue}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <details className="rounded-xl border border-card-border bg-ui-bg/60 p-3">
              <summary className="cursor-pointer font-bold text-xs text-dash-ink-soft select-none">
                Details (Technical Metadata)
              </summary>
              <div className="mt-3 space-y-2 text-[11px] font-mono break-all text-dash-ink-soft">
                <div><strong>Event ID:</strong> {selectedRow.id}</div>
                <div><strong>Table / Entity:</strong> {selectedRow.table_name} ({selectedRow.entity_label || '—'})</div>
                <div><strong>Record ID:</strong> {selectedRow.record_id || '—'}</div>
                <div><strong>Actor UUID:</strong> {selectedRow.actor_id || '—'}</div>
                <div>
                  <strong>Request Context:</strong>{' '}
                  {JSON.stringify(selectedRow.request_context || {})}
                </div>
                <div>
                  <strong>Metadata:</strong>{' '}
                  {JSON.stringify(selectedRow.metadata || {})}
                </div>
              </div>
            </details>
          </div>
        )}
      </Modal>
    </div>
  );
}
