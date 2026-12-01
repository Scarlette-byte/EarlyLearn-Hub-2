import { useEffect, useState, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { supabase, barangays } from '../lib/supabaseClient';
import DashboardLayout from '../components/DashboardLayout.jsx';
import MswdOverview from '../components/admin/MswdOverview.jsx';
import EnrolleePopulation from '../components/admin/EnrolleePopulation.jsx';
import DaycareCenterMonitoring from '../components/admin/DaycareCenterMonitoring.jsx';
import Reports from '../components/admin/ReportsGeneration.jsx';
import NotificationBell from '../components/NotificationBell.jsx';
import ProgramMonitoring from '../components/admin/ProgramMonitoring.jsx';
import CurriculumGuides from '../components/admin/CurriculumGuides.jsx';
import AdminManageUsers from '../components/admin/AdminManageUsers.jsx';
import AdminEmailLog from '../components/admin/AdminEmailLog.jsx';
import {
  baselineCdcs,
  baselineActivityReports,
} from '../lib/mswdData.js';
import {
  realTeachersList,
  realCdcsList,
  cleanTeacherDisplayName,
  isDummyTeacherAccount,
  purgeDummyTeacherAccountsFromLocalStorage,
  fetchSyncedTeachersList,
} from '../lib/curriculumData.js';
import {
  getStoredLearners,
  getLocalCachedEccdAssessments,
  fetchEccdAssessmentsFromSupabase,
  isPlaceholderStudentName,
} from '../lib/learnersService.js';
import { fetchAdminDashboardSummary } from '../lib/dashboardService.js';
import { EmptyState, feedback } from '../components/ui/index.js';
import {
  cardBox,
  cardBoxTitle,
  table,
  th,
  td,
  pillClass,
  msgOk,
  msgError,
  input,
  btnAdd,
  delBtn,
  ageTag,
} from '../lib/ui.js';
import Icon, {
  IconOverview,
  IconUsers,
  IconTeachers,
  IconLearners,
  IconCategories,
  IconMaterials,
  IconApprovals,
  CATEGORY_ICON_OPTIONS,
  resolveCategoryIconKey,
} from '../components/Icons.jsx';

const TABS = [
  { key: 'overview', label: 'MSWD Overview', icon: <IconOverview className="w-4 h-4" /> },
  { key: 'enrollees', label: 'Enrollee Population', icon: <IconLearners className="w-4 h-4" /> },
  { key: 'centers', label: 'Daycare Centers', icon: <IconTeachers className="w-4 h-4" /> },
  { key: 'reports', label: 'Reports', icon: <IconMaterials className="w-4 h-4" /> },
  { key: 'programs', label: 'Activity Monitoring', icon: <IconOverview className="w-4 h-4" /> },
  { key: 'curriculum', label: 'Curriculum Guides', icon: <IconMaterials className="w-4 h-4" /> },
  { key: 'users', label: 'Manage Users', icon: <IconUsers className="w-4 h-4" /> },
  { key: 'email_log', label: 'Email Log', icon: <Icon name="mail" size={16} /> },
  { key: 'categories', label: 'Categories', icon: <IconCategories className="w-4 h-4" /> },
];

export default function AdminDashboard({ profile }) {
  const [searchParams] = useSearchParams();
  const initialTab = searchParams.get('tab') || 'overview';
  const [activeTab, setActiveTab] = useState(
    initialTab === 'teachers' ? 'users' : initialTab
  );
  const [pendingTeachersBadge, setPendingTeachersBadge] = useState(0);
  const [dbSummary, setDbSummary] = useState(null);
  const [summaryLoading, setSummaryLoading] = useState(true);

  // Core MSWD Datasets (Real Data from MSWDO Manolo Fortich)
  const [cdcs, setCdcs] = useState(realCdcsList);
  const [learners, setLearners] = useState([]);
  const [teachers, setTeachers] = useState(realTeachersList);
  const [assessments, setAssessments] = useState(getLocalCachedEccdAssessments);
  const [activityReports, setActivityReports] = useState(baselineActivityReports);

  // Users tab
  const [profiles, setProfiles] = useState([]);
  const [usersMsg, setUsersMsg] = useState({ text: '', type: '' });

  // Categories tab
  const [categories, setCategories] = useState([]);
  const [newCatIcon, setNewCatIcon] = useState('book');
  const [newCatName, setNewCatName] = useState('');
  const [catMsg, setCatMsg] = useState({ text: '', type: '' });
  const [selectedCategory, setSelectedCategory] = useState(null);
  const [catContents, setCatContents] = useState([]);
  const [catContentsMsg, setCatContentsMsg] = useState('');

  // Materials tab
  const [materials, setMaterials] = useState([]);

  // Approvals tab
  const [approvals, setApprovals] = useState([]);

  // --- Load CDCs from Supabase, merging with realCdcsList ---
  const loadCdcs = useCallback(async () => {
    try {
      const { data, error } = await supabase.from('cdcs').select('*').order('barangay, name');
      if (!error && data && data.length > 0) {
        const existingNames = new Set(data.map((c) => (c.name || '').toLowerCase()));
        const filteredBaseline = realCdcsList.filter((b) => !existingNames.has((b.name || '').toLowerCase()));
        setCdcs([...data, ...filteredBaseline]);
      } else {
        setCdcs(realCdcsList);
      }
    } catch {
      setCdcs(realCdcsList);
    }
  }, []);

  // --- Load Learners from normalized Supabase tables (students + parents + enrollments) ---
  const loadLearners = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from('students')
        .select(
          'id, lrn, first_name, middle_name, last_name, birthdate, sex, barangay_id, cdc_id, approval_status, created_at, barangays(id, name), cdcs(id, name), student_parents(relationship, is_primary_contact, parent:parents(id, address, profile:profiles(id, full_name, phone_number))), enrollments(id, status, class_id, class:classes(id, name, level))'
        )
        .order('last_name', { ascending: true });

      if (error) throw error;

      const calcAge = (bd) => {
        if (!bd) return 3;
        const d = new Date(bd);
        if (Number.isNaN(d.getTime())) return 3;
        const diff = Date.now() - d.getTime();
        return Math.max(0, Math.floor(diff / (365.25 * 24 * 3600 * 1000)));
      };

      const formatted = (data || [])
        .map((s) => {
          const fullName = [s.first_name, s.middle_name, s.last_name].filter(Boolean).join(' ').trim();
          const primaryLink =
            (s.student_parents || []).find((sp) => sp.is_primary_contact) ||
            (s.student_parents || [])[0] ||
            null;
          const activeEnrollment =
            (s.enrollments || []).find((e) => e.status === 'active') ||
            (s.enrollments || [])[0] ||
            null;
          return {
            id: s.id,
            lrn: s.lrn || '',
            first_name: s.first_name || '',
            middle_name: s.middle_name || '',
            last_name: s.last_name || '',
            full_name: fullName,
            birthdate: s.birthdate || '',
            sex: s.sex || 'F',
            gender: s.sex === 'M' ? 'Male' : 'Female',
            age: calcAge(s.birthdate),
            level: activeEnrollment?.class?.level || 'Pre-K1',
            barangay_id: s.barangay_id || '',
            barangay: s.barangays?.name || '',
            cdc_id: s.cdc_id || '',
            cdc_name: s.cdcs?.name || '',
            approval_status: s.approval_status || 'approved',
            enrollment_id: activeEnrollment?.id || null,
            enrollment_status: activeEnrollment?.status || 'active',
            parent_id: primaryLink?.parent?.id || null,
            parent_name: primaryLink?.parent?.profile?.full_name || '',
            parent_contact: primaryLink?.parent?.profile?.phone_number || '',
            address: primaryLink?.parent?.address || '',
            relationship: primaryLink?.relationship || 'parent',
          };
        })
        .filter((l) => !isPlaceholderStudentName(l.full_name));

      setLearners(formatted);
    } catch (err) {
      console.warn('Could not load normalized students:', err);
    }
  }, []);

  // --- Load Teachers / CDWs merging with realTeachersList and real-time profile edits ---
  const loadTeachers = useCallback(async () => {
    try {
      const synced = await fetchSyncedTeachersList(supabase);
      setTeachers(synced);
    } catch {
      setTeachers(realTeachersList);
    }
  }, []);

  // --- Load Users ---
  const loadUsers = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from('profiles')
        .select('id, full_name, role, barangay')
        .order('full_name');

      if (error || !data) {
        setUsersMsg({ text: error?.message || 'Failed to load users', type: 'error' });
        return;
      }
      const cleanData = data.filter((u) => {
        if (isDummyTeacherAccount(u)) {
          if (u.id) {
            supabase.from('profiles').delete().eq('id', u.id).then(() => { }).catch(() => { });
          }
          return false;
        }
        return true;
      });
      setProfiles(cleanData);
    } catch {
      setProfiles([]);
    }
  }, []);

  // --- Load Categories ---
  const loadCategories = useCallback(async () => {
    try {
      const { data, error } = await supabase.from('categories').select('*').order('created_at');
      if (!error && data) setCategories(data);
    } catch {
      setCategories([]);
    }
  }, []);

  async function addCategory() {
    const cleanIconKey = resolveCategoryIconKey(newCatIcon, 'book');
    if (!cleanIconKey || !newCatName.trim()) {
      setCatMsg({ text: 'Please select an icon key and enter a category name', type: 'error' });
      return;
    }
    const { error } = await supabase
      .from('categories')
      .insert({ icon: cleanIconKey, name: newCatName.trim() });
    if (error) {
      setCatMsg({ text: error.message, type: 'error' });
    } else {
      setCatMsg({ text: 'Category added!', type: 'ok' });
      setNewCatIcon('book');
      setNewCatName('');
      loadCategories();
    }
  }

  async function deleteCategory(id) {
    const ok = await feedback.confirm({
      title: 'Delete Category?',
      message: 'This learning category will be removed.',
      confirmLabel: 'Delete',
    });
    if (!ok) return;
    await feedback.withLoader(async () => {
      const { error } = await supabase.from('categories').delete().eq('id', id);
      if (!error) await loadCategories();
    });
  }

  async function showCategoryContents(category) {
    setSelectedCategory(category);
    setCatContentsMsg('');
    const { data, error } = await supabase
      .from('materials')
      .select('title, type, age_range')
      .eq('category_id', category.id)
      .order('created_at', { ascending: false });

    if (error) {
      setCatContentsMsg(error.message);
      setCatContents([]);
      return;
    }
    if (!data || data.length === 0) {
      setCatContentsMsg(`No materials yet in "${category.name}". Teachers will upload these.`);
      setCatContents([]);
      return;
    }
    setCatContents(data);
  }

  // --- Load Materials ---
  const loadMaterials = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from('materials')
        .select('id, title, type, age_range, status, categories(name)')
        .order('created_at', { ascending: false });
      if (!error && data) setMaterials(data);
    } catch {
      setMaterials([]);
    }
  }, []);

  async function deleteMaterial(id) {
    const ok = await feedback.confirm({
      title: 'Delete Material?',
      message: 'This learning material will be permanently removed.',
      confirmLabel: 'Delete',
    });
    if (!ok) return;
    await feedback.withLoader(async () => {
      const { error } = await supabase.from('materials').delete().eq('id', id);
      if (!error) {
        await loadMaterials();
        await loadApprovals();
      }
    });
  }

  // --- Load Approvals ---
  const loadApprovals = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from('materials')
        .select('id, title, type, categories(name)')
        .eq('status', 'pending')
        .order('created_at', { ascending: false });
      if (!error && data) setApprovals(data);
      else setApprovals([]);
    } catch {
      setApprovals([]);
    }
  }, []);

  async function decideApproval(id, action) {
    const { error } = await supabase.from('materials').update({ status: action }).eq('id', id);
    if (!error) {
      loadApprovals();
      loadMaterials();
    }
  }

  // --- Handlers for Child Records (Core Function 1) ---
  async function handleAddLearner(newLearnerData) {
    const tempId = 'lrn-' + Date.now();
    const created = {
      id: tempId,
      ...newLearnerData,
    };

    setLearners((prev) => [created, ...prev]);

    try {
      await supabase.from('learners').insert({
        full_name: newLearnerData.full_name,
        birthdate: newLearnerData.birthdate,
        barangay: newLearnerData.barangay,
        cdc_id: newLearnerData.cdc_id || null,
        parent_name: newLearnerData.parent_name || null,
        parent_contact: newLearnerData.parent_contact || null,
      });
    } catch {
      // optimistic update retained
    }
  }

  async function handleUpdateLearner(idOrLearner, maybeUpdates) {
    const payload =
      typeof idOrLearner === 'object' && idOrLearner !== null
        ? idOrLearner
        : { id: idOrLearner, ...(maybeUpdates || {}) };

    const sexCode =
      payload.sex === 'M' || payload.sex === 'F'
        ? payload.sex
        : String(payload.gender || '').toLowerCase().startsWith('m')
          ? 'M'
          : 'F';

    let firstName = String(payload.first_name || '').trim();
    let lastName = String(payload.last_name || '').trim();
    const middleName = String(payload.middle_name || '').trim();
    if ((!firstName || !lastName) && payload.full_name) {
      const parts = String(payload.full_name).trim().split(/\s+/);
      firstName = firstName || parts[0] || '';
      lastName = lastName || (parts.length > 1 ? parts.slice(1).join(' ') : parts[0]) || '';
    }

    const { error } = await supabase.rpc('update_learner_and_guardian', {
      p_student_id: payload.id,
      p_first_name: firstName,
      p_middle_name: middleName || null,
      p_last_name: lastName,
      p_sex: sexCode,
      p_birthdate: payload.birthdate || null,
      p_barangay_id: payload.barangay_id || null,
      p_cdc_id: payload.cdc_id || null,
      p_approval_status: payload.approval_status || null,
      p_enrollment_id: payload.enrollment_id || null,
      p_enrollment_status: payload.enrollment_status || null,
      p_parent_id: payload.parent_id || null,
      p_parent_name: payload.parent_name ?? null,
      p_parent_phone: payload.parent_contact ?? null,
      p_parent_address: payload.address ?? null,
      p_parent_relationship: payload.relationship ?? null,
    });

    if (error) {
      throw new Error(error.message || 'Failed to update learner and guardian details.');
    }

    await loadLearners();
  }

  async function handleDeleteLearner(id) {
    setLearners((prev) => prev.filter((l) => l.id !== id));
    try {
      await supabase.from('learners').delete().eq('id', id);
    } catch {
      // handled
    }
  }

  // --- Handlers for Program Monitoring (Core Function 4) ---
  function handleVerifyReport(id) {
    setActivityReports((prev) =>
      prev.map((r) => (r.id === id ? { ...r, mswd_verified: true } : r))
    );
  }

  const loadAssessments = useCallback(async () => {
    try {
      const synced = await fetchEccdAssessmentsFromSupabase({ migrateLocal: true });
      setAssessments(synced);
    } catch {
      setAssessments(getLocalCachedEccdAssessments());
    }
  }, []);

  // Live synchronization: auto-reload when learners register or teachers record assessments or profile updates
  useEffect(() => {
    function handleSync(e) {
      if (
        e.type === 'earlylearn_learners_updated' ||
        (e.type === 'storage' && e.key === 'earlylearn_registered_learners')
      ) {
        loadLearners();
      }
      if (
        e.type === 'earlylearn_assessments_updated' ||
        (e.type === 'storage' && e.key === 'earlylearn_teacher_eccd_assessments')
      ) {
        loadAssessments();
      }
      if (
        e.type === 'earlylearn_teachers_updated' ||
        e.type === 'earlylearn_teacher_profile_saved' ||
        (e.type === 'storage' && e.key === 'earlylearn_teacher_profiles_override')
      ) {
        loadTeachers();
      }
    }
    window.addEventListener('storage', handleSync);
    window.addEventListener('earlylearn_learners_updated', handleSync);
    window.addEventListener('earlylearn_assessments_updated', handleSync);
    window.addEventListener('earlylearn_teachers_updated', handleSync);
    window.addEventListener('earlylearn_teacher_profile_saved', handleSync);

    let channel;
    try {
      channel = supabase
        .channel('mswd-admin-live-sync')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'teachers' }, () => {
          loadTeachers();
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, () => {
          loadTeachers();
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'materials' }, () => {
          loadTeachers();
        })
        .subscribe();
    } catch {
      // Realtime channel optional fallback
    }

    return () => {
      window.removeEventListener('storage', handleSync);
      window.removeEventListener('earlylearn_learners_updated', handleSync);
      window.removeEventListener('earlylearn_assessments_updated', handleSync);
      window.removeEventListener('earlylearn_teachers_updated', handleSync);
      window.removeEventListener('earlylearn_teacher_profile_saved', handleSync);
      if (channel) {
        supabase.removeChannel(channel);
      }
    };
  }, [loadLearners, loadTeachers, loadAssessments]);

  useEffect(() => {
    setSummaryLoading(true);
    fetchAdminDashboardSummary()
      .then((data) => setDbSummary(data))
      .catch(() => {})
      .finally(() => setSummaryLoading(false));
    loadCdcs();
    loadLearners();
    loadTeachers();
    loadAssessments();
    loadUsers();
    loadCategories();
    loadMaterials();
    loadApprovals();
  }, [
    loadCdcs,
    loadLearners,
    loadTeachers,
    loadAssessments,
    loadUsers,
    loadCategories,
    loadMaterials,
    loadApprovals,
  ]);

  const pendingVerificationCount = learners.filter(
    (l) => l.enrollment_status === 'Pending Verification'
  ).length;

  const statusPillKind = (s) =>
    ({ approved: 'teacher', pending: 'admin', rejected: 'student' }[s] || 'teacher');

  const visibleTabs = TABS.map((t) =>
    t.key === 'users' && pendingTeachersBadge > 0
      ? { ...t, badge: pendingTeachersBadge }
      : t
  );

  return (
    <DashboardLayout
      logoSubtitle="MSWD Admin"
      tabs={visibleTabs}
      title="MSWD Admin Dashboard"
      subtitle="Municipal Social Welfare and Development Office • Manolo Fortich, Bukidnon"
      avatar="AD"
      roleBadge="MSWD Administrator"
      notificationSlot={<NotificationBell userId={profile?.id} />}
      stats={[
        { label: 'Registered Children (3.11 – 4.11 y/o)', value: learners.length },
        { label: 'Daycare Centers (CDCs)', value: cdcs.length },
        { label: 'Child Dev Workers / Teachers', value: teachers.length },

      ]}
      activeTab={activeTab}
      onTabChange={setActiveTab}
    >
      {/* ---------------------------------------------------- */}
      {/* OVERVIEW (EXECUTIVE SUMMARY)                        */}
      {/* ---------------------------------------------------- */}
      {activeTab === 'overview' && (
        summaryLoading && !dbSummary ? (
          <div className="p-8 text-center text-sm text-[#8a7f66] bg-white rounded-2xl border border-[#ece6da]">
            Loading live dashboard metrics from database...
          </div>
        ) : (
          <MswdOverview
            profile={profile}
            learnersCount={dbSummary?.total_students ?? 0}
            cdcsCount={dbSummary?.total_cdcs ?? 0}
            teachersCount={dbSummary?.total_teachers ?? 0}
            pendingVerificationCount={dbSummary?.pending_materials ?? 0}
            assessmentsCount={dbSummary?.total_assessments ?? 0}
            onNavigateTab={setActiveTab}
          />
        )
      )}

      {/* ---------------------------------------------------- */}
      {/* 1. POPULATION OF ENROLLEES IN EACH BARANGAY          */}
      {/* ---------------------------------------------------- */}
      {(activeTab === 'enrollees' || activeTab === 'children') && (
        <EnrolleePopulation
          learners={learners}
          cdcs={cdcs}
          onAddLearner={handleAddLearner}
          onUpdateLearner={handleUpdateLearner}
          onDeleteLearner={handleDeleteLearner}
        />
      )}

      {/* ---------------------------------------------------- */}
      {/* 2. DAYCARE CENTER MONITORING                         */}
      {/* ---------------------------------------------------- */}
      {activeTab === 'centers' && (
        <DaycareCenterMonitoring
          cdcs={cdcs}
          learners={learners}
          teachers={teachers}
        />
      )}

      {/* ---------------------------------------------------- */}
      {/* 3. REPORTS GENERATION                                */}
      {/* ---------------------------------------------------- */}
      {activeTab === 'reports' && (
        <Reports
          learners={learners}
          cdcs={cdcs}
          teachers={teachers}
          assessments={assessments}
          activityReports={activityReports}
        />
      )}

      {/* ---------------------------------------------------- */}
      {/* 4. PROGRAM MONITORING                                */}
      {/* ---------------------------------------------------- */}
      {activeTab === 'programs' && (
        <ProgramMonitoring
          cdcs={cdcs}
          activityReports={activityReports}
          onVerifyReport={handleVerifyReport}
        />
      )}

      {/* ---------------------------------------------------- */}
      {/* CURRICULUM GUIDES (PRE-K1 & PRE-K2 + ASSIGNMENTS)   */}
      {/* ---------------------------------------------------- */}
      {activeTab === 'curriculum' && (
        <CurriculumGuides
          onNavigateToActivityMonitoring={() => setActiveTab('programs')}
        />
      )}

      {/* ---------------------------------------------------- */}
      {/* UNIFIED MANAGE USERS (TEACHERS, PARENTS, ADMINS)     */}
      {/* ---------------------------------------------------- */}
      {activeTab === 'users' && (
        <AdminManageUsers
          currentUser={profile}
          onPendingCountChange={setPendingTeachersBadge}
        />
      )}

      {activeTab === 'email_log' && <AdminEmailLog />}

      {/* ---------------------------------------------------- */}
      {/* CATEGORIES MANAGEMENT                                */}
      {/* ---------------------------------------------------- */}
      {activeTab === 'categories' && (
        <>
          <div className={cardBox}>
            <h3 className={cardBoxTitle}>Learning Categories</h3>
            <p className="text-[13px] text-[#8a7f66] -mt-2.5 mb-4">
              Select a category to inspect its learning materials.
            </p>
            <div className="flex gap-3 flex-wrap">
              {categories.map((c) => {
                const iconKey = resolveCategoryIconKey(c.icon, 'book');
                return (
                  <div
                    key={c.id}
                    onClick={() => showCategoryContents(c)}
                    className="bg-[#FFFDF8] border border-card-border rounded-2xl px-3.5 pt-4.5 pb-3.5 text-center w-[116px] relative cursor-pointer hover:border-accent transition-colors"
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteCategory(c.id);
                      }}
                      aria-label={`Delete ${c.name}`}
                      title={`Delete ${c.name}`}
                      className="absolute top-1.5 right-2 cursor-pointer text-[#ccc] text-xs border-none bg-transparent hover:text-danger p-0.5"
                    >
                      <Icon name="close" size={14} />
                    </button>
                    <div className="w-11 h-11 rounded-xl bg-[#FAF5EC] border border-[#EADBCE] text-accent flex items-center justify-center mx-auto">
                      <Icon name={iconKey} size={22} label={c.name} />
                    </div>
                    <div className="text-[13px] font-bold mt-2 text-[#4A4030] truncate">{c.name}</div>
                    <div className="text-[10px] font-mono text-[#9c9078] mt-0.5">{iconKey}</div>
                    <div className="h-[3px] w-5 bg-gold rounded mx-auto mt-1.5" />
                  </div>
                );
              })}
            </div>
            <div className="flex items-center gap-2.5 mt-4 flex-wrap">
              <div className="flex items-center gap-2">
                <span className="w-9 h-9 rounded-xl bg-[#FAF5EC] border border-[#EADBCE] text-accent flex items-center justify-center shrink-0">
                  <Icon name={resolveCategoryIconKey(newCatIcon, 'book')} size={18} />
                </span>
                <select
                  aria-label="Category icon key"
                  value={newCatIcon}
                  onChange={(e) => setNewCatIcon(e.target.value)}
                  className={`${input} w-[180px]`}
                >
                  {CATEGORY_ICON_OPTIONS.map((opt) => (
                    <option key={opt.key} value={opt.key}>
                      {opt.label} ({opt.key})
                    </option>
                  ))}
                </select>
              </div>
              <input
                type="text"
                placeholder="Category name"
                value={newCatName}
                onChange={(e) => setNewCatName(e.target.value)}
                className={`${input} flex-1 min-w-[160px]`}
              />
              <button onClick={addCategory} className={btnAdd}>
                + Add Category
              </button>
            </div>
            {catMsg.text && (
              <p className={`${catMsg.type === 'error' ? msgError : msgOk} flex items-center gap-1.5`}>
                <Icon name={catMsg.type === 'error' ? 'alert-circle' : 'check-circle'} size={15} />
                <span>{catMsg.text}</span>
              </p>
            )}
          </div>

          {selectedCategory && (
            <div className={cardBox}>
              <h3 className={`${cardBoxTitle} flex items-center gap-2`}>
                <Icon name={resolveCategoryIconKey(selectedCategory.icon, 'book')} size={18} className="text-accent" />
                <span>{selectedCategory.name} — Uploaded Materials</span>
              </h3>
              {catContentsMsg ? (
                <p className="text-[13px] text-dash-ink-soft">{catContentsMsg}</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className={table}>
                    <thead>
                      <tr>
                        <th className={th}>Title</th>
                        <th className={th}>Type</th>
                        <th className={th}>Age</th>
                      </tr>
                    </thead>
                    <tbody>
                      {catContents.map((m, idx) => (
                        <tr key={idx}>
                          <td className={td}>{m.title}</td>
                          <td className={td}>{m.type}</td>
                          <td className={td}>
                            <span className={ageTag}>{m.age_range || '-'}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </DashboardLayout>
  );
}