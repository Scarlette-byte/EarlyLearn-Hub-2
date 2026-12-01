import { useState, useEffect, useMemo, useCallback } from 'react';
import { supabase } from '../../lib/supabaseClient';
import { issuePasswordReset } from '../../lib/teacherAuthService.js';
import { cardBox, table, th, td, pillClass } from '../../lib/ui.js';
import { EmptyState, Tabs } from '../ui/index.js';
import Loader from '../ui/Loader.jsx';
import Icon from '../Icons.jsx';

const PAGE_SIZE = 12;

function statusBadgeClass(status) {
  switch (String(status || '').toLowerCase()) {
    case 'approved':
    case 'active':
      return 'bg-emerald-50 text-emerald-800 border border-emerald-200';
    case 'pending':
      return 'bg-amber-50 text-amber-900 border border-amber-200';
    case 'rejected':
    case 'suspended':
    case 'inactive':
      return 'bg-rose-50 text-rose-800 border border-rose-200';
    default:
      return 'bg-slate-50 text-slate-700 border border-slate-200';
  }
}

export default function AdminManageUsers({ currentUser, onPendingCountChange }) {
  const [segment, setSegment] = useState('teachers'); // teachers | parents | admins
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState({ text: '', type: '' });

  // Data
  const [profiles, setProfiles] = useState([]);
  const [teachers, setTeachers] = useState([]);
  const [cdcs, setCdcs] = useState([]);
  const [classesList, setClassesList] = useState([]);
  const [parentsLinks, setParentsLinks] = useState([]); // student_parents + students + enrollments + classes
  const [adminInvites, setAdminInvites] = useState([]);

  // Filters & Pagination
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [openMenuId, setOpenMenuId] = useState(null);

  // Detail Drawer
  const [drawerUser, setDrawerUser] = useState(null);
  const [proofUrl, setProofUrl] = useState(null);

  // Action Modals
  const [approvalModal, setApprovalModal] = useState(null); // { teacher, action: 'approve'|'reject'|'suspend'|'reactivate', cdcId, reason, loading, error }
  const [assignCdcModal, setAssignCdcModal] = useState(null); // { teacher, cdcId, saving, error }
  const [resetModal, setResetModal] = useState(null); // { user, reason, loading, result, error }
  const [adminActionModal, setAdminActionModal] = useState(null); // { admin, action: 'deactivate'|'reactivate', reason, loading, error }
  const [inviteModal, setInviteModal] = useState(null); // { email, hours, loading, result, error }
  const [deleteTeacherModal, setDeleteTeacherModal] = useState(null); // { user, mode: 'archive'|'permanent', confirmName, deleteClassData, reassignToTeacherId, reason, loading, error }

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [profRes, tchRes, cdcRes, clsRes, spRes, invRes] = await Promise.all([
        supabase.from('profiles').select('*').order('created_at', { ascending: false }),
        supabase.from('teachers').select('*'),
        supabase.from('cdcs').select('id, name, center_type, status, barangay_id, barangays(name)').is('deleted_at', null).order('name'),
        supabase.from('classes').select('id, name, teacher_id, cdc_id, cdcs(id, name, barangays(name))'),
        supabase
          .from('student_parents')
          .select('parent_id, student:students(id, full_name, cdc_id, enrollments(status, class:classes(id, name, teacher_id)))'),
        supabase
          .from('admin_invites')
          .select('id, email, expires_at, used_at, revoked_at, created_at')
          .order('created_at', { ascending: false })
          .limit(20),
      ]);

      const profRows = Array.isArray(profRes.data) ? profRes.data : [];
      const tchRows = Array.isArray(tchRes.data) ? tchRes.data : [];
      setProfiles(profRows);
      setTeachers(tchRows);
      setCdcs(Array.isArray(cdcRes.data) ? cdcRes.data : []);
      setClassesList(Array.isArray(clsRes.data) ? clsRes.data : []);
      setParentsLinks(Array.isArray(spRes.data) ? spRes.data : []);
      setAdminInvites(Array.isArray(invRes.data) ? invRes.data : []);

      const pendingCount = tchRows.filter((t) => t.status === 'pending').length;
      if (typeof onPendingCountChange === 'function') onPendingCountChange(pendingCount);
    } catch (err) {
      setBanner({ text: err.message || 'Failed to load users.', type: 'error' });
    } finally {
      setLoading(false);
    }
  }, [onPendingCountChange]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    setPage(1);
    setStatusFilter('all');
  }, [segment]);

  const teachersById = useMemo(() => {
    const map = {};
    teachers.forEach((t) => {
      map[t.id] = t;
    });
    return map;
  }, [teachers]);

  const cdcsById = useMemo(() => {
    const map = {};
    cdcs.forEach((c) => {
      map[c.id] = c;
    });
    return map;
  }, [cdcs]);

  const profilesById = useMemo(() => {
    const map = {};
    profiles.forEach((p) => {
      map[p.id] = p;
    });
    return map;
  }, [profiles]);

  const classByTeacherId = useMemo(() => {
    const map = {};
    classesList.forEach((cls) => {
      if (cls.teacher_id && !map[cls.teacher_id]) map[cls.teacher_id] = cls;
    });
    return map;
  }, [classesList]);

  const parentLinkByParentId = useMemo(() => {
    const map = {};
    parentsLinks.forEach((row) => {
      if (!row?.parent_id) return;
      const st = row.student;
      const enr = Array.isArray(st?.enrollments) ? st.enrollments[0] : null;
      const teacherId = enr?.class?.teacher_id || null;
      map[row.parent_id] = {
        childName: st?.full_name || '',
        className: enr?.class?.name || '',
        teacherName: teacherId ? profilesById[teacherId]?.full_name || 'Assigned Teacher' : '',
      };
    });
    return map;
  }, [parentsLinks, profilesById]);

  const pendingTeachersCount = useMemo(
    () => teachers.filter((t) => t.status === 'pending').length,
    [teachers]
  );

  const activeAdminsCount = useMemo(
    () => profiles.filter((p) => p.role === 'admin' && p.is_active !== false).length,
    [profiles]
  );

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = profiles.filter((p) => {
      if (segment === 'teachers') return p.role === 'teacher';
      if (segment === 'parents') return p.role === 'student';
      return p.role === 'admin';
    });

    if (segment === 'teachers') {
      list = list.map((p) => {
        const t = teachersById[p.id] || {};
        const cls = classByTeacherId[p.id] || null;
        const resolvedCdcId = t.cdc_id || cls?.cdc_id || '';
        const cdc = resolvedCdcId ? cdcsById[resolvedCdcId] || cls?.cdcs : null;
        const resolvedCdcName = cdc?.name || t.cdc_name || p.cdc_name || '';
        return {
          ...p,
          teacherStatus: t.status || (p.is_active === false ? 'suspended' : 'approved'),
          cdcId: resolvedCdcId,
          cdcName: resolvedCdcName,
          barangayName: cdc?.barangays?.name || p.barangay || '',
          positionTitle: t.position_title || 'Child Development Worker',
          registrationCode: t.registration_code || '-',
          proofPath: t.proof_path || null,
          rejectionReason: t.rejection_reason || '',
          suspensionReason: t.suspension_reason || '',
        };
      });
      // Sort pending applications first
      list.sort((a, b) => {
        if (a.teacherStatus === 'pending' && b.teacherStatus !== 'pending') return -1;
        if (b.teacherStatus === 'pending' && a.teacherStatus !== 'pending') return 1;
        return 0;
      });
    } else if (segment === 'parents') {
      list = list.map((p) => {
        const link = parentLinkByParentId[p.id] || {};
        return {
          ...p,
          childName: link.childName || '',
          teacherName: link.teacherName || '',
          parentStatus: p.is_active === false ? 'inactive' : 'active',
        };
      });
    } else {
      list = list.map((p) => ({
        ...p,
        adminStatus: p.is_active === false ? 'inactive' : 'active',
      }));
    }

    if (statusFilter !== 'all') {
      list = list.filter((row) => {
        const s = row.teacherStatus || row.parentStatus || row.adminStatus;
        return s === statusFilter;
      });
    }

    if (q) {
      list = list.filter((row) =>
        [row.full_name, row.email, row.phone_number, row.cdcName, row.childName, row.teacherName]
          .filter(Boolean)
          .some((val) => String(val).toLowerCase().includes(q))
      );
    }

    return list;
  }, [profiles, segment, teachersById, cdcsById, parentLinkByParentId, statusFilter, search]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
  const pagedRows = filteredRows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  async function openDrawer(row) {
    setDrawerUser(row);
    setProofUrl(null);
    if (row.proofPath) {
      try {
        const { data } = await supabase.storage
          .from('teacher-proofs')
          .createSignedUrl(row.proofPath, 300);
        if (data?.signedUrl) setProofUrl(data.signedUrl);
      } catch {}
    }
  }

  async function submitTeacherApproval(e) {
    e.preventDefault();
    if (!approvalModal) return;
    setApprovalModal((prev) => ({ ...prev, loading: true, error: '' }));
    try {
      const { data, error } = await supabase.functions.invoke('teacher-approval', {
        body: {
          teacherId: approvalModal.teacher.id,
          action: approvalModal.action,
          cdcId: approvalModal.cdcId || undefined,
          reason: approvalModal.reason || undefined,
        },
      });
      if (error || data?.error) {
        throw new Error(data?.error || error?.message || 'Action failed.');
      }
      setBanner({
        text: `Teacher "${approvalModal.teacher.full_name}" updated (${approvalModal.action}).`,
        type: 'ok',
      });
      setApprovalModal(null);
      setDrawerUser(null);
      loadAll();
    } catch (err) {
      setApprovalModal((prev) => ({ ...prev, loading: false, error: err.message }));
    }
  }

  async function submitPasswordReset(e) {
    e.preventDefault();
    if (!resetModal) return;
    setResetModal((prev) => ({ ...prev, loading: true, error: '' }));
    try {
      const res = await issuePasswordReset({
        userId: resetModal.user.id,
        reason: resetModal.reason,
      });
      setResetModal((prev) => ({ ...prev, loading: false, result: res }));
      setBanner({
        text: `One-time reset code issued for "${resetModal.user.full_name}".`,
        type: 'ok',
      });
    } catch (err) {
      setResetModal((prev) => ({ ...prev, loading: false, error: err.message }));
    }
  }

  async function submitAdminAction(e) {
    e.preventDefault();
    if (!adminActionModal) return;
    setAdminActionModal((prev) => ({ ...prev, loading: true, error: '' }));
    try {
      const { data, error } = await supabase.functions.invoke('admin-account-action', {
        body: {
          targetUserId: adminActionModal.admin.id,
          action: adminActionModal.action,
          reason: adminActionModal.reason,
        },
      });
      if (error || data?.error) {
        throw new Error(data?.error || error?.message || 'Admin update failed.');
      }
      setBanner({
        text: `Administrator "${adminActionModal.admin.full_name}" ${adminActionModal.action}d.`,
        type: 'ok',
      });
      setAdminActionModal(null);
      loadAll();
    } catch (err) {
      setAdminActionModal((prev) => ({ ...prev, loading: false, error: err.message }));
    }
  }

  async function submitIssueInvite(e) {
    e.preventDefault();
    setInviteModal((prev) => ({ ...prev, loading: true, error: '' }));
    try {
      const { data, error } = await supabase.functions.invoke('admin-invite', {
        body: {
          action: 'issue',
          email: inviteModal.email.trim() || undefined,
          expiresInHours: Number(inviteModal.hours || 24),
        },
      });
      if (error || data?.error) {
        throw new Error(data?.error || error?.message || 'Failed to issue invite.');
      }
      setInviteModal((prev) => ({ ...prev, loading: false, result: data.invite }));
      loadAll();
    } catch (err) {
      setInviteModal((prev) => ({ ...prev, loading: false, error: err.message }));
    }
  }

  return (
    <div className="space-y-4">
      <div className={cardBox}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
          <div>
            <h3 className="font-fraunces text-lg font-bold text-dash-ink m-0">
              Manage Users
            </h3>
            <p className="text-xs text-dash-ink-soft m-0 mt-0.5">
              Review teacher applications, assist parents and teachers with one-time password resets, and manage MSWD administrators.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {segment === 'admins' && (
              <button
                type="button"
                onClick={() =>
                  setInviteModal({ email: '', hours: 24, loading: false, result: null, error: '' })
                }
                className="px-3.5 py-2 rounded-xl bg-brand-forest text-white font-bold text-xs cursor-pointer border-none inline-flex items-center gap-1.5"
              >
                <Icon name="plus" size={14} />
                <span>Invite Admin</span>
              </button>
            )}
            <button
              type="button"
              onClick={loadAll}
              disabled={loading}
              className="px-3 py-2 rounded-xl bg-[#FAF5EC] hover:bg-[#F2E8D5] text-dash-ink font-semibold text-xs border border-[#E5DAC4] cursor-pointer inline-flex items-center gap-1.5"
            >
              <Icon name="refresh" size={14} className={loading ? 'animate-spin' : ''} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Segment Tabs */}
        <div className="border-b border-ui-border pb-3 mb-4">
          <Tabs
            value={segment}
            onChange={(next) => {
              setSegment(next);
              setOpenMenuId(null);
            }}
            items={[
              { key: 'teachers', label: 'Teachers', badge: pendingTeachersCount },
              { key: 'parents', label: 'Parents' },
              { key: 'admins', label: 'Admins' },
            ]}
          />
        </div>

        {banner.text && (
          <div
            role="status"
            className={`mb-4 p-3 rounded-xl text-xs font-bold flex items-center justify-between ${
              banner.type === 'error'
                ? 'bg-rose-50 text-rose-800 border border-rose-200'
                : 'bg-emerald-50 text-emerald-900 border border-emerald-200'
            }`}
          >
            <span>{banner.text}</span>
            <button
              type="button"
              onClick={() => setBanner({ text: '', type: '' })}
              className="bg-transparent border-none cursor-pointer text-current font-bold"
            >
              ×
            </button>
          </div>
        )}

        {/* Search & Filter */}
        <div className="flex flex-col sm:flex-row gap-2.5 mb-4">
          <input
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder={`Search ${segment}...`}
            className="flex-1 px-3 py-2 rounded-xl border border-ui-border text-xs outline-none focus:border-brand-forest"
          />
          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-ui-border text-xs bg-white outline-none"
          >
            <option value="all">All statuses</option>
            {segment === 'teachers' ? (
              <>
                <option value="pending">Pending Approval</option>
                <option value="approved">Approved</option>
                <option value="rejected">Declined</option>
                <option value="suspended">Suspended</option>
              </>
            ) : (
              <>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </>
            )}
          </select>
        </div>

        {/* Table */}
        {loading ? (
          <div className="py-10 flex justify-center">
            <Loader size="md" label="Loading users..." />
          </div>
        ) : pagedRows.length === 0 ? (
          <EmptyState
            title={`No ${segment} found`}
            description="Try clearing your search or status filter."
          />
        ) : (
          <>
            {/* Mobile Card Layout (< 768px) */}
            <div className="md:hidden space-y-3">
              {pagedRows.map((row) => {
                const status = row.teacherStatus || row.parentStatus || row.adminStatus;
                const isSelf = row.id === currentUser?.id;
                const isLastActiveAdmin =
                  segment === 'admins' && row.is_active !== false && activeAdminsCount <= 1;
                const menuOpen = openMenuId === row.id;

                return (
                  <div
                    key={row.id}
                    className="p-3.5 rounded-2xl border border-ui-border bg-ui-surface space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-bold text-ui-ink text-sm truncate">
                          {row.full_name}
                          {isSelf && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-status-warn-bg text-status-warn border border-status-warn-border ml-1">
                              You
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-ui-ink-muted font-mono truncate">
                          {row.email || row.phone_number || 'No login identifier'}
                        </div>
                      </div>
                      <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold capitalize shrink-0 ${statusBadgeClass(status)}`}>
                        {status}
                      </span>
                    </div>

                    {segment === 'teachers' && (
                      <div className="text-xs text-ui-ink-secondary space-y-0.5">
                        <div>
                          <span className="font-semibold">Center:</span>{' '}
                          {row.cdcName ? (
                            <span className="text-ui-ink">{row.cdcName}</span>
                          ) : (
                            <span className="text-status-warn font-semibold">No center assigned</span>
                          )}
                        </div>
                        <div>
                          <span className="font-semibold">Position:</span> {row.positionTitle}
                        </div>
                      </div>
                    )}

                    {segment === 'parents' && (
                      <div className="text-xs text-ui-ink-secondary space-y-0.5">
                        <div>
                          <span className="font-semibold">Child:</span>{' '}
                          {row.childName || <span className="text-ui-ink-muted italic">No child linked</span>}
                        </div>
                        <div>
                          <span className="font-semibold">Teacher:</span>{' '}
                          {row.teacherName || <span className="text-ui-ink-muted italic">No teacher assigned</span>}
                        </div>
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-ui-border relative">
                      <button
                        type="button"
                        onClick={() => openDrawer(row)}
                        className="px-3 py-1.5 rounded-lg bg-ui-surface-subtle hover:bg-ui-panel/40 text-ui-ink font-semibold text-xs border border-ui-border cursor-pointer"
                      >
                        Details
                      </button>

                      {!isSelf && (
                        <div className="relative">
                          <button
                            type="button"
                            aria-haspopup="menu"
                            aria-expanded={menuOpen}
                            aria-label={`Actions for ${row.full_name}`}
                            onClick={() => setOpenMenuId(menuOpen ? null : row.id)}
                            className="px-3 py-1.5 rounded-lg bg-ui-surface hover:bg-ui-surface-subtle text-ui-ink font-bold text-xs border border-ui-border cursor-pointer"
                          >
                            ···
                          </button>
                          {menuOpen && (
                            <div
                              role="menu"
                              className="absolute right-0 mt-1 w-48 rounded-xl bg-ui-surface border border-ui-border shadow-xl z-40 py-1 text-left"
                            >
                              {segment === 'teachers' && row.teacherStatus === 'pending' && (
                                <>
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setOpenMenuId(null);
                                      setApprovalModal({
                                        teacher: row,
                                        action: 'approve',
                                        cdcId: row.cdcId || cdcs[0]?.id || '',
                                        reason: '',
                                        loading: false,
                                        error: '',
                                      });
                                    }}
                                    className="w-full text-left px-3 py-2 text-xs font-semibold text-status-ok hover:bg-ui-surface-subtle bg-transparent border-none cursor-pointer"
                                  >
                                    Approve
                                  </button>
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setOpenMenuId(null);
                                      setApprovalModal({
                                        teacher: row,
                                        action: 'reject',
                                        cdcId: row.cdcId,
                                        reason: '',
                                        loading: false,
                                        error: '',
                                      });
                                    }}
                                    className="w-full text-left px-3 py-2 text-xs font-semibold text-status-warn hover:bg-ui-surface-subtle bg-transparent border-none cursor-pointer"
                                  >
                                    Reject
                                  </button>
                                </>
                              )}
                              {segment === 'teachers' && (
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setOpenMenuId(null);
                                    setAssignCdcModal({
                                      teacher: row,
                                      cdcId: row.cdcId || cdcs[0]?.id || '',
                                      saving: false,
                                      error: '',
                                    });
                                  }}
                                  className="w-full text-left px-3 py-2 text-xs font-semibold text-ui-ink hover:bg-ui-surface-subtle bg-transparent border-none cursor-pointer"
                                >
                                  {row.cdcName ? 'Change Center' : 'Assign Center'}
                                </button>
                              )}
                              {segment === 'teachers' && row.teacherStatus === 'approved' && (
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setOpenMenuId(null);
                                    setApprovalModal({
                                      teacher: row,
                                      action: 'suspend',
                                      cdcId: row.cdcId,
                                      reason: '',
                                      loading: false,
                                      error: '',
                                    });
                                  }}
                                  className="w-full text-left px-3 py-2 text-xs font-semibold text-status-warn hover:bg-ui-surface-subtle bg-transparent border-none cursor-pointer"
                                >
                                  Suspend
                                </button>
                              )}
                              {segment === 'teachers' &&
                                (row.teacherStatus === 'suspended' || row.teacherStatus === 'rejected') && (
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setOpenMenuId(null);
                                      setApprovalModal({
                                        teacher: row,
                                        action: 'reactivate',
                                        cdcId: row.cdcId || cdcs[0]?.id || '',
                                        reason: '',
                                        loading: false,
                                        error: '',
                                      });
                                    }}
                                    className="w-full text-left px-3 py-2 text-xs font-semibold text-status-ok hover:bg-ui-surface-subtle bg-transparent border-none cursor-pointer"
                                  >
                                    Reactivate
                                  </button>
                                )}
                              {(segment === 'teachers' || segment === 'parents') && (
                                <>
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setOpenMenuId(null);
                                      setResetModal({
                                        user: row,
                                        reason: '',
                                        loading: false,
                                        result: null,
                                        error: '',
                                      });
                                    }}
                                    className="w-full text-left px-3 py-2 text-xs font-semibold text-ui-ink hover:bg-ui-surface-subtle bg-transparent border-none cursor-pointer"
                                  >
                                    Reset Password
                                  </button>
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setOpenMenuId(null);
                                      setDeleteTeacherModal({
                                        user: row,
                                        mode: 'archive',
                                        confirmName: '',
                                        deleteClassData: false,
                                        reassignToTeacherId: '',
                                        reason: '',
                                        loading: false,
                                        error: '',
                                      });
                                    }}
                                    className="w-full text-left px-3 py-2 text-xs font-bold text-status-error hover:bg-status-error-bg bg-transparent border-none cursor-pointer"
                                  >
                                    Delete
                                  </button>
                                </>
                              )}
                              {segment === 'admins' && (
                                <button
                                  type="button"
                                  role="menuitem"
                                  disabled={isLastActiveAdmin}
                                  onClick={() => {
                                    setOpenMenuId(null);
                                    setAdminActionModal({
                                      admin: row,
                                      action: row.is_active === false ? 'reactivate' : 'deactivate',
                                      reason: '',
                                      loading: false,
                                      error: '',
                                    });
                                  }}
                                  className="w-full text-left px-3 py-2 text-xs font-semibold text-status-warn hover:bg-ui-surface-subtle bg-transparent border-none cursor-pointer disabled:opacity-40"
                                >
                                  {row.is_active === false ? 'Reactivate' : 'Deactivate'}
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table Layout (>= 768px) */}
            <div className="hidden md:block overflow-x-auto">
              <table className={table}>
                <thead>
                  <tr>
                    <th className={th}>Name &amp; Login</th>
                    {segment === 'teachers' && <th className={th}>Center &amp; Position</th>}
                    {segment === 'parents' && <th className={th}>Child &amp; Teacher</th>}
                    <th className={th}>Status</th>
                    <th className={`${th} text-right`}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedRows.map((row) => {
                    const status = row.teacherStatus || row.parentStatus || row.adminStatus;
                    const isSelf = row.id === currentUser?.id;
                    const isLastActiveAdmin =
                      segment === 'admins' && row.is_active !== false && activeAdminsCount <= 1;
                    const menuOpen = openMenuId === row.id;

                    return (
                      <tr key={row.id}>
                        <td className={td}>
                          <div className="font-bold text-ui-ink text-xs sm:text-sm">
                            {row.full_name}{' '}
                            {isSelf && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-status-warn-bg text-status-warn border border-status-warn-border ml-1">
                                You
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-ui-ink-muted font-mono">
                            {row.email || row.phone_number || 'No login identifier'}
                          </div>
                        </td>

                        {segment === 'teachers' && (
                          <td className={td}>
                            {row.cdcName ? (
                              <div className="text-xs font-semibold text-ui-ink">{row.cdcName}</div>
                            ) : (
                              <button
                                type="button"
                                onClick={() =>
                                  setAssignCdcModal({
                                    teacher: row,
                                    cdcId: cdcs[0]?.id || '',
                                    saving: false,
                                    error: '',
                                  })
                                }
                                className="text-xs font-semibold text-status-warn underline bg-transparent border-none p-0 cursor-pointer"
                              >
                                No center assigned (Assign)
                              </button>
                            )}
                            <div className="text-[11px] text-ui-ink-muted">{row.positionTitle}</div>
                          </td>
                        )}

                        {segment === 'parents' && (
                          <td className={td}>
                            <div className="text-xs font-semibold text-ui-ink">
                              {row.childName || <span className="text-ui-ink-muted italic">No child linked</span>}
                            </div>
                            <div className="text-[11px] text-ui-ink-muted">
                              Teacher: {row.teacherName || 'No teacher assigned'}
                            </div>
                          </td>
                        )}

                        <td className={td}>
                          <span className={`inline-block px-2.5 py-0.5 rounded-full text-[11px] font-bold capitalize ${statusBadgeClass(status)}`}>
                            {status}
                          </span>
                        </td>

                        <td className={`${td} text-right whitespace-nowrap`}>
                          <div className="inline-flex items-center justify-end gap-1.5 relative">
                            <button
                              type="button"
                              onClick={() => openDrawer(row)}
                              className="px-2.5 py-1 rounded-lg bg-ui-surface-subtle hover:bg-ui-panel/40 text-ui-ink font-semibold text-xs border border-ui-border cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-ui-focus"
                            >
                              Details
                            </button>

                            {!isSelf && (
                              <div className="relative">
                                <button
                                  type="button"
                                  aria-haspopup="menu"
                                  aria-expanded={menuOpen}
                                  aria-label={`Actions for ${row.full_name}`}
                                  onClick={() => setOpenMenuId(menuOpen ? null : row.id)}
                                  className="px-2.5 py-1 rounded-lg bg-ui-surface hover:bg-ui-surface-subtle text-ui-ink font-bold text-xs border border-ui-border cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-ui-focus"
                                >
                                  ···
                                </button>
                                {menuOpen && (
                                  <div
                                    role="menu"
                                    className="absolute right-0 mt-1 w-48 rounded-xl bg-ui-surface border border-ui-border shadow-xl z-40 py-1 text-left"
                                  >
                                    {segment === 'teachers' && row.teacherStatus === 'pending' && (
                                      <>
                                        <button
                                          type="button"
                                          role="menuitem"
                                          onClick={() => {
                                            setOpenMenuId(null);
                                            setApprovalModal({
                                              teacher: row,
                                              action: 'approve',
                                              cdcId: row.cdcId || cdcs[0]?.id || '',
                                              reason: '',
                                              loading: false,
                                              error: '',
                                            });
                                          }}
                                          className="w-full text-left px-3 py-2 text-xs font-semibold text-status-ok hover:bg-ui-surface-subtle bg-transparent border-none cursor-pointer"
                                        >
                                          Approve
                                        </button>
                                        <button
                                          type="button"
                                          role="menuitem"
                                          onClick={() => {
                                            setOpenMenuId(null);
                                            setApprovalModal({
                                              teacher: row,
                                              action: 'reject',
                                              cdcId: row.cdcId,
                                              reason: '',
                                              loading: false,
                                              error: '',
                                            });
                                          }}
                                          className="w-full text-left px-3 py-2 text-xs font-semibold text-status-warn hover:bg-ui-surface-subtle bg-transparent border-none cursor-pointer"
                                        >
                                          Reject
                                        </button>
                                      </>
                                    )}
                                    {segment === 'teachers' && (
                                      <button
                                        type="button"
                                        role="menuitem"
                                        onClick={() => {
                                          setOpenMenuId(null);
                                          setAssignCdcModal({
                                            teacher: row,
                                            cdcId: row.cdcId || cdcs[0]?.id || '',
                                            saving: false,
                                            error: '',
                                          });
                                        }}
                                        className="w-full text-left px-3 py-2 text-xs font-semibold text-ui-ink hover:bg-ui-surface-subtle bg-transparent border-none cursor-pointer"
                                      >
                                        {row.cdcName ? 'Change Center' : 'Assign Center'}
                                      </button>
                                    )}
                                    {segment === 'teachers' && row.teacherStatus === 'approved' && (
                                      <button
                                        type="button"
                                        role="menuitem"
                                        onClick={() => {
                                          setOpenMenuId(null);
                                          setApprovalModal({
                                            teacher: row,
                                            action: 'suspend',
                                            cdcId: row.cdcId,
                                            reason: '',
                                            loading: false,
                                            error: '',
                                          });
                                        }}
                                        className="w-full text-left px-3 py-2 text-xs font-semibold text-status-warn hover:bg-ui-surface-subtle bg-transparent border-none cursor-pointer"
                                      >
                                        Suspend
                                      </button>
                                    )}
                                    {segment === 'teachers' &&
                                      (row.teacherStatus === 'suspended' || row.teacherStatus === 'rejected') && (
                                        <button
                                          type="button"
                                          role="menuitem"
                                          onClick={() => {
                                            setOpenMenuId(null);
                                            setApprovalModal({
                                              teacher: row,
                                              action: 'reactivate',
                                              cdcId: row.cdcId || cdcs[0]?.id || '',
                                              reason: '',
                                              loading: false,
                                              error: '',
                                            });
                                          }}
                                          className="w-full text-left px-3 py-2 text-xs font-semibold text-status-ok hover:bg-ui-surface-subtle bg-transparent border-none cursor-pointer"
                                        >
                                          Reactivate
                                        </button>
                                      )}
                                    {(segment === 'teachers' || segment === 'parents') && (
                                      <>
                                        <button
                                          type="button"
                                          role="menuitem"
                                          onClick={() => {
                                            setOpenMenuId(null);
                                            setResetModal({
                                              user: row,
                                              reason: '',
                                              loading: false,
                                              result: null,
                                              error: '',
                                            });
                                          }}
                                          className="w-full text-left px-3 py-2 text-xs font-semibold text-ui-ink hover:bg-ui-surface-subtle bg-transparent border-none cursor-pointer"
                                        >
                                          Reset Password
                                        </button>
                                        <button
                                          type="button"
                                          role="menuitem"
                                          onClick={() => {
                                            setOpenMenuId(null);
                                            setDeleteTeacherModal({
                                              user: row,
                                              mode: 'archive',
                                              confirmName: '',
                                              deleteClassData: false,
                                              reassignToTeacherId: '',
                                              reason: '',
                                              loading: false,
                                              error: '',
                                            });
                                          }}
                                          className="w-full text-left px-3 py-2 text-xs font-bold text-status-error hover:bg-status-error-bg bg-transparent border-none cursor-pointer"
                                        >
                                          Delete
                                        </button>
                                      </>
                                    )}
                                    {segment === 'admins' && (
                                      <button
                                        type="button"
                                        role="menuitem"
                                        disabled={isLastActiveAdmin}
                                        onClick={() => {
                                          setOpenMenuId(null);
                                          setAdminActionModal({
                                            admin: row,
                                            action: row.is_active === false ? 'reactivate' : 'deactivate',
                                            reason: '',
                                            loading: false,
                                            error: '',
                                          });
                                        }}
                                        className="w-full text-left px-3 py-2 text-xs font-semibold text-status-warn hover:bg-ui-surface-subtle bg-transparent border-none cursor-pointer disabled:opacity-40"
                                      >
                                        {row.is_active === false ? 'Reactivate' : 'Deactivate'}
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between mt-4 text-xs text-dash-ink-soft">
            <span>
              Page {page} of {totalPages} ({filteredRows.length} total)
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
                className="px-3 py-1.5 rounded-lg border border-ui-border bg-white cursor-pointer disabled:opacity-40"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="px-3 py-1.5 rounded-lg border border-ui-border bg-white cursor-pointer disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}

        {/* Active Admin Invites list (Admins segment) */}
        {segment === 'admins' && adminInvites.length > 0 && (
          <div className="mt-6 pt-4 border-t border-ui-border">
            <h4 className="text-xs font-bold text-dash-ink uppercase tracking-wider mb-2">
              Recent Admin Invites
            </h4>
            <div className="space-y-1.5 text-xs">
              {adminInvites.map((inv) => {
                const statusLabel = inv.used_at
                  ? 'Used'
                  : inv.revoked_at
                    ? 'Revoked'
                    : new Date(inv.expires_at).getTime() <= Date.now()
                      ? 'Expired'
                      : 'Active';
                return (
                  <div
                    key={inv.id}
                    className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-ui-surface-subtle border border-ui-border"
                  >
                    <div>
                      <span className="font-semibold">{inv.email || 'Any real email'}</span>{' '}
                      <span className="text-dash-ink-soft">
                        • Expires {new Date(inv.expires_at).toLocaleString()}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className={pillClass(statusLabel === 'Active' ? 'admin' : 'student')}>
                        {statusLabel}
                      </span>
                      {statusLabel === 'Active' && (
                        <button
                          type="button"
                          onClick={async () => {
                            await supabase.functions.invoke('admin-invite', {
                              body: { action: 'revoke', inviteId: inv.id },
                            });
                            loadAll();
                          }}
                          className="text-rose-700 font-bold bg-transparent border-none cursor-pointer underline"
                        >
                          Revoke
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Detail Drawer */}
      {drawerUser && (
        <div className="fixed inset-0 bg-black/30 z-50 flex justify-end">
          <div className="bg-white w-full max-w-md h-full p-6 overflow-y-auto shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-ui-border pb-3">
              <h4 className="font-fraunces text-lg font-bold text-ui-ink m-0">
                User Details
              </h4>
              <button
                type="button"
                onClick={() => setDrawerUser(null)}
                className="bg-transparent border-none cursor-pointer text-lg text-slate-500"
              >
                ×
              </button>
            </div>
            <div className="space-y-2 text-xs">
              <div><strong>Name:</strong> {drawerUser.full_name}</div>
              <div><strong>Role:</strong> {drawerUser.role}</div>
              <div><strong>Email / Login:</strong> {drawerUser.email || '-'}</div>
              <div><strong>Phone:</strong> {drawerUser.phone_number || '-'}</div>
              {drawerUser.cdcName && <div><strong>Day Care Center:</strong> {drawerUser.cdcName}</div>}
              {drawerUser.registrationCode && <div><strong>Parent Reg. Code:</strong> <code>{drawerUser.registrationCode}</code></div>}
              {drawerUser.childName && <div><strong>Linked Child:</strong> {drawerUser.childName}</div>}
              {drawerUser.rejectionReason && (
                <div className="p-2.5 rounded-lg bg-rose-50 text-rose-800">
                  <strong>Rejection Reason:</strong> {drawerUser.rejectionReason}
                </div>
              )}
              {drawerUser.suspensionReason && (
                <div className="p-2.5 rounded-lg bg-rose-50 text-rose-800">
                  <strong>Suspension Reason:</strong> {drawerUser.suspensionReason}
                </div>
              )}
              {proofUrl && (
                <div className="pt-2">
                  <a
                    href={proofUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-brand-forest text-white font-bold no-underline"
                  >
                    View Proof of Appointment
                  </a>
                </div>
              )}
              {(drawerUser.role === 'teacher' || drawerUser.role === 'student') &&
                drawerUser.id !== currentUser?.id && (
                  <div className="pt-4 border-t border-ui-border">
                    <button
                      type="button"
                      onClick={() => {
                        const target = drawerUser;
                        setDrawerUser(null);
                        setDeleteTeacherModal({
                          user: target,
                          mode: 'archive',
                          confirmName: '',
                          deleteClassData: false,
                          reassignToTeacherId: '',
                          reason: '',
                          loading: false,
                          error: '',
                        });
                      }}
                      className="w-full py-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold text-xs border border-rose-200 cursor-pointer"
                    >
                      Archive or Delete Account
                    </button>
                  </div>
                )}
            </div>
          </div>
        </div>
      )}

      {/* Teacher Approval / Reject / Suspend Modal */}
      {approvalModal && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-6 max-w-md w-full shadow-xl space-y-4">
            <h4 className="font-fraunces text-base font-bold m-0 capitalize">
              {approvalModal.action} Teacher: {approvalModal.teacher.full_name}
            </h4>
            <form onSubmit={submitTeacherApproval} className="space-y-3">
              {(approvalModal.action === 'approve' || approvalModal.action === 'reactivate') && (
                <div>
                  <label className="block text-xs font-bold mb-1">Confirm Day Care Center *</label>
                  <select
                    required
                    value={approvalModal.cdcId}
                    onChange={(e) => setApprovalModal((p) => ({ ...p, cdcId: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border border-ui-border text-xs bg-white"
                  >
                    <option value="">Select CDC</option>
                    {cdcs.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.barangays?.name || ''} — {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {(approvalModal.action === 'reject' || approvalModal.action === 'suspend') && (
                <div>
                  <label className="block text-xs font-bold mb-1">Reason (required) *</label>
                  <textarea
                    required
                    minLength={5}
                    rows={3}
                    value={approvalModal.reason}
                    onChange={(e) => setApprovalModal((p) => ({ ...p, reason: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border border-ui-border text-xs"
                  />
                </div>
              )}
              {approvalModal.error && (
                <p className="text-xs text-rose-700 font-semibold m-0">{approvalModal.error}</p>
              )}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setApprovalModal(null)}
                  className="px-4 py-2 rounded-xl bg-slate-100 text-xs font-bold border-none cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={approvalModal.loading}
                  className="px-4 py-2 rounded-xl bg-brand-forest text-white text-xs font-bold border-none cursor-pointer"
                >
                  {approvalModal.loading ? 'Saving...' : 'Confirm'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Assign / Change CDC Modal */}
      {assignCdcModal && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-6 max-w-md w-full shadow-xl space-y-4">
            <h4 className="font-fraunces text-base font-bold m-0">
              Assign Center: {assignCdcModal.teacher.full_name}
            </h4>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setAssignCdcModal((p) => ({ ...p, saving: true, error: '' }));
                try {
                  const chosen = cdcsById[assignCdcModal.cdcId];
                  const { error: updErr } = await supabase
                    .from('teachers')
                    .update({
                      cdc_id: assignCdcModal.cdcId || null,
                      barangay_id: chosen?.barangay_id || null,
                      updated_at: new Date().toISOString(),
                    })
                    .eq('id', assignCdcModal.teacher.id);
                  if (updErr) throw updErr;
                  await supabase.rpc('log_event', {
                    p_event_type: 'teacher_cdc_assigned',
                    p_metadata: {
                      teacher_id: assignCdcModal.teacher.id,
                      cdc_id: assignCdcModal.cdcId,
                    },
                  });
                  setBanner({
                    text: `Assigned "${chosen?.name || 'center'}" to ${assignCdcModal.teacher.full_name}.`,
                    type: 'ok',
                  });
                  setAssignCdcModal(null);
                  loadAll();
                } catch (err) {
                  setAssignCdcModal((p) => ({ ...p, saving: false, error: err.message }));
                }
              }}
              className="space-y-3"
            >
              <div>
                <label className="block text-xs font-bold mb-1">Day Care Center *</label>
                <select
                  required
                  value={assignCdcModal.cdcId}
                  onChange={(e) => setAssignCdcModal((p) => ({ ...p, cdcId: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-ui-border text-xs bg-white"
                >
                  <option value="">Select Day Care Center</option>
                  {cdcs.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.barangays?.name || ''} — {c.name}
                    </option>
                  ))}
                </select>
              </div>
              {assignCdcModal.error && (
                <p className="text-xs text-status-error font-semibold m-0">{assignCdcModal.error}</p>
              )}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAssignCdcModal(null)}
                  className="px-4 py-2 rounded-xl bg-ui-surface-subtle text-ui-ink text-xs font-bold border border-ui-border cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={assignCdcModal.saving}
                  className="px-4 py-2 rounded-xl bg-brand-forest text-white text-xs font-bold border-none cursor-pointer"
                >
                  {assignCdcModal.saving ? 'Saving...' : 'Save Center'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Password Reset Modal */}
      {resetModal && (() => {
        const userEmail = String(resetModal.user.email || '').trim().toLowerCase();
        const hasRealEmail = Boolean(userEmail && userEmail.includes('@') && !userEmail.endsWith('@earlylearn.ph'));
        return (
          <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl p-6 max-w-md w-full shadow-xl space-y-4">
              <h4 className="font-fraunces text-base font-bold m-0">
                Reset Password: {resetModal.user.full_name}
              </h4>
              {!resetModal.result ? (
                <form onSubmit={submitPasswordReset} className="space-y-3">
                  {hasRealEmail && (
                    <div className="p-3 rounded-xl bg-status-ok-bg border border-status-ok-border text-xs space-y-2">
                      <div className="font-bold text-status-ok">
                        Recommended: Send Password Reset Email
                      </div>
                      <p className="m-0 text-ui-ink-secondary">
                        {resetModal.user.full_name} has a registered email (<strong>{userEmail}</strong>). Send a self-service reset link so only they set their password.
                      </p>
                      <button
                        type="button"
                        disabled={resetModal.loading}
                        onClick={async () => {
                          setResetModal((p) => ({ ...p, loading: true, error: '' }));
                          try {
                            const { error: emailErr } = await supabase.auth.resetPasswordForEmail(userEmail, {
                              redirectTo: `${window.location.origin}/login`,
                            });
                            if (emailErr) throw emailErr;
                            await supabase.rpc('log_event', {
                              p_event_type: 'password_reset_link_sent',
                              p_metadata: { target_user_id: resetModal.user.id, target_role: resetModal.user.role },
                            });
                            setResetModal((p) => ({
                              ...p,
                              loading: false,
                              result: { emailSentTo: userEmail },
                            }));
                          } catch (err) {
                            setResetModal((p) => ({ ...p, loading: false, error: err.message }));
                          }
                        }}
                        className="w-full py-2 rounded-lg bg-brand-forest text-white font-bold text-xs border-none cursor-pointer"
                      >
                        Send Reset Link to Email
                      </button>
                    </div>
                  )}

                  <div className={hasRealEmail ? 'pt-2 border-t border-ui-border space-y-2.5' : 'space-y-2.5'}>
                    <p className="text-xs text-ui-ink-secondary m-0">
                      {hasRealEmail
                        ? 'Or, if the user cannot access email, issue a one-time temporary code (valid 60 minutes, forced change on login, sessions ended):'
                        : 'This account uses a phone/ID login without an email inbox. Issue a one-time temporary code (valid 60 minutes, forced change on login, sessions ended):'}
                    </p>
                    <div>
                      <label className="block text-xs font-bold mb-1">Reset Reason *</label>
                      <input
                        type="text"
                        required
                        minLength={5}
                        value={resetModal.reason}
                        onChange={(e) => setResetModal((p) => ({ ...p, reason: e.target.value }))}
                        placeholder="e.g. Verified via phone — forgot password"
                        className="w-full px-3 py-2 rounded-xl border border-ui-border text-xs"
                      />
                    </div>
                    {resetModal.error && (
                      <p className="text-xs text-status-error font-semibold m-0">{resetModal.error}</p>
                    )}
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setResetModal(null)}
                        className="px-4 py-2 rounded-xl bg-ui-surface-subtle text-ui-ink text-xs font-bold border border-ui-border cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={resetModal.loading}
                        className="px-4 py-2 rounded-xl bg-status-warn text-white text-xs font-bold border-none cursor-pointer"
                      >
                        {resetModal.loading ? 'Issuing...' : 'Issue One-Time Code'}
                      </button>
                    </div>
                  </div>
                </form>
              ) : resetModal.result.emailSentTo ? (
                <div className="space-y-3">
                  <div className="p-3 rounded-xl bg-status-ok-bg border border-status-ok-border text-xs text-status-ok font-semibold">
                    Password reset link sent to <strong>{resetModal.result.emailSentTo}</strong>.
                  </div>
                  <button
                    type="button"
                    onClick={() => setResetModal(null)}
                    className="w-full py-2.5 rounded-xl bg-brand-forest text-white text-xs font-bold border-none cursor-pointer"
                  >
                    Done
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="p-3 rounded-xl bg-status-warn-bg border border-status-warn-border font-mono text-xs space-y-1.5">
                    <div>
                      One-Time Password (shown once):{' '}
                      <strong className="text-status-error select-all">{resetModal.result.temporaryPassword}</strong>
                    </div>
                    <div>
                      Expires: <strong>{new Date(resetModal.result.expiresAt).toLocaleString()}</strong>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(resetModal.result.temporaryPassword || '');
                        alert('One-time code copied to clipboard.');
                      }}
                      className="flex-1 py-2.5 rounded-xl bg-ui-surface-subtle text-ui-ink text-xs font-bold border border-ui-border cursor-pointer"
                    >
                      Copy Code
                    </button>
                    <button
                      type="button"
                      onClick={() => setResetModal(null)}
                      className="flex-1 py-2.5 rounded-xl bg-brand-forest text-white text-xs font-bold border-none cursor-pointer"
                    >
                      Done
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* Admin Deactivate / Reactivate Modal */}
      {adminActionModal && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-6 max-w-md w-full shadow-xl space-y-4">
            <h4 className="font-fraunces text-base font-bold m-0 capitalize">
              {adminActionModal.action} Admin: {adminActionModal.admin.full_name}
            </h4>
            <form onSubmit={submitAdminAction} className="space-y-3">
              <div>
                <label className="block text-xs font-bold mb-1">Reason *</label>
                <input
                  type="text"
                  required
                  minLength={5}
                  value={adminActionModal.reason}
                  onChange={(e) => setAdminActionModal((p) => ({ ...p, reason: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-ui-border text-xs"
                />
              </div>
              {adminActionModal.error && (
                <p className="text-xs text-rose-700 font-semibold m-0">{adminActionModal.error}</p>
              )}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAdminActionModal(null)}
                  className="px-4 py-2 rounded-xl bg-slate-100 text-xs font-bold border-none cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={adminActionModal.loading}
                  className="px-4 py-2 rounded-xl bg-rose-700 text-white text-xs font-bold border-none cursor-pointer"
                >
                  Confirm
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Issue Admin Invite Modal */}
      {inviteModal && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-6 max-w-md w-full shadow-xl space-y-4">
            <h4 className="font-fraunces text-base font-bold m-0">
              Invite MSWD Administrator
            </h4>
            {!inviteModal.result ? (
              <form onSubmit={submitIssueInvite} className="space-y-3">
                <div>
                  <label className="block text-xs font-bold mb-1">Restrict to Email (Optional)</label>
                  <input
                    type="email"
                    value={inviteModal.email}
                    onChange={(e) => setInviteModal((p) => ({ ...p, email: e.target.value }))}
                    placeholder="colleague@manolofortich.gov.ph"
                    className="w-full px-3 py-2 rounded-xl border border-ui-border text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold mb-1">Expires In (Hours)</label>
                  <input
                    type="number"
                    min={1}
                    max={72}
                    value={inviteModal.hours}
                    onChange={(e) => setInviteModal((p) => ({ ...p, hours: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border border-ui-border text-xs"
                  />
                </div>
                {inviteModal.error && (
                  <p className="text-xs text-rose-700 font-semibold m-0">{inviteModal.error}</p>
                )}
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setInviteModal(null)}
                    className="px-4 py-2 rounded-xl bg-slate-100 text-xs font-bold border-none cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={inviteModal.loading}
                    className="px-4 py-2 rounded-xl bg-brand-forest text-white text-xs font-bold border-none cursor-pointer"
                  >
                    {inviteModal.loading ? 'Generating...' : 'Generate Invite'}
                  </button>
                </div>
              </form>
            ) : (
              <div className="space-y-3">
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 font-mono text-xs space-y-1.5">
                  <div>
                    Invite Code: <strong className="select-all">{inviteModal.result.code}</strong>
                  </div>
                  <div className="break-all">
                    Link: <strong className="select-all">{`${window.location.origin}/admin-invite?code=${inviteModal.result.code}`}</strong>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setInviteModal(null)}
                  className="w-full py-2.5 rounded-xl bg-brand-forest text-white text-xs font-bold border-none cursor-pointer"
                >
                  Done
                </button>
              </div>
            )}
          </div>
        </div>
      )}
      {/* Delete / Archive Account Modal (Teachers & Parents) */}
      {deleteTeacherModal && (() => {
        const target = deleteTeacherModal.user;
        const isTeacher = target.role === 'teacher';
        const isPermanent = deleteTeacherModal.mode === 'permanent';
        const nameMatches =
          deleteTeacherModal.confirmName.trim().toLowerCase() ===
          String(target.full_name || '').trim().toLowerCase();
        return (
          <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl p-6 max-w-md w-full shadow-xl space-y-4 max-h-[90vh] overflow-y-auto">
              <h4 className="font-fraunces text-base font-bold m-0 text-rose-800">
                {isPermanent ? 'Permanently Delete' : 'Archive'} {isTeacher ? 'Teacher' : 'Parent'}: {target.full_name}
              </h4>

              {!isPermanent ? (
                <p className="text-xs text-dash-ink-soft m-0 leading-relaxed">
                  <strong>Archive (Recommended):</strong> Disables sign-in and ends active sessions while preserving all learner, enrollment, and submission history. Reversible anytime.
                </p>
              ) : (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900 space-y-1">
                  <div className="font-bold">Permanent Deletion — This Cannot Be Undone:</div>
                  {isTeacher ? (
                    <ul className="list-disc pl-4 m-0 space-y-0.5">
                      <li>Removes the auth account, profile, teacher record, and proof file.</li>
                      <li>Blocked if the teacher still has an active class with learners unless you reassign classes or explicitly delete class data.</li>
                      <li>Affected parents will be notified.</li>
                    </ul>
                  ) : (
                    <ul className="list-disc pl-4 m-0 space-y-0.5">
                      <li>Removes the auth account, profile, parent record, notifications, and consents.</li>
                      <li>Removes sole-guardian linked children, enrollments, submissions, and uploaded Storage files (if another guardian exists, only unlinks this parent).</li>
                    </ul>
                  )}
                </div>
              )}

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setDeleteTeacherModal((p) => ({ ...p, loading: true, error: '' }));
                  try {
                    const { data, error } = await supabase.functions.invoke('delete-teacher', {
                      body: {
                        targetUserId: target.id,
                        mode: deleteTeacherModal.mode,
                        confirmName: isPermanent ? deleteTeacherModal.confirmName : undefined,
                        reason: deleteTeacherModal.reason,
                        reassignToTeacherId: deleteTeacherModal.reassignToTeacherId || undefined,
                        deleteClassData: isPermanent && isTeacher ? deleteTeacherModal.deleteClassData : false,
                      },
                    });
                    if (error || data?.error) {
                      let msg = data?.error || error?.message || 'Failed to remove account.';
                      try {
                        if (error?.context && typeof error.context.json === 'function') {
                          const errJson = await error.context.json();
                          if (errJson?.error) msg = errJson.error;
                        }
                      } catch {}
                      throw new Error(msg);
                    }
                    setBanner({
                      text: `${isTeacher ? 'Teacher' : 'Parent'} "${target.full_name}" ${isPermanent ? 'permanently deleted' : 'archived'}.`,
                      type: 'ok',
                    });
                    setDeleteTeacherModal(null);
                    loadAll();
                  } catch (err) {
                    setDeleteTeacherModal((p) => ({ ...p, loading: false, error: err.message }));
                  }
                }}
                className="space-y-3"
              >
                <div>
                  <label className="block text-xs font-bold mb-1">Action Mode</label>
                  <select
                    value={deleteTeacherModal.mode}
                    onChange={(e) =>
                      setDeleteTeacherModal((p) => ({ ...p, mode: e.target.value, error: '' }))
                    }
                    className="w-full px-3 py-2 rounded-xl border border-ui-border text-xs bg-white"
                  >
                    <option value="archive">Archive (Recommended — reversible, keeps history)</option>
                    <option value="permanent">Delete Permanently (removes account &amp; files)</option>
                  </select>
                </div>

                {isTeacher && (
                  <div>
                    <label className="block text-xs font-bold mb-1">Reassign Classes To (Optional)</label>
                    <select
                      value={deleteTeacherModal.reassignToTeacherId}
                      onChange={(e) =>
                        setDeleteTeacherModal((p) => ({ ...p, reassignToTeacherId: e.target.value }))
                      }
                      className="w-full px-3 py-2 rounded-xl border border-ui-border text-xs bg-white"
                    >
                      <option value="">No reassignment</option>
                      {profiles
                        .filter(
                          (p) =>
                            p.role === 'teacher' &&
                            p.id !== target.id &&
                            teachersById[p.id]?.status === 'approved'
                        )
                        .map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.full_name}
                          </option>
                        ))}
                    </select>
                  </div>
                )}

                {isTeacher && isPermanent && !deleteTeacherModal.reassignToTeacherId && (
                  <label className="flex items-start gap-2 text-xs text-rose-900 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={deleteTeacherModal.deleteClassData}
                      onChange={(e) =>
                        setDeleteTeacherModal((p) => ({ ...p, deleteClassData: e.target.checked }))
                      }
                      className="mt-0.5"
                    />
                    <span>
                      Also permanently delete this teacher&apos;s class data, assignments, and materials (required if active learners exist without reassignment).
                    </span>
                  </label>
                )}

                <div>
                  <label className="block text-xs font-bold mb-1">Reason *</label>
                  <input
                    type="text"
                    required
                    minLength={5}
                    value={deleteTeacherModal.reason}
                    onChange={(e) => setDeleteTeacherModal((p) => ({ ...p, reason: e.target.value }))}
                    placeholder="e.g. Duplicate test account / transferred"
                    className="w-full px-3 py-2 rounded-xl border border-ui-border text-xs"
                  />
                </div>

                {isPermanent && (
                  <div>
                    <label className="block text-xs font-bold mb-1 text-rose-800">
                      Type &ldquo;{target.full_name}&rdquo; to confirm permanent deletion *
                    </label>
                    <input
                      type="text"
                      required
                      value={deleteTeacherModal.confirmName}
                      onChange={(e) =>
                        setDeleteTeacherModal((p) => ({ ...p, confirmName: e.target.value }))
                      }
                      placeholder={target.full_name}
                      className="w-full px-3 py-2 rounded-xl border border-rose-300 text-xs"
                    />
                  </div>
                )}

                {deleteTeacherModal.error && (
                  <p className="text-xs text-rose-700 font-semibold m-0">{deleteTeacherModal.error}</p>
                )}

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setDeleteTeacherModal(null)}
                    className="px-4 py-2 rounded-xl bg-slate-100 text-xs font-bold border-none cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={deleteTeacherModal.loading || (isPermanent && !nameMatches)}
                    className="px-4 py-2 rounded-xl bg-rose-700 text-white text-xs font-bold border-none cursor-pointer disabled:opacity-40"
                  >
                    {deleteTeacherModal.loading
                      ? 'Processing...'
                      : isPermanent
                        ? 'Delete Permanently'
                        : 'Archive Account'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
