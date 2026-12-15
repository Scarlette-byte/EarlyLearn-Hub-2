import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../../lib/supabaseClient';
import { dedupeInFlight } from '../../lib/requestGuard.js';
import Icon from '../Icons.jsx';
import {
  isAuthenticSupabaseMaterial,
  getCleanTeacherModulesList,
  deduplicateTeacherModules,
  cleanTeacherDisplayName,
} from '../../lib/curriculumData.js';
import { fetchAdminProgressSummary, getSkillLevelMeta } from '../../lib/progressFlowService.js';

export default function MswdOverview({
  profile,
  learnersCount = 0,
  preKCount = 0,
  bracketCounts = null,
  learnersLoading = false,
  learnersError = '',
  cdcsCount = 0,
  barangaysCount = 0,
  cdcsLoading = false,
  cdcsError = '',
  teachersCount = 0,
  pendingVerificationCount = 0,
  assessmentsCount = 0,
  onRetry,
  onNavigateTab,
}) {

  const getLocalCompliedActivities = () => {
    return getCleanTeacherModulesList();
  };

  const [compliedActivities, setCompliedActivities] = useState(getLocalCompliedActivities);
  const [teacherStats, setTeacherStats] = useState({
    loading: true,
    pending: 0,
    approved: 0,
    suspended: 0,
    latestPending: [],
  });
  const [progressSummary, setProgressSummary] = useState({
    loading: true,
    pending_check_count: 0,
    checked_count: 0,
    redo_requested_count: 0,
    by_teacher: [],
    by_topic: [],
  });

  useEffect(() => {
    let active = true;
    async function loadPendingTeachers() {
      try {
        const { data, error } = await supabase
          .from('teachers')
          .select('id, status, created_at')
          .order('created_at', { ascending: false });
        if (!active || error || !Array.isArray(data)) {
          if (active) setTeacherStats((s) => ({ ...s, loading: false }));
          return;
        }
        const pendingRows = data.filter((t) => t.status === 'pending');
        const pendingIds = pendingRows.slice(0, 3).map((t) => t.id).filter(Boolean);
        const nameMap = new Map();
        if (pendingIds.length > 0) {
          const { data: profs } = await supabase
            .from('profiles')
            .select('id, full_name')
            .in('id', pendingIds);
          if (Array.isArray(profs)) {
            profs.forEach((p) => {
              if (p?.id) nameMap.set(p.id, p.full_name);
            });
          }
        }
        if (!active) return;
        setTeacherStats({
          loading: false,
          pending: pendingRows.length,
          approved: data.filter((t) => t.status === 'approved').length,
          suspended: data.filter((t) => t.status === 'suspended').length,
          latestPending: pendingRows.slice(0, 3).map((t) => ({
            id: t.id,
            name: nameMap.get(t.id) || 'Pending Applicant',
          })),
        });
      } catch {
        if (active) setTeacherStats((s) => ({ ...s, loading: false }));
      }
    }
    loadPendingTeachers();
    fetchAdminProgressSummary()
      .then((res) => {
        if (active && res) setProgressSummary({ loading: false, ...res });
      })
      .catch(() => {
        if (active) setProgressSummary((s) => ({ ...s, loading: false }));
      });
    return () => {
      active = false;
    };
  }, []);

  const loadCompliedActivities = useCallback(async () => {
    const localList = getLocalCompliedActivities();
    try {
      const data = await dedupeInFlight(
        'admin-overview-materials',
        async () => {
          const { data: rows, error } = await supabase
            .from('materials')
            .select('id, title, type, age_range, status, content_text, created_by, created_at')
            .not('title', 'like', '[MSWD_ASSIGNMENT]%')
            .not('title', 'like', '[TEACHER_PROFILE_SYNC]%')
            .not('title', 'like', '[ECCD_ASSESSMENT]%')
            .not('title', 'like', '[TEACHER_ANNOUNCEMENT]%')
            .not('title', 'like', '[MEDIA_CHUNK]%')
            .order('created_at', { ascending: false });
          if (error) throw error;
          return rows || [];
        },
        { ttlMs: 45_000 }
      );

      if (Array.isArray(data)) {
        const mapped = data
          .filter((m) => isAuthenticSupabaseMaterial(m))
          .map((m) => {
          let meta = {};
          let cleanDescription = m.content_text || '';
          if (m.content_text && m.content_text.trim().startsWith('{')) {
            try {
              const parsed = JSON.parse(m.content_text);
              if (parsed && parsed.__metadata) {
                meta = parsed;
                cleanDescription = parsed.description || '';
              }
            } catch {}
          }
          const isApproved = m.status === 'approved' || m.status === 'Approved';
          const isRejected = m.status === 'rejected' || m.status === 'Rejected' || m.status === 'needs_revision';
          return {
            id: m.id,
            title: m.title || 'Curriculum Learning Activity',
            teacher_name: cleanTeacherDisplayName(meta.teacher_name) || 'CDC Teacher',
            teacher_id: m.created_by,
            cdc_name: meta.cdc_name || 'Daycare Center',
            barangay: meta.barangay || 'Manolo Fortich',
            level: meta.level || (m.age_range?.includes('3') ? 'Pre-K1' : 'Pre-K2'),
            quarter: meta.quarter || 1,
            week: meta.week || 'Week 1',
            sub_theme: meta.sub_theme || '',
            theme: meta.theme || 'Early Childhood Learning',
            module_type: meta.module_type || 'Activity Worksheet',
            file_type: meta.file_type || 'PDF',
            file_size: meta.file_size || '2.4 MB',
            file_name: meta.file_name || null,
            upload_date: m.created_at
              ? new Date(m.created_at).toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric' })
              : 'Recent',
            status: isApproved ? 'Approved' : isRejected ? 'Rejected' : 'Pending Review',
            verified_by_mswd: isApproved,
            posted_to_students: Boolean(meta.posted_to_students),
            target_student_name: meta.target_student_name || 'All Class Learners',
            description: cleanDescription,
            content_url: m.content_url || null,
          };
        });

        const deduplicatedSb = deduplicateTeacherModules(mapped);
        const merged = deduplicatedSb.map((sb) => {
          const loc = localList.find(
            (l) =>
              l.id === sb.id ||
              (l.title && sb.title && l.title.trim().toLowerCase() === sb.title.trim().toLowerCase())
          );
          if (loc) {
            const bestUrl =
              sb.content_url && !String(sb.content_url).startsWith('idb://filename/')
                ? sb.content_url
                : loc.content_url || sb.content_url || null;
            return {
              ...sb,
              file_name: sb.file_name || loc.file_name || null,
              file_type: sb.file_type || loc.file_type || 'PDF',
              file_size: sb.file_size || loc.file_size || '2.4 MB',
              posted_to_students: Boolean(loc.posted_to_students ?? sb.posted_to_students),
              target_student_name: loc.target_student_name || sb.target_student_name,
              content_url: bestUrl,
            };
          }
          return sb;
        });
        const localOnly = localList.filter((l) => !merged.some((s) => s.id === l.id));
        setCompliedActivities(deduplicateTeacherModules([...merged, ...localOnly]));
        return;
      }
    } catch {}
    setCompliedActivities(localList);
  }, []);

  useEffect(() => {
    loadCompliedActivities();
    const handleSync = () => loadCompliedActivities();
    window.addEventListener('storage', handleSync);
    window.addEventListener('earlylearn_modules_updated', handleSync);
    return () => {
      window.removeEventListener('storage', handleSync);
      window.removeEventListener('earlylearn_modules_updated', handleSync);
    };
  }, [loadCompliedActivities]);

  return (
    <div className="space-y-6">
      {/* Welcome Banner */}
      <div className="bg-gradient-to-r from-[#FAF5EC] via-[#FFFDF8] to-[#FFF8EE] p-6 sm:p-7 rounded-3xl border border-card-border shadow-xs flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="space-y-1.5 max-w-2xl">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#FFE4D6] text-accent text-xs font-bold">
            <Icon name="landmark" size={14} />
            <span>
              Municipal Social Welfare and Development Office • Manolo Fortich, Bukidnon
            </span>
          </div>
          <h2 className="font-fraunces text-2xl sm:text-3xl font-bold text-dash-ink m-0">
            {(() => {
              const rawName = (profile?.full_name || '').trim();
              const isGenericAdmin =
                !rawName || /admin\s*test/i.test(rawName) || /^admin$/i.test(rawName);
              const finalName = isGenericAdmin ? 'ADMIN' : rawName;
              return `Welcome, ${finalName}`;
            })()}
          </h2>
          <p className="text-xs sm:text-sm text-dash-ink-soft leading-relaxed m-0">
            Managing early childhood care, daycare center operations, and developmental milestones across{' '}
            {barangaysCount > 0 ? `${barangaysCount} barangays` : 'all participating barangays'} of our municipality.
          </p>
        </div>

        <div className="flex flex-wrap gap-2 shrink-0">
          <button
            onClick={() => onNavigateTab('users')}
            className="px-4 py-2.5 rounded-xl bg-[#5A2E9E] hover:bg-[#472280] text-white font-bold text-xs shadow-xs transition-colors cursor-pointer"
          >
            Manage Users
          </button>
          <button
            onClick={() => onNavigateTab('programs')}
            className="px-4 py-2.5 rounded-xl bg-accent hover:bg-[#B5673C] text-white font-bold text-xs shadow-xs transition-colors cursor-pointer"
          >
            Review Teacher Activities ({compliedActivities.length})
          </button>
          <button
            onClick={() => onNavigateTab('curriculum')}
            className="px-4 py-2.5 rounded-xl bg-white border border-[#D5C7B0] hover:bg-[#FAF5EC] text-dash-ink font-bold text-xs shadow-xs transition-colors cursor-pointer"
          >
            Assign MSWD Topics
          </button>
        </div>
      </div>

      {/* 5 Core MSWD Functions Navigation Grid */}
      <div className="space-y-3">
        <h3 className="font-fraunces text-lg font-bold text-dash-ink m-0">
          Specific Core Functions of MSWD in EarlyLearnHub
        </h3>
        <p className="text-xs text-dash-ink-soft m-0">
          Select any core operational module below to manage municipal day care services and compliance:
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 pt-1">
          {/* Function 1 */}
          <div
            onClick={() => onNavigateTab('enrollees')}
            className="bg-white p-5 rounded-2xl border border-card-border shadow-xs hover:border-accent hover:shadow-card transition-all cursor-pointer space-y-2 group"
          >
            <div className="flex items-center justify-between">
              <span className="w-10 h-10 rounded-xl bg-[#FFE4D6] text-accent flex items-center justify-center group-hover:scale-105 transition-transform">
                <Icon name="landmark" size={20} />
              </span>
              <span className="text-[11px] font-bold text-accent bg-[#FFF5EE] px-2 py-0.5 rounded-full">
                Core Function 1
              </span>
            </div>
            <h4 className="font-fraunces text-base font-bold text-dash-ink group-hover:text-accent transition-colors">
              Barangay Enrollee Population
            </h4>
            <p className="text-xs text-dash-ink-soft leading-relaxed">
              {learnersLoading
                ? 'Loading live municipal enrollment figures...'
                : learnersError
                  ? 'Live enrollment breakdown is currently unavailable.'
                  : bracketCounts
                    ? `Live database records across ${cdcsCount ?? 0} CDCs (Pre-K 1: ${bracketCounts.preK1 ?? 0} • Pre-K 2: ${bracketCounts.preK2 ?? 0} • Infants & Toddlers: ${bracketCounts.ited ?? 0} • 5 Yrs+: ${bracketCounts.kinder ?? 0}).`
                    : `Live database enrollment figures across ${cdcsCount ?? 0} Child Development Centers.`}
            </p>
            <div className="pt-2 flex items-center justify-between text-xs font-bold text-accent">
              <span>
                {learnersLoading ? (
                  'Loading live learner count...'
                ) : learnersError ? (
                  <span className="inline-flex items-center gap-2 text-rose-700">
                    <span>Live count unavailable</span>
                    {onRetry && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onRetry();
                        }}
                        className="underline font-bold cursor-pointer bg-transparent border-none text-rose-800 p-0"
                      >
                        Retry
                      </button>
                    )}
                  </span>
                ) : (
                  `${preKCount ?? learnersCount ?? 0} Pre-K (3–4.11 y/o) • ${learnersCount ?? 0} Total Registered`
                )}
              </span>
              <span>Open →</span>
            </div>
          </div>

          {/* Function 2 */}
          <div
            onClick={() => onNavigateTab('centers')}
            className="bg-white p-5 rounded-2xl border border-card-border shadow-xs hover:border-accent hover:shadow-card transition-all cursor-pointer space-y-2 group"
          >
            <div className="flex items-center justify-between">
              <span className="w-10 h-10 rounded-xl bg-[#E0EFFE] text-[#1E5B94] flex items-center justify-center group-hover:scale-105 transition-transform">
                <Icon name="school" size={20} />
              </span>
              <span className="text-[11px] font-bold text-[#1E5B94] bg-[#F0F7FF] px-2 py-0.5 rounded-full">
                Core Function 2
              </span>
            </div>
            <h4 className="font-fraunces text-base font-bold text-dash-ink group-hover:text-[#1E5B94] transition-colors">
              Daycare Center Monitoring
            </h4>
            <p className="text-xs text-dash-ink-soft leading-relaxed">
              View each daycare center’s registered children, daycare workers, capacity limits, and monitoring summaries.
            </p>
            <div className="pt-2 flex items-center justify-between text-xs font-bold text-[#1E5B94]">
              <span>
                {cdcsLoading
                  ? 'Loading centers...'
                  : cdcsError
                    ? 'Centers count unavailable'
                    : `${cdcsCount ?? 0} Centers${barangaysCount > 0 ? ` Across ${barangaysCount} Barangays` : ''}`}
              </span>
              <span>Open →</span>
            </div>
          </div>

          {/* Function 3 */}
          <div
            onClick={() => onNavigateTab('reports')}
            className="bg-white p-5 rounded-2xl border border-card-border shadow-xs hover:border-accent hover:shadow-card transition-all cursor-pointer space-y-2 group"
          >
            <div className="flex items-center justify-between">
              <span className="w-10 h-10 rounded-xl bg-[#FFF3D6] text-[#8C6200] flex items-center justify-center group-hover:scale-105 transition-transform">
                <Icon name="file" size={20} />
              </span>
              <span className="text-[11px] font-bold text-[#8C6200] bg-[#FFFBF0] px-2 py-0.5 rounded-full">
                Core Function 3
              </span>
            </div>
            <h4 className="font-fraunces text-base font-bold text-dash-ink group-hover:text-[#8C6200] transition-colors">
              Reports
            </h4>
            <p className="text-xs text-dash-ink-soft leading-relaxed">
              Generate and download monthly or yearly municipal reports on child enrollment, attendance, developmental progress, and center metrics.
            </p>
            <div className="pt-2 flex items-center justify-between text-xs font-bold text-[#8C6200]">
              <span>Exportable CSV/PDF</span>
              <span>Open →</span>
            </div>
          </div>

          {/* Function 4 */}
          <div
            onClick={() => onNavigateTab('programs')}
            className="bg-white p-5 rounded-2xl border border-card-border shadow-xs hover:border-accent hover:shadow-card transition-all cursor-pointer space-y-2 group"
          >
            <div className="flex items-center justify-between">
              <span className="w-10 h-10 rounded-xl bg-[#E8DEF8] text-[#553C9A] flex items-center justify-center group-hover:scale-105 transition-transform">
                <Icon name="clipboard-check" size={20} />
              </span>
              <span className="text-[11px] font-bold text-[#553C9A] bg-[#F7F4FD] px-2 py-0.5 rounded-full">
                Core Function 4
              </span>
            </div>
            <h4 className="font-fraunces text-base font-bold text-dash-ink group-hover:text-[#553C9A] transition-colors">
              Activity &amp; Module Monitoring
            </h4>
            <p className="text-xs text-dash-ink-soft leading-relaxed">
              Monitor learning modules uploaded by Child Development Teachers, verify weekly curriculum activity submissions, and review CDC compliance.
            </p>
            <div className="pt-2 flex items-center justify-between text-xs font-bold text-[#553C9A]">
              <span>{compliedActivities.length} Teacher Activities</span>
              <span>Open →</span>
            </div>
          </div>

          {/* Curriculum Guides Quick Link */}
          <div
            onClick={() => onNavigateTab('curriculum')}
            className="bg-white p-5 rounded-2xl border border-card-border shadow-xs hover:border-accent hover:shadow-card transition-all cursor-pointer space-y-2 group"
          >
            <div className="flex items-center justify-between">
              <span className="w-10 h-10 rounded-xl bg-[#FFF9CC] text-[#8C6200] flex items-center justify-center group-hover:scale-105 transition-transform">
                <Icon name="seedling" size={20} />
              </span>
              <span className="text-[11px] font-bold text-[#8C6200] bg-[#FFFBF0] px-2 py-0.5 rounded-full">
                Curriculum
              </span>
            </div>
            <h4 className="font-fraunces text-base font-bold text-dash-ink group-hover:text-accent transition-colors">
              Curriculum Guides
            </h4>
            <p className="text-xs text-dash-ink-soft leading-relaxed">
              Official DepEd/ECCD Pre-K1 &amp; Pre-K2 themes and sub-themes that can be assigned directly to teachers across CDCs.
            </p>
            <div className="pt-2 flex items-center justify-between text-xs font-bold text-accent">
              <span>Pre-K1 &amp; Pre-K2 Matrices</span>
              <span>Open →</span>
            </div>
          </div>

          {/* Teacher Roster Quick Link */}
          <div
            onClick={() => onNavigateTab('users')}
            className="bg-white p-5 rounded-2xl border border-card-border shadow-xs hover:border-accent hover:shadow-card transition-all cursor-pointer space-y-2.5 group"
          >
            <div className="flex items-center justify-between">
              <span className="w-10 h-10 rounded-xl bg-[#FAF5EC] text-dash-ink flex items-center justify-center group-hover:scale-105 transition-transform">
                <Icon name="teachers" size={20} />
              </span>
              <span className="text-[11px] font-bold text-dash-ink bg-[#FAF5EC] px-2 py-0.5 rounded-full">
                Personnel
              </span>
            </div>
            <h4 className="font-fraunces text-base font-bold text-dash-ink group-hover:text-accent transition-colors">
              Manage Teachers
            </h4>
            <div className="flex flex-wrap gap-1.5 text-[11px] font-bold">
              <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-900 border border-amber-200">
                {teacherStats.pending} Pending
              </span>
              <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200">
                {teacherStats.approved} Approved
              </span>
              <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-800 border border-rose-200">
                {teacherStats.suspended} Suspended
              </span>
            </div>
            {teacherStats.latestPending.length > 0 ? (
              <div className="text-[11px] text-dash-ink-soft space-y-0.5">
                <div className="font-semibold text-dash-ink">Latest pending applications:</div>
                {teacherStats.latestPending.map((p) => (
                  <div key={p.id} className="truncate">
                    • {p.name}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-dash-ink-soft leading-relaxed m-0">
                {teacherStats.loading
                  ? 'Loading live teacher counts...'
                  : 'All teacher applications have been reviewed. Open Manage Users to manage teacher accounts.'}
              </p>
            )}
            <div className="pt-1 flex items-center justify-between text-xs font-bold text-accent">
              <span>{teacherStats.approved + teacherStats.pending + teacherStats.suspended || teachersCount} Total Teachers</span>
              <span>Manage Users →</span>
            </div>
          </div>
        </div>
      </div>

      {/* Municipal Curriculum Progress Summary (Read-Only) */}
      <div className="bg-white rounded-2xl border border-[#E5DCC9] p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-baloo text-base font-extrabold text-[#1E3F2B] m-0">
              Municipal Curriculum Progress Overview
            </h2>
            <p className="text-xs text-ui-ink-secondary m-0">
              Read-only summary of parent submissions, teacher checking status, and average child topic mastery across Child Development Centers.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 font-bold">
              Pending Check: {progressSummary.loading ? '—' : progressSummary.pending_check_count}
            </span>
            <span className="px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 font-bold">
              Checked: {progressSummary.loading ? '—' : progressSummary.checked_count}
            </span>
            <span className="px-3 py-1.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 font-bold">
              Redo Requested: {progressSummary.loading ? '—' : progressSummary.redo_requested_count}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Per Teacher / CDC */}
          <div className="rounded-xl border border-slate-200 overflow-hidden">
            <div className="px-3.5 py-2.5 bg-[#FAF5EC] border-b border-slate-200 text-xs font-extrabold text-[#1E3F2B]">
              Submissions &amp; Checking by Teacher / CDC
            </div>
            {(progressSummary.by_teacher || []).length === 0 ? (
              <div className="p-4 text-xs text-slate-500">
                {progressSummary.loading ? 'Loading center progress...' : 'No teacher activity submissions recorded yet.'}
              </div>
            ) : (
              <div className="overflow-x-auto max-h-64 overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600">
                      <th className="py-2 px-3 font-bold">Teacher &amp; CDC</th>
                      <th className="py-2 px-2.5 font-bold text-center">Pending</th>
                      <th className="py-2 px-2.5 font-bold text-center">Checked</th>
                      <th className="py-2 px-2.5 font-bold text-center">Redo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {progressSummary.by_teacher.map((row) => (
                      <tr key={row.teacher_id} className="border-b border-slate-100 last:border-none">
                        <td className="py-2 px-3">
                          <div className="font-bold text-slate-900">{row.teacher_name}</div>
                          <div className="text-[11px] text-slate-500">{row.cdc_name}</div>
                        </td>
                        <td className="py-2 px-2.5 text-center font-bold text-amber-800">{row.pending_count}</td>
                        <td className="py-2 px-2.5 text-center font-bold text-emerald-800">{row.checked_count}</td>
                        <td className="py-2 px-2.5 text-center font-bold text-rose-700">{row.redo_count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Per Topic Average */}
          <div className="rounded-xl border border-slate-200 overflow-hidden">
            <div className="px-3.5 py-2.5 bg-[#FAF5EC] border-b border-slate-200 text-xs font-extrabold text-[#1E3F2B]">
              Average Mastery Level per Curriculum Topic
            </div>
            {(progressSummary.by_topic || []).length === 0 ? (
              <div className="p-4 text-xs text-slate-500">
                {progressSummary.loading ? 'Loading topic mastery...' : 'No rated child topics yet. Ratings appear here once teachers check submissions.'}
              </div>
            ) : (
              <div className="p-3 space-y-2.5 max-h-64 overflow-y-auto">
                {progressSummary.by_topic.map((t) => {
                  const code = String(t.avg_level_label || '').toLowerCase().replace(/\s+/g, '_');
                  const meta = getSkillLevelMeta(code);
                  return (
                    <div key={t.topic_id} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <span className="font-bold text-slate-900 truncate block">{t.topic_title}</span>
                          <span className="text-[11px] text-slate-500">
                            {t.quarter ? `Quarter ${t.quarter} • ` : ''}{t.learners_rated} {t.learners_rated === 1 ? 'learner' : 'learners'} rated
                          </span>
                        </div>
                        <span className={`px-2.5 py-0.5 rounded-full border text-[11px] font-bold shrink-0 ${meta.badgeClass}`}>
                          {t.avg_level_label} ({t.avg_pct}%)
                        </span>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-slate-200 overflow-hidden">
                        <div className={`h-full rounded-full ${meta.barClass}`} style={{ width: `${Math.min(100, Math.max(0, t.avg_pct || 0))}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
