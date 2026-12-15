import { useEffect, useState, useCallback, useRef } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { supabase, barangays } from '../lib/supabaseClient';
import { ADMIN_TAB_TO_PATH, resolveAdminRoute } from '../lib/routes.js';
import {
  computeAgeBracket,
  isPreK3To4Bracket,
  AGE_BRACKET_ITED,
  AGE_BRACKET_PREK1,
  AGE_BRACKET_PREK2,
  AGE_BRACKET_KINDER,
} from '../lib/ageBrackets.js';
import { computeChildAge } from '../lib/age.js';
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
  cleanTeacherDisplayName,
  isDummyTeacherAccount,
  purgeDummyTeacherAccountsFromLocalStorage,
  fetchSyncedTeachersList,
  isAuthenticSupabaseMaterial,
} from '../lib/curriculumData.js';
import {
  getStoredLearners,
  getLocalCachedEccdAssessments,
  fetchEccdAssessmentsFromSupabase,
  isPlaceholderStudentName,
  isEligibleRegisteredChild,
  filterDistinctRegisteredChildren,
} from '../lib/learnersService.js';
import { fetchAdminDashboardSummary } from '../lib/dashboardService.js';
import { dedupeInFlight, invalidateCache } from '../lib/requestGuard.js';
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
  const location = useLocation();
  const navigate = useNavigate();
  const invalidRouteNotifiedRef = useRef('');
  const routeInfo = resolveAdminRoute(location.pathname);
  const activeTab = routeInfo.tabKey;

  const handleTabChange = useCallback(
    (nextTabKey) => {
      const key = nextTabKey === 'teachers' ? 'users' : nextTabKey;
      const target = ADMIN_TAB_TO_PATH[key] || '/admin/overview';
      if (location.pathname !== target) {
        navigate(target);
      }
    },
    [location.pathname, navigate]
  );

  useEffect(() => {
    if (!routeInfo.valid && invalidRouteNotifiedRef.current !== location.pathname) {
      invalidRouteNotifiedRef.current = location.pathname;
      feedback.info({
        title: 'Section Not Found',
        message: "That admin address doesn't exist, so we brought you to Overview.",
      });
    }
  }, [routeInfo.valid, location.pathname]);

  const [pendingTeachersBadge, setPendingTeachersBadge] = useState(0);
  const [dbSummary, setDbSummary] = useState(null);
  const [summaryLoading, setSummaryLoading] = useState(true);
  const [summaryError, setSummaryError] = useState('');

  // Core MSWD Datasets + live DB count status
  const [cdcs, setCdcs] = useState([]);
  const [cdcsLoading, setCdcsLoading] = useState(true);
  const [cdcsError, setCdcsError] = useState('');
  const [liveCdcsCount, setLiveCdcsCount] = useState(null);
  const [barangaysList, setBarangaysList] = useState([]);

  const [learners, setLearners] = useState([]);
  const [learnersLoading, setLearnersLoading] = useState(true);
  const [learnersError, setLearnersError] = useState('');

  const [teachers, setTeachers] = useState([]);
  const [teachersLoading, setTeachersLoading] = useState(true);
  const [teachersError, setTeachersError] = useState('');
  const [liveTeachersCount, setLiveTeachersCount] = useState(null);

  const [assessments, setAssessments] = useState([]);
  const [activityReports, setActivityReports] = useState([]);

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

  // --- Load CDCs & Barangays from Supabase ---
  const loadCdcs = useCallback(async () => {
    setCdcsLoading(true);
    setCdcsError('');
    try {
      const { rows, brgyData } = await dedupeInFlight(
        'admin-cdcs',
        async () => {
          const [{ data, error }, { data: brgys }] = await Promise.all([
            supabase
              .from('child_development_centers')
              .select('id, name, center_type, status, permit_number, recognition_status, capacity, address, deleted_at, barangay_id, barangays(id, name)')
              .is('deleted_at', null)
              .order('name'),
            supabase.from('barangays').select('id, name').order('name'),
          ]);
          if (error) throw error;
          return {
            rows: (data || []).map((c) => ({
              ...c,
              barangay: c.barangay || c.barangays?.name || '',
            })),
            brgyData: brgys,
          };
        },
        { ttlMs: 45_000 }
      );
      if (Array.isArray(brgyData)) setBarangaysList(brgyData);
      setLiveCdcsCount(rows.length);
      setCdcs(rows);
    } catch (err) {
      setCdcsError(err?.message || 'Unable to load CDC count');
      setCdcs([]);
    } finally {
      setCdcsLoading(false);
    }
  }, []);

  // --- Load Learners from normalized Supabase tables (with shared ECCD age-bracket computation) ---
  const loadLearners = useCallback(async () => {
    setLearnersLoading(true);
    setLearnersError('');
    try {
      const { data, teacherRows, adultProfileRows } = await dedupeInFlight(
        'admin-learners',
        async () => {
          const [{ data: studentsData, error }, { data: tRows }, { data: pRows }] = await Promise.all([
            supabase
              .from('students')
              .select(
                'id, lrn, first_name, middle_name, last_name, birthdate, sex, barangay_id, cdc_id, approval_status, created_at, barangays(id, name), child_development_centers(id, name), student_parents(relationship, is_primary_contact, parent:parents(id, address, profile:profiles(id, full_name, contact_number, phone_number))), enrollments(id, status, class_id, class:classes(id, name, level, school_year, teacher_id))'
              )
              .order('last_name', { ascending: true }),
            supabase.from('teachers').select('id'),
            supabase.from('profiles').select('id').in('role', ['teacher', 'admin']),
          ]);
          if (error) throw error;
          return { data: studentsData, teacherRows: tRows, adultProfileRows: pRows };
        },
        { ttlMs: 45_000 }
      );

      const excludedAdultIds = new Set(
        [
          ...(Array.isArray(teacherRows) ? teacherRows.map((t) => String(t?.id || '')) : []),
          ...(Array.isArray(adultProfileRows) ? adultProfileRows.map((p) => String(p?.id || '')) : []),
        ].filter(Boolean)
      );

      const rawRows = Array.isArray(data) ? data : [];
      const teacherIds = Array.from(
        new Set(
          rawRows
            .flatMap((s) => (s.enrollments || []).map((e) => e?.class?.teacher_id))
            .filter(Boolean)
        )
      );
      const teacherNameById = new Map();
      if (teacherIds.length > 0) {
        const { data: tProfs } = await supabase
          .from('profiles')
          .select('id, full_name')
          .in('id', teacherIds);
        if (Array.isArray(tProfs)) {
          tProfs.forEach((p) => {
            if (p?.id) teacherNameById.set(p.id, p.full_name || '');
          });
        }
      }

      const byStudentId = new Map();
      rawRows.forEach((s) => {
        if (!isEligibleRegisteredChild(s, excludedAdultIds) || byStudentId.has(s.id)) return;
        const fullName = [s.first_name, s.middle_name, s.last_name].filter(Boolean).join(' ').trim();
        if (isPlaceholderStudentName(fullName)) return;

        const guardians = (s.student_parents || []).map((sp) => {
          const p = sp?.parent?.profile;
          return {
            id: sp?.parent?.id || null,
            full_name: p?.full_name || '',
            contact_number: p?.phone_number || p?.contact_number || '',
            relationship: sp?.relationship || 'Parent',
            is_primary_contact: Boolean(sp?.is_primary_contact),
          };
        });
        const primaryGuardian =
          guardians.find((g) => g.is_primary_contact) || guardians[0] || null;
        const primaryLink =
          (s.student_parents || []).find((sp) => sp.is_primary_contact) ||
          (s.student_parents || [])[0] ||
          null;
        const activeEnrollment =
          (s.enrollments || []).find((e) => e.status === 'active') ||
          (s.enrollments || [])[0] ||
          null;
        const classLevel = activeEnrollment?.class?.level || 'Pre-K1';
        const ageInfo = computeChildAge(s.birthdate);
        const ageBracket = computeAgeBracket(s.birthdate, classLevel);
        const teacherId = activeEnrollment?.class?.teacher_id || null;

        byStudentId.set(s.id, {
          id: s.id,
          student_id: s.id,
          lrn: s.lrn || '',
          first_name: s.first_name || '',
          middle_name: s.middle_name || '',
          last_name: s.last_name || '',
          full_name: fullName,
          birthdate: s.birthdate || '',
          sex: s.sex || 'F',
          gender: s.sex === 'M' ? 'Male' : 'Female',
          age: ageInfo.valid ? ageInfo.years : null,
          age_label: ageInfo.label,
          age_long_label: ageInfo.longLabel,
          age_needs_review: ageInfo.needsReview,
          age_review_reason: !ageInfo.valid
            ? ageInfo.eligibilityMessage
            : !ageInfo.inPreKRange
              ? ageInfo.eligibilityMessage
              : '',
          age_bracket: ageBracket,
          age_level: ageBracket,
          level: classLevel,
          school_year: activeEnrollment?.class?.school_year || '2026-2027',
          class_id: activeEnrollment?.class_id || null,
          class_name: activeEnrollment?.class?.name || '',
          teacher_id: teacherId,
          teacher_name: teacherId ? teacherNameById.get(teacherId) || '' : '',
          barangay_id: s.barangay_id || '',
          barangay: s.barangays?.name || '',
          cdc_id: s.cdc_id || '',
          cdc_name: s.child_development_centers?.name || '',
          approval_status: s.approval_status || 'approved',
          enrollment_id: activeEnrollment?.id || null,
          enrollment_status: activeEnrollment?.status || 'active',
          guardians,
          parent_id: primaryGuardian?.id || null,
          parent_name: guardians.map((g) => g.full_name).filter(Boolean).join(', '),
          parent_contact: primaryGuardian?.contact_number || '',
          address: primaryLink?.parent?.address || '',
          relationship: primaryGuardian?.relationship || 'parent',
          created_at: s.created_at,
        });
      });

      setLearners(Array.from(byStudentId.values()));
    } catch (err) {
      console.warn('Could not load normalized students:', err);
      setLearnersError(err?.message || 'Unable to load registered children count');
    } finally {
      setLearnersLoading(false);
    }
  }, []);

  // --- Load Teachers / CDWs with live DB count ---
  const loadTeachers = useCallback(async () => {
    setTeachersLoading(true);
    setTeachersError('');
    try {
      const { count, synced } = await dedupeInFlight(
        'admin-teachers',
        async () => {
          const [{ count: c, error: countErr }, s] = await Promise.all([
            supabase
              .from('teachers')
              .select('id', { count: 'exact', head: true })
              .eq('status', 'approved')
              .eq('is_active', true),
            fetchSyncedTeachersList(supabase),
          ]);
          if (countErr) throw countErr;
          return { count: c, synced: s };
        },
        { ttlMs: 45_000 }
      );
      setLiveTeachersCount(count ?? 0);
      setTeachers(synced);
    } catch (err) {
      setTeachersError(err?.message || 'Unable to load teachers count');
      setTeachers([]);
    } finally {
      setTeachersLoading(false);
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
      const cleanData = data.filter((u) => !isDummyTeacherAccount(u));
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

  // --- Load Materials & Live Activity Reports ---
  const loadMaterials = useCallback(async () => {
    try {
      const data = await dedupeInFlight(
        'admin-materials',
        async () => {
          const { data: rows, error } = await supabase
            .from('materials')
            .select('id, title, type, age_range, status, content_text, created_at, created_by, cdc_id, class_id, categories(name)')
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
        setMaterials(data);
        const liveActivities = data
          .filter((m) => isAuthenticSupabaseMaterial(m))
          .map((m) => {
            let meta = {};
            if (m.content_text && m.content_text.trim().startsWith('{')) {
              try {
                const parsed = JSON.parse(m.content_text);
                if (parsed && parsed.__metadata) meta = parsed;
              } catch {}
            }
            return {
              id: m.id,
              title: m.title || 'Learning Activity',
              barangay: meta.barangay || '',
              cdc_id: m.cdc_id || meta.cdc_id || null,
              cdc_name: meta.cdc_name || '',
              class_id: m.class_id || meta.class_id || null,
              teacher_name: cleanTeacherDisplayName(meta.teacher_name) || '',
              status: m.status || 'Pending',
              created_at: m.created_at,
            };
          });
        setActivityReports(liveActivities);
      }
    } catch {
      setMaterials([]);
      setActivityReports([]);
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

    invalidateCache('admin-learners');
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
      const synced = await fetchEccdAssessmentsFromSupabase({ migrateLocal: false });
      setAssessments(synced);
    } catch {
      setAssessments(getLocalCachedEccdAssessments());
    }
  }, []);

  // Live synchronization: auto-reload when learners register or teachers record assessments or profile updates
  useEffect(() => {
    function handleSync(e) {
      const rtTable = e.type === 'earlylearn_realtime_sync' ? e?.detail?.table : null;
      if (
        e.type === 'earlylearn_learners_updated' ||
        rtTable === 'students' ||
        rtTable === 'enrollments' ||
        (e.type === 'storage' && e.key === 'earlylearn_registered_learners')
      ) {
        loadLearners();
      }
      if (
        e.type === 'earlylearn_assessments_updated' ||
        rtTable === 'eccd_assessments' ||
        (e.type === 'storage' && e.key === 'earlylearn_teacher_eccd_assessments')
      ) {
        loadAssessments();
      }
      if (
        e.type === 'earlylearn_teachers_updated' ||
        e.type === 'earlylearn_teacher_profile_saved' ||
        rtTable === 'teachers' ||
        rtTable === 'profiles' ||
        (e.type === 'storage' && e.key === 'earlylearn_teacher_profiles_override')
      ) {
        loadTeachers();
      }
    }
    window.addEventListener('storage', handleSync);
    window.addEventListener('earlylearn_realtime_sync', handleSync);
    window.addEventListener('earlylearn_learners_updated', handleSync);
    window.addEventListener('earlylearn_assessments_updated', handleSync);
    window.addEventListener('earlylearn_teachers_updated', handleSync);
    window.addEventListener('earlylearn_teacher_profile_saved', handleSync);

    return () => {
      window.removeEventListener('storage', handleSync);
      window.removeEventListener('earlylearn_realtime_sync', handleSync);
      window.removeEventListener('earlylearn_learners_updated', handleSync);
      window.removeEventListener('earlylearn_assessments_updated', handleSync);
      window.removeEventListener('earlylearn_teachers_updated', handleSync);
      window.removeEventListener('earlylearn_teacher_profile_saved', handleSync);
    };
  }, [loadLearners, loadTeachers, loadAssessments]);

  useEffect(() => {
    let active = true;
    async function loadSummary() {
      setSummaryLoading(true);
      setSummaryError('');
      try {
        const data = await dedupeInFlight(
          'admin-summary',
          () => fetchAdminDashboardSummary(),
          { ttlMs: 45_000 }
        );
        if (active) setDbSummary(data);
      } catch (err) {
        if (active) setSummaryError(err?.message || 'Summary view unavailable');
      } finally {
        if (active) setSummaryLoading(false);
      }
    }
    loadSummary();
    loadCdcs();
    loadLearners();
    loadTeachers();
    return () => {
      active = false;
    };
  }, [loadCdcs, loadLearners, loadTeachers]);

  // Lazy-load secondary tab datasets only when the admin visits those tabs
  useEffect(() => {
    if (activeTab === 'reports') {
      loadAssessments();
      loadMaterials();
    } else if (activeTab === 'categories') {
      loadCategories();
    }
  }, [activeTab, loadAssessments, loadMaterials, loadCategories]);

  if (!routeInfo.valid || routeInfo.redirectTo) {
    return <Navigate to={`${routeInfo.redirectTo || '/admin/overview'}${location.search || ''}`} replace />;
  }

  const nonRejectedLearners = filterDistinctRegisteredChildren(learners);
  const bracketCounts = nonRejectedLearners.reduce(
    (acc, l) => {
      const bracket = l.age_bracket || computeAgeBracket(l.birthdate, l.level);
      if (bracket === AGE_BRACKET_ITED) acc.ited += 1;
      else if (bracket === AGE_BRACKET_PREK1) acc.preK1 += 1;
      else if (bracket === AGE_BRACKET_PREK2) acc.preK2 += 1;
      else if (bracket === AGE_BRACKET_KINDER) acc.kinder += 1;
      return acc;
    },
    { ited: 0, preK1: 0, preK2: 0, kinder: 0 }
  );
  const preK3To4Count = bracketCounts.preK1 + bracketCounts.preK2;
  const approvedLearnersCount = nonRejectedLearners.filter((l) => l.approval_status === 'approved').length;
  const pendingLearnersCount = nonRejectedLearners.filter((l) => l.approval_status === 'pending').length;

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
        {
          label: 'Registered Children (Pre-K 3–4.11 y/o)',
          value: preK3To4Count,
          loading: learnersLoading,
          error: learnersError,
          subtext:
            nonRejectedLearners.length !== preK3To4Count
              ? `${approvedLearnersCount} approved • ${pendingLearnersCount} pending (${nonRejectedLearners.length} total all ages)`
              : `${approvedLearnersCount} approved • ${pendingLearnersCount} pending`,
        },
        {
          label: 'Daycare Centers (CDCs)',
          value: liveCdcsCount ?? dbSummary?.total_cdcs ?? 0,
          loading: cdcsLoading,
          error: cdcsError,
          subtext: 'Active municipal centers in database',
        },
        {
          label: 'Approved Teachers / CDWs',
          value: liveTeachersCount ?? dbSummary?.total_teachers ?? 0,
          loading: teachersLoading,
          error: teachersError,
          subtext: pendingTeachersBadge > 0 ? `${pendingTeachersBadge} pending approval` : 'Active approved educators',
        },
      ]}
      activeTab={activeTab}
      onTabChange={handleTabChange}
    >
      {/* ---------------------------------------------------- */}
      {/* OVERVIEW (EXECUTIVE SUMMARY)                        */}
      {/* ---------------------------------------------------- */}
      {activeTab === 'overview' && (
        <MswdOverview
          profile={profile}
          learnersCount={learnersError ? null : nonRejectedLearners.length}
          preKCount={learnersError ? null : preK3To4Count}
          bracketCounts={learnersError ? null : bracketCounts}
          learnersLoading={learnersLoading}
          learnersError={learnersError}
          cdcsCount={cdcsError ? null : (liveCdcsCount ?? dbSummary?.total_cdcs ?? 0)}
          barangaysCount={barangaysList.length || barangays.length}
          cdcsLoading={cdcsLoading}
          cdcsError={cdcsError || (liveCdcsCount === null ? summaryError : '')}
          teachersCount={teachersError ? null : (liveTeachersCount ?? dbSummary?.total_teachers ?? 0)}
          pendingVerificationCount={dbSummary?.pending_materials ?? 0}
          assessmentsCount={dbSummary?.total_assessments ?? 0}
          onRetry={() => {
            invalidateCache('admin-learners');
            invalidateCache('admin-cdcs');
            invalidateCache('admin-teachers');
            loadLearners();
            loadCdcs();
            loadTeachers();
          }}
          onNavigateTab={handleTabChange}
        />
      )}

      {/* ---------------------------------------------------- */}
      {/* 1. POPULATION OF ENROLLEES IN EACH BARANGAY          */}
      {/* ---------------------------------------------------- */}
      {(activeTab === 'enrollees' || activeTab === 'children') && (
        <EnrolleePopulation
          learners={nonRejectedLearners}
          learnersLoading={learnersLoading}
          learnersError={learnersError}
          onRetryLearners={() => {
            loadLearners();
            loadCdcs();
          }}
          cdcs={cdcs}
          cdcsLoading={cdcsLoading}
          cdcsError={cdcsError}
          barangaysList={barangaysList}
          routeSubView={routeInfo.subView}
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
          learners={nonRejectedLearners}
          teachers={teachers}
        />
      )}

      {/* ---------------------------------------------------- */}
      {/* 3. REPORTS GENERATION                                */}
      {/* ---------------------------------------------------- */}
      {activeTab === 'reports' && (
        <Reports
          learners={nonRejectedLearners}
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
          routeSubView={routeInfo.subView}
          onNavigateToActivityMonitoring={() => handleTabChange('programs')}
        />
      )}

      {/* ---------------------------------------------------- */}
      {/* UNIFIED MANAGE USERS (TEACHERS, PARENTS, ADMINS)     */}
      {/* ---------------------------------------------------- */}
      {activeTab === 'users' && (
        <AdminManageUsers
          currentUser={profile}
          routeSegment={routeInfo.segment}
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