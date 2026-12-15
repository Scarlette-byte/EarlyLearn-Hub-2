import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { Navigate, useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { supabase } from '../lib/supabaseClient';
import { PARENT_TAB_TO_PATH, resolveParentRoute } from '../lib/routes.js';
import { fetchStudentDashboardSummary } from '../lib/dashboardService.js';
import { dedupeInFlight, invalidateCache, isAuthStatusOrError } from '../lib/requestGuard.js';
import { getChildDisplayName, fetchLinkedChildrenForParent } from '../lib/childNameHelper.js';
import {
  computeChildAge,
  formatAgeLabel,
  formatAgeLongLabel,
  formatBirthdateDisplay,
  MIN_CHILD_BIRTHDATE,
  getTodayLocalIso,
} from '../lib/age.js';
import ParentOnboarding from '../components/ParentOnboarding.jsx';
import DashboardLayout from '../components/DashboardLayout.jsx';
import { BILINGUAL_CATEGORIES, playAudioWord } from '../lib/studentLearningData.js';
import { CategoryBadge } from '../components/Category3DBadges.jsx';
import Icon, { resolveCategoryIconKey } from '../components/Icons.jsx';
import { PlayfulIcon, KidIllustration, CountingVisual } from '../components/KidIllustrations.jsx';
import PineappleLogo from '../components/PineappleLogo.jsx';
import NotificationBell from '../components/NotificationBell.jsx';
import NotificationEmailSettings from '../components/NotificationEmailSettings.jsx';
import { feedback, Modal } from '../components/ui/index.js';
import {
  getDefaultTeacherForBarangay,
  syncStudentLogin,
  cleanStudentName,
  getParentChildAssessment,
} from '../lib/learnersService.js';
import { isAuthenticSupabaseMaterial, getCleanTeacherModulesList } from '../lib/curriculumData.js';
import {
  validateActivityFile,
  isVideoItem,
  isImageItem,
  isPdfItem,
  getEmbeddedVideoUrl,
  saveMediaBlobToIndexedDB,
  resolveViewableMediaUrl,
} from '../lib/mediaStorage.js';
import {
  fetchParentAssignedActivities,
  fetchChildProgressOverview,
  fetchChildSubmissionsHistory,
  submitChildActivityWithFile,
  formatFriendlyProgressError,
  getSkillLevelMeta,
} from '../lib/progressFlowService.js';
import ParentProgressView from '../components/parent/ParentProgressView.jsx';
import ParentAssignedActivitiesList from '../components/parent/ParentAssignedActivitiesList.jsx';

const PALETTES = [
  'bg-coral', // coral red
  'bg-turquoise', // turquoise
  'bg-sun text-[#4A3F1A]', // sunshine yellow - dark text for contrast
  'bg-leaf', // grass green
  'bg-purple', // soft purple
  'bg-orange', // warm orange
];

export default function StudentDashboard({ profile }) {
  const navigate = useNavigate();
  const location = useLocation();
  const navigationType = useNavigationType();
  const invalidRouteNotifiedRef = useRef('');
  const routeInfo = resolveParentRoute(location.pathname);
  const currentUserId = profile?.id || 'demo-student';

  const [view, setView] = useState('home'); // home | category_detail | content
  const [emailSettingsOpen, setEmailSettingsOpen] = useState(false);
  const [dbStudentSummary, setDbStudentSummary] = useState(null);
  const [studentSummaryLoading, setStudentSummaryLoading] = useState(true);
  const [linkedChildren, setLinkedChildren] = useState([]);
  const [childrenLoading, setChildrenLoading] = useState(true);
  const hasLoadedChildrenRef = useRef(false);
  const legacyAnnouncementsLoadedRef = useRef(false);
  const cachedLegacyAnnouncementsRef = useRef([]);
  const [birthdateModalChild, setBirthdateModalChild] = useState(null);
  const [birthdateDraft, setBirthdateDraft] = useState('');
  const [birthdateSaving, setBirthdateSaving] = useState(false);
  const [birthdateError, setBirthdateError] = useState('');

  const refreshChildren = useCallback(async () => {
    if (!currentUserId || currentUserId === 'demo-student') {
      setLinkedChildren([]);
      hasLoadedChildrenRef.current = true;
      setChildrenLoading(false);
      return;
    }
    if (!hasLoadedChildrenRef.current) {
      setChildrenLoading(true);
    }
    try {
      const rows = await dedupeInFlight(
        `parent-children:${currentUserId}`,
        () => fetchLinkedChildrenForParent(currentUserId),
        { ttlMs: 30_000 }
      );
      setLinkedChildren(rows);
      hasLoadedChildrenRef.current = true;
    } catch (err) {
      if (!isAuthStatusOrError(err) && !hasLoadedChildrenRef.current) {
        setLinkedChildren([]);
      }
    } finally {
      setChildrenLoading(false);
    }
  }, [currentUserId]);

  useEffect(() => {
    refreshChildren();
  }, [refreshChildren]);

  const approvedChildren = useMemo(
    () => linkedChildren.filter((c) => c.approval_status === 'approved'),
    [linkedChildren]
  );

  const selectedChildIdFromUrl = useMemo(() => {
    const params = new URLSearchParams(location.search);
    return params.get('child') || '';
  }, [location.search]);

  const selectedChild = useMemo(() => {
    if (linkedChildren.length === 0) return null;
    if (selectedChildIdFromUrl) {
      const found = linkedChildren.find((c) => c.id === selectedChildIdFromUrl);
      if (found) return found;
    }
    return linkedChildren.find((c) => c.is_primary_contact) || linkedChildren[0];
  }, [linkedChildren, selectedChildIdFromUrl]);

  const handleSelectChild = useCallback(
    (childId) => {
      const params = new URLSearchParams(location.search);
      if (childId) {
        params.set('child', childId);
      } else {
        params.delete('child');
      }
      const qs = params.toString();
      navigate(`${location.pathname}${qs ? `?${qs}` : ''}`, { replace: true });
    },
    [location.pathname, location.search, navigate]
  );

  useEffect(() => {
    const targetStudentId = selectedChild?.id || currentUserId;
    if (!targetStudentId) {
      setStudentSummaryLoading(false);
      return;
    }
    let active = true;
    async function loadSummary() {
      setStudentSummaryLoading(true);
      try {
        const data = await fetchStudentDashboardSummary(targetStudentId);
        if (active) setDbStudentSummary(data);
      } catch {
        // Optional summary view
      } finally {
        if (active) setStudentSummaryLoading(false);
      }
    }
    loadSummary();
    return () => {
      active = false;
    };
  }, [selectedChild?.id, currentUserId]);
  const [backTarget, setBackTarget] = useState('home');
  const navTab = routeInfo.tabKey;
  const setNavTab = useCallback(
    (nextKey) => {
      const target = PARENT_TAB_TO_PATH[nextKey] || '/parent/home';
      const nextUrl = `${target}${location.search || ''}`;
      if (`${location.pathname}${location.search || ''}` !== nextUrl) {
        navigate(nextUrl);
      }
    },
    [location.pathname, location.search, navigate]
  );

  const [progressVisited, setProgressVisited] = useState(() => {
    try {
      return localStorage.getItem(`earlylearn_progress_visited_${currentUserId}`) === '1';
    } catch {
      return false;
    }
  });
  const [linkAnotherChildOpen, setLinkAnotherChildOpen] = useState(false);
  useEffect(() => {
    if (navTab === 'progress' && !progressVisited) {
      setProgressVisited(true);
      try {
        localStorage.setItem(`earlylearn_progress_visited_${currentUserId}`, '1');
      } catch {
        // ignore storage restrictions
      }
    }
  }, [navTab, progressVisited, currentUserId]);

  const [assignedActivities, setAssignedActivities] = useState([]);
  const [assignedActivitiesLoading, setAssignedActivitiesLoading] = useState(false);
  const [childProgressOverview, setChildProgressOverview] = useState(null);
  const [childProgressLoading, setChildProgressLoading] = useState(false);
  const [childProgressError, setChildProgressError] = useState('');
  const loadedProgressChildIdRef = useRef(null);

  const greetingName = useMemo(() => {
    return getChildDisplayName(selectedChild, 'Your child');
  }, [selectedChild]);

  const childFirstName = useMemo(() => {
    return greetingName === 'Your child' ? 'Your child' : greetingName.split(/\s+/)[0];
  }, [greetingName]);

  function mapSubmissionRowsForChild(subRows, childDisplayName) {
    const doneSet = new Set();
    const subMap = {};
    const uploads = [];

    (subRows || []).forEach((s) => {
      const files = Array.isArray(s.submission_files) ? s.submission_files : [];
      const primaryFile = files[0] || null;
      const matId = s.assignments?.material_id || null;
      const title =
        s.assignments?.title ||
        s.assignments?.topics?.title ||
        'Activity Submission';
      const titleKey = title.toLowerCase().trim();
      const rawStatus = String(s.status || 'submitted').toLowerCase();
      const isChecked = rawStatus === 'checked' || rawStatus === 'reviewed' || rawStatus === 'approved';
      const isRedo =
        rawStatus === 'redo_requested' ||
        rawStatus === 'needs_revision' ||
        rawStatus === 'returned';

      const sizeBytes = Number(primaryFile?.file_size_bytes || 0);
      const formattedSize = sizeBytes
        ? sizeBytes >= 1024 * 1024
          ? `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`
          : `${Math.max(1, Math.round(sizeBytes / 1024))} KB`
        : '';

      const subEntry = {
        id: s.id,
        assignment_id: s.assignment_id,
        material_id: matId,
        material_title: title,
        answer_text: s.notes || '',
        file_url: primaryFile?.file_url || null,
        file_name: primaryFile?.file_name || '',
        file_type: primaryFile?.mime_type || '',
        file_size: formattedSize,
        status: rawStatus,
        teacher_checked: isChecked,
        checked_at: s.checked_at || null,
        created_at: s.submitted_at || s.checked_at || null,
      };

      if (matId) {
        doneSet.add(matId);
        subMap[matId] = subEntry;
      }
      if (titleKey) {
        doneSet.add(titleKey);
        subMap[titleKey] = subEntry;
      }

      const categoryLabel = [
        s.assignments?.quarter ? `Quarter ${s.assignments.quarter}` : '',
        s.assignments?.week_label || s.assignments?.topics?.title || '',
      ]
        .filter(Boolean)
        .join(' • ') || 'Curriculum Activity';

      const dateRaw = s.submitted_at || s.checked_at || null;
      const uploadedAt = dateRaw
        ? new Date(dateRaw).toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
          })
        : 'Recent';

      uploads.push({
        id: s.id,
        assignmentId: s.assignment_id,
        studentId: s.student_id,
        studentName: childDisplayName,
        title,
        category: categoryLabel,
        note: s.notes || '',
        feedback: s.feedback || '',
        redoReason: s.redo_reason || '',
        mediaUrl: primaryFile?.file_url || null,
        fileName: primaryFile?.file_name || '',
        fileType: primaryFile?.mime_type || '',
        fileSize: formattedSize,
        uploadedAt,
        teacherChecked: isChecked,
        rawStatus,
        status: isChecked
          ? 'Checked by Teacher'
          : isRedo
            ? 'Redo Requested'
            : 'Submitted • Waiting for Teacher',
      });
    });

    return { doneSet, subMap, uploads };
  }

  const loadCurriculumFlowForChild = useCallback(async () => {
    const childId = selectedChild?.id;
    if (!childId || selectedChild?.approval_status !== 'approved') {
      loadedProgressChildIdRef.current = null;
      setAssignedActivities([]);
      setChildProgressOverview(null);
      setStudentUploads([]);
      setCompletedIds(new Set());
      setSubmissionsByMaterial({});
      setChildProgressError('');
      return;
    }
    const isInitialForChild = loadedProgressChildIdRef.current !== childId;
    if (isInitialForChild) {
      setAssignedActivitiesLoading(true);
      setChildProgressLoading(true);
    }
    setChildProgressError('');
    try {
      const [asgs, ov, subHistory] = await dedupeInFlight(
        `parent-curriculum-flow:${childId}`,
        () =>
          Promise.all([
            fetchParentAssignedActivities(childId),
            fetchChildProgressOverview(childId),
            fetchChildSubmissionsHistory(childId),
          ]),
        { ttlMs: 30_000 }
      );
      setAssignedActivities(asgs || []);
      setChildProgressOverview(ov || null);
      const { doneSet, subMap, uploads } = mapSubmissionRowsForChild(subHistory, greetingName);
      setCompletedIds(doneSet);
      setSubmissionsByMaterial(subMap);
      setStudentUploads(uploads);
      loadedProgressChildIdRef.current = childId;
    } catch (err) {
      setChildProgressError(err.message || 'Could not load child learning progress.');
    } finally {
      setAssignedActivitiesLoading(false);
      setChildProgressLoading(false);
    }
  }, [selectedChild?.id, selectedChild?.approval_status, greetingName]);

  useEffect(() => {
    if (!routeInfo.valid && invalidRouteNotifiedRef.current !== location.pathname) {
      invalidRouteNotifiedRef.current = location.pathname;
      feedback.info({
        title: 'Page Not Found',
        message: "That page doesn't exist, so we brought you to Home.",
      });
    }
  }, [routeInfo.valid, location.pathname]);

  useEffect(() => {
    const key = `earlylearn_parent_scroll_${location.key || location.pathname}`;
    const onScroll = () => {
      try {
        sessionStorage.setItem(key, String(window.scrollY || 0));
      } catch {}
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [location.key, location.pathname]);

  useEffect(() => {
    const key = `earlylearn_parent_scroll_${location.key || location.pathname}`;
    if (navigationType === 'POP') {
      try {
        window.scrollTo(0, Number(sessionStorage.getItem(key) || 0));
        return;
      } catch {}
    }
    window.scrollTo(0, 0);
  }, [location.pathname, location.key, navigationType]);

  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const parentFirstName = useMemo(() => {
    const clean = cleanStudentName(profile?.full_name || '');
    return clean ? clean.split(/\s+/)[0] : 'Parent';
  }, [profile?.full_name]);

  const parentInitials = useMemo(() => {
    const clean = cleanStudentName(profile?.full_name || '');
    const parts = clean ? clean.split(/\s+/).filter(Boolean) : [];
    if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return 'PA';
  }, [profile?.full_name]);

  const studentBarangay = profile?.barangay || profile?.user_metadata?.barangay || '';

  // Class adviser information linked to this student
  const adviserInfo = useMemo(() => {
    let adviser =
      profile?.adviser_name ||
      profile?.user_metadata?.adviser_name ||
      profile?.user_metadata?.teacher_name ||
      '';
    let cdc =
      profile?.cdc_name ||
      profile?.user_metadata?.cdc_name ||
      '';

    if (!adviser && currentUserId) {
      try {
        const cached = localStorage.getItem(`earlylearn_student_adviser_${currentUserId}`);
        if (cached) {
          const parsed = JSON.parse(cached);
          if (parsed.adviser_name) adviser = parsed.adviser_name;
          if (parsed.cdc_name) cdc = parsed.cdc_name;
        }
      } catch {
        // ignore
      }
    }

    if (!adviser && studentBarangay) {
      const defaultTch = getDefaultTeacherForBarangay(studentBarangay);
      if (defaultTch) {
        adviser = defaultTch.full_name;
        cdc = defaultTch.cdc_name || `${studentBarangay} Child Development Center`;
      }
    }

    return {
      adviserName: adviser || 'Day Care Teacher',
      cdcName: cdc || (studentBarangay ? `${studentBarangay} Child Development Center` : 'Child Development Center'),
      barangay: studentBarangay,
    };
  }, [profile, currentUserId, studentBarangay]);

  const [announcements, setAnnouncements] = useState([]);
  const [categories] = useState(BILINGUAL_CATEGORIES);

  // Completed teacher activity IDs
  const [completedIds, setCompletedIds] = useState(() => {
    try {
      const saved = localStorage.getItem(`earlylearn_done_${currentUserId}`);
      return saved ? new Set(JSON.parse(saved)) : new Set();
    } catch {
      return new Set();
    }
  });

  // Selected Category Detail state
  const [currentCategory, setCurrentCategory] = useState(null);
  const [selectedStory, setSelectedStory] = useState(null);
  const [activeFlashcardIndex, setActiveFlashcardIndex] = useState(null);
  const [storyLanguageTab, setStoryLanguageTab] = useState('both'); // 'both' | 'en' | 'bis'

  // Content view state (doing a teacher activity)
  const [currentMaterial, setCurrentMaterial] = useState(null);
  const [answer, setAnswer] = useState('');
  const [activityFilePreview, setActivityFilePreview] = useState(null);
  const [activityFileName, setActivityFileName] = useState('');
  const [activityFileType, setActivityFileType] = useState('');
  const [activityFileSize, setActivityFileSize] = useState('');
  const [submittingAnswer, setSubmittingAnswer] = useState(false);
  const [doneMsg, setDoneMsg] = useState({ text: '', error: false });
  const [submitted, setSubmitted] = useState(false);
  const [submissionsByMaterial, setSubmissionsByMaterial] = useState({});

  // Activities sub-tab view: 'teacher' | 'student_uploads'
  const [activityTab, setActivityTab] = useState('teacher');

  // Student's own uploaded activities & artworks (DB-backed per selectedChild)
  const [studentUploads, setStudentUploads] = useState([]);

  // Student upload modal state
  const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);
  const [uploadAssignmentId, setUploadAssignmentId] = useState('');
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadCategory, setUploadCategory] = useState('Colors / Mga Kolor');
  const [uploadNote, setUploadNote] = useState('');
  const [uploadFileObj, setUploadFileObj] = useState(null);
  const [uploadFilePreview, setUploadFilePreview] = useState(null);
  const [uploadFileName, setUploadFileName] = useState('');
  const [uploadFileType, setUploadFileType] = useState('');
  const [uploadFileSize, setUploadFileSize] = useState('');
  const [uploadFileDisplayUrl, setUploadFileDisplayUrl] = useState(null);
  const [activityFileObj, setActivityFileObj] = useState(null);
  const [activityFileDisplayUrl, setActivityFileDisplayUrl] = useState(null);
  const [resolvedTeacherMediaUrl, setResolvedTeacherMediaUrl] = useState(null);
  const [resolvedCardVideoUrls, setResolvedCardVideoUrls] = useState({});
  const [videoPlaybackBroken, setVideoPlaybackBroken] = useState(false);
  const [studentPreviewModal, setStudentPreviewModal] = useState(null);
  const [studentPreviewBlobUrl, setStudentPreviewBlobUrl] = useState(null);
  const [uploadMsg, setUploadMsg] = useState({ text: '', type: '' });
  const [uploading, setUploading] = useState(false);

  // Resolve teacher's posted file/video URL when currentMaterial changes
  useEffect(() => {
    let active = true;
    setVideoPlaybackBroken(false);
    if (!currentMaterial?.content_url && !currentMaterial?.file_name && !currentMaterial?.title) {
      setResolvedTeacherMediaUrl(null);
      return;
    }
    resolveViewableMediaUrl(
      currentMaterial?.content_url,
      currentMaterial?.file_name,
      currentMaterial?.title
    ).then((resolved) => {
      if (active) setResolvedTeacherMediaUrl(resolved || null);
    });
    return () => {
      active = false;
    };
  }, [currentMaterial]);

  // Helper to relink/cache a teacher video file if an older upload's browser blob expired
  const handleRelinkTeacherVideo = useCallback(async (activityItem, file) => {
    if (!file || !activityItem) return;
    try {
      const idbKey = await saveMediaBlobToIndexedDB(file, activityItem.title || '');
      const blobUrl = URL.createObjectURL(file);
      setResolvedCardVideoUrls((prev) => ({ ...prev, [activityItem.id]: blobUrl }));
      if (currentMaterial?.id === activityItem.id) {
        setResolvedTeacherMediaUrl(blobUrl);
        setVideoPlaybackBroken(false);
      }

      try {
        const localMods = JSON.parse(localStorage.getItem('earlylearn_teacher_modules') || '[]');
        const updatedMods = localMods.map((m) =>
          m.id === activityItem.id || m.title === activityItem.title
            ? { ...m, content_url: idbKey || m.content_url, file_name: file.name }
            : m
        );
        localStorage.setItem('earlylearn_teacher_modules', JSON.stringify(updatedMods));
      } catch { }
    } catch { }
  }, [currentMaterial]);

  // Resolve student's attached file/video URL when activityFilePreview changes
  useEffect(() => {
    let active = true;
    if (!activityFilePreview && !activityFileName) {
      setActivityFileDisplayUrl(null);
      return;
    }
    resolveViewableMediaUrl(activityFilePreview, activityFileName).then((resolved) => {
      if (active) setActivityFileDisplayUrl(resolved || activityFilePreview);
    });
    return () => {
      active = false;
    };
  }, [activityFilePreview, activityFileName]);

  const handleOpenStudentPreviewModal = useCallback(async (item) => {
    setStudentPreviewModal(item);
    if (item?.fileUrl || item?.fileName) {
      const resolved = await resolveViewableMediaUrl(item.fileUrl, item.fileName);
      setStudentPreviewBlobUrl(resolved || item.fileUrl);
    } else {
      setStudentPreviewBlobUrl(null);
    }
  }, []);

  // Helper to open or download data:/idb: URLs and external URLs reliably across devices
  const handleOpenOrDownloadFile = useCallback(async (fileUrl, fileName, mode = 'view') => {
    if (!fileUrl && !fileName) return;
    const resolvedUrl = (await resolveViewableMediaUrl(fileUrl, fileName)) || fileUrl;
    if (!resolvedUrl) return;
    if (resolvedUrl.startsWith('data:')) {
      try {
        const parts = resolvedUrl.split(',');
        const mimeMatch = parts[0].match(/:(.*?);/);
        const mime = mimeMatch ? mimeMatch[1] : 'application/octet-stream';
        const bstr = atob(parts[1]);
        let n = bstr.length;
        const u8arr = new Uint8Array(n);
        while (n--) {
          u8arr[n] = bstr.charCodeAt(n);
        }
        const blob = new Blob([u8arr], { type: mime });
        const blobUrl = URL.createObjectURL(blob);
        if (mode === 'download') {
          const link = document.createElement('a');
          link.href = blobUrl;
          link.download = fileName || 'activity-file';
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
        } else {
          window.open(blobUrl, '_blank', 'noopener,noreferrer');
        }
        setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
        return;
      } catch (err) {
        console.warn('Fallback opening data URL:', err);
      }
    }
    if (mode === 'download') {
      const link = document.createElement('a');
      link.href = resolvedUrl;
      link.download = fileName || 'activity-file';
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } else {
      window.open(resolvedUrl, '_blank', 'noopener,noreferrer');
    }
  }, []);

  // Teacher-uploaded modules from localStorage & Supabase
  const [teacherUploadedModules, setTeacherUploadedModules] = useState(() => {
    return getCleanTeacherModulesList();
  });

  const [dbMaterials, setDbMaterials] = useState([]);

  async function handleLogout() {
    await feedback.withLoader(async () => {
      await supabase.auth.signOut();
      navigate('/login', { replace: true });
    }, 'Signing out...');
  }

  // --- Load Announcements from Supabase `announcements` (RLS-scoped to linked child & class) ---
  const loadAnnouncements = useCallback(async () => {
    if (!approvedChildren.length) {
      setAnnouncements([]);
      return;
    }

    const merged = [];
    const seenIds = new Set();
    const childIds = new Set(approvedChildren.map((c) => String(c.id)));
    const childNameById = new Map(
      approvedChildren.map((c) => [String(c.id), getChildDisplayName(c, 'Your child')])
    );

    // 1. Authoritative Supabase `public.announcements` (RLS enforces child & class ownership)
    try {
      const data = await dedupeInFlight(
        `parent-announcements:${currentUserId}`,
        async () => {
          const { data: rows, error } = await supabase
            .from('announcements')
            .select('id, title, body, class_id, cdc_id, author_id, target_type, target_student_id, created_at')
            .order('created_at', { ascending: false })
            .limit(20);
          if (error) throw error;
          return rows || [];
        },
        { ttlMs: 30_000 }
      );

      if (Array.isArray(data)) {
        data.forEach((a) => {
          if (!a?.id || seenIds.has(a.id)) return;
          if (a.target_type === 'student' && a.target_student_id && !childIds.has(String(a.target_student_id))) {
            return;
          }
          seenIds.add(a.id);
          const isPersonal = a.target_type === 'student' && Boolean(a.target_student_id);
          merged.push({
            id: a.id,
            title: a.title,
            message: a.body || '',
            target_type: isPersonal ? 'student' : a.target_type || 'class',
            target_student_id: a.target_student_id || 'all',
            target_student_name: isPersonal
              ? childNameById.get(String(a.target_student_id)) || 'Your child'
              : 'All Class Learners',
            created_at: a.created_at,
          });
        });
      }
    } catch { }

    // 2. Legacy `materials` `[TEACHER_ANNOUNCEMENT]` fallback (runs at most ONCE per mount)
    if (!legacyAnnouncementsLoadedRef.current && approvedChildren.length > 0) {
      legacyAnnouncementsLoadedRef.current = true;
      try {
        const { data: matAnns, error: matErr } = await supabase
          .from('materials')
          .select('id, title, content_text, created_by, created_at')
          .ilike('title', '[TEACHER_ANNOUNCEMENT]%')
          .order('created_at', { ascending: false })
          .limit(10);

        if (!matErr && Array.isArray(matAnns)) {
          cachedLegacyAnnouncementsRef.current = matAnns;
        }
      } catch {}
    }

    (cachedLegacyAnnouncementsRef.current || []).forEach((row) => {
      try {
        const parsed = JSON.parse(row.content_text || '{}');
        if (!parsed?.__teacher_announcement || !parsed.title) return;
        const tId = parsed.target_student_id;
        const isSpecific = tId && tId !== 'all';
        if (isSpecific && !childIds.has(String(tId))) return;
        const key = `${String(parsed.title).trim().toLowerCase()}::${String(parsed.message || '').trim().toLowerCase()}`;
        const duplicate = merged.some(
          (m) => `${String(m.title).trim().toLowerCase()}::${String(m.message || '').trim().toLowerCase()}` === key
        );
        if (!duplicate) {
          merged.push({
            id: parsed.id || row.id,
            title: parsed.title || row.title.replace(/^\[TEACHER_ANNOUNCEMENT\]\s*/, ''),
            message: parsed.message || '',
            target_type: isSpecific ? 'student' : 'class',
            target_student_id: tId || 'all',
            target_student_name: isSpecific
              ? childNameById.get(String(tId)) || parsed.target_student_name || 'Your child'
              : 'All Class Learners',
            created_at: parsed.created_at || row.created_at,
          });
        }
      } catch {}
    });

    merged.sort(
      (a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
    );
    setAnnouncements(merged.slice(0, 10));
  }, [approvedChildren]);

  const selectedChildTeacherId = useMemo(() => {
    const enr = (selectedChild?.enrollments || []).find((e) => e?.status === 'active' && e?.classes?.teacher_id)
      || (selectedChild?.enrollments || [])[0];
    return enr?.classes?.teacher_id || profile?.teacher_id || profile?.assigned_teacher_id || null;
  }, [selectedChild, profile?.teacher_id, profile?.assigned_teacher_id]);

  // --- Load Supabase Materials (Scoped strictly to linked teacher, only after children resolve) ---
  const loadDbMaterials = useCallback(async () => {
    if (childrenLoading || approvedChildren.length === 0) {
      if (!childrenLoading) setDbMaterials([]);
      return;
    }
    try {
      const data = await dedupeInFlight(
        `parent-materials:${selectedChildTeacherId || currentUserId}`,
        async () => {
          let q = supabase
            .from('materials')
            .select('id, title, type, category_id, age_range, status, content_url, content_text, created_by, teacher_id, created_at, categories(id, name, icon)')
            .eq('status', 'approved')
            .not('title', 'like', '[MSWD_ASSIGNMENT]%')
            .not('title', 'like', '[TEACHER_PROFILE_SYNC]%')
            .not('title', 'like', '[ECCD_ASSESSMENT]%')
            .not('title', 'like', '[TEACHER_ANNOUNCEMENT]%')
            .not('title', 'like', '[MEDIA_CHUNK]%')
            .order('created_at', { ascending: false });

          if (selectedChildTeacherId) {
            q = q.or(`teacher_id.eq.${selectedChildTeacherId},created_by.eq.${selectedChildTeacherId}`);
          }

          const { data: rows, error } = await q;
          if (error) throw error;
          return rows || [];
        },
        { ttlMs: 45_000 }
      );
      setDbMaterials(data.filter((m) => isAuthenticSupabaseMaterial(m)));
    } catch {
      // keep previous materials on transient failure
    }
  }, [approvedChildren.length, childrenLoading, currentUserId, selectedChildTeacherId]);

  // --- Load Child Submissions from Supabase (DB-backed per selected child) ---
  const loadStudentSubmissions = useCallback(async () => {
    const childId = selectedChild?.id;
    if (!childId || selectedChild?.approval_status !== 'approved') return;
    try {
      const rows = await fetchChildSubmissionsHistory(childId);
      const { doneSet, subMap, uploads } = mapSubmissionRowsForChild(rows, greetingName);
      setCompletedIds(doneSet);
      setSubmissionsByMaterial(subMap);
      setStudentUploads(uploads);
    } catch (err) {
      console.warn('Could not refresh child submissions:', err);
    }
  }, [selectedChild?.id, selectedChild?.approval_status, greetingName]);

  // Child's latest ECCD 4-Domain Developmental Assessment (read-only for parents, strictly scoped to this child)
  const [myChildAssessment, setMyChildAssessment] = useState(null);

  const loadChildAssessment = useCallback(async () => {
    try {
      const approvalStatus =
        profile?.approval_status || profile?.user_metadata?.approval_status || 'approved';
      const latest = await getParentChildAssessment({
        userId: currentUserId,
        childName: greetingName,
        barangay: studentBarangay,
        cdcName: adviserInfo?.cdcName || profile?.cdc_name || '',
        approvalStatus,
      });
      setMyChildAssessment(latest);
    } catch {
      setMyChildAssessment(null);
    }
  }, [currentUserId, greetingName, studentBarangay, adviserInfo?.cdcName, profile]);

  // Automatically refresh developmental assessment when the parent opens "My Child" tab
  useEffect(() => {
    if (navTab === 'my_child') {
      loadChildAssessment();
    }
  }, [navTab, loadChildAssessment]);

  const approvedChildCount = approvedChildren.length;
  const selectedChildId = selectedChild?.id || null;
  const selectedChildApproval = selectedChild?.approval_status || null;

  // Load announcements & materials when approved children or linked teacher changes
  useEffect(() => {
    if (childrenLoading || approvedChildCount === 0) return;
    loadAnnouncements();
    loadDbMaterials();
  }, [childrenLoading, approvedChildCount, selectedChildTeacherId, loadAnnouncements, loadDbMaterials]);

  // Load child curriculum activities, progress overview & assessment when selected child changes
  useEffect(() => {
    loadCurriculumFlowForChild();
    if (selectedChildId && selectedChildApproval === 'approved') {
      loadChildAssessment();
    }
  }, [selectedChildId, selectedChildApproval, loadCurriculumFlowForChild, loadChildAssessment]);

  const syncHandlersRef = useRef({});
  syncHandlersRef.current = {
    refreshChildren,
    loadAnnouncements,
    loadDbMaterials,
    loadStudentSubmissions,
    loadChildAssessment,
    loadCurriculumFlowForChild,
  };

  // Listen to localStorage & shared DashboardLayout Realtime events without polling or re-subscribing
  useEffect(() => {
    syncStudentLogin(null, profile);

    function handleStorageChange(e) {
      if (e.key === 'earlylearn_teacher_modules') {
        setTeacherUploadedModules(getCleanTeacherModulesList());
      }
      if (e.key === 'earlylearn_announcements') {
        syncHandlersRef.current.loadAnnouncements();
      }
      if (e.key === 'earlylearn_teacher_eccd_assessments') {
        syncHandlersRef.current.loadChildAssessment();
      }
    }
    function handleModulesEvent() {
      setTeacherUploadedModules(getCleanTeacherModulesList());
      syncHandlersRef.current.loadDbMaterials();
      syncHandlersRef.current.loadStudentSubmissions();
      syncHandlersRef.current.loadAnnouncements();
      syncHandlersRef.current.loadCurriculumFlowForChild();
    }
    function handleAnnouncementsEvent() {
      syncHandlersRef.current.loadAnnouncements();
    }
    function handleAssessmentsEvent() {
      syncHandlersRef.current.loadChildAssessment();
    }
    function handleRealtimeSync(e) {
      const table = e?.detail?.table;
      if (table === 'materials') {
        syncHandlersRef.current.loadDbMaterials();
      } else if (table === 'announcements') {
        syncHandlersRef.current.loadAnnouncements();
      } else if (table === 'students' || table === 'student_parents' || table === 'enrollments') {
        syncHandlersRef.current.refreshChildren();
      } else if (table === 'eccd_assessments') {
        syncHandlersRef.current.loadChildAssessment();
      } else if (table === 'submissions') {
        syncHandlersRef.current.loadStudentSubmissions();
        syncHandlersRef.current.loadCurriculumFlowForChild();
      } else if (
        table === 'assignments' ||
        table === 'topic_skill_ratings' ||
        table === 'submission_teacher_feedback' ||
        table === 'student_badges'
      ) {
        syncHandlersRef.current.loadCurriculumFlowForChild();
      }
    }

    window.addEventListener('storage', handleStorageChange);
    window.addEventListener('earlylearn_modules_updated', handleModulesEvent);
    window.addEventListener('earlylearn_announcements_updated', handleAnnouncementsEvent);
    window.addEventListener('earlylearn_assessments_updated', handleAssessmentsEvent);
    window.addEventListener('earlylearn_realtime_sync', handleRealtimeSync);

    return () => {
      window.removeEventListener('storage', handleStorageChange);
      window.removeEventListener('earlylearn_modules_updated', handleModulesEvent);
      window.removeEventListener('earlylearn_announcements_updated', handleAnnouncementsEvent);
      window.removeEventListener('earlylearn_assessments_updated', handleAssessmentsEvent);
      window.removeEventListener('earlylearn_realtime_sync', handleRealtimeSync);
    };
  }, [currentUserId, profile]);

  // -------------------------------------------------------------------------
  // "MY ACTIVITIES": STRICTLY BASED ON:
  // 1) Teacher complied & uploaded activity
  // 2) MSWD Admin approved it
  // 3) Teacher posted it to this specific Student Dashboard (or their CDC class)
  // -------------------------------------------------------------------------
  const teacherActivities = useMemo(() => {
    if (approvedChildren.length === 0) return [];
    const list = [];
    const seenByTitle = new Map();

    const studentTeacherName = (adviserInfo?.adviserName || '').trim().toLowerCase();
    const studentBarangayLower = (studentBarangay || profile?.barangay || '').trim().toLowerCase();
    const studentCdcLower = (adviserInfo?.cdcName || profile?.cdc_name || '').trim().toLowerCase();
    const studentTeacherId = selectedChildTeacherId;
    const studentNameLower = (greetingName || '').trim().toLowerCase();

    // Helper: checks whether an activity belongs strictly to THIS student's linked teacher/CDC
    const isActivityForMyTeacher = (mTeacherId, mTeacherName, mCdcName, mBarangay) => {
      if (studentTeacherId) {
        if (mTeacherId && String(studentTeacherId).trim() === String(mTeacherId).trim()) {
          return true;
        }
        return false;
      }

      if (!studentTeacherName && !studentBarangayLower && !studentCdcLower) {
        return false;
      }

      const normModTeacher = (mTeacherName || '').toLowerCase().trim();
      if (
        studentTeacherName &&
        normModTeacher &&
        (normModTeacher.includes(studentTeacherName) || studentTeacherName.includes(normModTeacher))
      ) {
        return true;
      }

      const normModCdc = (mCdcName || '').toLowerCase().trim();
      if (
        studentCdcLower &&
        normModCdc &&
        (normModCdc === studentCdcLower ||
          normModCdc.includes(studentCdcLower) ||
          studentCdcLower.includes(normModCdc))
      ) {
        return true;
      }

      const normModBrgy = (mBarangay || '').toLowerCase().trim();
      if (studentBarangayLower && normModBrgy && normModBrgy === studentBarangayLower) {
        return true;
      }

      return false;
    };

    const fullStudentClean = cleanStudentName(profile?.full_name || '').toLowerCase().trim();

    const matchesStudentTarget = (targetId, targetName, mTeacherId, mTeacherName, mCdcName, mBarangay) => {
      if (targetId && targetId !== 'all') {
        if (String(targetId) === String(currentUserId)) return true;
        const normTargetName = cleanStudentName(targetName || '').toLowerCase().trim();
        if (
          normTargetName &&
          !normTargetName.startsWith('all class') &&
          ((studentNameLower && normTargetName.includes(studentNameLower)) ||
            (fullStudentClean &&
              (normTargetName === fullStudentClean ||
                normTargetName.includes(fullStudentClean) ||
                fullStudentClean.includes(normTargetName))))
        ) {
          return true;
        }
        return false;
      }
      return isActivityForMyTeacher(mTeacherId, mTeacherName, mCdcName, mBarangay);
    };

    // 1. Load from Supabase dbMaterials first so cross-device IDs & files are primary
    (dbMaterials || []).forEach((m) => {
      if (
        m.title &&
        !m.title.startsWith('[MSWD_ASSIGNMENT]') &&
        !m.title.startsWith('[TEACHER_ANNOUNCEMENT]') &&
        !m.title.startsWith('[MEDIA_CHUNK]') &&
        !m.title.startsWith('[ECCD_ASSESSMENT]')
      ) {
        let meta = {};
        let cleanDescription = m.content_text || '';
        if (m.content_text && m.content_text.trim().startsWith('{')) {
          try {
            const parsed = JSON.parse(m.content_text);
            if (parsed && parsed.__metadata) {
              meta = parsed;
              cleanDescription = parsed.description || '';
            }
          } catch { }
        }

        if (meta.is_deleted) return;

        const isPostedToStudent =
          meta.posted_to_students === true ||
          (m.status === 'approved' && meta.posted_to_students !== false);

        const isTargetedToMe = matchesStudentTarget(
          meta.target_student_id,
          meta.target_student_name,
          m.created_by,
          meta.teacher_name,
          meta.cdc_name,
          meta.barangay
        );

        const titleKey = m.title.toLowerCase().trim();
        if (isPostedToStudent && isTargetedToMe && !seenByTitle.has(titleKey)) {
          const item = {
            id: m.id,
            title: m.title,
            category_id: m.category_id,
            category_name: meta.sub_theme || meta.theme || m.categories?.name || 'Class Activity',
            type: 'activity',
            module_type: meta.module_type || m.type || 'activity',
            icon: resolveCategoryIconKey(m.categories?.icon, 'pencil'),
            content_text: cleanDescription || 'Teacher-assigned learning activity.',
            content_url: m.content_url || null,
            file_name: meta.file_name || '',
            file_type: meta.file_type || '',
            file_size: meta.file_size || '',
            teacher_name: meta.teacher_name || 'CDC Teacher',
            cdc_name: meta.cdc_name || '',
            target_student_name: meta.target_student_name || null,
            created_at: meta.posted_at || m.created_at,
          };
          seenByTitle.set(titleKey, item);
          list.push(item);
        }
      }
    });

    // 2. Merge localStorage teacherUploadedModules (filling in any local file data or local-only items)
    (teacherUploadedModules || []).forEach((m) => {
      if (m.is_deleted) return;
      const isActualTeacherUpload =
        m.is_custom_teacher_upload === true ||
        (m.id && m.id.startsWith('mod-') && !m.id.match(/^mod-0[1-9]/)) ||
        (m.teacher_id && m.teacher_id !== 'system');

      // 1. MSWD Approval Gate
      const isApproved =
        (m.status === 'Approved' || m.status === 'approved' || m.verified_by_mswd === true) &&
        m.status !== 'Rejected' &&
        m.status !== 'Needs Revision';

      // 2. Teacher Post-Approval Gate: Teacher must post the approved activity to the Student Dashboard
      const isPostedToStudent = m.posted_to_students === true;

      const isTargetedToMe = matchesStudentTarget(
        m.target_student_id,
        m.target_student_name,
        m.teacher_id,
        m.teacher_name,
        m.cdc_name,
        m.barangay
      );

      if (isActualTeacherUpload && isApproved && isPostedToStudent && isTargetedToMe && m.title) {
        const titleKey = m.title.toLowerCase().trim();
        if (seenByTitle.has(titleKey)) {
          const existing = seenByTitle.get(titleKey);
          if (!existing.content_url && m.content_url) existing.content_url = m.content_url;
          if (!existing.file_name && m.file_name) existing.file_name = m.file_name;
          if (!existing.file_type && m.file_type) existing.file_type = m.file_type;
          if (!existing.file_size && m.file_size) existing.file_size = m.file_size;
          if (!existing.module_type && m.module_type) existing.module_type = m.module_type;
        } else {
          const item = {
            id: m.id,
            title: m.title,
            category_id: m.category_id,
            category_name: m.sub_theme || m.theme || m.category_name || 'Class Activity',
            type: 'activity',
            module_type: m.module_type || m.type || 'activity',
            icon: 'pencil',
            content_text: m.description || m.content_text || 'Teacher-guided early childhood activity.',
            content_url: m.content_url || null,
            file_name: m.file_name || '',
            file_type: m.file_type || '',
            file_size: m.file_size || '',
            teacher_name: m.teacher_name || 'CDC Teacher',
            cdc_name: m.cdc_name || '',
            target_student_name: m.target_student_name || null,
            created_at: m.posted_at || m.upload_date || 'Recent',
          };
          seenByTitle.set(titleKey, item);
          list.push(item);
        }
      }
    });

    return list;
  }, [teacherUploadedModules, dbMaterials, adviserInfo, studentBarangay, profile, currentUserId, greetingName]);

  // Resolve playable video URLs for teacher video activities on the Student Dashboard home list
  useEffect(() => {
    let active = true;
    const videoItems = (teacherActivities || []).filter((a) =>
      isVideoItem({
        url: a.content_url,
        file_name: a.file_name,
        file_type: a.file_type,
        module_type: a.module_type,
      })
    );
    if (videoItems.length === 0) return;

    Promise.all(
      videoItems.map(async (item) => {
        const resolved = await resolveViewableMediaUrl(item.content_url, item.file_name, item.title);
        return [item.id, resolved || null];
      })
    ).then((entries) => {
      if (!active) return;
      setResolvedCardVideoUrls((prev) => {
        const next = { ...prev };
        entries.forEach(([id, url]) => {
          if (url) next[id] = url;
        });
        return next;
      });
    });

    return () => {
      active = false;
    };
  }, [teacherActivities]);

  const isActivityCompleted = useCallback(
    (a) => {
      if (!a) return false;
      const titleKey = (a.title || '').toLowerCase().trim();
      return completedIds.has(a.id) || (titleKey && completedIds.has(titleKey));
    },
    [completedIds]
  );

  const pendingTeacherActivities = useMemo(() => {
    return teacherActivities.filter((a) => !isActivityCompleted(a));
  }, [teacherActivities, isActivityCompleted]);

  const completedTeacherActivities = useMemo(() => {
    return teacherActivities.filter((a) => isActivityCompleted(a));
  }, [teacherActivities, isActivityCompleted]);

  // Helper to check if a specific teacher activity has been checked by the teacher
  const isActivityCheckedByTeacher = useCallback(
    (a) => {
      if (!a) return false;
      const titleKey = (a.title || '').toLowerCase().trim();
      const sub = submissionsByMaterial[a.id] || (titleKey ? submissionsByMaterial[titleKey] : null);
      return Boolean(sub?.teacher_checked || sub?.status === 'checked' || sub?.status === 'reviewed');
    },
    [submissionsByMaterial]
  );

  // Accurate, deduplicated real-time progress count including curriculum assignments
  const { totalCompletedCount, totalTasksCount, progressPct, checkedActivitiesCount } = useMemo(() => {
    const teacherTitleSet = new Set(
      teacherActivities.map((a) => (a.title || '').toLowerCase().trim()).filter(Boolean)
    );
    const assignedTitleSet = new Set(
      assignedActivities.map((a) => (a.title || '').toLowerCase().trim()).filter(Boolean)
    );
    const standaloneUploads = (studentUploads || []).filter((u) => {
      if (u.assignmentId) return false;
      const t = (u.title || '').toLowerCase().trim();
      return t && !teacherTitleSet.has(t) && !assignedTitleSet.has(t);
    });

    const assignedSubmittedStatuses = new Set(['submitted', 'checked', 'reviewed', 'approved']);
    const assignedCheckedStatuses = new Set(['checked', 'reviewed', 'approved']);
    const assignedDone = assignedActivities.filter((a) =>
      assignedSubmittedStatuses.has(String(a.submission?.status || '').toLowerCase())
    ).length;
    const assignedChecked = assignedActivities.filter((a) =>
      assignedCheckedStatuses.has(String(a.submission?.status || '').toLowerCase())
    ).length;

    const completedCount = completedTeacherActivities.length + assignedDone + standaloneUploads.length;
    const tasksCount = teacherActivities.length + assignedActivities.length + standaloneUploads.length;
    const pct = tasksCount > 0 ? Math.min(100, Math.round((completedCount / tasksCount) * 100)) : 0;

    const checkedTeacher = completedTeacherActivities.filter((a) => isActivityCheckedByTeacher(a)).length;
    const checkedStandalone = standaloneUploads.filter(
      (u) => u.teacherChecked || (u.status || '').toLowerCase().includes('checked')
    ).length;

    return {
      totalCompletedCount: completedCount,
      totalTasksCount: tasksCount,
      progressPct: pct,
      checkedActivitiesCount: checkedTeacher + assignedChecked + checkedStandalone,
    };
  }, [teacherActivities, assignedActivities, completedTeacherActivities, studentUploads, isActivityCheckedByTeacher]);

  // --- Category Card Click ---
  function openCategory(cat) {
    setCurrentCategory(cat);
    setSelectedStory(null);
    setActiveFlashcardIndex(null);
    setStoryLanguageTab('both');
    setView('category_detail');
  }

  function openMaterial(m, from) {
    setBackTarget(from);
    setCurrentMaterial(m);
    const titleKey = (m?.title || '').toLowerCase().trim();
    const existingSub = submissionsByMaterial[m?.id] || (titleKey ? submissionsByMaterial[titleKey] : null);
    const existingStatus = String(existingSub?.status || '').toLowerCase();
    const canRedo =
      existingStatus === 'redo_requested' ||
      existingStatus === 'needs_revision' ||
      existingStatus === 'returned';

    setAnswer(existingSub?.answer_text || '');
    setActivityFileObj(null);
    setActivityFilePreview(existingSub?.file_url || null);
    setActivityFileName(existingSub?.file_name || '');
    setActivityFileType(existingSub?.file_type || '');
    setActivityFileSize(existingSub?.file_size || '');
    setDoneMsg(
      existingSub
        ? canRedo
          ? { text: 'Your teacher requested a redo. Attach a new file to resubmit.', error: false }
          : { text: 'Submitted. Waiting for your teacher to check this activity.', error: false }
        : { text: '', error: false }
    );
    setSubmitted(Boolean(existingSub));
    setView('content');
  }

  async function handleActivityFileChange(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const validation = validateActivityFile(file);
    if (!validation.valid) {
      setDoneMsg({ text: validation.error, error: true });
      e.target.value = '';
      return;
    }
    setDoneMsg({ text: '', error: false });
    setActivityFileObj(file);
    setActivityFileName(file.name);
    const ext = file.name.split('.').pop()?.toUpperCase() || 'FILE';
    setActivityFileType(ext);
    const sizeKB = file.size / 1024;
    const sizeFormatted =
      sizeKB >= 1024 ? `${(sizeKB / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(sizeKB))} KB`;
    setActivityFileSize(sizeFormatted);

    const blobPreview = URL.createObjectURL(file);
    setActivityFileDisplayUrl(blobPreview);
    setActivityFilePreview(blobPreview);
    setSubmitted(false);
  }

  async function submitAnswer() {
    const trimmed = answer.trim();
    const titleKey = (currentMaterial.title || '').toLowerCase().trim();
    const existingSub =
      submissionsByMaterial[currentMaterial.id] ||
      (titleKey ? submissionsByMaterial[titleKey] : null);
    const existingStatus = String(existingSub?.status || '').toLowerCase();
    const canRedo =
      existingStatus === 'redo_requested' ||
      existingStatus === 'needs_revision' ||
      existingStatus === 'returned';

    if (existingSub && !canRedo) {
      setDoneMsg({
        text: 'This activity has already been submitted and cannot be updated unless returned by your teacher.',
        error: true,
      });
      return;
    }

    if (!activityFileObj) {
      setDoneMsg({
        text: 'Please attach a photo, video, or activity file before submitting.',
        error: true,
      });
      return;
    }

    if (!selectedChild?.id || selectedChild?.approval_status !== 'approved') {
      const childErr = 'Your child enrollment must be approved by the teacher before submitting activities.';
      setDoneMsg({ text: childErr, error: true });
      feedback.error(childErr);
      return;
    }

    const matchedAssignment =
      assignedActivities.find((a) => a.material_id && a.material_id === currentMaterial.id) ||
      assignedActivities.find((a) => (a.title || '').toLowerCase().trim() === titleKey) ||
      null;

    if (!matchedAssignment) {
      const noAsgMsg =
        'This material is not linked to an active weekly class assignment yet. Please submit under Teacher\'s Uploads -> Assigned Weekly Curriculum Activities.';
      setDoneMsg({ text: noAsgMsg, error: true });
      feedback.error(noAsgMsg);
      return;
    }

    setSubmittingAnswer(true);
    setDoneMsg({ text: '', error: false });

    try {
      await submitChildActivityWithFile({
        assignmentId: matchedAssignment.id,
        studentId: selectedChild.id,
        notes: trimmed,
        file: activityFileObj,
      });

      invalidateCache(`parent-curriculum-flow:${selectedChild.id}`);
      await loadCurriculumFlowForChild();
      setActivityFileObj(null);
      setSubmitted(true);
      setDoneMsg({ text: 'Activity submitted to your teacher!', error: false });
      feedback.success(`Submitted ${currentMaterial.title} for teacher review.`);
    } catch (err) {
      const friendly = formatFriendlyProgressError(err, 'Could not submit activity. Please try again.');
      setDoneMsg({ text: friendly, error: true });
      feedback.error(friendly);
    } finally {
      setSubmittingAnswer(false);
    }
  }

  // --- Student Upload Submission ---
  async function handleFileChange(e) {
    const file = e.target.files?.[0];
    if (file) {
      const validation = validateActivityFile(file);
      if (!validation.valid) {
        setUploadMsg({ text: validation.error, type: 'error' });
        setUploadFileObj(null);
        e.target.value = '';
        return;
      }
      setUploadMsg({ text: '', type: '' });
      setUploadFileObj(file);
      setUploadFileName(file.name);
      const ext = file.name.split('.').pop()?.toUpperCase() || 'FILE';
      setUploadFileType(ext);
      const sizeKB = file.size / 1024;
      const sizeFormatted =
        sizeKB >= 1024 ? `${(sizeKB / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(sizeKB))} KB`;
      setUploadFileSize(sizeFormatted);

      const blobPreview = URL.createObjectURL(file);
      setUploadFileDisplayUrl(blobPreview);
      setUploadFilePreview(blobPreview);
    }
  }

  async function handleStudentUploadSubmit(e) {
    e.preventDefault();
    if (!selectedChild?.id || selectedChild?.approval_status !== 'approved') {
      const msg = 'An approved child enrollment is required before uploading work.';
      setUploadMsg({ text: msg, type: 'error' });
      feedback.error(msg);
      return;
    }

    const openAssignments = assignedActivities.filter((a) => {
      const st = String(a.submission?.status || '').toLowerCase();
      return !st || st === 'redo_requested' || st === 'returned' || st === 'needs_revision';
    });

    const targetAssignmentId =
      uploadAssignmentId || (openAssignments.length === 1 ? openAssignments[0].id : '');

    if (!targetAssignmentId) {
      const msg = openAssignments.length === 0
        ? 'No open assigned activities are waiting for upload right now.'
        : 'Please choose which assigned activity this upload is for.';
      setUploadMsg({ text: msg, type: 'error' });
      feedback.error(msg);
      return;
    }

    if (!uploadFileObj) {
      const msg = 'Please attach a photo, video, or activity file before submitting.';
      setUploadMsg({ text: msg, type: 'error' });
      feedback.error(msg);
      return;
    }

    setUploading(true);
    setUploadMsg({ text: '', type: '' });

    try {
      const noteText = [uploadTitle.trim(), uploadNote.trim()].filter(Boolean).join(' — ');
      await submitChildActivityWithFile({
        assignmentId: targetAssignmentId,
        studentId: selectedChild.id,
        notes: noteText,
        file: uploadFileObj,
      });

      invalidateCache(`parent-curriculum-flow:${selectedChild.id}`);
      await loadCurriculumFlowForChild();
      feedback.success('Submitted activity work to your teacher!');
      setIsUploadModalOpen(false);
      setUploadAssignmentId('');
      setUploadTitle('');
      setUploadNote('');
      setUploadFileObj(null);
      setUploadFilePreview(null);
      setUploadFileDisplayUrl(null);
      setUploadFileName('');
      setUploadFileType('');
      setUploadFileSize('');
      setUploadMsg({ text: '', type: '' });
      setActivityTab('student_uploads');
    } catch (err) {
      const friendly = formatFriendlyProgressError(err, 'Could not upload activity. Please try again.');
      setUploadMsg({ text: friendly, type: 'error' });
      feedback.error(friendly);
    } finally {
      setUploading(false);
    }
  }

  const NAV_ITEMS = [
    { key: 'home', label: 'Home', icon: <Icon name="home" size={16} /> },
    { key: 'my_child', label: 'My Child', icon: <Icon name="child" size={16} /> },
    { key: 'activities', label: 'Activities', icon: <Icon name="clipboard-check" size={16} /> },
    {
      key: 'progress',
      label: 'Progress',
      icon: <Icon name="award" size={16} />,
      badge: progressVisited ? null : 'NEW',
    },
    { key: 'resources', label: 'Resources', icon: <Icon name="book" size={16} /> },
    {
      key: 'messages',
      label: 'Announcements',
      icon: <Icon name="megaphone" size={16} />,
      badge: announcements.length > 0 ? announcements.length : null,
    },
    { key: 'settings', label: 'Settings', icon: <Icon name="settings" size={16} /> },
  ];

  function renderNavIcon(type, isActive) {
    const iconClass = `w-5 h-5 shrink-0 ${isActive ? 'text-white' : 'text-[#7C5CE9]'}`;
    switch (type) {
      case 'home':
        return (
          <svg className={iconClass} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 12l8.954-8.955c.44-.439 1.152-.439 1.591 0L21.75 12M4.5 9.75v10.125c0 .621.504 1.125 1.125 1.125H9.75v-4.875c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125V21h4.125c.621 0 1.125-.504 1.125-1.125V9.75M8.25 21h8.25" />
          </svg>
        );
      case 'child':
        return (
          <svg className={iconClass} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.501 20.118a7.5 7.5 0 0114.998 0A17.933 17.933 0 0112 21.75c-2.676 0-5.216-.584-7.499-1.632z" />
          </svg>
        );
      case 'activities':
        return (
          <svg className={iconClass} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h3.75M9 15h3.75M9 18h3.75m3 .75H18a2.25 2.25 0 002.25-2.25V6.108c0-1.135-.845-2.098-1.976-2.192a48.424 48.424 0 00-1.123-.08m-5.801 0c-.065.21-.1.433-.1.664 0 .414.336.75.75.75h4.5a.75.75 0 00.75-.75 2.25 2.25 0 00-.1-.664m-5.8 0A2.251 2.251 0 0113.5 2.25H15c1.012 0 1.867.668 2.15 1.586m-5.8 0c-.376.023-.75.05-1.124.08C9.095 4.01 8.25 4.973 8.25 6.108V8.25m0 0H4.875c-.621 0-1.125.504-1.125 1.125v11.25c0 .621.504 1.125 1.125 1.125h9.75c.621 0 1.125-.504 1.125-1.125V9.375c0-.621-.504-1.125-1.125-1.125H8.25z" />
          </svg>
        );
      case 'resources':
        return (
          <svg className={iconClass} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 6.042A8.967 8.967 0 006 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 016 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 016-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0018 18a8.967 8.967 0 00-6 2.292m0-14.25v14.25" />
          </svg>
        );
      case 'messages':
        return (
          <svg className={iconClass} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M14.857 17.082a23.848 23.848 0 005.454-1.31A8.967 8.967 0 0118 9.75v-.7V9A6 6 0 006 9v.75a8.967 8.967 0 01-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 01-5.714 0m5.714 0a3 3 0 11-5.714 0" />
          </svg>
        );
      case 'settings':
        return (
          <svg className={iconClass} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.324.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 011.37.49l1.296 2.247a1.125 1.125 0 01-.26 1.431l-1.003.827c-.293.24-.438.613-.431.992a6.759 6.759 0 010 .255c-.007.378.138.75.43.99l1.005.828c.424.35.534.954.26 1.43l-1.298 2.247a1.125 1.125 0 01-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.57 6.57 0 01-.22.128c-.331.183-.581.495-.644.869l-.213 1.28c-.09.543-.56.941-1.11.941h-2.594c-.55 0-1.02-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 01-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 01-1.369-.49l-1.297-2.247a1.125 1.125 0 01.26-1.431l1.004-.827c.292-.24.437-.613.43-.992a6.932 6.932 0 010-.255c.007-.378-.138-.75-.43-.99l-1.004-.828a1.125 1.125 0 01-.26-1.43l1.297-2.247a1.125 1.125 0 011.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.087.22-.128.332-.183.582-.495.644-.869l.214-1.281z" />
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
          </svg>
        );
      default:
        return null;
    }
  }

  function getActivityIcon(title = '', isVid = false) {
    if (isVid) return <PlayfulIcon name="video" size={26} blob={false} label="Video lesson" />;
    const lower = (title || '').toLowerCase();
    if (lower.includes('name') || lower.includes('birthday') || lower.includes('kaadlawan') || lower.includes('cake')) {
      return <PlayfulIcon name="cake" size={26} blob={false} label="Birthday or name activity" />;
    }
    if (lower.includes('color') || lower.includes('drawing') || lower.includes('art') || lower.includes('kolor')) {
      return <PlayfulIcon name="palette" size={26} blob={false} label="Art and colors activity" />;
    }
    if (lower.includes('family') || lower.includes('pamilya') || lower.includes('ginikanan')) {
      return <PlayfulIcon name="family" size={26} blob={false} label="Family activity" />;
    }
    if (lower.includes('letter') || lower.includes('alphabet') || lower.includes('letra') || lower.includes('alpabeto')) {
      return <PlayfulIcon name="alphabet" size={26} blob={false} label="Alphabet activity" />;
    }
    if (lower.includes('number') || lower.includes('count') || lower.includes('numero') || lower.includes('ihap')) {
      return <PlayfulIcon name="numbers" size={26} blob={false} label="Numbers activity" />;
    }
    if (lower.includes('shape') || lower.includes('porma')) {
      return <PlayfulIcon name="shapes" size={26} blob={false} label="Shapes activity" />;
    }
    if (lower.includes('body') || lower.includes('lawas')) {
      return <PlayfulIcon name="hand" size={26} blob={false} label="Body parts activity" />;
    }
    if (lower.includes('animal') || lower.includes('mananap')) {
      return <PlayfulIcon name="animals" size={26} blob={false} label="Animals activity" />;
    }
    return <PlayfulIcon name="note" size={26} blob={false} label="Learning activity" />;
  }

  if (!routeInfo.valid || routeInfo.redirectTo) {
    return <Navigate to={`${routeInfo.redirectTo || '/parent/home'}${location.search || ''}`} replace />;
  }

  return (
    <DashboardLayout
      logoSubtitle="Parent"
      tabs={NAV_ITEMS}
      title={`Hi, ${parentFirstName}!`}
      subtitle="Choose what you'd like to do today"
      avatar={parentInitials}
      roleBadge="Parent"
      userName={cleanStudentName(profile?.full_name || '') || 'Parent'}
      notificationSlot={<NotificationBell userId={currentUserId} />}
      headerActions={
        <button
          type="button"
          onClick={() => setEmailSettingsOpen(true)}
          className="min-h-[44px] px-3.5 py-2 rounded-full bg-white hover:bg-[#FAF5EC] text-[#1E3F2B] font-extrabold text-xs border border-[#DCE6DB] shadow-2xs transition-colors flex items-center gap-1.5 cursor-pointer"
        >
          <Icon name="mail" size={14} />
          <span className="hidden sm:inline">Email Notifications</span>
        </button>
      }
      activeTab={navTab}
      onTabChange={(k) => {
        setView('home');
        setNavTab(k);
      }}
    >
      <div className="pb-20 md:pb-0">
        {!childrenLoading &&
        (approvedChildren.length === 0 ||
          (navTab === 'my_child' &&
            (linkAnotherChildOpen ||
              linkedChildren.some((c) => c.approval_status === 'pending' || c.approval_status === 'rejected')))) &&
        (navTab === 'home' || navTab === 'my_child') ? (
          <div className="mb-6">
            <ParentOnboarding
              linkedChildren={linkedChildren}
              onRefreshChildren={() => {
                invalidateCache(`parent-children:${currentUserId}`);
                return refreshChildren();
              }}
            />
          </div>
        ) : null}
        <>
        {/* ======================================================== */}
        {/* VIEW 1: HOME VIEW & PARENT TABS                          */}
        {/* ======================================================== */}
        {view === 'home' && (
          <div className="space-y-5">
            <Modal
              open={emailSettingsOpen}
              onClose={() => setEmailSettingsOpen(false)}
              title="Email Notifications"
              subtitle="Optional alerts for class activities, materials, and announcements"
              maxWidth="max-w-lg"
            >
              <NotificationEmailSettings userId={currentUserId} />
            </Modal>

            <Modal
              open={Boolean(birthdateModalChild)}
              onClose={() => setBirthdateModalChild(null)}
              title={`Update Birthdate: ${getChildDisplayName(birthdateModalChild, 'Your child')}`}
              subtitle="Updating the birthdate recalculates your child's current age and notifies your teacher."
              maxWidth="max-w-md"
            >
              {birthdateModalChild && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const ageCheck = computeChildAge(birthdateDraft);
                    if (!ageCheck.valid || !ageCheck.inPreKRange) {
                      setBirthdateError(ageCheck.eligibilityMessage);
                      return;
                    }
                    setBirthdateSaving(true);
                    setBirthdateError('');
                    try {
                      const { error: rpcErr } = await supabase.rpc('parent_update_child_birthdate', {
                        p_student_id: birthdateModalChild.id,
                        p_birthdate: ageCheck.birthdate,
                      });
                      if (rpcErr) throw rpcErr;
                      setBirthdateModalChild(null);
                      await refreshChildren();
                      feedback.success({
                        title: 'Birthdate Updated',
                        message: 'Your child’s birthdate and age were saved and your teacher has been notified.',
                      });
                    } catch (err) {
                      setBirthdateError(err?.message || 'Could not update child birthdate.');
                    } finally {
                      setBirthdateSaving(false);
                    }
                  }}
                  className="space-y-4 text-xs"
                >
                  <div>
                    <label htmlFor="parent-edit-child-bdate" className="block font-bold text-[#1E3F2B] mb-1">
                      Child&apos;s Birthdate *
                    </label>
                    <input
                      id="parent-edit-child-bdate"
                      type="date"
                      required
                      min={MIN_CHILD_BIRTHDATE}
                      max={getTodayLocalIso()}
                      value={birthdateDraft}
                      onChange={(e) => {
                        setBirthdateDraft(e.target.value);
                        setBirthdateError('');
                      }}
                      className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-[#DCE6DB] bg-white text-sm"
                    />
                  </div>

                  <div className="p-3 rounded-xl bg-[#FAF5EC] border border-[#E5DCC9] flex items-center justify-between">
                    <span className="font-semibold text-[#4A594C]">Current Age (calculated):</span>
                    <span className="font-bold text-[#1E3F2B]">
                      {birthdateDraft ? formatAgeLongLabel(birthdateDraft) : 'Select birthdate'}
                    </span>
                  </div>

                  {birthdateDraft && !computeChildAge(birthdateDraft).inPreKRange && (
                    <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 font-semibold">
                      {computeChildAge(birthdateDraft).eligibilityMessage}
                    </div>
                  )}

                  {birthdateError && (
                    <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 font-semibold">
                      {birthdateError}
                    </div>
                  )}

                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setBirthdateModalChild(null)}
                      className="min-h-[44px] px-4 py-2 rounded-xl bg-slate-100 text-slate-700 font-bold border-none cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={birthdateSaving}
                      className="min-h-[44px] px-4 py-2 rounded-xl bg-[#1E3F2B] text-white font-bold border-none cursor-pointer disabled:opacity-50"
                    >
                      {birthdateSaving ? 'Saving...' : 'Save Birthdate'}
                    </button>
                  </div>
                </form>
              )}
            </Modal>
            {/* ======================================================== */}
            {/* TABS VIEW SWITCHER (BASED ON navTab)                     */}
            {/* ======================================================== */}

            {/* TAB 1: HOME (THE FULL REFERENCE LAYOUT) */}
            {navTab === 'home' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start text-left">
                {/* ---------------- LEFT COLUMN (7 COLS) ---------------- */}
                <div className="lg:col-span-7 space-y-4">
                  {/* 1. CHILD INFORMATION CARD */}
                  <div className="bg-[#FFF0F4] rounded-[26px] p-5 sm:p-5.5 border border-[#FFE0EA] shadow-2xs relative overflow-hidden flex items-center justify-between">
                    <div className="flex items-center gap-3.5 sm:gap-4 min-w-0">
                      <div className="w-16 h-16 sm:w-18 sm:h-18 rounded-full bg-white border-2 border-[#FFCCD8] shadow-xs flex items-center justify-center shrink-0 overflow-hidden">
                        <PlayfulIcon name="avatar-child" size={38} blob={false} label="Child avatar" />
                      </div>
                      <div className="min-w-0">
                        <span className="inline-block px-3 py-0.5 rounded-full bg-[#FFDDE6] text-[#C93B6D] text-[11px] font-black tracking-wide uppercase">
                          Your Child
                        </span>
                        <h2 className="font-baloo text-xl sm:text-2xl font-black text-[#2D2A3E] m-0 mt-1 mb-0.5 leading-tight truncate">
                          {greetingName}
                        </h2>
                        <p className="text-xs sm:text-[13px] font-bold text-[#4A594C] m-0">
                          Age: <span className="text-[#1E3F2B]">{formatAgeLabel(selectedChild?.birthdate)}</span>
                          {computeChildAge(selectedChild?.birthdate).valid
                            ? ` • Born ${formatBirthdateDisplay(selectedChild?.birthdate)}`
                            : ''}
                        </p>
                        <p className="text-xs sm:text-[13px] font-bold text-[#7A748A] m-0 flex items-center gap-1.5 truncate mt-0.5">
                          <PlayfulIcon name="school" size={16} blob={false} />
                          <span className="truncate">{adviserInfo.cdcName || 'EarlyLearn Child Development Center'}</span>
                        </p>
                        {adviserInfo.adviserName && (
                          <p className="text-xs sm:text-[12px] font-bold text-[#7A748A] m-0 flex items-center gap-1.5 truncate mt-0.5">
                            <PlayfulIcon name="teacher" size={16} blob={false} />
                            <span className="truncate">Teacher Adviser: {adviserInfo.adviserName}</span>
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Child Link Status Badge + Child Switcher */}
                    <div className="shrink-0 flex flex-col items-end gap-2">
                      <span
                        className={`inline-flex items-center px-3 py-1 rounded-full text-xs font-bold ${
                          selectedChild?.approval_status === 'approved'
                            ? 'bg-[#DCEBDD] text-[#1E3F2B]'
                            : 'bg-[#FFF6DD] text-[#7A5600]'
                        }`}
                      >
                        {selectedChild?.approval_status === 'approved'
                          ? 'Approved'
                          : 'Waiting for teacher approval'}
                      </span>

                      {linkedChildren.length > 1 && (
                        <div className="flex items-center gap-1.5">
                          <label htmlFor="parent-child-switcher" className="text-[11px] font-bold text-[#7A748A]">
                            Child ({linkedChildren.length}):
                          </label>
                          <select
                            id="parent-child-switcher"
                            value={selectedChild?.id || ''}
                            onChange={(e) => handleSelectChild(e.target.value)}
                            className="min-h-[38px] rounded-xl border border-[#FFCCD8] bg-white px-2.5 py-1 text-xs font-bold text-[#2D2A3E] focus:outline-none focus:ring-2 focus:ring-[#1E3F2B]"
                          >
                            {linkedChildren.map((child) => (
                              <option key={child.id} value={child.id}>
                                {getChildDisplayName(child, 'Your child')}
                                {child.approval_status === 'pending'
                                  ? ' (Pending)'
                                  : child.approval_status === 'rejected'
                                    ? ' (Not Confirmed)'
                                    : ''}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>
                  </div>

                  {linkedChildren.length > 1 && (
                    <div className="bg-white rounded-[22px] p-4 border border-[#EDE8F5] shadow-2xs space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-black text-[#2D2A3E] uppercase tracking-wider">
                          All Linked Children ({linkedChildren.length})
                        </span>
                        <button
                          type="button"
                          onClick={() => setNavTab('my_child')}
                          className="text-[11px] font-bold text-[#5B3EBD] hover:underline bg-transparent border-none cursor-pointer"
                        >
                          Manage in My Child &rarr;
                        </button>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {linkedChildren.map((child) => {
                          const isSelected = child.id === selectedChild?.id;
                          const childName = getChildDisplayName(child, 'Your child');
                          const statusBadge =
                            child.approval_status === 'approved'
                              ? 'bg-[#DCEBDD] text-[#1E3F2B]'
                              : child.approval_status === 'rejected'
                                ? 'bg-rose-100 text-rose-800'
                                : 'bg-[#FFF6DD] text-[#7A5600]';
                          const statusText =
                            child.approval_status === 'approved'
                              ? 'Approved'
                              : child.approval_status === 'rejected'
                                ? 'Not Confirmed'
                                : 'Pending Approval';
                          return (
                            <button
                              key={child.id}
                              type="button"
                              onClick={() => handleSelectChild(child.id)}
                              className={`text-left p-3 rounded-2xl border transition-all cursor-pointer flex items-center justify-between gap-2 ${
                                isSelected
                                  ? 'bg-[#FFF0F4] border-[#C93B6D] shadow-xs'
                                  : 'bg-[#FAF8FE] border-[#EDE8F5] hover:border-[#FFCCD8]'
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="font-baloo font-bold text-sm text-[#2D2A3E] truncate">
                                  {childName}
                                </div>
                                <div className="text-[11px] font-semibold text-[#7A748A] truncate">
                                  {formatAgeLabel(child.birthdate)}
                                  {child.enrollments?.[0]?.classes?.name
                                    ? ` • ${child.enrollments[0].classes.name}`
                                    : ''}
                                </div>
                              </div>
                              <span className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold ${statusBadge}`}>
                                {statusText}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* 2. TEACHER ANNOUNCEMENTS CARD */}
                  <div className="bg-[#FAF5EC] rounded-[26px] p-5 border border-[#E5DCC9] shadow-2xs relative space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-11 h-11 rounded-2xl bg-[#E8F1E7] flex items-center justify-center shrink-0 shadow-xs">
                          <PlayfulIcon name="megaphone" size={24} blob={false} label="Teacher announcements" />
                        </div>
                        <div className="min-w-0">
                          <h3 className="font-baloo text-base sm:text-lg font-black text-[#1E3F2B] m-0 truncate">
                            Teacher Announcements ({announcements.length})
                          </h3>
                          {announcements[0]?.created_at && (
                            <span className="text-xs font-bold text-[#4A594C]">
                              {new Date(announcements[0].created_at).toLocaleDateString('en-US', {
                                month: 'short',
                                day: 'numeric',
                                year: 'numeric',
                              })}
                            </span>
                          )}
                        </div>
                      </div>

                      {announcements.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setNavTab('messages')}
                          className="min-h-[44px] px-3.5 py-1.5 rounded-full bg-white hover:bg-[#E8F1E7] text-[#1E3F2B] font-extrabold text-xs border border-[#DCE6DB] shadow-2xs transition-colors cursor-pointer flex items-center gap-1 shrink-0"
                        >
                          <span>View All</span>
                          <span>&rarr;</span>
                        </button>
                      )}
                    </div>

                    {announcements.length > 0 ? (
                      <div className="pt-2 border-t border-blue-100/70">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-sm text-[#1E293B]">
                            {announcements[0].title}
                          </span>
                          {announcements[0].target_type === 'student' && (
                            <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 text-[10.5px] font-bold">
                              For {announcements[0].target_student_name}
                            </span>
                          )}
                        </div>
                        <p className="text-xs sm:text-[13px] text-[#475569] mt-1 m-0 leading-relaxed line-clamp-2">
                          {announcements[0].message}
                        </p>
                      </div>
                    ) : (
                      <div className="pt-2 border-t border-blue-100/70 text-xs text-[#64748B] italic">
                        No announcements posted from your teacher yet.
                      </div>
                    )}
                  </div>

                  {/* 3. MY ACTIVITIES SECTION */}
                  <div className="bg-white rounded-[26px] p-5 sm:p-6 border border-[#EDE8F5] shadow-2xs space-y-4">
                    {/* Header with Title and Upload button */}
                    <div className="flex items-center justify-between flex-wrap gap-3">
                      <div className="flex items-center gap-2">
                        <PlayfulIcon name="clipboard" size={20} />
                        <h3 className="font-baloo text-lg sm:text-xl font-black text-[#2D2A3E] m-0">
                          My Activities
                        </h3>
                      </div>
                    </div>

                    {/* Segmented Capsule Sub-Tabs */}
                    <div className="flex items-center gap-1.5 p-1 bg-[#F2EDE2] rounded-full">
                      <button
                        type="button"
                        onClick={() => setActivityTab('teacher')}
                        className={`flex-1 min-h-[44px] py-1.5 px-3 sm:px-4 rounded-full text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${activityTab === 'teacher'
                            ? 'bg-[#1E3F2B] text-white shadow-xs'
                            : 'text-[#4A594C] hover:text-[#1E3F2B]'
                          }`}
                      >
                        <Icon name="cloud" className="w-3.5 h-3.5 shrink-0" />
                        <span>Teacher&apos;s Uploads ({teacherActivities.length + assignedActivities.length})</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setActivityTab('student_uploads')}
                        className={`flex-1 min-h-[44px] py-1.5 px-3 sm:px-4 rounded-full text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${activityTab === 'student_uploads'
                            ? 'bg-[#1E3F2B] text-white shadow-xs'
                            : 'text-[#4A594C] hover:text-[#1E3F2B]'
                          }`}
                      >
                        <Icon name="check-circle" className="w-3.5 h-3.5 shrink-0" />
                        <span>My Submitted Works ({studentUploads.length})</span>
                      </button>
                    </div>

                    {/* Sub-Tab 1: Teacher's Uploads */}
                    {activityTab === 'teacher' && (
                      <div>
                        <ParentAssignedActivitiesList
                          studentId={selectedChild?.id}
                          childName={greetingName}
                          assignedActivities={assignedActivities}
                          loading={assignedActivitiesLoading}
                          onSubmitted={() => {
                    invalidateCache(`parent-curriculum-flow:${selectedChild?.id}`);
                    return loadCurriculumFlowForChild();
                  }}
                          onPreviewFile={handleOpenStudentPreviewModal}
                        />
                        {teacherActivities.length === 0 && assignedActivities.length === 0 ? (
                          <div className="p-6 rounded-[22px] bg-[#FAF5EC] border border-[#E5DCC9] text-center space-y-2">
                            <div className="flex justify-center">
                              <PlayfulIcon name="balloon" size={28} label="No activities yet" />
                            </div>
                            <div className="font-baloo font-bold text-base text-[#1E3F2B]">
                              No Teacher Activities Yet
                            </div>
                            <p className="text-sm text-[#4A594C] max-w-sm mx-auto m-0">
                              Your teacher hasn&apos;t posted any activities yet. Notifications will let you know when new work is ready.
                            </p>
                          </div>
                        ) : (
                          <div className="space-y-3">
                            {teacherActivities.map((act) => {
                              const isVid = isVideoItem({
                                url: act.content_url,
                                file_name: act.file_name,
                                file_type: act.file_type,
                                module_type: act.module_type,
                              });
                              const actIcon = getActivityIcon(act.title, isVid);
                              const isDone = isActivityCompleted(act);
                              const isChecked = isActivityCheckedByTeacher(act);

                              return (
                                <div
                                  key={act.id}
                                  className="p-3.5 sm:p-4 rounded-[22px] bg-[#FAF8FE] border border-[#EDE8F5] flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 transition-all hover:border-[#D4C5F7] hover:bg-white"
                                >
                                  <div className="flex items-center gap-3.5 min-w-0">
                                    <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-white border border-[#E5DEFA] flex items-center justify-center shrink-0 shadow-2xs">
                                      {actIcon}
                                    </div>
                                    <div className="min-w-0">
                                      <h4 className="font-baloo font-bold text-sm sm:text-base text-[#2D2A3E] m-0 truncate">
                                        {act.title}
                                      </h4>
                                      <div className="text-[11px] font-bold text-[#7A748A] mt-0.5 truncate">
                                        Uploaded by: <span className="text-[#5B3EBD]">Teacher {act.teacher_name || adviserInfo.adviserName}</span>
                                      </div>
                                      <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                                        {isChecked ? (
                                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300">
                                            <span>Checked by Teacher</span>
                                            <Icon name="check-circle" className="w-3 h-3 text-emerald-700 shrink-0" />
                                          </span>
                                        ) : isDone ? (
                                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-purple-100 text-[#5B3EBD] border border-purple-200">
                                            <span>Submitted</span>
                                            <Icon name="check-circle" className="w-3 h-3 text-[#5B3EBD] shrink-0" />
                                          </span>
                                        ) : (
                                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-50 text-amber-800 border border-amber-200">
                                            <span>Pending</span>
                                            <Icon name="pencil" className="w-3 h-3 text-amber-700 shrink-0" />
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                  </div>

                                  <div className="flex items-center gap-2 shrink-0 flex-wrap sm:flex-nowrap">
                                    <button
                                      type="button"
                                      onClick={() => openMaterial(act, 'home')}
                                      className="px-3 py-1.5 rounded-full bg-[#EDE8F9] hover:bg-[#E0D7F7] text-[#5B3EBD] font-extrabold text-xs transition-colors cursor-pointer flex items-center gap-1"
                                    >
                                      <Icon name="eye" className="w-3.5 h-3.5 shrink-0" />
                                      <span>View Lesson</span>
                                    </button>
                                    {isVid && (
                                      <button
                                        type="button"
                                        onClick={() => openMaterial(act, 'home')}
                                        className="px-3 py-1.5 rounded-full bg-[#FFF0F4] hover:bg-[#FFE0EB] text-[#E11D48] font-extrabold text-xs transition-colors cursor-pointer flex items-center gap-1"
                                      >
                                        <Icon name="play" className="w-3.5 h-3.5 shrink-0" />
                                        <span>Watch &amp; Play</span>
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => openMaterial(act, 'home')}
                                      className="px-3 py-1.5 rounded-full bg-white hover:bg-purple-50 text-[#7C5CE9] border border-[#7C5CE9] font-extrabold text-xs transition-colors cursor-pointer flex items-center gap-1 shadow-2xs"
                                    >
                                      <span>Open Activity</span> <span>&rarr;</span>
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Sub-Tab 2: Student Uploaded Works */}
                    {activityTab === 'student_uploads' && (
                      <div>
                        {studentUploads.length === 0 ? (
                          <div className="p-7 rounded-[22px] bg-[#FAF8FE] border border-[#EDE8F5] text-center space-y-2">
                            <div className="flex justify-center">
                              <PlayfulIcon name="palette" size={28} label="No uploaded works yet" />
                            </div>
                            <div className="font-baloo font-bold text-base text-[#2D2A3E]">
                              No Uploaded Works Yet
                            </div>
                            <p className="text-xs text-[#7A748A] max-w-sm mx-auto m-0">
                              Click &quot;+ Upload My Activity&quot; above to submit drawings, worksheets, or photos directly to your teacher.
                            </p>
                          </div>
                        ) : (
                          <div className="space-y-3">
                            {studentUploads
                              .filter((u) => !u.is_deleted)
                              .map((u) => {
                                const isImg = isImageItem({
                                  url: u.mediaUrl,
                                  file_name: u.fileName,
                                  file_type: u.fileType,
                                });
                                const isVid = isVideoItem({
                                  url: u.mediaUrl,
                                  file_name: u.fileName,
                                  file_type: u.fileType,
                                });

                                const openPreview = () =>
                                  handleOpenStudentPreviewModal({
                                    title: u.title,
                                    category: u.category,
                                    note: u.note,
                                    fileUrl: u.mediaUrl,
                                    fileName: u.fileName || u.title,
                                    fileType: u.fileType || (isVid ? 'MP4' : isImg ? 'IMAGE' : 'FILE'),
                                    fileSize: u.fileSize || '',
                                    checked: Boolean(u.teacherChecked || (u.status || '').toLowerCase().includes('checked')),
                                  });

                                return (
                                  <div
                                    key={u.id}
                                    className="p-3.5 sm:p-4 rounded-[22px] bg-[#FAF8FE] border border-[#EDE8F5] flex flex-col sm:flex-row sm:items-start justify-between gap-3.5 transition-all hover:bg-white hover:border-[#D4C5F7]"
                                  >
                                    <div className="flex items-start gap-3.5 min-w-0 flex-1">
                                      {u.mediaUrl && isImg && u.mediaUrl.startsWith('data:image/') ? (
                                        <img
                                          src={u.mediaUrl}
                                          alt={u.title}
                                          onClick={openPreview}
                                          className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl object-cover shrink-0 border border-gray-200 cursor-pointer hover:opacity-90 shadow-2xs"
                                        />
                                      ) : u.mediaUrl && isVid ? (
                                        <div
                                          onClick={openPreview}
                                          className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-purple-100 text-purple-800 border border-purple-200 flex flex-col items-center justify-center gap-0.5 shrink-0 font-extrabold text-[10px] cursor-pointer hover:bg-purple-200 shadow-2xs"
                                        >
                                          <PlayfulIcon name="video" size={22} blob={false} />
                                          <span>{u.fileType || 'VIDEO'}</span>
                                        </div>
                                      ) : u.mediaUrl ? (
                                        <div
                                          onClick={openPreview}
                                          className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-blue-50 text-blue-700 border border-blue-200 flex flex-col items-center justify-center gap-0.5 shrink-0 font-extrabold text-[10px] cursor-pointer hover:bg-blue-100 shadow-2xs"
                                        >
                                          <PlayfulIcon name="file" size={22} blob={false} />
                                          <span>{u.fileType || 'FILE'}</span>
                                        </div>
                                      ) : (
                                        <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-orange-100 text-orange-600 flex items-center justify-center shrink-0 font-bold shadow-2xs">
                                          <PlayfulIcon name="image" size={26} blob={false} />
                                        </div>
                                      )}

                                      <div className="min-w-0 flex-1">
                                        <div className="flex items-center justify-between gap-2 flex-wrap">
                                          <h4 className="font-baloo font-bold text-sm sm:text-base text-[#2D2A3E] m-0 truncate">
                                            {u.title}
                                          </h4>
                                          {u.teacherChecked || (u.status || '').toLowerCase().includes('checked') ? (
                                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300">
                                              <span>Checked by Teacher</span>
                                              <Icon name="check-circle" className="w-3 h-3 text-emerald-700 shrink-0" />
                                            </span>
                                          ) : String(u.rawStatus || u.status || '').toLowerCase().includes('redo') ? (
                                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black bg-rose-100 text-rose-800 border border-rose-300">
                                              <span>Redo Requested</span>
                                              <Icon name="warning" className="w-3 h-3 text-rose-700 shrink-0" />
                                            </span>
                                          ) : (
                                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black bg-amber-50 text-amber-800 border border-amber-200">
                                              <span>Waiting for Teacher</span>
                                              <Icon name="clock" className="w-3 h-3 text-amber-700 shrink-0" />
                                            </span>
                                          )}
                                        </div>
                                        <div className="text-[11px] text-[#7A748A] font-bold mt-0.5">
                                          Subject: <b className="text-[#2D2A3E]">{u.category}</b> • {u.uploadedAt}
                                        </div>
                                        {u.note && (
                                          <p className="text-xs text-[#554D69] mt-1 m-0 bg-white p-2.5 rounded-xl border border-[#EDE8F5] leading-relaxed">
                                            &ldquo;{u.note}&rdquo;
                                          </p>
                                        )}
                                      </div>
                                    </div>

                                    {u.mediaUrl && (
                                      <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                                        <button
                                          type="button"
                                          onClick={openPreview}
                                          className="px-3 py-1.5 rounded-full bg-[#EDE8F9] hover:bg-[#E0D7F7] text-[#5B3EBD] text-xs font-extrabold cursor-pointer flex items-center gap-1"
                                        >
                                          <Icon name={isVid ? 'play' : 'eye'} className="w-3.5 h-3.5 shrink-0" />
                                          <span>{isVid ? 'Play' : 'View'}</span>
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* ---------------- RIGHT COLUMN (5 COLS) ---------------- */}
                <div className="lg:col-span-5 space-y-4">
                  {/* 1. MY CHILD'S PROGRESS CARD */}
                  <div className="bg-white rounded-[26px] p-5 sm:p-6 border border-[#E5DCC9] shadow-2xs space-y-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <PlayfulIcon name="star" size={20} />
                          <h3 className="font-baloo text-base sm:text-lg font-black text-[#1E3F2B] m-0">
                            My Child&apos;s Progress
                          </h3>
                        </div>
                        <p className="text-[11px] font-bold text-[#7A748A] m-0 mt-0.5">
                          Based on what Teacher {childProgressOverview?.teacher_name || adviserInfo.adviserName || 'Day Care Teacher'} has observed
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => setNavTab('progress')}
                        className="min-h-[44px] text-xs font-bold text-[#1E3F2B] hover:bg-[#E8F1E7] px-3 py-1 rounded-full border border-[#DCE6DB] transition-colors cursor-pointer flex items-center gap-1 shrink-0"
                      >
                        <span>View Details</span>
                        <span>&rarr;</span>
                      </button>
                    </div>

                    {childProgressLoading ? (
                      <p className="text-xs text-[#4A594C] m-0 py-2">Loading curriculum progress...</p>
                    ) : (childProgressOverview?.topics || []).length === 0 ? (
                      <div className="p-3.5 rounded-2xl bg-[#FAF5EC] border border-[#E5DCC9] text-xs text-[#4A594C] space-y-1">
                        <div className="font-bold text-[#1E3F2B]">
                          Waiting for your teacher&apos;s first rating
                        </div>
                        <p className="m-0">
                          Submit a photo or video under Teacher&apos;s Uploads. Once Teacher {childProgressOverview?.teacher_name || adviserInfo.adviserName || 'Day Care Teacher'} checks it, topic levels appear here.
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <div className="space-y-2.5">
                          {(childProgressOverview?.topics || []).slice(0, 4).map((t) => {
                            const meta = getSkillLevelMeta(t.level_code);
                            const pct = t.progress_pct ?? 0;
                            return (
                              <div key={t.topic_id} className="space-y-1">
                                <div className="flex items-center justify-between gap-2 text-xs">
                                  <span className="font-bold text-[#2D2A3E] truncate">{t.title}</span>
                                  <span className={`px-2 py-0.5 rounded-full border text-[10.5px] font-extrabold shrink-0 ${meta.badgeClass}`}>
                                    {t.level_label || 'Not rated yet'}
                                  </span>
                                </div>
                                <div className="w-full h-2 bg-[#ECE6F6] rounded-full overflow-hidden">
                                  <div
                                    className={`h-full rounded-full transition-all duration-500 ${meta.barClass}`}
                                    style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        <div className="p-3 rounded-2xl bg-[#FAF5EC] border border-[#E5DCC9] text-[11.5px] text-[#4A594C]">
                          <strong className="text-[#1E3F2B]">This week:</strong>{' '}
                          {childProgressOverview?.weekly_summary?.activities_finished_this_week ?? 0}{' '}
                          checked
                          {childProgressOverview?.weekly_summary?.strongest_topic
                            ? ` • Strongest: ${childProgressOverview.weekly_summary.strongest_topic}`
                            : ''}
                          {childProgressOverview?.weekly_summary?.practice_topic
                            ? ` • Next to practice: ${childProgressOverview.weekly_summary.practice_topic}`
                            : ''}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* 2. EXPLORE & LEARN (2x2 TOKENIZED GRID) */}
                  <div className="bg-[#FFFDF9] rounded-[26px] p-5 sm:p-6 border border-[#E5DCC9] shadow-2xs space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <PlayfulIcon name="book-open" size={20} />
                        <h3 className="font-baloo text-base sm:text-lg font-black text-[#1E3F2B] m-0">
                          Explore &amp; Learn
                        </h3>
                      </div>

                      <button
                        type="button"
                        onClick={() => setNavTab('resources')}
                        className="min-h-[44px] text-xs font-extrabold text-[#1E3F2B] bg-[#E8F1E7] hover:bg-[#DCEBDD] px-3 py-1 rounded-full border border-[#C8DBC6] transition-colors cursor-pointer flex items-center gap-1 shrink-0"
                      >
                        <span>Browse all 6 topics</span>
                        <span>&rarr;</span>
                      </button>
                    </div>

                    {/* 2x2 Grid with unified tokenized treatment */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      {/* Topic 1: Alphabet */}
                      <button
                        type="button"
                        onClick={() => openCategory(categories.find((c) => c.id === 'cat-alphabet') || categories[0])}
                        className="min-h-[44px] bg-[#FDECE2] border border-[#F5D0BC] hover:border-[#D96B27] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3F2B] rounded-[22px] p-4 flex flex-col justify-between text-left transition-all hover:scale-[1.01] shadow-2xs group cursor-pointer"
                      >
                        <div className="w-10 h-10 rounded-xl bg-white flex items-center justify-center font-baloo font-black text-xl text-[#B54B0D]">
                          Aa
                        </div>
                        <div className="mt-3">
                          <h5 className="font-baloo font-black text-base text-[#1E3F2B] m-0">Alphabet</h5>
                          <p className="text-sm text-[#4A594C] font-semibold m-0 mt-0.5">Let&apos;s learn letters!</p>
                        </div>
                        <div className="w-8 h-8 rounded-full bg-white flex items-center justify-center text-xs font-bold text-[#1E3F2B] group-hover:bg-[#1E3F2B] group-hover:text-white transition-colors self-end mt-2 shadow-2xs">
                          &rarr;
                        </div>
                      </button>

                      {/* Topic 2: Numbers */}
                      <button
                        type="button"
                        onClick={() => openCategory(categories.find((c) => c.id === 'cat-numbers') || categories[1])}
                        className="min-h-[44px] bg-[#FAF5EC] border border-[#E5DCC9] hover:border-[#1E3F2B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3F2B] rounded-[22px] p-4 flex flex-col justify-between text-left transition-all hover:scale-[1.01] shadow-2xs group cursor-pointer"
                      >
                        <div className="w-10 h-10 rounded-xl bg-white flex items-center justify-center font-baloo font-black text-lg text-[#1E3F2B]">
                          123
                        </div>
                        <div className="mt-3">
                          <h5 className="font-baloo font-black text-base text-[#1E3F2B] m-0">Numbers</h5>
                          <p className="text-sm text-[#4A594C] font-semibold m-0 mt-0.5">Count and learn!</p>
                        </div>
                        <div className="w-8 h-8 rounded-full bg-white flex items-center justify-center text-xs font-bold text-[#1E3F2B] group-hover:bg-[#1E3F2B] group-hover:text-white transition-colors self-end mt-2 shadow-2xs">
                          &rarr;
                        </div>
                      </button>

                      {/* Topic 3: Colors */}
                      <button
                        type="button"
                        onClick={() => openCategory(categories.find((c) => c.id === 'cat-colors') || categories[2])}
                        className="min-h-[44px] bg-[#E8F1E7] border border-[#C8DBC6] hover:border-[#1E3F2B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3F2B] rounded-[22px] p-4 flex flex-col justify-between text-left transition-all hover:scale-[1.01] shadow-2xs group cursor-pointer"
                      >
                        <div className="w-10 h-10 rounded-xl bg-white flex items-center justify-center">
                          <PlayfulIcon name="palette" size={24} blob={false} label="Colors" />
                        </div>
                        <div className="mt-3">
                          <h5 className="font-baloo font-black text-base text-[#1E3F2B] m-0">Colors</h5>
                          <p className="text-sm text-[#4A594C] font-semibold m-0 mt-0.5">Discover colors!</p>
                        </div>
                        <div className="w-8 h-8 rounded-full bg-white flex items-center justify-center text-xs font-bold text-[#1E3F2B] group-hover:bg-[#1E3F2B] group-hover:text-white transition-colors self-end mt-2 shadow-2xs">
                          &rarr;
                        </div>
                      </button>

                      {/* Topic 4: Shapes */}
                      <button
                        type="button"
                        onClick={() => openCategory(categories.find((c) => c.id === 'cat-shapes') || categories[3])}
                        className="min-h-[44px] bg-[#FFF6DD] border border-[#EFE0B5] hover:border-[#D96B27] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3F2B] rounded-[22px] p-4 flex flex-col justify-between text-left transition-all hover:scale-[1.01] shadow-2xs group cursor-pointer"
                      >
                        <div className="w-10 h-10 rounded-xl bg-white flex items-center justify-center">
                          <KidIllustration name="shape-triangle" className="w-6 h-6" />
                        </div>
                        <div className="mt-3">
                          <h5 className="font-baloo font-black text-base text-[#1E3F2B] m-0">Shapes</h5>
                          <p className="text-sm text-[#4A594C] font-semibold m-0 mt-0.5">Find the shapes!</p>
                        </div>
                        <div className="w-8 h-8 rounded-full bg-white flex items-center justify-center text-xs font-bold text-[#1E3F2B] group-hover:bg-[#1E3F2B] group-hover:text-white transition-colors self-end mt-2 shadow-2xs">
                          &rarr;
                        </div>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 2: MY CHILD (DETAILS & DEVELOPMENTAL ASSESSMENT) */}
            {navTab === 'my_child' && (
              <div className="space-y-5 text-left max-w-4xl mx-auto">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setNavTab('home')}
                    className="px-4 py-2 rounded-full bg-white hover:bg-purple-50 text-[#5B3EBD] font-extrabold text-xs border border-purple-100 shadow-2xs transition-colors cursor-pointer flex items-center gap-1.5"
                  >
                    <Icon name="arrow-left" className="w-3.5 h-3.5 shrink-0" />
                    <span>Back to Home</span>
                  </button>
                  <div className="flex items-center gap-2 flex-wrap">
                    {approvedChildren.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setLinkAnotherChildOpen((v) => !v)}
                        className="min-h-[40px] px-3.5 py-1.5 rounded-full bg-[#FAF5EC] hover:bg-[#EFE7D6] text-[#1E3F2B] font-bold text-xs border border-[#E5DCC9] cursor-pointer"
                      >
                        {linkAnotherChildOpen ? 'Hide Link Form' : '+ Link Another Child'}
                      </button>
                    )}
                    <span className="text-xs font-bold text-[#7A748A]">
                      My Child Profile &amp; ECCD Evaluation
                    </span>
                  </div>
                </div>

                {/* All Linked Children List (when parent has multiple children) */}
                {linkedChildren.length > 1 && (
                  <div className="bg-white rounded-[22px] p-4 sm:p-5 border border-[#EDE8F5] shadow-2xs space-y-3">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-xs font-black text-[#2D2A3E] uppercase tracking-wider">
                        Your Linked Children ({linkedChildren.length})
                      </span>
                      <span className="text-[11px] font-semibold text-[#7A748A]">
                        Select a child to view their profile &amp; ECCD progress
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                      {linkedChildren.map((child) => {
                        const isSelected = child.id === selectedChild?.id;
                        const childName = getChildDisplayName(child, 'Your child');
                        const statusBadge =
                          child.approval_status === 'approved'
                            ? 'bg-[#DCEBDD] text-[#1E3F2B]'
                            : child.approval_status === 'rejected'
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-[#FFF6DD] text-[#7A5600]';
                        const statusText =
                          child.approval_status === 'approved'
                            ? 'Approved'
                            : child.approval_status === 'rejected'
                              ? 'Not Confirmed'
                              : 'Pending Approval';
                        return (
                          <button
                            key={child.id}
                            type="button"
                            onClick={() => handleSelectChild(child.id)}
                            className={`text-left p-3.5 rounded-2xl border transition-all cursor-pointer flex items-center justify-between gap-2 ${
                              isSelected
                                ? 'bg-[#FFF0F4] border-[#C93B6D] shadow-xs'
                                : 'bg-[#FAF8FE] border-[#EDE8F5] hover:border-[#FFCCD8]'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="font-baloo font-bold text-sm text-[#2D2A3E] truncate">
                                {childName}
                              </div>
                              <div className="text-[11px] font-semibold text-[#7A748A] truncate">
                                {formatAgeLabel(child.birthdate)}
                                {child.enrollments?.[0]?.classes?.name
                                  ? ` • ${child.enrollments[0].classes.name}`
                                  : ''}
                              </div>
                            </div>
                            <span className={`shrink-0 px-2.5 py-0.5 rounded-full text-[10px] font-bold ${statusBadge}`}>
                              {statusText}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Child Information Card */}
                <div className="bg-[#FFF0F4] rounded-[26px] p-6 border border-[#FFE0EA] shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-4">
                    <div className="w-20 h-20 rounded-full bg-white border-2 border-[#FFCCD8] shadow-xs flex items-center justify-center shrink-0">
                      <PlayfulIcon name="avatar-child" size={44} blob={false} label="Child avatar" />
                    </div>
                    <div>
                      <span className="inline-block px-3 py-0.5 rounded-full bg-[#FFDDE6] text-[#C93B6D] text-[11px] font-black tracking-wide uppercase">
                        Your Child
                      </span>
                      <h2 className="font-baloo text-2xl font-black text-[#2D2A3E] m-0 mt-1 mb-0.5 leading-tight">
                        {greetingName}
                      </h2>
                      <div className="text-xs sm:text-[13px] font-bold text-[#7A748A] space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2 text-[#1E3F2B]">
                          <span>
                            Age: {formatAgeLongLabel(selectedChild?.birthdate)}
                            {computeChildAge(selectedChild?.birthdate).valid
                              ? ` (${formatBirthdateDisplay(selectedChild?.birthdate)})`
                              : ''}
                          </span>
                          {selectedChild?.id && (
                            <button
                              type="button"
                              onClick={() => {
                                setBirthdateModalChild(selectedChild);
                                setBirthdateDraft(
                                  computeChildAge(selectedChild.birthdate).valid
                                    ? selectedChild.birthdate.slice(0, 10)
                                    : ''
                                );
                                setBirthdateError('');
                              }}
                              className="min-h-[32px] px-2.5 py-0.5 rounded-full bg-white border border-[#DCE6DB] text-[#1E3F2B] text-[11px] font-bold cursor-pointer hover:bg-[#E8F1E7]"
                            >
                              {computeChildAge(selectedChild?.birthdate).valid ? 'Edit Birthdate' : 'Add Birthdate'}
                            </button>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <PlayfulIcon name="school" size={16} blob={false} />
                          <span>{adviserInfo.cdcName}</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <PlayfulIcon name="teacher" size={16} blob={false} />
                          <span>Teacher Adviser: {adviserInfo.adviserName}</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="sm:text-right bg-white/70 p-4 rounded-2xl border border-pink-100">
                    <div className="text-xs font-bold text-[#7A748A]">Overall Activities Completed</div>
                    <div className="font-baloo font-black text-2xl text-[#C93B6D]">
                      {totalCompletedCount} / {totalTasksCount} ({progressPct}%)
                    </div>
                  </div>
                </div>

                {/* ECCD 4-Domain Developmental Progress */}
                <div className="bg-white rounded-[26px] p-5 sm:p-6 border border-[#EDE8F5] shadow-2xs space-y-4">
                  <div className="flex items-center justify-between flex-wrap gap-2 pb-3 border-b border-[#F1EDF9]">
                    <div className="flex items-center gap-2">
                      <PlayfulIcon name="seedling" size={20} />
                      <h3 className="font-baloo text-lg sm:text-xl font-black text-[#2D2A3E] m-0">
                        My Child&apos;s Developmental Progress
                      </h3>
                    </div>
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-black text-emerald-800 bg-emerald-50 px-3 py-1 rounded-full border border-emerald-200">
                      <PlayfulIcon name="teacher" size={15} blob={false} />
                      <span>Teacher Evaluation • Read-Only</span>
                    </span>
                  </div>

                  {myChildAssessment ? (
                    <div className="space-y-4">
                      {/* Overall status and date */}
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl bg-[#FAF8FE] border border-[#EDE8F5]">
                        <div>
                          <div className="text-[11px] font-bold text-[#7A748A] uppercase tracking-wider">
                            Overall Developmental Status
                          </div>
                          <div className="mt-1 flex items-center gap-2 flex-wrap">
                            <span
                              className={`inline-block px-3.5 py-1 rounded-full text-xs font-black border ${myChildAssessment.overall_status === 'Developing as Expected'
                                  ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                                  : myChildAssessment.overall_status === 'Needs Reinforcement' ||
                                    myChildAssessment.overall_status === 'Needs Support'
                                    ? 'bg-amber-100 text-amber-800 border-amber-300'
                                    : 'bg-rose-100 text-rose-800 border-rose-300'
                                }`}
                            >
                              {myChildAssessment.overall_status || 'Developing as Expected'}
                            </span>
                            {myChildAssessment.level && (
                              <span className="text-xs font-bold text-[#5B3EBD] bg-purple-50 px-2.5 py-0.5 rounded-lg border border-purple-200">
                                {myChildAssessment.level}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="sm:text-right text-xs text-[#554D69]">
                          <div className="font-bold text-[#2D2A3E] inline-flex items-center gap-1.5">
                            <PlayfulIcon name="calendar" size={15} blob={false} />
                            <span>Assessed: {myChildAssessment.date || myChildAssessment.assessment_date || 'Recent'}</span>
                          </div>
                          {myChildAssessment.teacher_name && (
                            <div className="text-[11px] text-[#7A748A] mt-0.5">
                              Evaluated by {myChildAssessment.teacher_name}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* 4 Developmental Domains Grid */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {[
                          {
                            label: 'Cognitive',
                            icon: 'puzzle',
                            desc: 'Sorting, counting, shapes & problem solving',
                            status: myChildAssessment.cognitive_status || 'Developing as Expected',
                          },
                          {
                            label: 'Physical/Motor',
                            icon: 'run',
                            desc: 'Balance, fine motor grip, tracing & play',
                            status: myChildAssessment.physical_status || 'Developing as Expected',
                          },
                          {
                            label: 'Social-Emotional',
                            icon: 'handshake',
                            desc: 'Sharing, routines, greeting circle & empathy',
                            status: myChildAssessment.social_status || 'Developing as Expected',
                          },
                          {
                            label: 'Language',
                            icon: 'chat',
                            desc: 'Vocabulary, rhymes, listening & speech',
                            status: myChildAssessment.language_status || 'Developing as Expected',
                          },
                        ].map((dom) => {
                          const badgeClass =
                            dom.status === 'Developing as Expected'
                              ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                              : dom.status === 'Needs Support' || dom.status === 'Needs Reinforcement'
                                ? 'bg-amber-100 text-amber-800 border-amber-300'
                                : 'bg-rose-100 text-rose-800 border-rose-300';
                          return (
                            <div
                              key={dom.label}
                              className="p-3.5 rounded-2xl bg-[#FAF8FE] border border-[#EDE8F5] flex flex-col justify-between gap-2"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2 font-baloo font-bold text-sm text-[#2D2A3E]">
                                  <PlayfulIcon name={dom.icon} size={18} />
                                  <span>{dom.label}</span>
                                </div>
                                <span className={`px-2.5 py-0.5 rounded-full text-[10.5px] font-black border shrink-0 ${badgeClass}`}>
                                  {dom.status}
                                </span>
                              </div>
                              <p className="text-[11px] text-[#7A748A] leading-snug m-0">{dom.desc}</p>
                            </div>
                          );
                        })}
                      </div>

                      {/* Teacher Observations & Recommendations */}
                      {(myChildAssessment.observations || myChildAssessment.recommendation) && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                          <div className="p-4 rounded-2xl bg-[#FFFDF9] border border-[#F5EEDD] space-y-1">
                            <div className="text-xs font-black text-[#2D2A3E] flex items-center gap-1.5">
                              <PlayfulIcon name="clipboard" size={16} blob={false} />
                              <span>Teacher&apos;s Observations</span>
                            </div>
                            <p className="text-xs text-[#554D69] leading-relaxed m-0">
                              {myChildAssessment.observations ||
                                'Active learner participating well in daily classroom routines.'}
                            </p>
                          </div>

                          <div className="p-4 rounded-2xl bg-[#F0FDF4] border border-[#DCFCE7] space-y-1">
                            <div className="text-xs font-black text-[#15803D] flex items-center gap-1.5">
                              <PlayfulIcon name="lightbulb" size={16} blob={false} />
                              <span>Recommendations for Home</span>
                            </div>
                            <p className="text-xs text-[#15803D] leading-relaxed m-0">
                              {myChildAssessment.recommendation ||
                                'Continue guided reading, counting games, and daily practice at home.'}
                            </p>
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="p-8 rounded-2xl bg-[#FAF8FE] border border-[#EDE8F5] text-center space-y-2">
                      <div className="flex justify-center">
                        <PlayfulIcon name="seedling" size={28} label="Developmental progress" />
                      </div>
                      <div className="font-baloo font-bold text-base text-[#2D2A3E]">
                        No Developmental Assessment Recorded Yet
                      </div>
                      <p className="text-xs text-[#7A748A] max-w-md mx-auto m-0 leading-relaxed">
                        Once <b className="text-[#2D2A3E]">{adviserInfo.adviserName}</b> completes{' '}
                        <b className="text-[#2D2A3E]">{greetingName}</b>&apos;s ECCD evaluation (Cognitive, Physical/Motor, Social-Emotional, and Language), the verified evaluation, observations, and home practice recommendations will appear here.
                      </p>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB 3: ACTIVITIES (FULL ACTIVITIES VIEW) */}
            {navTab === 'activities' && (
              <div className="space-y-5 text-left max-w-5xl mx-auto">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setNavTab('home')}
                    className="px-4 py-2 rounded-full bg-white hover:bg-purple-50 text-[#5B3EBD] font-extrabold text-xs border border-purple-100 shadow-2xs transition-colors cursor-pointer flex items-center gap-1.5"
                  >
                    <Icon name="arrow-left" className="w-3.5 h-3.5 shrink-0" />
                    <span>Back to Home</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsUploadModalOpen(true)}
                    className="px-4 py-2 rounded-full bg-[#7C5CE9] hover:bg-[#6C4CE0] text-white text-xs font-extrabold flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
                  >
                    <Icon name="upload" className="w-3.5 h-3.5 shrink-0" />
                    <span>+ Upload My Activity</span>
                  </button>
                </div>

                <div className="bg-white rounded-[26px] p-5 sm:p-6 border border-[#EDE8F5] shadow-2xs space-y-4">
                  <div className="flex items-center gap-1.5 p-1 bg-[#F1EEF9] rounded-full">
                    <button
                      type="button"
                      onClick={() => setActivityTab('teacher')}
                      className={`flex-1 py-2 px-4 rounded-full text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${activityTab === 'teacher'
                          ? 'bg-[#5B3EBD] text-white shadow-xs'
                          : 'text-[#6B658A] hover:text-[#2D2A3E]'
                        }`}
                    >
                      <Icon name="cloud" className="w-3.5 h-3.5 shrink-0" />
                      <span>Teacher&apos;s Uploads ({teacherActivities.length + assignedActivities.length})</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActivityTab('student_uploads')}
                      className={`flex-1 py-2 px-4 rounded-full text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${activityTab === 'student_uploads'
                          ? 'bg-[#5B3EBD] text-white shadow-xs'
                          : 'text-[#6B658A] hover:text-[#2D2A3E]'
                        }`}
                    >
                      <Icon name="check-circle" className="w-3.5 h-3.5 shrink-0" />
                      <span>My Submitted Works ({studentUploads.length})</span>
                    </button>
                  </div>

                  {activityTab === 'teacher' ? (
                    <div>
                      <ParentAssignedActivitiesList
                        studentId={selectedChild?.id}
                        childName={greetingName}
                        assignedActivities={assignedActivities}
                        loading={assignedActivitiesLoading}
                        onSubmitted={() => {
                    invalidateCache(`parent-curriculum-flow:${selectedChild?.id}`);
                    return loadCurriculumFlowForChild();
                  }}
                        onPreviewFile={handleOpenStudentPreviewModal}
                      />
                      {teacherActivities.length === 0 && assignedActivities.length === 0 ? (
                        <div className="p-8 text-center text-xs text-[#7A748A]">
                          No teacher activities uploaded yet.
                        </div>
                      ) : (
                        <div className="space-y-3">
                          {teacherActivities.map((act) => {
                            const isVid = isVideoItem({
                              url: act.content_url,
                              file_name: act.file_name,
                              file_type: act.file_type,
                              module_type: act.module_type,
                            });
                            const actIcon = getActivityIcon(act.title, isVid);
                            const isDone = isActivityCompleted(act);
                            const isChecked = isActivityCheckedByTeacher(act);

                            return (
                              <div
                                key={act.id}
                                className="p-4 rounded-[22px] bg-[#FAF8FE] border border-[#EDE8F5] flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 transition-all hover:bg-white hover:border-[#D4C5F7]"
                              >
                                <div className="flex items-center gap-3.5 min-w-0">
                                  <div className="w-16 h-16 rounded-2xl bg-white border border-[#E5DEFA] flex items-center justify-center shrink-0 shadow-2xs">
                                    {actIcon}
                                  </div>
                                  <div className="min-w-0">
                                    <h4 className="font-baloo font-bold text-base text-[#2D2A3E] m-0 truncate">
                                      {act.title}
                                    </h4>
                                    <div className="text-xs font-bold text-[#7A748A] mt-0.5">
                                      Uploaded by: <span className="text-[#5B3EBD]">Teacher {act.teacher_name || adviserInfo.adviserName}</span>
                                    </div>
                                    <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                                      {isChecked ? (
                                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300">
                                          <span>Checked by Teacher</span>
                                          <Icon name="check-circle" className="w-3 h-3 text-emerald-700 shrink-0" />
                                        </span>
                                      ) : isDone ? (
                                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black bg-purple-100 text-[#5B3EBD] border border-purple-200">
                                          <span>Submitted</span>
                                          <Icon name="check-circle" className="w-3 h-3 text-[#5B3EBD] shrink-0" />
                                        </span>
                                      ) : (
                                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black bg-amber-50 text-amber-800 border border-amber-200">
                                          <span>Pending</span>
                                          <Icon name="pencil" className="w-3 h-3 text-amber-700 shrink-0" />
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                </div>

                                <div className="flex items-center gap-2 shrink-0 flex-wrap sm:flex-nowrap">
                                  <button
                                    type="button"
                                    onClick={() => openMaterial(act, 'home')}
                                    className="px-3.5 py-1.5 rounded-full bg-[#EDE8F9] hover:bg-[#E0D7F7] text-[#5B3EBD] font-extrabold text-xs transition-colors cursor-pointer flex items-center gap-1"
                                  >
                                    <Icon name="eye" className="w-3.5 h-3.5 shrink-0" />
                                    <span>View Lesson</span>
                                  </button>
                                  {isVid && (
                                    <button
                                      type="button"
                                      onClick={() => openMaterial(act, 'home')}
                                      className="px-3.5 py-1.5 rounded-full bg-[#FFF0F4] hover:bg-[#FFE0EB] text-[#E11D48] font-extrabold text-xs transition-colors cursor-pointer flex items-center gap-1"
                                    >
                                      <Icon name="play" className="w-3.5 h-3.5 shrink-0" />
                                      <span>Watch &amp; Play</span>
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => openMaterial(act, 'home')}
                                    className="px-4 py-1.5 rounded-full bg-white hover:bg-purple-50 text-[#7C5CE9] border border-[#7C5CE9] font-extrabold text-xs transition-colors cursor-pointer flex items-center gap-1 shadow-2xs"
                                  >
                                    <span>Open Activity</span> <span>&rarr;</span>
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div>
                      {studentUploads.length === 0 ? (
                        <div className="p-8 text-center text-xs text-[#7A748A]">
                          No uploaded works yet. Click &quot;+ Upload My Activity&quot; above to submit.
                        </div>
                      ) : (
                        <div className="space-y-3">
                          {studentUploads
                            .filter((u) => !u.is_deleted)
                            .map((u) => {
                              const isImg = isImageItem({
                                url: u.mediaUrl,
                                file_name: u.fileName,
                                file_type: u.fileType,
                              });
                              const isVid = isVideoItem({
                                url: u.mediaUrl,
                                file_name: u.fileName,
                                file_type: u.fileType,
                              });
                              const openPreview = () =>
                                handleOpenStudentPreviewModal({
                                  title: u.title,
                                  category: u.category,
                                  note: u.note,
                                  fileUrl: u.mediaUrl,
                                  fileName: u.fileName || u.title,
                                  fileType: u.fileType || (isVid ? 'MP4' : isImg ? 'IMAGE' : 'FILE'),
                                  fileSize: u.fileSize || '',
                                  checked: Boolean(u.teacherChecked || (u.status || '').toLowerCase().includes('checked')),
                                });

                              return (
                                <div
                                  key={u.id}
                                  className="p-4 rounded-[22px] bg-[#FAF8FE] border border-[#EDE8F5] flex flex-col sm:flex-row sm:items-start justify-between gap-3.5 transition-all hover:bg-white hover:border-[#D4C5F7]"
                                >
                                  <div className="flex items-start gap-3.5 min-w-0 flex-1">
                                    {u.mediaUrl && isImg && u.mediaUrl.startsWith('data:image/') ? (
                                      <img
                                        src={u.mediaUrl}
                                        alt={u.title}
                                        onClick={openPreview}
                                        className="w-16 h-16 rounded-2xl object-cover shrink-0 border border-gray-200 cursor-pointer shadow-2xs hover:opacity-90"
                                      />
                                    ) : u.mediaUrl && isVid ? (
                                      <div
                                        onClick={openPreview}
                                        className="w-16 h-16 rounded-2xl bg-purple-100 text-purple-800 border border-purple-200 flex flex-col items-center justify-center gap-0.5 shrink-0 font-extrabold text-[10px] cursor-pointer shadow-2xs hover:bg-purple-200"
                                      >
                                        <PlayfulIcon name="video" size={22} blob={false} />
                                        <span>{u.fileType || 'VIDEO'}</span>
                                      </div>
                                    ) : u.mediaUrl ? (
                                      <div
                                        onClick={openPreview}
                                        className="w-16 h-16 rounded-2xl bg-blue-50 text-blue-700 border border-blue-200 flex flex-col items-center justify-center gap-0.5 shrink-0 font-extrabold text-[10px] cursor-pointer shadow-2xs hover:bg-blue-100"
                                      >
                                        <PlayfulIcon name="file" size={22} blob={false} />
                                        <span>{u.fileType || 'FILE'}</span>
                                      </div>
                                    ) : (
                                      <div className="w-16 h-16 rounded-2xl bg-orange-100 text-orange-600 flex items-center justify-center shrink-0 font-bold shadow-2xs">
                                        <PlayfulIcon name="image" size={26} blob={false} />
                                      </div>
                                    )}

                                    <div className="min-w-0 flex-1">
                                      <div className="flex items-center justify-between gap-2 flex-wrap">
                                        <h4 className="font-baloo font-bold text-base text-[#2D2A3E] m-0 truncate">
                                          {u.title}
                                        </h4>
                                        {u.teacherChecked || (u.status || '').toLowerCase().includes('checked') ? (
                                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300">
                                            <span>Checked by Teacher</span>
                                            <Icon name="check-circle" className="w-3 h-3 text-emerald-700 shrink-0" />
                                          </span>
                                        ) : String(u.rawStatus || u.status || '').toLowerCase().includes('redo') ? (
                                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black bg-rose-100 text-rose-800 border border-rose-300">
                                            <span>Redo Requested</span>
                                            <Icon name="warning" className="w-3 h-3 text-rose-700 shrink-0" />
                                          </span>
                                        ) : (
                                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black bg-amber-50 text-amber-800 border border-amber-200">
                                            <span>Waiting for Teacher</span>
                                            <Icon name="clock" className="w-3 h-3 text-amber-700 shrink-0" />
                                          </span>
                                        )}
                                      </div>
                                      <div className="text-xs text-[#7A748A] font-bold mt-0.5">
                                        Subject: <b className="text-[#2D2A3E]">{u.category}</b> • {u.uploadedAt}
                                      </div>
                                      {u.note && (
                                        <p className="text-xs text-[#554D69] mt-1 m-0 bg-white p-2.5 rounded-xl border border-[#EDE8F5]">
                                          &ldquo;{u.note}&rdquo;
                                        </p>
                                      )}
                                    </div>
                                  </div>

                                  {u.mediaUrl && (
                                    <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                                      <button
                                        type="button"
                                        onClick={openPreview}
                                        className="px-3.5 py-1.5 rounded-full bg-[#EDE8F9] hover:bg-[#E0D7F7] text-[#5B3EBD] text-xs font-extrabold cursor-pointer flex items-center gap-1"
                                      >
                                        <Icon name={isVid ? 'play' : 'eye'} className="w-3.5 h-3.5 shrink-0" />
                                        <span>{isVid ? 'Play' : 'View'}</span>
                                      </button>
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB 3B: PROGRESS (CURRICULUM SKILLS, TEACHER FEEDBACK & BADGES) */}
            {navTab === 'progress' && (
              <ParentProgressView
                childName={greetingName}
                adviserName={adviserInfo.adviserName}
                overview={childProgressOverview}
                loading={childProgressLoading}
                error={childProgressError}
                onRefresh={loadCurriculumFlowForChild}
                onBackHome={() => setNavTab('home')}
                onOpenActivities={() => setNavTab('activities')}
              />
            )}

            {/* TAB 4: RESOURCES (6 BILINGUAL TOPICS) */}
            {navTab === 'resources' && (
              <div className="space-y-5 text-left max-w-5xl mx-auto">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setNavTab('home')}
                    className="px-4 py-2 rounded-full bg-white hover:bg-purple-50 text-[#5B3EBD] font-extrabold text-xs border border-purple-100 shadow-2xs transition-colors cursor-pointer flex items-center gap-1.5"
                  >
                    <Icon name="arrow-left" className="w-3.5 h-3.5 shrink-0" />
                    <span>Back to Home</span>
                  </button>
                  <span className="text-xs font-bold text-[#7A748A]">
                    6 Bilingual Topics (English &amp; Bisaya)
                  </span>
                </div>

                <div className="bg-white rounded-[26px] p-5 sm:p-6 border border-[#EDE8F5] shadow-2xs space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <PlayfulIcon name="books" size={22} />
                      <div>
                        <h3 className="font-baloo text-xl font-black text-[#2D2A3E] m-0">
                          Early Childhood Learning Topics
                        </h3>
                        <p className="text-xs text-[#7A748A] font-bold m-0 mt-0.5">
                          Interactive lessons, audio pronunciation, flashcards &amp; stories
                        </p>
                      </div>
                    </div>
                    <span className="text-xs font-black text-[#5B3EBD] bg-purple-50 px-3 py-1 rounded-full border border-purple-200 hidden sm:inline-block">
                      Pre-K 1 &amp; Pre-K 2
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 pt-2">
                    {categories.map((c, i) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => openCategory(c)}
                        className={`group relative border-none rounded-[24px] py-6 px-4 flex flex-col items-center gap-2.5 font-baloo font-bold text-white cursor-pointer shadow-bump transition-all hover:scale-[1.03] active:translate-y-1 ${PALETTES[i % PALETTES.length]
                          }`}
                      >
                        <CategoryBadge
                          id={c.id}
                          className="w-16 h-16 sm:w-20 sm:h-20 shrink-0 transition-transform group-hover:scale-105 drop-shadow-sm"
                        />
                        <div className="text-center leading-tight">
                          <div className="text-lg sm:text-xl font-black tracking-tight drop-shadow-xs">
                            {c.name}
                          </div>
                          <div className="text-xs font-bold opacity-90 drop-shadow-xs italic">
                            {c.bisayaName}
                          </div>
                        </div>
                        <span className="text-[11px] font-extrabold bg-black/15 text-white/95 px-3 py-0.5 rounded-full mt-1">
                          {c.items?.length || 0} items • English &amp; Bisaya
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* TAB 5: MESSAGES (TEACHER ANNOUNCEMENTS) */}
            {navTab === 'messages' && (
              <div className="space-y-5 text-left max-w-4xl mx-auto">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setNavTab('home')}
                    className="px-4 py-2 rounded-full bg-white hover:bg-purple-50 text-[#5B3EBD] font-extrabold text-xs border border-purple-100 shadow-2xs transition-colors cursor-pointer flex items-center gap-1.5"
                  >
                    <Icon name="arrow-left" className="w-3.5 h-3.5 shrink-0" />
                    <span>Back to Home</span>
                  </button>
                  <span className="text-xs font-bold text-[#7A748A]">
                    Teacher Announcements
                  </span>
                </div>

                <div className="bg-[#EEF5FF] rounded-[26px] p-5 sm:p-6 border border-[#DCE9FA] shadow-2xs space-y-4">
                  <div className="flex items-center gap-3">
                    <div className="w-12 h-12 rounded-2xl bg-[#D6E6FF] flex items-center justify-center shrink-0 shadow-xs">
                      <PlayfulIcon name="megaphone" size={26} blob={false} label="Teacher announcements" />
                    </div>
                    <div>
                      <h3 className="font-baloo text-xl font-black text-[#1E293B] m-0">
                        Teacher Announcements
                      </h3>
                      <p className="text-xs text-[#64748B] font-bold m-0 mt-0.5">
                        Official updates from {adviserInfo.adviserName} • {adviserInfo.cdcName}
                      </p>
                    </div>
                  </div>

                  {announcements.length === 0 ? (
                    <div className="p-8 text-center text-xs text-[#64748B] italic bg-white/70 rounded-2xl border border-blue-100">
                      No announcements posted yet. Check back soon for classroom updates!
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {announcements.map((ann) => (
                        <div
                          key={ann.id}
                          className="p-4 sm:p-5 rounded-2xl bg-white border border-blue-100/80 shadow-2xs space-y-2 text-left"
                        >
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div className="flex flex-wrap items-center gap-2">
                              <h4 className="font-baloo font-bold text-base text-[#1E293B] m-0">
                                {ann.title}
                              </h4>
                              {ann.target_type === 'student' && (
                                <span className="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 text-[11px] font-bold">
                                  Personal Update for {ann.target_student_name}
                                </span>
                              )}
                            </div>
                            <span className="inline-flex items-center gap-1 text-xs font-bold text-[#64748B]">
                              <PlayfulIcon name="calendar" size={14} blob={false} />
                              <span>{ann.created_at ? new Date(ann.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'Recent'}</span>
                            </span>
                          </div>
                          <p className="text-xs sm:text-[13px] text-[#475569] leading-relaxed m-0 whitespace-pre-wrap">
                            {ann.message}
                          </p>
                          <div className="text-[11px] font-bold text-[#3B82F6] pt-1">
                            From Teacher {adviserInfo.adviserName} • {adviserInfo.cdcName}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB 6: SETTINGS (ACCOUNT & DAYCARE INFO) */}
            {navTab === 'settings' && (
              <div className="space-y-5 text-left max-w-3xl mx-auto">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setNavTab('home')}
                    className="px-4 py-2 rounded-full bg-white hover:bg-purple-50 text-[#5B3EBD] font-extrabold text-xs border border-purple-100 shadow-2xs transition-colors cursor-pointer flex items-center gap-1.5"
                  >
                    <Icon name="arrow-left" className="w-3.5 h-3.5 shrink-0" />
                    <span>Back to Home</span>
                  </button>
                  <span className="text-xs font-bold text-[#7A748A]">
                    Account &amp; Day Care Center
                  </span>
                </div>

                <div className="bg-white rounded-[26px] p-6 border border-[#EDE8F5] shadow-2xs space-y-5">
                  <div className="flex items-center gap-3 pb-4 border-b border-[#F1EDF9]">
                    <PlayfulIcon name="settings" size={24} />
                    <div>
                      <h3 className="font-baloo text-xl font-black text-[#2D2A3E] m-0">
                        Student &amp; Parent Profile
                      </h3>
                      <p className="text-xs text-[#7A748A] font-bold m-0 mt-0.5">
                        Connected to MSWDO Early Childhood System
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs font-bold text-[#554D69]">
                    <div className="p-3.5 rounded-2xl bg-[#FAF8FE] border border-[#EDE8F5] space-y-1">
                      <div className="text-[11px] text-[#7A748A] uppercase">Learner Name</div>
                      <div className="font-black text-sm text-[#2D2A3E]">{greetingName}</div>
                    </div>

                    <div className="p-3.5 rounded-2xl bg-[#FAF8FE] border border-[#EDE8F5] space-y-1">
                      <div className="text-[11px] text-[#7A748A] uppercase">Parent / Registered Email</div>
                      <div className="font-black text-sm text-[#2D2A3E]">{profile?.email || 'Registered Parent'}</div>
                    </div>

                    <div className="p-3.5 rounded-2xl bg-[#FAF8FE] border border-[#EDE8F5] space-y-1">
                      <div className="text-[11px] text-[#7A748A] uppercase">Assigned Day Care Center</div>
                      <div className="font-black text-sm text-[#2D2A3E]">{adviserInfo.cdcName}</div>
                    </div>

                    <div className="p-3.5 rounded-2xl bg-[#FAF8FE] border border-[#EDE8F5] space-y-1">
                      <div className="text-[11px] text-[#7A748A] uppercase">Class Teacher Adviser</div>
                      <div className="font-black text-sm text-[#2D2A3E]">{adviserInfo.adviserName}</div>
                    </div>
                  </div>

                  <div className="pt-4 border-t border-[#F1EDF9] flex items-center justify-between flex-wrap gap-3">
                    <p className="text-xs text-[#7A748A] m-0 font-semibold">
                      Need help or updates? Contact your assigned teacher or visit MSWDO Manolo Fortich.
                    </p>
                    <button
                      type="button"
                      onClick={handleLogout}
                      className="px-4 py-2 rounded-full bg-rose-50 hover:bg-rose-100 text-rose-700 font-extrabold text-xs border border-rose-200 shadow-2xs transition-colors cursor-pointer flex items-center gap-1.5"
                    >
                      <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 9V5.25A2.25 2.25 0 0013.5 3h-6a2.25 2.25 0 00-2.25 2.25v13.5A2.25 2.25 0 007.5 21h6a2.25 2.25 0 002.25-2.25V15M12 9l-3 3m0 0l3 3m-3-3h12.75" />
                      </svg>
                      <span>Sign Out</span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}


        {/* ======================================================== */}
        {/* VIEW 2: CATEGORY BILINGUAL CONTENT EXPLORER             */}
        {/* ======================================================== */}
        {view === 'category_detail' && currentCategory && (
          <div className="space-y-4 text-left">
            <button
              onClick={() => setView('home')}
              className="border-none bg-white rounded-2xl px-4.5 py-2.5 font-extrabold text-sm text-[#3a3226] cursor-pointer shadow-flat flex items-center gap-1.5 hover:bg-gray-50 transition-colors"
            >
              <Icon name="arrow-left" className="w-4 h-4 shrink-0" />
              <span>Back to Home</span>
            </button>

            {/* Category Header Banner */}
            <div className="bg-white rounded-3xl p-5 shadow-soft border border-[#F0E4CE] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <CategoryBadge id={currentCategory.id} className="w-16 h-16 shrink-0 drop-shadow-sm" />
                <div>
                  <h2 className="font-baloo text-2xl font-black text-[#3a3226] m-0 flex items-center gap-2 flex-wrap">
                    <span>{currentCategory.name}</span>
                    <span className="text-accent text-lg font-bold">• {currentCategory.bisayaName}</span>
                  </h2>
                  <p className="text-xs text-[#6b5c42] mt-0.5 m-0 font-medium">
                    {currentCategory.subtitle} • <span className="italic">{currentCategory.subtitleBisaya}</span>
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={() => {
                    playAudioWord(currentCategory.name, 'en-US');
                  }}
                  className="px-3.5 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 text-[#8C6200] font-baloo font-bold text-xs flex items-center gap-1.5 border border-amber-200 transition-colors cursor-pointer"
                  title="Pronounce Category"
                >
                  <PlayfulIcon name="speaker" size={16} blob={false} />
                  <span>Listen / Paminaw</span>
                </button>
                <span className="text-xs font-bold text-[#6b5c42] bg-[#F7F2E7] px-3 py-1.5 rounded-xl">
                  {currentCategory.items.length} items
                </span>
              </div>
            </div>

            {/* Instruction Banner for Toddlers & Parents */}
            <div className="bg-[#FFFDF8] rounded-2xl px-4 py-2.5 border border-[#F0E4CE] flex items-center justify-between text-xs text-[#6b5c42]">
              <div className="flex items-center gap-2">
                <PlayfulIcon name="lightbulb" size={16} blob={false} />
                <span>Tap any card to view large flashcard • Pindota ang kard aron makita sa dako</span>
              </div>
              <span className="text-[11px] font-bold text-accent">English &amp; Bisaya</span>
            </div>

            {/* 1. ALPHABET / ALPETO BILINGUAL CARDS (A-Z) */}
            {currentCategory.id === 'cat-alphabet' && (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3.5">
                {currentCategory.items.map((item, idx) => (
                  <div
                    key={item.id}
                    onClick={() => setActiveFlashcardIndex(idx)}
                    className="group bg-white rounded-2xl p-4 shadow-soft border border-[#F0E4CE] text-center space-y-2 cursor-pointer hover:border-coral hover:translate-y-[-2px] transition-all flex flex-col justify-between"
                  >
                    <div>
                      <div className="flex items-center justify-between">
                        <span className="font-baloo text-2xl font-black text-coral">
                          {item.letter}
                        </span>
                        <span className="text-[10px] font-bold text-gray-400 bg-gray-100 px-1.5 py-0.5 rounded">
                          {item.phonetic}
                        </span>
                      </div>
                      <div className="my-2 flex justify-center transform group-hover:scale-110 transition-transform">
                        <KidIllustration name={item.icon} className="w-16 h-16" label={item.english} />
                      </div>
                      <div className="font-baloo font-bold text-lg text-[#3a3226] leading-tight">
                        {item.english}
                      </div>
                      <div className="text-xs font-bold text-accent bg-orange-50 px-2 py-0.5 rounded-full inline-block mt-1">
                        {item.bisaya}
                      </div>
                    </div>

                    <div className="pt-2 border-t border-gray-100 mt-2">
                      <div className="text-[10.5px] text-[#7a7a7a] font-medium leading-tight mb-2 line-clamp-1">
                        {item.note}
                      </div>
                      <div className="flex items-center justify-center gap-1.5">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            playAudioWord(item.english, 'en-US');
                          }}
                          className="px-2 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 text-[10.5px] font-extrabold flex items-center gap-1 transition-colors"
                          title="Listen in English"
                        >
                          <Icon name="volume" className="w-3 h-3 shrink-0" />
                          <span>EN</span>
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* 2. NUMBERS / MGA NUMERO BILINGUAL CARDS (0 to 10) */}
            {currentCategory.id === 'cat-numbers' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                {currentCategory.items.map((item, idx) => (
                  <div
                    key={item.id}
                    onClick={() => setActiveFlashcardIndex(idx)}
                    className="group bg-white rounded-2xl p-4 shadow-soft border border-[#F0E4CE] text-left flex items-center gap-4 cursor-pointer hover:border-turquoise hover:translate-y-[-2px] transition-all"
                  >
                    <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-[#00BCD4] to-[#0097A7] text-white flex items-center justify-center font-baloo text-3xl font-black shrink-0 shadow-sm group-hover:scale-105 transition-transform">
                      {item.num}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <div className="font-baloo font-bold text-lg text-[#3a3226]">
                          {item.english} • <span className="text-accent">{item.bisaya}</span>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              playAudioWord(item.english, 'en-US');
                            }}
                            className="p-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 text-[11px] font-bold flex items-center gap-1"
                            title="English"
                          >
                            <Icon name="volume" className="w-3 h-3 shrink-0" />
                            <span>EN</span>
                          </button>
                        </div>
                      </div>
                      <div className="my-1.5 flex justify-start">
                        <CountingVisual
                          iconKey={item.visualIcon}
                          count={item.visualCount}
                          itemSize="w-6 h-6"
                          label={item.countText}
                        />
                      </div>
                      <div className="text-xs text-[#6b5c42] font-semibold">
                        {item.countText}
                      </div>
                      <div className="text-[11px] text-[#8C7A63] mt-0.5">
                        {item.sample}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* 3. COLORS / MGA KOLOR BILINGUAL CARDS (10 Colors) */}
            {currentCategory.id === 'cat-colors' && (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3.5">
                {currentCategory.items.map((item, idx) => (
                  <div
                    key={item.id}
                    onClick={() => setActiveFlashcardIndex(idx)}
                    className="group bg-white rounded-2xl p-4 shadow-soft border border-[#F0E4CE] text-center space-y-2 cursor-pointer hover:border-[#FFD93D] hover:translate-y-[-2px] transition-all flex flex-col justify-between"
                  >
                    <div>
                      <div
                        className="w-16 h-16 rounded-full mx-auto border-4 border-white shadow-md flex items-center justify-center group-hover:scale-105 transition-transform overflow-hidden"
                        style={{ backgroundColor: item.colorHex, color: item.textColor || '#FFFFFF' }}
                      >
                        <KidIllustration name={item.icon} className="w-11 h-11" label={item.english} />
                      </div>
                      <div className="mt-2.5">
                        <div className="font-baloo font-bold text-base text-[#3a3226] leading-tight">
                          {item.english}
                        </div>
                        <div className="text-xs font-bold text-accent">
                          {item.bisaya}
                        </div>
                      </div>
                      <div className="text-[11px] text-[#7a7a7a] leading-tight mt-1">
                        {item.sample}
                      </div>
                    </div>

                    <div className="pt-2 border-t border-gray-100 flex items-center justify-center gap-1.5 mt-2">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          playAudioWord(item.english, 'en-US');
                        }}
                        className="px-2 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 text-[10.5px] font-extrabold flex items-center gap-1"
                      >
                        <Icon name="volume" className="w-3 h-3 shrink-0" />
                        <span>EN</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* 4. SHAPES / MGA PORMA BILINGUAL CARDS (8 Shapes) */}
            {currentCategory.id === 'cat-shapes' && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
                {currentCategory.items.map((item, idx) => (
                  <div
                    key={item.id}
                    onClick={() => setActiveFlashcardIndex(idx)}
                    className="group bg-white rounded-2xl p-4 shadow-soft border border-[#F0E4CE] text-center space-y-2 cursor-pointer hover:border-leaf hover:translate-y-[-2px] transition-all flex flex-col justify-between"
                  >
                    <div>
                      <div className="my-1 flex justify-center group-hover:scale-110 transition-transform">
                        <KidIllustration name={item.icon} className="w-16 h-16" label={item.english} />
                      </div>
                      <div className="font-baloo font-bold text-base text-[#3a3226]">
                        {item.english}
                      </div>
                      <div className="text-xs font-bold text-[#2E7D32] bg-emerald-50 px-2.5 py-0.5 rounded-full inline-block mt-0.5">
                        {item.bisaya}
                      </div>
                      <div className="text-[11px] text-[#7a7a7a] leading-tight pt-1.5 line-clamp-2">
                        {item.sample}
                      </div>
                    </div>

                    <div className="pt-2 border-t border-gray-100 flex items-center justify-center gap-1.5 mt-2">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          playAudioWord(item.english, 'en-US');
                        }}
                        className="px-2 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 text-[10.5px] font-extrabold flex items-center gap-1"
                      >
                        <Icon name="volume" className="w-3 h-3 shrink-0" />
                        <span>EN</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* 5. ANIMALS / MGA HAYOP BILINGUAL CARDS (12 Animals) */}
            {currentCategory.id === 'cat-animals' && (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3.5">
                {currentCategory.items.map((item, idx) => (
                  <div
                    key={item.id}
                    onClick={() => setActiveFlashcardIndex(idx)}
                    className="group bg-white rounded-2xl p-4 shadow-soft border border-[#F0E4CE] text-center space-y-1.5 cursor-pointer hover:border-purple hover:translate-y-[-2px] transition-all flex flex-col justify-between"
                  >
                    <div>
                      <div className="my-1 flex justify-center group-hover:scale-110 transition-transform">
                        <KidIllustration name={item.icon} className="w-16 h-16" label={item.english} />
                      </div>
                      <div className="font-baloo font-bold text-base text-[#3a3226]">
                        {item.english}
                      </div>
                      <div className="text-xs font-bold text-[#6A1B9A] bg-purple-50 px-2 py-0.5 rounded-full inline-block">
                        {item.bisaya}
                      </div>
                      <div className="text-xs font-black text-coral pt-1">
                        Sound: "{item.sound}"
                      </div>
                      <div className="text-[10.5px] text-[#7a7a7a] leading-tight line-clamp-2 mt-1">
                        {item.note}
                      </div>
                    </div>

                    <div className="pt-2 border-t border-gray-100 flex items-center justify-center gap-1.5 mt-2">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          playAudioWord(item.english, 'en-US');
                        }}
                        className="px-2 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 text-[10.5px] font-extrabold flex items-center gap-1"
                      >
                        <Icon name="volume" className="w-3 h-3 shrink-0" />
                        <span>EN</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* 6. STORIES / MGA SUGILANON BILINGUAL STORIES */}
            {currentCategory.id === 'cat-stories' && (
              <div className="space-y-4">
                {selectedStory ? (
                  <div className="bg-white rounded-3xl p-6 shadow-soft border border-[#F0E4CE] space-y-4">
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <button
                        onClick={() => {
                          window.speechSynthesis?.cancel();
                          setSelectedStory(null);
                        }}
                        className="px-3 py-1.5 rounded-xl bg-gray-100 hover:bg-gray-200 text-xs font-bold text-[#3a3226] cursor-pointer flex items-center gap-1.5"
                      >
                        <Icon name="arrow-left" className="w-3.5 h-3.5 shrink-0" />
                        <span>Back to Stories List</span>
                      </button>

                      {/* Language filter for reader */}
                      <div className="flex items-center gap-1 p-1 bg-amber-50 rounded-xl border border-amber-200">
                        <button
                          onClick={() => setStoryLanguageTab('both')}
                          className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all flex items-center gap-1 ${storyLanguageTab === 'both' ? 'bg-white text-dash-ink shadow-xs' : 'text-[#8C6200]'
                            }`}
                        >
                          <PlayfulIcon name="sparkles" size={14} blob={false} />
                          <span>Both</span>
                        </button>
                        <button
                          onClick={() => setStoryLanguageTab('en')}
                          className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all flex items-center gap-1 ${storyLanguageTab === 'en' ? 'bg-white text-dash-ink shadow-xs' : 'text-[#8C6200]'
                            }`}
                        >
                          <PlayfulIcon name="book-open" size={14} blob={false} />
                          <span>English</span>
                        </button>
                        <button
                          onClick={() => setStoryLanguageTab('bis')}
                          className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all flex items-center gap-1 ${storyLanguageTab === 'bis' ? 'bg-white text-dash-ink shadow-xs' : 'text-[#8C6200]'
                            }`}
                        >
                          <PlayfulIcon name="hibiscus" size={14} blob={false} />
                          <span>Bisaya</span>
                        </button>
                      </div>
                    </div>

                    {/* Story Header */}
                    <div className="flex items-center gap-3.5 pb-2 border-b border-gray-100">
                      <KidIllustration name={selectedStory.icon} className="w-16 h-16 shrink-0" label={selectedStory.english} />
                      <div>
                        <div className="text-[11px] font-bold text-accent uppercase tracking-wider">
                          {selectedStory.theme}
                        </div>
                        <h3 className="font-baloo text-xl font-black text-[#3a3226] m-0">
                          {selectedStory.english}
                        </h3>
                        <div className="text-sm font-bold text-coral-deep italic">
                          {selectedStory.bisaya}
                        </div>
                      </div>
                    </div>

                    {/* Audio read-aloud buttons */}
                    <div className="flex items-center gap-2 flex-wrap">
                      <button
                        onClick={() => playAudioWord(selectedStory.storyEnglish, 'en-US')}
                        className="px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 font-bold text-xs flex items-center gap-1.5 transition-colors cursor-pointer border border-blue-200"
                      >
                        <PlayfulIcon name="speaker" size={15} blob={false} />
                        <span>Read in English</span>
                      </button>
                      <button
                        onClick={() => window.speechSynthesis?.cancel()}
                        className="px-2.5 py-1.5 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold text-xs flex items-center gap-1 transition-colors cursor-pointer"
                      >
                        <PlayfulIcon name="stop" size={15} blob={false} />
                        <span>Stop Audio</span>
                      </button>
                    </div>

                    {/* Story paragraphs */}
                    <div className="space-y-3 pt-2 text-sm leading-relaxed">
                      {(storyLanguageTab === 'both' || storyLanguageTab === 'en') && (
                        <div className="bg-amber-50/70 p-4.5 rounded-2xl border border-amber-200">
                          <div className="text-xs font-extrabold text-accent uppercase mb-1.5 flex items-center gap-1.5">
                            <PlayfulIcon name="book-open" size={15} blob={false} />
                            <span>English Story</span>
                          </div>
                          <p className="m-0 text-[#3a3226] font-medium leading-relaxed text-[15px]">
                            {selectedStory.storyEnglish}
                          </p>
                        </div>
                      )}

                      {(storyLanguageTab === 'both' || storyLanguageTab === 'bis') && (
                        <div className="bg-orange-50/70 p-4.5 rounded-2xl border border-orange-200">
                          <div className="text-xs font-extrabold text-coral-deep uppercase mb-1.5 flex items-center gap-1.5">
                            <PlayfulIcon name="hibiscus" size={15} blob={false} />
                            <span>Sugilanon sa Bisaya</span>
                          </div>
                          <p className="m-0 text-[#3a3226] font-medium leading-relaxed text-[15px]">
                            {selectedStory.storyBisaya}
                          </p>
                        </div>
                      )}
                    </div>

                    <div className="bg-emerald-50 p-3.5 rounded-2xl border border-emerald-200 text-xs font-bold text-emerald-800 flex items-center gap-2">
                      <PlayfulIcon name="lightbulb" size={18} blob={false} />
                      <span>{selectedStory.lesson}</span>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                    {currentCategory.items.map((story) => (
                      <div
                        key={story.id}
                        onClick={() => setSelectedStory(story)}
                        className="bg-white rounded-2xl p-4.5 shadow-soft border border-[#F0E4CE] flex items-start justify-between gap-3 cursor-pointer hover:border-orange hover:translate-y-[-2px] transition-all"
                      >
                        <div className="flex items-start gap-3.5">
                          <KidIllustration name={story.icon} className="w-14 h-14 shrink-0 mt-0.5" label={story.english} />
                          <div>
                            <div className="text-[10.5px] font-bold text-accent uppercase">
                              {story.theme}
                            </div>
                            <div className="font-baloo font-bold text-base text-[#3a3226] leading-snug">
                              {story.english}
                            </div>
                            <div className="text-xs font-bold text-coral-deep italic">
                              {story.bisaya}
                            </div>
                            <div className="text-[11.5px] text-[#7a7a7a] mt-1.5 line-clamp-2">
                              {story.summary}
                            </div>
                          </div>
                        </div>
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-accent bg-orange-50 px-2.5 py-1 rounded-lg shrink-0 mt-1">
                          <span>Read</span>
                          <Icon name="arrow-right" className="w-3 h-3 shrink-0" />
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* ======================================================== */}
        {/* VIEW 3: CONTENT VIEW (Doing teacher assigned activity)   */}
        {/* ======================================================== */}
        {view === 'content' && currentMaterial && (() => {
          const cleanRawUrl =
            typeof currentMaterial.content_url === 'string' &&
              currentMaterial.content_url !== 'true' &&
              currentMaterial.content_url !== 'false'
              ? currentMaterial.content_url.trim()
              : null;
          const rawTeacherFileUrl = cleanRawUrl;
          const teacherFileUrl =
            resolvedTeacherMediaUrl ||
            (cleanRawUrl && !cleanRawUrl.startsWith('idb://') && !cleanRawUrl.startsWith('sbchunk://')
              ? cleanRawUrl
              : null);
          const teacherFileName = currentMaterial.file_name || '';
          const teacherFileType = (currentMaterial.file_type || '').toUpperCase();
          const teacherFileSize = currentMaterial.file_size || '';

          const teacherEmbedUrl = getEmbeddedVideoUrl(teacherFileUrl);

          const isTeacherImage = isImageItem({
            url: teacherFileUrl,
            file_name: teacherFileName,
            file_type: teacherFileType,
          }) || currentMaterial.module_type === 'image';

          const isTeacherVideo = Boolean(teacherEmbedUrl) || isVideoItem({
            url: teacherFileUrl || cleanRawUrl,
            file_name: teacherFileName,
            file_type: teacherFileType,
            module_type: currentMaterial.module_type,
          });

          const playableTeacherVideoUrl = isTeacherVideo
            ? !videoPlaybackBroken
              ? teacherFileUrl || resolvedCardVideoUrls[currentMaterial.id] || null
              : null
            : null;

          const isTeacherPdf = isPdfItem({
            url: teacherFileUrl,
            file_name: teacherFileName,
            file_type: teacherFileType,
          });

          const studentPreviewSrc = activityFileDisplayUrl || activityFilePreview;

          const isStudentFileImage =
            studentPreviewSrc &&
            isImageItem({
              url: studentPreviewSrc,
              file_name: activityFileName,
              file_type: activityFileType,
            });

          const isStudentFileVideo =
            studentPreviewSrc &&
            isVideoItem({
              url: studentPreviewSrc,
              file_name: activityFileName,
              file_type: activityFileType,
            });

          return (
            <div>
              <button
                onClick={() => setView(backTarget)}
                className="border-none bg-white rounded-2xl px-4.5 py-2.5 font-extrabold text-sm text-[#3a3226] cursor-pointer shadow-flat mb-4 flex items-center gap-1.5"
              >
                <Icon name="arrow-left" className="w-4 h-4 shrink-0" />
                <span>Back</span>
              </button>
              <div className="bg-white rounded-[24px] p-5 sm:p-7 text-left shadow-soft border border-[#F0E4CE]">
                <div className="flex items-center gap-2 mb-2 text-xs font-bold text-accent flex-wrap">
                  <span className="px-2.5 py-0.5 rounded-full bg-orange-100 text-[#8C6200]">
                    {currentMaterial.category_name || 'Class Activity'}
                  </span>
                  {currentMaterial.teacher_name && (
                    <span>by {currentMaterial.teacher_name}</span>
                  )}
                </div>

                <h2 className="font-baloo text-2xl sm:text-3xl m-0 mb-4 text-[#3a3226]">
                  {currentMaterial.title}
                </h2>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                  {/* LEFT COLUMN ON LAPTOP: TEACHER INSTRUCTIONS & VIDEO / MATERIAL */}
                  <div className={currentMaterial.type === 'activity' ? 'lg:col-span-7 space-y-4' : 'lg:col-span-12 space-y-4'}>
                    {currentMaterial.content_text && (
                      <div className="bg-[#FFFDF8] p-4 sm:p-5 rounded-2xl border border-[#F0E4CE] text-[16px] sm:text-[17px] leading-[1.6] text-[#3a3226]">
                        {currentMaterial.content_text}
                      </div>
                    )}

                    {/* ==================================================== */}
                    {/* TEACHER'S UPLOADED FILE / VIDEO / LEARNING MATERIAL  */}
                    {/* ==================================================== */}
                    {(teacherFileUrl || teacherFileName || isTeacherVideo) && (
                      <div className="rounded-2xl border-2 border-[#E2ECF8] bg-[#F5F9FF] p-4 sm:p-5 space-y-3">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="text-xs font-extrabold text-blue-900 uppercase tracking-wide flex items-center gap-1.5">
                            <PlayfulIcon name={isTeacherVideo ? 'video' : 'paperclip'} size={16} blob={false} />
                            <span>
                              {isTeacherVideo
                                ? "Teacher's Video Lesson — Click Play to Watch!"
                                : "Teacher's Uploaded File / Material"}
                            </span>
                          </div>
                          {teacherFileType && (
                            <span className="px-2 py-0.5 rounded-md bg-blue-100 text-blue-800 font-black text-[10.5px]">
                              {teacherFileType} {teacherFileSize ? `• ${teacherFileSize}` : ''}
                            </span>
                          )}
                        </div>

                        {/* Inline Preview for Video (Embedded YouTube/Drive or Direct Video File) */}
                        {isTeacherVideo && (
                          playableTeacherVideoUrl ? (
                            teacherEmbedUrl ? (
                              <iframe
                                src={teacherEmbedUrl}
                                title={teacherFileName || currentMaterial.title}
                                className="w-full rounded-xl aspect-video border-2 border-purple-200 bg-black shadow-sm"
                                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                                allowFullScreen
                              />
                            ) : (
                              <video
                                key={playableTeacherVideoUrl}
                                controls
                                playsInline
                                preload="auto"
                                src={playableTeacherVideoUrl}
                                onLoadedMetadata={(e) => {
                                  if (e.currentTarget.currentTime === 0) {
                                    try {
                                      e.currentTarget.currentTime = 0.05;
                                    } catch { }
                                  }
                                }}
                                onError={() => {
                                  setVideoPlaybackBroken(true);
                                }}
                                className="w-full rounded-xl aspect-video border-2 border-purple-200 bg-black shadow-sm"
                              >
                                Your browser does not support HTML5 video playback.
                              </video>
                            )
                          ) : (
                            <div className="rounded-xl bg-purple-950/90 text-white p-4 flex flex-col sm:flex-row items-center justify-between gap-3 border-2 border-purple-300">
                              <div className="text-left">
                                <div className="font-bold text-xs text-purple-200 flex items-center gap-1.5">
                                  <Icon name="video" className="w-4 h-4 shrink-0 text-purple-300" />
                                  <span>{teacherFileName || currentMaterial.title}</span>
                                </div>
                                <div className="text-[11px] text-purple-300 mt-0.5">
                                  Select the teacher&apos;s video file once to cache and play it directly inside the dashboard without downloading:
                                </div>
                              </div>
                              <label className="px-3.5 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-extrabold cursor-pointer shrink-0 transition-colors flex items-center gap-1.5">
                                <Icon name="folder-open" className="w-4 h-4 shrink-0" />
                                <span>Load Teacher Video</span>
                                <input
                                  type="file"
                                  accept="video/*,.mp4,.webm,.mov,.m4v"
                                  className="hidden"
                                  onChange={(e) => {
                                    const f = e.target.files?.[0];
                                    if (f) handleRelinkTeacherVideo(currentMaterial, f);
                                  }}
                                />
                              </label>
                            </div>
                          )
                        )}

                        {/* Inline Preview for Image */}
                        {!isTeacherVideo && isTeacherImage && teacherFileUrl && (
                          <div className="rounded-xl overflow-hidden border border-blue-200 bg-white">
                            <img
                              src={teacherFileUrl}
                              alt={teacherFileName || currentMaterial.title}
                              className="w-full max-h-[440px] object-contain mx-auto block"
                            />
                          </div>
                        )}

                        {/* Inline Preview for PDF */}
                        {!isTeacherVideo && !isTeacherImage && isTeacherPdf && teacherFileUrl && (
                          <iframe
                            src={teacherFileUrl}
                            title={teacherFileName || currentMaterial.title}
                            className="w-full h-[440px] rounded-xl border border-blue-200 bg-white"
                          />
                        )}

                        {/* File Attachment Action Bar (View & Download) */}
                        <div className="bg-white rounded-xl p-3 border border-blue-200/80 flex items-center justify-between gap-3 flex-wrap">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-10 h-10 rounded-xl bg-blue-100 text-blue-700 flex items-center justify-center shrink-0">
                              <PlayfulIcon
                                name={isTeacherImage ? 'image' : isTeacherVideo ? 'video' : isTeacherPdf ? 'pdf' : 'file'}
                                size={22}
                                blob={false}
                              />
                            </div>
                            <div className="min-w-0">
                              <div className="font-bold text-sm text-[#3a3226] truncate">
                                {teacherFileName || `${currentMaterial.title} (${isTeacherVideo ? 'Video Lesson' : 'Teacher File'})`}
                              </div>
                              <div className="text-[11px] text-slate-500 font-semibold">
                                {teacherFileType || (isTeacherVideo ? 'VIDEO' : 'Learning Resource')}
                                {teacherFileSize ? ` • ${teacherFileSize}` : ''}
                              </div>
                            </div>
                          </div>

                          {(playableTeacherVideoUrl || teacherFileUrl || rawTeacherFileUrl) && (
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() =>
                                  handleOpenOrDownloadFile(
                                    playableTeacherVideoUrl || teacherFileUrl || rawTeacherFileUrl,
                                    teacherFileName || `${currentMaterial.title}`,
                                    'view'
                                  )
                                }
                                className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold cursor-pointer transition-colors flex items-center gap-1"
                              >
                                <Icon name={isTeacherVideo ? 'play' : 'eye'} className="w-3.5 h-3.5 shrink-0" />
                                <span>{isTeacherVideo ? 'Watch in New Tab' : 'View File'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  handleOpenOrDownloadFile(
                                    playableTeacherVideoUrl || teacherFileUrl || rawTeacherFileUrl,
                                    teacherFileName || `${currentMaterial.title}`,
                                    'download'
                                  )
                                }
                                className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 text-xs font-extrabold cursor-pointer transition-colors flex items-center gap-1"
                              >
                                <Icon name="download" className="w-3.5 h-3.5 shrink-0" />
                                <span>Download</span>
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* RIGHT COLUMN ON LAPTOP: STUDENT SUBMISSION FORM */}
                  {currentMaterial.type === 'activity' && (() => {
                    const currentSubmission =
                      submissionsByMaterial[currentMaterial?.id] ||
                      submissionsByMaterial[String(currentMaterial?.title || '').trim().toLowerCase()];
                    const currentSubStatus = String(currentSubmission?.status || '').toLowerCase();
                    const isReturnedForRevision =
                      currentSubStatus === 'needs_revision' ||
                      currentSubStatus === 'returned' ||
                      currentSubStatus === 'redo_requested';
                    const isSubmissionLocked =
                      (submitted || isActivityCompleted(currentMaterial)) && !isReturnedForRevision;
                    return (
                    <div className="lg:col-span-5 space-y-4">
                      {/* TEACHER CHECK STATUS BANNER */}
                      {isActivityCompleted(currentMaterial) && (
                        <div
                          className={`rounded-2xl px-4 py-3 border flex items-center justify-between gap-3 flex-wrap ${isActivityCheckedByTeacher(currentMaterial)
                            ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                            : 'bg-amber-50 border-amber-200 text-amber-900'
                            }`}
                        >
                          <div className="flex items-center gap-2.5">
                            <PlayfulIcon
                              name={isActivityCheckedByTeacher(currentMaterial) ? 'teacher' : 'clock'}
                              size={22}
                            />
                            <div>
                              <div className="text-xs font-black uppercase tracking-wide inline-flex items-center gap-1">
                                <span>
                                  {isActivityCheckedByTeacher(currentMaterial)
                                    ? 'Checked by Teacher'
                                    : 'Submitted • Waiting for Teacher Check'}
                                </span>
                                {isActivityCheckedByTeacher(currentMaterial) && (
                                  <Icon name="check-circle" className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                                )}
                              </div>
                              <div className="text-[11.5px] font-semibold opacity-90">
                                {isActivityCheckedByTeacher(currentMaterial)
                                  ? 'Great job! Your teacher has reviewed and checked your submitted activity.'
                                  : 'Your work has been sent to your teacher. Status will update automatically once checked!'}
                              </div>
                            </div>
                          </div>
                        </div>
                      )}

                      {/* ==================================================== */}
                      {/* STUDENT FILE / IMAGE / VIDEO UPLOAD FOR ACTIVITY     */}
                      {/* ==================================================== */}
                      <div className="rounded-2xl border-2 border-dashed border-[#E5D5B5] bg-[#FFFDF7] p-4">
                        <label className="block text-xs font-extrabold text-[#6b5c42] mb-1.5 flex items-center gap-1.5">
                          <PlayfulIcon name="upload" size={16} blob={false} />
                          <span>Upload Your Work (Image, File, or Video — Photo, PDF, Word, MP4 Video):</span>
                        </label>
                        <div className="mb-2.5 px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] font-bold text-amber-900 flex items-start gap-1.5">
                          <Icon name="ruler" className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-700" />
                          <span>Applicable File Size Limits: Images: Max 10 MB • Files/Docs (PDF/Word): Max 15 MB • Videos (MP4/WebM/MOV): Max 50 MB</span>
                        </div>
                        <p className="text-[11.5px] text-[#7a7a7a] m-0 mb-2.5">
                          Take a photo, record a short video, or choose any image/document file to send to your teacher. You can view/play it anytime before and after Teacher checks it!
                        </p>

                        <input
                          type="file"
                          disabled={isSubmissionLocked}
                          accept="image/*,video/*,.mp4,.webm,.mov,.pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt"
                          onChange={handleActivityFileChange}
                          className="w-full text-xs text-gray-600 file:mr-3 file:py-2 file:px-3.5 file:rounded-xl file:border-0 file:text-xs file:font-extrabold file:bg-coral file:text-white hover:file:bg-coral-deep cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                        />

                        {activityFilePreview && (
                          <div className="mt-3 bg-white rounded-xl p-3 border border-[#E5D5B5] space-y-2.5">
                            {isStudentFileImage && (
                              <img
                                src={studentPreviewSrc}
                                alt={activityFileName || 'Uploaded answer'}
                                className="w-full max-h-56 object-contain rounded-xl border border-gray-200 bg-slate-50"
                              />
                            )}

                            {isStudentFileVideo && (
                              <video
                                controls
                                playsInline
                                src={studentPreviewSrc}
                                className="w-full max-h-56 rounded-xl border border-gray-200 bg-black"
                              />
                            )}

                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <div className="flex items-center gap-2 min-w-0">
                                <PlayfulIcon
                                  name={isStudentFileImage ? 'image' : isStudentFileVideo ? 'video' : 'file'}
                                  size={20}
                                  blob={false}
                                />
                                <div className="min-w-0">
                                  <div className="text-xs font-extrabold text-[#3a3226] truncate">
                                    {activityFileName || 'Attached_Activity_File'}
                                  </div>
                                  <div className="text-[10.5px] text-slate-500 font-bold">
                                    {activityFileType || 'FILE'}
                                    {activityFileSize ? ` • ${activityFileSize}` : ''}
                                  </div>
                                </div>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleOpenOrDownloadFile(
                                      activityFilePreview,
                                      activityFileName || 'student-work',
                                      'view'
                                    )
                                  }
                                  className="px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 text-[11px] font-extrabold cursor-pointer flex items-center gap-1"
                                >
                                  <Icon name="eye" className="w-3 h-3 shrink-0" />
                                  <span>View</span>
                                </button>
                                {!isSubmissionLocked && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setActivityFileObj(null);
                                      setActivityFilePreview(null);
                                      setActivityFileDisplayUrl(null);
                                      setActivityFileName('');
                                      setActivityFileType('');
                                      setActivityFileSize('');
                                      setSubmitted(false);
                                    }}
                                    className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-extrabold cursor-pointer flex items-center gap-1"
                                  >
                                    <Icon name="close" className="w-3 h-3 shrink-0" />
                                    <span>Remove</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        )}
                      </div>

                      <div>
                        <label className="block text-xs font-extrabold text-[#6b5c42] mb-1.5">
                          Your Answer or Comment:
                        </label>
                        <textarea
                          value={answer}
                          disabled={isSubmissionLocked}
                          onChange={(e) => {
                            setAnswer(e.target.value);
                            if (submitted) setSubmitted(false);
                          }}
                          placeholder="Type your answer or comment here..."
                          className="w-full min-h-[100px] rounded-2xl border-2 border-[#F0E9D6] p-3 font-nunito text-[15px] outline-none focus:border-accent disabled:bg-slate-50 disabled:cursor-not-allowed"
                        />
                      </div>

                      <div className="mt-3 flex items-center justify-between flex-wrap gap-2">
                        <button
                          onClick={submitAnswer}
                          disabled={submittingAnswer || isSubmissionLocked}
                          className="border-none bg-[#4CAF7D] hover:bg-[#3d9a69] text-white px-6 py-3 rounded-2xl font-extrabold text-[15px] cursor-pointer shadow-[0_4px_0_rgba(0,0,0,0.1)] active:translate-y-0.5 disabled:opacity-60 disabled:cursor-not-allowed transition-all flex items-center gap-2"
                        >
                          {!submittingAnswer && <Icon name="check-circle" className="w-4 h-4 shrink-0" />}
                          <span>
                            {submittingAnswer
                              ? 'Submitting...'
                              : isSubmissionLocked
                                ? 'Submitted (Locked)'
                                : isReturnedForRevision
                                  ? 'Resubmit Work'
                                  : 'Submit'}
                          </span>
                        </button>
                        {submitted && (
                          <button
                            onClick={() => setView('home')}
                            className="px-4 py-2 rounded-xl bg-gray-100 hover:bg-gray-200 text-xs font-bold text-dash-ink cursor-pointer"
                          >
                            Return Home
                          </button>
                        )}
                      </div>
                      {doneMsg.text && (
                        <div
                          className={`mt-3 font-extrabold text-sm flex items-start gap-2 ${doneMsg.error ? 'text-[#C9553F]' : 'text-[#3D7048]'
                            }`}
                        >
                          <PlayfulIcon
                            name={doneMsg.error ? 'warning' : 'celebrate'}
                            size={18}
                            blob={false}
                            className="mt-0.5"
                          />
                          <span>{doneMsg.text}</span>
                        </div>
                      )}
                    </div>
                    );
                  })()}
                </div>
              </div>
            </div>
          );
        })()}

        {/* ======================================================== */}
        {/* MODAL: STUDENT UPLOAD ACTIVITY / ARTWORK                 */}
        {/* ======================================================== */}
        {isUploadModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-xs">
            <div className="bg-white w-full max-w-md rounded-3xl p-6 text-left shadow-2xl border border-[#F0E4CE] space-y-4 max-h-[90vh] overflow-y-auto">
              <div className="flex items-center justify-between border-b border-gray-100 pb-3">
                <div className="flex items-center gap-2.5">
                  <PlayfulIcon name="camera" size={22} />
                  <div>
                    <h3 className="font-baloo text-lg font-bold text-[#3a3226] m-0">
                      Upload My Activity or Artwork
                    </h3>
                    <p className="text-xs text-[#7a7a7a] m-0">
                      Share your drawing, photo, video, or activity file with Teacher!
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsUploadModalOpen(false)}
                  className="w-7 h-7 rounded-full bg-gray-100 hover:bg-gray-200 text-dash-ink font-bold text-xs flex items-center justify-center cursor-pointer"
                  aria-label="Close modal"
                >
                  <Icon name="close" className="w-3.5 h-3.5" />
                </button>
              </div>

              <form onSubmit={handleStudentUploadSubmit} className="space-y-3.5 text-xs">
                {(() => {
                  const openAssignments = assignedActivities.filter((a) => {
                    const st = String(a.submission?.status || '').toLowerCase();
                    return !st || st === 'redo_requested' || st === 'returned' || st === 'needs_revision';
                  });
                  return openAssignments.length === 0 ? (
                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 font-semibold">
                      No open weekly class assignments are pending for {greetingName} right now. Once your teacher assigns an activity (or asks for a redo), it will appear here.
                    </div>
                  ) : (
                    <div>
                      <label className="block font-bold text-[#3a3226] mb-1">
                        Assigned Activity *
                      </label>
                      <select
                        required
                        value={uploadAssignmentId || (openAssignments.length === 1 ? openAssignments[0].id : '')}
                        onChange={(e) => setUploadAssignmentId(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-gray-300 text-xs font-bold text-[#3a3226] outline-none focus:border-coral"
                      >
                        {openAssignments.length > 1 && <option value="">Select an assigned activity...</option>}
                        {openAssignments.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.title || a.topics?.title}{a.week_label ? ` (${a.week_label})` : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                  );
                })()}

                <div>
                  <label className="block font-bold text-[#3a3226] mb-1">
                    Note Title (Optional)
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. My Family Drawing, Action Song Video..."
                    value={uploadTitle}
                    onChange={(e) => setUploadTitle(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 font-bold text-[#3a3226] outline-none focus:border-coral text-sm"
                  />
                </div>

                <div>
                  <label className="block font-bold text-[#3a3226] mb-1">
                    Subject / Category (English &amp; Bisaya)
                  </label>
                  <select
                    value={uploadCategory}
                    onChange={(e) => setUploadCategory(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 text-xs font-bold text-[#3a3226] outline-none focus:border-coral"
                  >
                    <option value="Colors / Mga Kolor">Colors / Mga Kolor</option>
                    <option value="Alphabet / Alpabeto">Alphabet / Alpabeto</option>
                    <option value="Numbers / Mga Numero">Numbers / Mga Numero</option>
                    <option value="Shapes / Mga Porma">Shapes / Mga Porma</option>
                    <option value="Animals / Mga Hayop">Animals / Mga Hayop</option>
                    <option value="Stories / Mga Sugilanon">Stories / Mga Sugilanon</option>
                    <option value="General Artwork / Buhat">General Artwork / Buhat</option>
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-[#3a3226] mb-1">
                    Attach Photo, Document, or Video * (Required, Max 25 MB)
                  </label>
                  <div className="mb-2 px-2.5 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-[10.5px] font-bold text-amber-900 flex items-start gap-1.5">
                    <Icon name="ruler" className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-700" />
                    <span>Applicable File Size Limits: Images: Max 10 MB • Files/Docs: Max 15 MB • Videos (MP4/WebM/MOV): Max 50 MB</span>
                  </div>
                  <input
                    type="file"
                    required
                    accept="image/*,video/*,.mp4,.webm,.mov,.pdf,.doc,.docx"
                    onChange={handleFileChange}
                    className="w-full text-xs text-gray-500 file:mr-3 file:py-2 file:px-3 file:rounded-xl file:border-0 file:text-xs file:font-bold file:bg-coral/10 file:text-coral-deep hover:file:bg-coral/20 cursor-pointer"
                  />
                  {uploadFilePreview && (() => {
                    const modalPreviewSrc = uploadFileDisplayUrl || uploadFilePreview;
                    const isModalImg = isImageItem({
                      url: modalPreviewSrc,
                      file_name: uploadFileName,
                      file_type: uploadFileType,
                    });
                    const isModalVid = isVideoItem({
                      url: modalPreviewSrc,
                      file_name: uploadFileName,
                      file_type: uploadFileType,
                    });
                    return (
                      <div className="mt-2.5 bg-slate-50 p-2.5 rounded-2xl border border-gray-200 space-y-2">
                        {isModalImg ? (
                          <img
                            src={modalPreviewSrc}
                            alt="Preview"
                            className="w-full max-h-48 object-contain rounded-xl border border-gray-200 bg-white"
                          />
                        ) : isModalVid ? (
                          <video
                            controls
                            playsInline
                            src={modalPreviewSrc}
                            className="w-full max-h-48 rounded-xl border border-gray-200 bg-black"
                          />
                        ) : (
                          <div className="flex items-center gap-2 p-2 bg-white rounded-xl border border-gray-200">
                            <PlayfulIcon name="file" size={22} blob={false} />
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-bold text-[#3a3226] truncate">
                                {uploadFileName || 'Attached File'}
                              </div>
                              <div className="text-[10px] text-slate-500 font-bold">
                                {uploadFileType || 'FILE'} {uploadFileSize ? `• ${uploadFileSize}` : ''}
                              </div>
                            </div>
                          </div>
                        )}
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1 text-[10.5px] font-bold text-slate-600 truncate">
                            <Icon name={isModalVid ? 'video' : 'paperclip'} className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">{uploadFileName}</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setUploadFileObj(null);
                              setUploadFilePreview(null);
                              setUploadFileDisplayUrl(null);
                              setUploadFileName('');
                              setUploadFileType('');
                              setUploadFileSize('');
                            }}
                            className="px-2 py-1 bg-rose-100 text-rose-700 rounded-lg text-[10px] font-bold cursor-pointer flex items-center gap-1 shrink-0"
                          >
                            <Icon name="close" className="w-3 h-3 shrink-0" />
                            <span>Remove</span>
                          </button>
                        </div>
                      </div>
                    );
                  })()}
                </div>

                <div>
                  <label className="block font-bold text-[#3a3226] mb-1">
                    Learner&apos;s Note or Story (Optional)
                  </label>
                  <textarea
                    rows={2}
                    placeholder="Tell Teacher what you learned or made..."
                    value={uploadNote}
                    onChange={(e) => setUploadNote(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 text-xs outline-none focus:border-coral"
                  />
                </div>

                {uploadMsg.text && (
                  <div
                    className={`p-2.5 rounded-xl text-xs font-bold flex items-center gap-2 ${uploadMsg.type === 'error'
                      ? 'bg-rose-50 text-rose-700'
                      : 'bg-emerald-50 text-emerald-800'
                      }`}
                  >
                    <PlayfulIcon
                      name={uploadMsg.type === 'error' ? 'warning' : 'celebrate'}
                      size={16}
                      blob={false}
                    />
                    <span>{uploadMsg.text}</span>
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
                  <button
                    type="button"
                    onClick={() => setIsUploadModalOpen(false)}
                    className="px-4 py-2 rounded-xl border border-gray-300 hover:bg-gray-100 font-bold text-xs cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={uploading}
                    className="px-5 py-2.5 rounded-xl bg-coral hover:bg-coral-deep text-white font-baloo font-bold text-sm shadow-bump cursor-pointer disabled:opacity-60 transition-all flex items-center gap-1.5"
                  >
                    <span>{uploading ? 'Uploading...' : 'Submit to Teacher'}</span>
                    {!uploading && <Icon name="rocket" className="w-4 h-4 shrink-0" />}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* ======================================================== */}
        {/* MODAL: IN-APP VIEWER FOR STUDENT UPLOADED MEDIA          */}
        {/* ======================================================== */}
        {studentPreviewModal && (() => {
          const fUrl = studentPreviewBlobUrl || studentPreviewModal.fileUrl || '';
          const fName = studentPreviewModal.fileName || '';
          const fType = (studentPreviewModal.fileType || '').toUpperCase();
          const embedUrl = getEmbeddedVideoUrl(fUrl);
          const isImg = isImageItem({ url: fUrl, file_name: fName, file_type: fType });
          const isVid = Boolean(embedUrl) || isVideoItem({ url: fUrl, file_name: fName, file_type: fType });
          const isPdf = isPdfItem({ url: fUrl, file_name: fName, file_type: fType });

          return (
            <div
              className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
              onClick={() => setStudentPreviewModal(null)}
            >
              <div
                className="bg-white w-full max-w-xl rounded-3xl p-5 text-left shadow-2xl border border-[#F0E4CE] space-y-3.5 max-h-[90vh] overflow-y-auto"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-start justify-between gap-2 pb-2 border-b border-gray-100">
                  <div>
                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black ${studentPreviewModal.checked
                        ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                        : 'bg-amber-50 text-amber-800 border border-amber-200'
                        }`}
                    >
                      <Icon
                        name={studentPreviewModal.checked ? 'check-circle' : 'clock'}
                        className="w-3 h-3 shrink-0"
                      />
                      <span>
                        {studentPreviewModal.checked
                          ? 'Checked by Teacher'
                          : 'Waiting for Teacher Check'}
                      </span>
                    </span>
                    <h3 className="font-baloo text-lg font-bold text-[#3a3226] m-0 mt-1">
                      {studentPreviewModal.title}
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => setStudentPreviewModal(null)}
                    className="w-7 h-7 rounded-full bg-gray-100 hover:bg-gray-200 text-dash-ink font-bold text-xs cursor-pointer flex items-center justify-center"
                    aria-label="Close preview"
                  >
                    <Icon name="close" className="w-3.5 h-3.5" />
                  </button>
                </div>

                {studentPreviewModal.note && (
                  <div className="p-3 rounded-xl bg-[#FFFDF8] border border-[#F0E4CE] text-xs text-[#3a3226]">
                    "{studentPreviewModal.note}"
                  </div>
                )}

                {fUrl && (
                  <div className="rounded-2xl border border-gray-200 bg-slate-50 p-3 space-y-2.5">
                    {embedUrl ? (
                      <iframe
                        src={embedUrl}
                        title={fName}
                        className="w-full aspect-video rounded-xl bg-black"
                        allowFullScreen
                      />
                    ) : isVid ? (
                      <video
                        controls
                        controlsList="nodownload"
                        playsInline
                        src={fUrl}
                        className="w-full aspect-video rounded-xl bg-black"
                      />
                    ) : isImg ? (
                      <img
                        src={fUrl}
                        alt={fName}
                        className="w-full max-h-[420px] object-contain rounded-xl bg-white mx-auto block"
                      />
                    ) : isPdf ? (
                      <iframe
                        src={`${fUrl}${fUrl.includes('#') ? '' : '#toolbar=0'}`}
                        title={fName}
                        className="w-full h-[380px] rounded-xl bg-white"
                      />
                    ) : (
                      <div className="p-4 text-center bg-white rounded-xl border border-gray-200 flex flex-col items-center">
                        <PlayfulIcon name="file" size={26} blob={false} />
                        <div className="text-xs font-bold text-[#3a3226] mt-1">{fName}</div>
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2 pt-1">
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-600 truncate">
                        <Icon name="paperclip" className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{fName} {studentPreviewModal.fileSize ? `(${studentPreviewModal.fileSize})` : ''}</span>
                      </span>
                      <span className="text-[11px] font-bold text-slate-500 shrink-0">
                        In-app view only
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </div>
          );
        })()}

        {/* ======================================================== */}
        {/* INTERACTIVE BIG FLASHCARD MODAL (Toddler Learning)       */}
        {/* ======================================================== */}
        {activeFlashcardIndex !== null && currentCategory?.items?.[activeFlashcardIndex] && (() => {
          const item = currentCategory.items[activeFlashcardIndex];
          const total = currentCategory.items.length;
          const hasPrev = activeFlashcardIndex > 0;
          const hasNext = activeFlashcardIndex < total - 1;

          return (
            <div
              className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 animate-fade-in"
              onClick={() => setActiveFlashcardIndex(null)}
            >
              <div
                className="bg-cream w-full max-w-md rounded-[32px] p-6 shadow-2xl border-4 border-white text-center relative animate-pop space-y-4 max-h-[90vh] overflow-y-auto"
                onClick={(e) => e.stopPropagation()}
              >
                {/* Modal Top Bar */}
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black text-[#8C6200] bg-[#FFF3D6] px-3 py-1 rounded-full border border-amber-200">
                    {currentCategory.name} • {currentCategory.bisayaName} ({activeFlashcardIndex + 1}/{total})
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveFlashcardIndex(null)}
                    className="w-8 h-8 rounded-full bg-gray-200 hover:bg-gray-300 text-gray-700 font-bold flex items-center justify-center cursor-pointer transition-colors"
                    aria-label="Close flashcard"
                  >
                    <Icon name="close" className="w-4 h-4" />
                  </button>
                </div>

                {/* Card Display Area */}
                <div className="bg-white rounded-3xl p-6 shadow-soft border border-[#F0E4CE] space-y-3">
                  {/* Big Letter / Number / Color / Shape / Animal Visual */}
                  {item.letter && (
                    <div className="font-baloo text-5xl font-black text-coral leading-none">
                      {item.letter}
                    </div>
                  )}

                  {item.num !== undefined && (
                    <div className="w-20 h-20 mx-auto rounded-3xl bg-gradient-to-br from-[#00BCD4] to-[#0097A7] text-white flex items-center justify-center font-baloo text-5xl font-black shadow-md">
                      {item.num}
                    </div>
                  )}

                  {item.colorHex && (
                    <div
                      className="w-24 h-24 mx-auto rounded-full border-4 border-white shadow-lg flex items-center justify-center overflow-hidden"
                      style={{ backgroundColor: item.colorHex, color: item.textColor || '#FFFFFF' }}
                    >
                      <KidIllustration name={item.icon} className="w-16 h-16" label={item.english} />
                    </div>
                  )}

                  {item.icon && !item.colorHex && (
                    <div className="my-2 flex justify-center drop-shadow-sm">
                      <KidIllustration name={item.icon} className="w-28 h-28" label={item.english} />
                    </div>
                  )}

                  {item.visualIcon && (
                    <div className="my-2 flex justify-center">
                      <CountingVisual
                        iconKey={item.visualIcon}
                        count={item.visualCount}
                        itemSize="w-9 h-9"
                        label={item.countText}
                      />
                    </div>
                  )}

                  {/* Names in English & Bisaya */}
                  <div>
                    <h3 className="font-baloo text-3xl font-black text-[#3a3226] m-0 leading-tight">
                      {item.english}
                    </h3>
                    <div className="text-xl font-extrabold text-coral-deep italic mt-0.5">
                      {item.bisaya}
                    </div>
                  </div>

                  {/* Pronunciation & Sample */}
                  {item.phonetic && (
                    <div className="text-xs font-bold text-gray-500 bg-gray-100 px-3 py-1 rounded-full inline-block">
                      Phonics: {item.phonetic}
                    </div>
                  )}

                  {item.countText && (
                    <div className="text-sm font-bold text-[#6b5c42]">
                      {item.countText}
                    </div>
                  )}

                  {item.sound && (
                    <div className="text-base font-black text-coral">
                      Sound: "{item.sound}"
                    </div>
                  )}

                  {(item.note || item.sample || item.hint) && (
                    <p className="text-xs text-[#6b5c42] bg-[#FFFDF8] p-3 rounded-2xl border border-[#F0E4CE] m-0 font-medium leading-relaxed">
                      {item.note || item.sample || item.hint}
                    </p>
                  )}

                  {/* Audio Pronunciation Buttons */}
                  <div className="flex items-center justify-center gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => playAudioWord(item.english, 'en-US')}
                      className="px-4 py-2 rounded-xl bg-blue-100 hover:bg-blue-200 text-blue-800 font-baloo font-bold text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <PlayfulIcon name="speaker" size={16} blob={false} />
                      <span>English ({item.english})</span>
                    </button>
                  </div>
                </div>

                {/* Modal Bottom Controls: Previous / Next */}
                <div className="flex items-center justify-between gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => hasPrev && setActiveFlashcardIndex(activeFlashcardIndex - 1)}
                    disabled={!hasPrev}
                    className="flex-1 py-2.5 rounded-2xl bg-white border border-[#E6E6E6] font-baloo font-bold text-xs text-[#3a3226] disabled:opacity-30 disabled:cursor-not-allowed hover:bg-gray-50 cursor-pointer shadow-xs flex items-center justify-center gap-1.5"
                  >
                    <Icon name="chevron-left" className="w-4 h-4 shrink-0" />
                    <span>Previous / Niagi</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => hasNext && setActiveFlashcardIndex(activeFlashcardIndex + 1)}
                    disabled={!hasNext}
                    className="flex-1 py-2.5 rounded-2xl bg-coral hover:bg-coral-deep text-white font-baloo font-bold text-xs disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer shadow-bump flex items-center justify-center gap-1.5"
                  >
                    <span>Next / Sunod</span>
                    <Icon name="chevron-right" className="w-4 h-4 shrink-0" />
                  </button>
                </div>
              </div>
            </div>
          );
        })()}
          </>
      </div>

      {/* Mobile Bottom Navigation Bar (44px+ tap targets, safe-area respected) */}
      <nav
        aria-label="Parent mobile navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-[#DCE6DB] pb-[env(safe-area-inset-bottom)] shadow-lg"
      >
        <div className="grid grid-cols-5">
          {[
            { key: 'home', label: 'Home' },
            { key: 'activities', label: 'Activities' },
            { key: 'messages', label: 'Updates' },
            { key: 'resources', label: 'Resources' },
            { key: 'settings', label: 'Settings' },
          ].map((item) => {
            const active = navTab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  setView('home');
                  setNavTab(item.key);
                }}
                className={`min-h-[48px] flex flex-col items-center justify-center text-[11px] font-bold transition ${
                  active ? 'text-[#1E3F2B] bg-[#E8F1E7]' : 'text-[#5C6B5E]'
                }`}
              >
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </DashboardLayout>
  );
}
