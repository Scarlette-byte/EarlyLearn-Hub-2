import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { supabase, barangays } from '../lib/supabaseClient';
import { TEACHER_TAB_TO_PATH, resolveTeacherRoute } from '../lib/routes.js';
import { fetchTeacherDashboardSummary } from '../lib/dashboardService.js';
import { dedupeInFlight, isAuthStatusOrError } from '../lib/requestGuard.js';
import { formatFriendlyProgressError } from '../lib/progressFlowService.js';
import DashboardLayout from '../components/DashboardLayout.jsx';
import {
  preK1Curriculum,
  preK2Curriculum,
  getCleanCurriculumAssignments,
  extractMswdTopicChoices,
  isAuthenticSupabaseMaterial,
  getCleanTeacherModulesList,
  doesAssignmentMatchTeacher,
  normalizeTeacherName,
  cleanTeacherDisplayName,
  saveTeacherProfileSyncToSupabase,
} from '../lib/curriculumData.js';
import {
  getTeacherClassRoster,
  getCdcForBarangay,
  cleanStudentName,
  isPlaceholderStudentName,
  getTeacherRegistrationCode,
  saveTeacherRegistrationCode,
  setTeacherRegistrationCodeState,
  generateNewTeacherCode,
  normalizeRegistrationCode,
  updateParentApprovalStatus,
  createParentAccountByTeacher,
  parseTeacherContactAndCode,
} from '../lib/learnersService.js';
import { fetchCurriculaFromDb } from '../lib/curriculumService.js';
import {
  computeChildAge,
  formatAgeLabel,
  formatAgeLongLabel,
  formatBirthdateDisplay,
  MIN_CHILD_BIRTHDATE,
  getTodayLocalIso,
} from '../lib/age.js';
import {
  fetchTeacherAssignmentSubmissions,
  fetchTeacherClassProgressSummary,
  getSkillLevelMeta,
} from '../lib/progressFlowService.js';
import TeacherAssignedCurriculumPanel from '../components/teacher/TeacherAssignedCurriculumPanel.jsx';
import TeacherSubmissionsCheckingPanel from '../components/teacher/TeacherSubmissionsCheckingPanel.jsx';
import NotificationEmailSettings from '../components/NotificationEmailSettings.jsx';
import TeacherChildDevelopment from '../components/teacher/TeacherChildDevelopment.jsx';
import TeacherUploadModal from '../components/teacher/TeacherUploadModal.jsx';
import NotificationBell from '../components/NotificationBell.jsx';
import Reports from '../components/admin/ReportsGeneration.jsx';
import { feedback } from '../components/ui/index.js';
import {
  validateActivityFile,
  isVideoItem,
  isImageItem,
  isPdfItem,
  getEmbeddedVideoUrl,
  saveMediaBlobToIndexedDB,
  getMediaBlobFromIndexedDB,
  saveMediaToSupabaseChunks,
  resolveViewableMediaUrl,
} from '../lib/mediaStorage.js';
import Icon, {
  IconSearch,
  IconMaterials,
  IconClose,
  IconBuilding,
  IconPin,
  IconRefresh,
  IconUpload,
} from '../components/Icons.jsx';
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
  label,
  btnPrimary,
  btnSmall,
  delBtn,
} from '../lib/ui.js';

const TABS = [
  { key: 'overview', label: 'Overview', icon: <Icon name="bar-chart" size={16} /> },
  { key: 'assigned_topics', label: 'Assigned Topics & Tasks', icon: <Icon name="clipboard-check" size={16} /> },
  { key: 'mylearners', label: 'My Learners', icon: <Icon name="child" size={16} /> },
  { key: 'child_development', label: 'Child Development', icon: <Icon name="seedling" size={16} /> },
  { key: 'upload', label: 'Uploaded Materials', icon: <Icon name="folder-open" size={16} /> },
  { key: 'announcements', label: 'Announcements', icon: <Icon name="megaphone" size={16} /> },
  { key: 'submissions', label: 'Check Submissions', icon: <Icon name="file" size={16} /> },
  { key: 'progress', label: 'Student Progress', icon: <Icon name="trending-up" size={16} /> },
  { key: 'reports', label: 'Reports', icon: <Icon name="file" size={16} /> },
  { key: 'profile', label: 'My Profile', icon: <Icon name="teachers" size={16} /> },
];

export default function TeacherDashboard({ profile }) {
  const currentUserId = profile.id;
  const location = useLocation();
  const navigate = useNavigate();
  const invalidRouteNotifiedRef = useRef('');
  const routeInfo = resolveTeacherRoute(location.pathname);
  const activeTab = routeInfo.tabKey;

  const setActiveTab = useCallback(
    (nextTabKey) => {
      const target = TEACHER_TAB_TO_PATH[nextTabKey] || '/teacher/overview';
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
        message: "That teacher address doesn't exist, so we brought you to Overview.",
      });
    }
  }, [routeInfo.valid, location.pathname]);

  const [dbTeacherSummary, setDbTeacherSummary] = useState(null);
  const [teacherSummaryLoading, setTeacherSummaryLoading] = useState(true);

  useEffect(() => {
    if (!profile?.id) {
      setTeacherSummaryLoading(false);
      return;
    }
    let active = true;
    async function loadSummary() {
      setTeacherSummaryLoading(true);
      try {
        const data = await fetchTeacherDashboardSummary(profile.id);
        if (active) setDbTeacherSummary(data);
      } catch {
        // Summary view is optional
      } finally {
        if (active) setTeacherSummaryLoading(false);
      }
    }
    loadSummary();
    return () => {
      active = false;
    };
  }, [profile?.id]);

  // MSWD Admin Assigned Topics & Tasks state (Real MSWDO deployments only)
  const [assignments, setAssignments] = useState(getCleanCurriculumAssignments);
  const [activeAssignmentId, setActiveAssignmentId] = useState(null);
  const [activeAssignmentDeadline, setActiveAssignmentDeadline] = useState(null);
  const [topicStatusFilter, setTopicStatusFilter] = useState('all'); // 'all' | 'pending' | 'completed' | 'expired'
  const [topicLevelFilter, setTopicLevelFilter] = useState('all');
  const [topicQuarterFilter, setTopicQuarterFilter] = useState('all');
  const [topicSearchQuery, setTopicSearchQuery] = useState('');

  // Curriculum Guide Tab state
  const [assignedGuides, setAssignedGuides] = useState([]);
  const [curriculumLevel, setCurriculumLevel] = useState('PRE-K1');
  const [curriculumQuarter, setCurriculumQuarter] = useState('all');
  const [curriculumSearch, setCurriculumSearch] = useState('');

  // Uploaded Materials & Modules state (persisted per teacher, excluding student category review items)
  const [localTeacherModules, setLocalTeacherModules] = useState(getCleanTeacherModulesList);

  // In-App Preview Modal state (for viewing teacher uploaded materials & student submitted activities without forcing download)
  const [previewModalItem, setPreviewModalItem] = useState(null);
  const [previewBlobUrl, setPreviewBlobUrl] = useState(null);
  const [submissionFilter, setSubmissionFilter] = useState('all'); // 'all' | 'pending' | 'checked' | 'deleted'
  const [teacherToast, setTeacherToast] = useState(null);

  const showTeacherToast = useCallback((message, undoAction = null) => {
    if (undoAction) {
      feedback.confirm({
        title: 'Moved to Trash',
        message,
        confirmLabel: 'Undo',
        cancelLabel: 'OK',
        danger: false,
      }).then((wantUndo) => {
        if (wantUndo) undoAction();
      });
    } else {
      feedback.withLoader(async () => {});
    }
  }, []);

  // Helper to convert data: URLs to Blob URLs so PDFs and images can be viewed inline or in a new tab without forced download
  const createViewableUrl = useCallback((rawUrl) => {
    if (!rawUrl) return null;
    if (rawUrl.startsWith('data:')) {
      try {
        const parts = rawUrl.split(',');
        const mimeMatch = parts[0].match(/:(.*?);/);
        const mime = mimeMatch ? mimeMatch[1] : 'application/octet-stream';
        const bstr = atob(parts[1]);
        let n = bstr.length;
        const u8arr = new Uint8Array(n);
        while (n--) {
          u8arr[n] = bstr.charCodeAt(n);
        }
        const blob = new Blob([u8arr], { type: mime });
        return URL.createObjectURL(blob);
      } catch {
        return rawUrl;
      }
    }
    return rawUrl;
  }, []);

  const handleOpenPreviewModal = useCallback(
    async (item) => {
      setPreviewModalItem(item);
        if (item?.fileUrl || item?.fileName || item?.title) {
          const resolved = await resolveViewableMediaUrl(item.fileUrl, item.fileName, item.title);
          setPreviewBlobUrl(resolved ? createViewableUrl(resolved) : null);
        } else {
          setPreviewBlobUrl(null);
        }
      },
      [createViewableUrl]
  );

  const handleClosePreviewModal = useCallback(() => {
    setPreviewBlobUrl(null);
    setPreviewModalItem(null);
}, []);

const handleOpenInNewTabOrDownload = useCallback(
    async (fileUrl, fileName, mode = 'view', titleHint = '') => {
      if (!fileUrl && !fileName) return;
      const resolved = await resolveViewableMediaUrl(fileUrl, fileName, titleHint);
      const urlToUse = createViewableUrl(resolved || fileUrl);
      if (!urlToUse) return;
      if (mode === 'download') {
        const a = document.createElement('a');
        a.href = urlToUse;
        a.download = fileName || 'activity-file';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      } else {
        window.open(urlToUse, '_blank', 'noopener,noreferrer');
      }
    },
      [createViewableUrl]
  );

const [categoryOptions, setCategoryOptions] = useState([]);
const [matCategory, setMatCategory] = useState('');
const [myMaterials, setMyMaterials] = useState([]);
const [uploadMsg, setUploadMsg] = useState({ text: '', type: '' });

// Upload modal state
const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);
const [uploadCurriculumLevel, setUploadCurriculumLevel] = useState('PRE-K1');
const [uploadQuarter, setUploadQuarter] = useState(1);
const [uploadWeek, setUploadWeek] = useState('');
const [uploadTheme, setUploadTheme] = useState('');
const [uploadSubTheme, setUploadSubTheme] = useState('');
const [uploadType, setUploadType] = useState('activity');
const [uploadTitle, setUploadTitle] = useState('');
const [uploadDescription, setUploadDescription] = useState('');
const [uploadUrl, setUploadUrl] = useState('');

// Choose file & Drag file upload state
const [uploadFile, setUploadFile] = useState(null);
const [uploadFileName, setUploadFileName] = useState('');
const [uploadFileSize, setUploadFileSize] = useState('');
const [uploadFileType, setUploadFileType] = useState('');
const [uploadFilePreview, setUploadFilePreview] = useState(null);
const [isDraggingFile, setIsDraggingFile] = useState(false);
const fileInputRef = useRef(null);

// Uploaded Materials tab filters
const [uploadedFilterStatus, setUploadedFilterStatus] = useState('all'); // 'all' | 'pending' | 'approved' | 'posted' | 'rejected'
const [uploadedFilterLevel, setUploadedFilterLevel] = useState('all');
const [uploadedFilterQuarter, setUploadedFilterQuarter] = useState('all');
const [uploadedFilterType, setUploadedFilterType] = useState('all');
const [uploadedSearch, setUploadedSearch] = useState('');

// Post Approved Activity to Student Dashboard Modal state
const [postingMaterial, setPostingMaterial] = useState(null);
const [selectedTargetStudentId, setSelectedTargetStudentId] = useState('all');
const [postModalMsg, setPostModalMsg] = useState({ text: '', type: '' });

// Announcements tab
const [annTitle, setAnnTitle] = useState('');
const [annMessage, setAnnMessage] = useState('');
const [annTargetStudentId, setAnnTargetStudentId] = useState('all');
const [annStatusMsg, setAnnStatusMsg] = useState({ text: '', type: '' });
const [announcements, setAnnouncements] = useState([]);

// Submissions tab
const [submissions, setSubmissions] = useState([]);
const [curriculumSubmissions, setCurriculumSubmissions] = useState([]);
const [curriculumSubmissionsLoading, setCurriculumSubmissionsLoading] = useState(false);
const [curriculumSubmissionsError, setCurriculumSubmissionsError] = useState('');
const [curriculumRefreshTick, setCurriculumRefreshTick] = useState(0);

// Progress tab
const [progressRows, setProgressRows] = useState([]);
const [totalStudents, setTotalStudents] = useState(0);
const [classProgressSummary, setClassProgressSummary] = useState({
  pending_check_count: 0,
  checked_count: 0,
  redo_requested_count: 0,
  topic_averages: [],
  learner_topics: [],
});

// Profile tab states (personal info, barangay, and specific CDC)
const [myFullName, setMyFullName] = useState(() => cleanTeacherDisplayName(profile?.full_name || ''));
const [myContact, setMyContact] = useState(profile?.contact_number || '');
const [myEmail, setMyEmail] = useState(profile?.email || '');
const [myBarangay, setMyBarangay] = useState(profile?.barangay || '');
const [myCdcId, setMyCdcId] = useState(profile?.cdc_id || '');
const [myCdcName, setMyCdcName] = useState(profile?.cdc_name || null);
const [customCdcMode, setCustomCdcMode] = useState(false);
const [customCdcInput, setCustomCdcInput] = useState('');
const [dbCdcs, setDbCdcs] = useState([]);
const [myBio, setMyBio] = useState('');
const [profileSaving, setProfileSaving] = useState(false);
const [profileMsg, setProfileMsg] = useState({ text: '', type: '' });
const baselineTeacherRef = useRef(null);
const myFullNameRef = useRef(myFullName);
myFullNameRef.current = myFullName;
const myBarangayRef = useRef(myBarangay);
myBarangayRef.current = myBarangay;
const myCdcNameRef = useRef(myCdcName);
myCdcNameRef.current = myCdcName;
const myClassNameRef = useRef('');
const teacherRegCodeRef = useRef('');
const bootstrappedUserIdRef = useRef(null);
const legacySubmissionsLoadedRef = useRef(false);
const legacyAnnouncementsLoadedRef = useRef(false);
const cachedLegacyAnnouncementsRef = useRef([]);

// My Learners tab — strictly children enrolled in this teacher's class, separated from Pending Link Requests
const [myLearners, setMyLearners] = useState([]);
const [pendingLinkRequests, setPendingLinkRequests] = useState([]);
const myLearnersRef = useRef([]);
useEffect(() => {
  myLearnersRef.current = myLearners;
}, [myLearners]);
const [learnersLoading, setLearnersLoading] = useState(true);
const [teacherRegCode, setTeacherRegCode] = useState('');
const [regCodeEnabled, setRegCodeEnabled] = useState(true);
const [teacherCodeStatus, setTeacherCodeStatus] = useState({ checked: false, active: true, reason: '', dbCode: '' });
const [codeCopied, setCodeCopied] = useState(false);
const [codeSaving, setCodeSaving] = useState(false);
const [learnerActionMsg, setLearnerActionMsg] = useState({ text: '', type: '' });
const [approvingLearnerId, setApprovingLearnerId] = useState(null);
const [learnerDetailModal, setLearnerDetailModal] = useState(null);
const [declineLinkModal, setDeclineLinkModal] = useState(null); // { learner, reason, loading, error }
const [openLearnerActionId, setOpenLearnerActionId] = useState(null);
const [myClassId, setMyClassId] = useState(null);
const [myClassName, setMyClassName] = useState('');
myClassNameRef.current = myClassName;
teacherRegCodeRef.current = teacherRegCode;

// Create Parent Account Modal state (Teacher directly creates Parent & Child account)
const [createParentModalOpen, setCreateParentModalOpen] = useState(false);
const [newParentName, setNewParentName] = useState('');
const [newChildName, setNewChildName] = useState('');
const [newChildBirthdate, setNewChildBirthdate] = useState('');
const [newParentIdentifier, setNewParentIdentifier] = useState('');
const [creatingParent, setCreatingParent] = useState(false);
const [createdParentCredentials, setCreatedParentCredentials] = useState(null);
const [withdrawModal, setWithdrawModal] = useState(null); // { learner, status: 'withdrawn'|'transferred', reason, loading, error }
const [lastCodeRegenAt, setLastCodeRegenAt] = useState(0);

// Filter assignments targeted strictly to this logged-in teacher (deduplicated by curriculum level, quarter, week & topic)
const myAssignedTopics = useMemo(() => {
  const matched = assignments.filter((a) => {
    if (
      !a ||
      !a.topicTitle ||
      a.topicTitle === 'Prescribed ECCD Topic' ||
      a.isDummy ||
      /^asg-0[1-9]|^asg-1[0-5]|^asg-07-.*|^asg-test-.*$/.test(a.id)
    ) {
      return false;
    }

    return doesAssignmentMatchTeacher(a, {
      teacherId: currentUserId || profile?.id,
      teacherName: myFullName || profile?.full_name || '',
      barangay: myBarangay || profile?.barangay || '',
      cdcName: myCdcName || profile?.cdc_name || '',
    });
  });

  // Deduplicate so a teacher never sees duplicate cards for the exact same topic/week/quarter
  const seenKeys = new Set();
  const deduped = [];
  matched.forEach((asg) => {
    const key = `${(asg.level || '').toLowerCase()}-Q${asg.quarter || 1}-${(asg.week || '').toLowerCase()}-${(asg.topicTitle || asg.subTheme || '').toLowerCase().trim()}`;
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      deduped.push(asg);
    }
  });

  return deduped;
}, [assignments, profile, currentUserId, myFullName, myBarangay, myCdcName]);

// Choices for "3. ECCD Week & Theme" based ONLY on what MSWD assigned to this teacher
const mswdTopicChoices = useMemo(() => {
  return extractMswdTopicChoices(myAssignedTopics);
}, [myAssignedTopics]);

// --- Load categories into the dropdown ---
const loadCategoryOptions = useCallback(async () => {
  if (!currentUserId || currentUserId === 'demo-teacher') return;
  try {
    const data = await dedupeInFlight(
      'teacher-categories',
      async () => {
        const { data: rows, error } = await supabase
          .from('categories')
          .select('id, name, icon')
          .order('name');
        if (error) throw error;
        return rows || [];
      },
      { ttlMs: 30000 }
    );
    setCategoryOptions(data);
    if (data.length) setMatCategory((prev) => prev || data[0].id);
  } catch (err) {
    if (!isAuthStatusOrError(err)) {
      console.warn('Could not load categories:', err?.message || 'Categories unavailable');
    }
  }
}, [currentUserId]);

// --- Load my uploaded materials & MSWD assignments from Supabase (cross-device sync) ---
const loadMyMaterials = useCallback(async () => {
  if (!currentUserId || currentUserId === 'demo-teacher') return;
  try {
    const data = await dedupeInFlight(
      `teacher-materials:${currentUserId}`,
      async () => {
        const { data: rows, error } = await supabase
          .from('materials')
          .select('id, title, type, age_range, status, content_url, content_text, created_by, created_at, categories(name)')
          .order('created_at', { ascending: false });
        if (error) throw error;
        return rows;
      },
      { ttlMs: 4000 }
    );

    if (Array.isArray(data)) {
      // 1. Extract any MSWD curriculum topic assignments stored in Supabase
      const sbAssigns = [];
      const regularMats = [];
      const normMyTeacherName = normalizeTeacherName(myFullNameRef.current || profile?.full_name || '');

      data.forEach((m) => {
        if (m.title?.startsWith('[MSWD_ASSIGNMENT]')) {
          if (m.content_text && m.content_text.trim().startsWith('{')) {
            try {
              const parsed = JSON.parse(m.content_text);
              if (parsed && parsed.__mswd_assignment && parsed.assignment) {
                sbAssigns.push({
                  ...parsed.assignment,
                  _sbMaterialId: m.id,
                });
              }
            } catch { }
          }
          return;
        }

        // Exclude the 70+ static student bilingual category review items
        if (!isAuthenticSupabaseMaterial(m)) {
          return;
        }

        let meta = {};
        if (m.content_text && m.content_text.trim().startsWith('{')) {
          try {
            const parsed = JSON.parse(m.content_text);
            if (parsed && parsed.__metadata) meta = parsed;
          } catch { }
        }

        const normMetaTeacher = normalizeTeacherName(meta.teacher_name || '');
        const isMine =
          m.created_by === currentUserId ||
          (normMyTeacherName.length >= 3 &&
            normMetaTeacher.length >= 3 &&
            (normMetaTeacher === normMyTeacherName ||
              normMetaTeacher.includes(normMyTeacherName) ||
              normMyTeacherName.includes(normMetaTeacher)));

        if (isMine) {
          regularMats.push(m);
        }
      });

      setMyMaterials(regularMats);

      if (sbAssigns.length > 0) {
        let permDeletedIds = new Set();
        try {
          const rawPerm = localStorage.getItem('earlylearn_deleted_assignment_ids');
          if (rawPerm) {
            const parsedPerm = JSON.parse(rawPerm);
            if (Array.isArray(parsedPerm)) permDeletedIds = new Set(parsedPerm);
          }
        } catch { }

        const localClean = getCleanCurriculumAssignments();
        const localMapById = new Map();
        localClean.forEach((a) => {
          if (a && a.id) localMapById.set(a.id, a);
        });

        const seen = new Set();
        const seenBroadcastKeys = new Set();
        const mergedAssigns = [];
        [...sbAssigns, ...localClean].forEach((a) => {
          if (a && a.id && !seen.has(a.id) && !permDeletedIds.has(a.id)) {
            const isBroadcast =
              a.targetType === 'all' ||
              a.teacherName === 'All Teachers' ||
              a.cdcName === 'All Child Development Centers' ||
              a.cdcName === 'All CDCs';
            if (isBroadcast) {
              const bKey = `all-${(a.level || '').toLowerCase()}-${a.quarter || 1}-${(a.week || '').toLowerCase()}-${(a.topicTitle || a.subTheme || '').toLowerCase().trim()}`;
              if (seenBroadcastKeys.has(bKey)) {
                return;
              }
              seenBroadcastKeys.add(bKey);
            }

            seen.add(a.id);
            const localOverride = localMapById.get(a.id);
            mergedAssigns.push(
              localOverride
                ? {
                    ...a,
                    status: localOverride.status || a.status,
                    completedDate: localOverride.completedDate || a.completedDate,
                    is_deleted:
                      localOverride.is_deleted !== undefined
                        ? Boolean(localOverride.is_deleted)
                        : Boolean(a.is_deleted),
                    deleted_at: localOverride.deleted_at || a.deleted_at || null,
                  }
                : a
            );
          }
        });
        setAssignments(mergedAssigns);
        try {
          localStorage.setItem('earlylearn_curriculum_assignments', JSON.stringify(mergedAssigns));
        } catch { }
      }
    }
  } catch (err) {
    if (!isAuthStatusOrError(err)) {
      console.warn('Could not load materials:', err?.message || 'Materials unavailable');
    }
  }
}, [currentUserId, profile]);

// Load curriculum submissions & server-computed class progress summary
const loadCurriculumProgressData = useCallback(async () => {
  if (!currentUserId || currentUserId === 'demo-teacher') return;
  setCurriculumSubmissionsLoading(true);
  setCurriculumSubmissionsError('');
  try {
    const [subs, summary] = await dedupeInFlight(
      `teacher-progress:${currentUserId}`,
      () =>
        Promise.all([
          fetchTeacherAssignmentSubmissions(currentUserId),
          fetchTeacherClassProgressSummary(),
        ]),
      { ttlMs: 4000 }
    );
    setCurriculumSubmissions(subs);
    if (summary) setClassProgressSummary(summary);
  } catch (err) {
    const friendlyMsg = formatFriendlyProgressError(
      err,
      'Could not load student submissions right now. Please try refreshing.'
    );
    console.warn('Could not load curriculum submissions:', err?.message || friendlyMsg);
    setCurriculumSubmissionsError(friendlyMsg);
  } finally {
    setCurriculumSubmissionsLoading(false);
  }
}, [currentUserId]);

// Real-time Supabase sync for materials status and student submissions
useEffect(() => {
  loadMyMaterials();
  loadCurriculumProgressData();

  let channel;
  try {
    channel = supabase
      .channel('teacher-dashboard-materials-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'materials' }, () => {
        loadMyMaterials();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'submissions' }, () => {
        loadSubmissions();
        loadProgress();
        loadCurriculumProgressData();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'assignments' }, () => {
        setCurriculumRefreshTick((t) => t + 1);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'topic_skill_ratings' }, () => {
        loadCurriculumProgressData();
      })
      .subscribe();
  } catch { }

  const onFocus = () => {
    loadCurriculumProgressData();
  };
  window.addEventListener('focus', onFocus);
  const pollId = window.setInterval(() => {
    loadCurriculumProgressData();
  }, 30000);

  return () => {
    window.removeEventListener('focus', onFocus);
    window.clearInterval(pollId);
    if (channel) supabase.removeChannel(channel);
  };
}, [loadMyMaterials, loadCurriculumProgressData]);

// Combined uploaded materials list (merges Supabase materials + localTeacherModules for MSWD status & student post status)
const combinedUploadedMaterials = useMemo(() => {
  const localMap = new Map();
  (localTeacherModules || []).forEach((m) => {
    if (m && m.id) localMap.set(m.id, m);
  });

  const normMyName = normalizeTeacherName(myFullName || profile?.full_name || '');
  const teacherMods = (localTeacherModules || [])
    .filter((m) => {
      if (m.teacher_id && m.teacher_id === currentUserId) return true;
      const normModTeacher = normalizeTeacherName(m.teacher_name || '');
      if (
        normMyName.length >= 3 &&
        normModTeacher.length >= 3 &&
        (normModTeacher === normMyName ||
          normModTeacher.includes(normMyName) ||
          normMyName.includes(normModTeacher))
      ) {
        return true;
      }
      return false;
    })
    .map((m) => {
      const isRejected = m.status === 'Rejected' || m.status === 'Needs Revision' || m.status === 'rejected' || m.status === 'needs_revision';
      const isApproved = !isRejected && (m.status === 'Approved' || m.status === 'approved' || m.verified_by_mswd === true);
      return {
        id: m.id,
        assignment_id: m.assignment_id || null,
        title: m.title,
        level: m.level || 'Pre-K1',
        quarter: m.quarter || 1,
        week: m.week || 'Week 1',
        theme: m.theme || '',
        sub_theme: m.sub_theme || '',
        type: m.module_type?.toLowerCase().includes('video')
          ? 'video'
          : m.module_type?.toLowerCase().includes('worksheet')
            ? 'activity'
            : m.type || 'activity',
        formatLabel: m.module_type || 'Activity Worksheet',
        age_range: m.level === 'Pre-K1' ? '3.11' : '4.11',
        status: isRejected ? 'Rejected' : isApproved ? 'Approved' : 'Pending Review',
        verified_by_mswd: isApproved,
        posted_to_students: Boolean(m.posted_to_students),
        target_student_id: m.target_student_id || null,
        target_student_name: m.target_student_name || null,
        posted_at: m.posted_at || null,
        mswd_comments: m.mswd_comments || '',
        revision_notes: m.revision_notes || '',
        created_at: m.upload_date,
        content_text: m.description,
        file_name: m.file_name || null,
        file_size: m.file_size || null,
        file_type: m.file_type || null,
        content_url: m.content_url || null,
        is_deleted: Boolean(m.is_deleted),
        deleted_at: m.deleted_at || null,
        isLocal: true,
      };
    });

  const sbMats = (myMaterials || []).map((m) => {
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
    const localMatch = localMap.get(m.id);
    const tagMatch = m.title?.match(/\[(Pre-K1|Pre-K2)?\s*Q?(\d+)?\s*(W[^\s\]]+|Week\s*[\d&]+)?\]/i);
    const parsedLevel = tagMatch?.[1] || (m.age_range?.includes('3') ? 'Pre-K1' : 'Pre-K2');
    const parsedQuarter = tagMatch?.[2] ? parseInt(tagMatch[2], 10) : 1;
    const parsedWeek = tagMatch?.[3]
      ? tagMatch[3].startsWith('W') && !tagMatch[3].startsWith('Week')
        ? `Week ${tagMatch[3].slice(1)}`
        : tagMatch[3]
      : 'Week 1';

    const isRejected =
      m.status === 'needs_revision' ||
      m.status === 'rejected' ||
      localMatch?.status === 'Rejected' ||
      localMatch?.status === 'Needs Revision';
    const isApproved =
      !isRejected &&
      (m.status === 'approved' ||
        localMatch?.status === 'Approved' ||
        localMatch?.verified_by_mswd === true);

    return {
      id: m.id,
      assignment_id: meta.assignment_id || localMatch?.assignment_id || null,
      title: m.title,
      level: meta.level || localMatch?.level || parsedLevel,
      quarter: meta.quarter || localMatch?.quarter || parsedQuarter,
      week: meta.week || localMatch?.week || parsedWeek,
      theme: meta.theme || localMatch?.theme || m.categories?.name || 'Curriculum Lesson',
      sub_theme: meta.sub_theme || localMatch?.sub_theme || '',
      type: m.type,
      formatLabel:
        m.type === 'activity'
          ? 'Activity Worksheet / PDF'
          : m.type === 'video'
            ? 'Video Lesson'
            : m.type === 'image'
              ? 'Visual Worksheet'
              : 'Reading Story',
      age_range: m.age_range,
      status: isRejected ? 'Rejected' : isApproved ? 'Approved' : 'Pending Review',
      verified_by_mswd: isApproved,
      posted_to_students: Boolean(localMatch?.posted_to_students || meta.posted_to_students),
      target_student_id: localMatch?.target_student_id || meta.target_student_id || null,
      target_student_name: localMatch?.target_student_name || meta.target_student_name || null,
      posted_at: localMatch?.posted_at || meta.posted_at || null,
      mswd_comments: localMatch?.mswd_comments || meta.mswd_comments || '',
      revision_notes: localMatch?.revision_notes || meta.revision_notes || '',
      created_at: m.created_at
        ? new Date(m.created_at).toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric' })
        : 'Recently',
      content_text: cleanDescription,
      file_name:
        meta.file_name ||
        localMatch?.file_name ||
        m.file_name ||
        (m.content_url?.startsWith('data:application/pdf')
          ? 'Worksheet File (PDF)'
          : m.content_url?.startsWith('data:image/')
            ? 'Activity Image'
            : m.content_url?.startsWith('data:video/') ||
                m.content_url?.startsWith('idb://') ||
                m.content_url?.startsWith('sbchunk://')
              ? 'Video Lesson File'
              : m.content_url?.startsWith('data:')
                ? 'Attached Learning Document'
                : null),
      file_size: meta.file_size || localMatch?.file_size || m.file_size || null,
      file_type:
        meta.file_type ||
        localMatch?.file_type ||
        m.file_type ||
        (m.content_url?.startsWith('data:application/pdf')
          ? 'PDF'
          : m.content_url?.startsWith('data:image/')
            ? 'IMAGE'
            : m.content_url?.startsWith('data:video/') || m.content_url?.startsWith('sbchunk://')
              ? 'MP4'
              : m.type?.toUpperCase() || 'FILE'),
      content_url: m.content_url || localMatch?.content_url || null,
      is_deleted: Boolean(meta.is_deleted || localMatch?.is_deleted),
      deleted_at: meta.deleted_at || localMatch?.deleted_at || null,
      raw_meta: meta,
      isLocal: false,
    };
  });

  const byTitleMap = new Map();
  const getScore = (item) => {
    let s = 0;
    if (item.posted_to_students) s += 8;
    if (item.verified_by_mswd || item.status === 'Approved') s += 4;
    if (item.status === 'Rejected') s += 2;
    if (item.content_url) s += 1;
    return s;
  };

  const staleDupIds = [];
  [...sbMats, ...teacherMods].forEach((item) => {
    if (!item || !item.title) return;
    const titleKey = String(item.title).trim().toLowerCase().replace(/\s+/g, ' ');
    if (!byTitleMap.has(titleKey)) {
      byTitleMap.set(titleKey, item);
    } else {
      const existing = byTitleMap.get(titleKey);
      if (getScore(item) > getScore(existing)) {
        if (existing.id && existing.id !== item.id && !String(existing.id).startsWith('mod-')) {
          staleDupIds.push(existing.id);
        }
        byTitleMap.set(titleKey, {
          ...existing,
          ...item,
          posted_to_students: Boolean(item.posted_to_students || existing.posted_to_students),
          content_url: item.content_url || existing.content_url || null,
          file_name: item.file_name || existing.file_name || null,
          is_deleted: Boolean(item.is_deleted || existing.is_deleted),
          deleted_at: item.deleted_at || existing.deleted_at || null,
        });
      } else {
        if (item.id && item.id !== existing.id && !String(item.id).startsWith('mod-')) {
          staleDupIds.push(item.id);
        }
        existing.posted_to_students = Boolean(existing.posted_to_students || item.posted_to_students);
        if (!existing.content_url && item.content_url) existing.content_url = item.content_url;
        if (!existing.file_name && item.file_name) existing.file_name = item.file_name;
        if (item.is_deleted) {
          existing.is_deleted = true;
          existing.deleted_at = item.deleted_at || existing.deleted_at || null;
        }
      }
    }
  });

  if (staleDupIds.length > 0) {
    (async () => {
      try {
        await supabase.from('materials').delete().in('id', staleDupIds);
      } catch {
        // Best-effort cleanup
      }
    })();
  }

  return Array.from(byTitleMap.values());
}, [myMaterials, localTeacherModules, currentUserId, myFullName, profile]);

// Filtered uploaded materials
const filteredUploadedMaterials = useMemo(() => {
  return combinedUploadedMaterials.filter((m) => {
    if (uploadedFilterStatus === 'deleted') {
      if (!m.is_deleted) return false;
    } else {
      if (m.is_deleted) return false;
      if (uploadedFilterStatus === 'pending' && m.status !== 'Pending Review') return false;
      if (uploadedFilterStatus === 'approved' && m.status !== 'Approved') return false;
      if (uploadedFilterStatus === 'posted' && !m.posted_to_students) return false;
      if (uploadedFilterStatus === 'rejected' && m.status !== 'Rejected') return false;
    }

    const matchLevel =
      uploadedFilterLevel === 'all' ||
      m.level.toLowerCase() === (uploadedFilterLevel === 'PRE-K1' ? 'pre-k1' : 'pre-k2');
    const matchQuarter =
      uploadedFilterQuarter === 'all' ||
      String(m.quarter) === String(uploadedFilterQuarter);
    const matchType =
      uploadedFilterType === 'all' || m.type === uploadedFilterType;
    const matchSearch =
      !uploadedSearch.trim() ||
      m.title.toLowerCase().includes(uploadedSearch.toLowerCase()) ||
      (m.sub_theme || '').toLowerCase().includes(uploadedSearch.toLowerCase()) ||
      (m.theme || '').toLowerCase().includes(uploadedSearch.toLowerCase());

    return matchLevel && matchQuarter && matchType && matchSearch;
  });
}, [
  combinedUploadedMaterials,
  uploadedFilterStatus,
  uploadedFilterLevel,
  uploadedFilterQuarter,
  uploadedFilterType,
  uploadedSearch,
]);

// Handle File Chosen / Dropped for Upload (Validates file size limits & supports video up to 50 MB)
const handleFileSelected = async (file) => {
  if (!file) return;
  const validation = validateActivityFile(file);
  if (!validation.valid) {
    setUploadMsg({ text: validation.error, type: 'error' });
    return;
  }
  setUploadMsg({ text: '', type: '' });
  setUploadFile(file);
  setUploadFileName(file.name);

  const sizeFormatted =
    file.size > 1024 * 1024
      ? (file.size / (1024 * 1024)).toFixed(1) + ' MB'
      : (file.size / 1024).toFixed(0) + ' KB';
  setUploadFileSize(sizeFormatted);

  const ext = file.name.split('.').pop()?.toUpperCase() || 'FILE';
  setUploadFileType(ext);

  // Auto-detect format type
  const lowerExt = ext.toLowerCase();
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'].includes(lowerExt) || file.type?.startsWith('image/')) {
    setUploadType('image');
  } else if (['mp4', 'mov', 'webm', 'avi', 'mkv', 'm4v'].includes(lowerExt) || file.type?.startsWith('video/')) {
    setUploadType('video');
  } else if (['pdf', 'doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx'].includes(lowerExt)) {
    setUploadType('file');
  }

  // Auto-fill title if currently blank or standard prefix
  const cleanName = file.name.replace(/\.[^/.]+$/, '').replace(/[-_]/g, ' ');
    let effectiveTitleForIdb = uploadTitle.trim();
    if (!effectiveTitleForIdb || effectiveTitleForIdb.match(/^\[.*\]\s*$/)) {
      const prefix = uploadWeek ? `[${uploadCurriculumLevel} Q${uploadQuarter} ${uploadWeek}] ` : `[${uploadCurriculumLevel} Q${uploadQuarter}] `;
      effectiveTitleForIdb = `${prefix}${cleanName}`;
      setUploadTitle(effectiveTitleForIdb);
    }

    // Immediately create a live preview URL so the file is ready even before FileReader finishes
    const immediateBlobUrl = URL.createObjectURL(file);
    setUploadFilePreview(immediateBlobUrl);

    // Always cache the file Blob in IndexedDB (by key, filename, and title) so videos up to 50 MB play back reliably
    let generatedIdbKey = null;
    try {
      generatedIdbKey = await saveMediaBlobToIndexedDB(file, effectiveTitleForIdb);
      if (generatedIdbKey) {
        setUploadUrl(generatedIdbKey);
      }
    } catch { }

    // For very large files (> 20 MB up to 50 MB), use IndexedDB key + Blob URL preview directly
    if (file.size > 20 * 1024 * 1024 && generatedIdbKey) {
      return;
    }

    // Read file as data URL so Supabase can sync it across devices, while IndexedDB caches it locally
    const reader = new FileReader();
    reader.onload = (e) => {
      const dataUrl = e.target.result;
      if (dataUrl) {
        setUploadFilePreview(dataUrl);
        setUploadUrl(dataUrl);
      }
    };
    reader.onerror = () => {
      if (generatedIdbKey) {
        setUploadUrl(generatedIdbKey);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleRemoveSelectedFile = () => {
    setUploadFile(null);
    setUploadFileName('');
    setUploadFileSize('');
    setUploadFileType('');
    setUploadFilePreview(null);
    setIsDraggingFile(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // Select an MSWD-assigned topic choice inside the Upload Modal
  const handleSelectMswdTopicChoice = (choice) => {
    if (!choice) return;
    setActiveAssignmentId(choice.assignmentId || null);
    setActiveAssignmentDeadline(choice.deadline || null);
    setUploadCurriculumLevel(choice.level || 'PRE-K1');
    setUploadQuarter(choice.quarter || 1);
    setUploadWeek(choice.week || 'Week 1');
    setUploadTheme(choice.theme || '');
    setUploadSubTheme(choice.subTheme || '');
    setUploadTitle(`[${choice.level || 'PRE-K1'} Q${choice.quarter || 1} ${choice.week || 'Week 1'}] ${choice.subTheme}`);
    if (choice.suggestedActivities) {
      setUploadDescription(choice.suggestedActivities);
    }
  };

  // Open upload modal linked specifically to an admin assigned topic
  const handleOpenUploadForAssignedTopic = (asg) => {
    const isPast = Boolean(asg.deadline && new Date(asg.deadline + 'T23:59:59') < new Date());
    if (isPast) {
      feedback.warning({
        title: 'Deadline Passed',
        message: `The deadline for "${asg.topicTitle || asg.subTheme}" expired on ${asg.deadline}. New uploads are locked.`,
      });
      return;
    }

    handleRemoveSelectedFile();
    setActiveAssignmentId(asg.id);
    setActiveAssignmentDeadline(asg.deadline || null);

    const resolvedLevel = asg.level === 'Pre-K2' ? 'PRE-K2' : 'PRE-K1';
    setUploadCurriculumLevel(resolvedLevel);

    const resolvedQuarter = asg.quarter || (asg.quarters && asg.quarters[0]) || 1;
    setUploadQuarter(resolvedQuarter);

    const firstTopicEntry = Array.isArray(asg.assignedTopics) && asg.assignedTopics.length > 0 ? asg.assignedTopics[0] : null;
    const resolvedWeek = firstTopicEntry?.week || asg.week || (Array.isArray(asg.weeks) ? asg.weeks[0] : 'Week 1');
    setUploadWeek(resolvedWeek);

    setUploadTheme(firstTopicEntry?.theme || asg.theme || '');
    const resolvedTopic = firstTopicEntry?.subTheme || asg.subTheme || asg.topicTitle || 'MSWD Assigned Topic';
    setUploadSubTheme(resolvedTopic);
    setUploadTitle(`[${resolvedLevel} Q${resolvedQuarter} ${resolvedWeek}] ${resolvedTopic}`);
    setUploadDescription(firstTopicEntry?.suggestedActivities || asg.suggestedActivities || asg.suggestedContent || '');
    setUploadType('activity');
    setUploadUrl('');
    setUploadMsg({ text: '', type: '' });
    setIsUploadModalOpen(true);
  };

  // Open clean new upload modal — strictly uses MSWD-assigned topic choices (never curriculum guide defaults)
  const handleOpenNewUpload = () => {
    handleRemoveSelectedFile();
    const firstChoice = mswdTopicChoices[0] || null;
    if (firstChoice) {
      setActiveAssignmentId(firstChoice.assignmentId || null);
      setActiveAssignmentDeadline(firstChoice.deadline || null);
      setUploadCurriculumLevel(firstChoice.level);
      setUploadQuarter(firstChoice.quarter);
      setUploadWeek(firstChoice.week);
      setUploadTheme(firstChoice.theme || '');
      setUploadSubTheme(firstChoice.subTheme);
      setUploadTitle(`[${firstChoice.level} Q${firstChoice.quarter} ${firstChoice.week}] ${firstChoice.subTheme}`);
      setUploadDescription(firstChoice.suggestedActivities || '');
    } else {
      setActiveAssignmentId(null);
      setActiveAssignmentDeadline(null);
      setUploadCurriculumLevel('PRE-K1');
      setUploadQuarter(1);
      setUploadWeek('');
      setUploadTheme('');
      setUploadSubTheme('');
      setUploadTitle('');
      setUploadDescription('');
    }
    setUploadType('activity');
    setUploadUrl('');
    setUploadMsg({ text: '', type: '' });
    setIsUploadModalOpen(true);
  };

  // Modal Level change handler — filters only from MSWD assigned topics
  const handleModalLevelChange = (newLevel) => {
    setUploadCurriculumLevel(newLevel);
    const matching =
      mswdTopicChoices.find((c) => c.level === newLevel && Number(c.quarter) === Number(uploadQuarter)) ||
      mswdTopicChoices.find((c) => c.level === newLevel) ||
      mswdTopicChoices[0] ||
      null;

    if (matching) {
      setActiveAssignmentId(matching.assignmentId || null);
      setActiveAssignmentDeadline(matching.deadline || null);
      setUploadQuarter(matching.quarter);
      setUploadWeek(matching.week);
      setUploadTheme(matching.theme || '');
      setUploadSubTheme(matching.subTheme);
      setUploadTitle(`[${matching.level} Q${matching.quarter} ${matching.week}] ${matching.subTheme}`);
    } else {
      setUploadWeek('');
      setUploadTheme('');
      setUploadSubTheme('');
      setUploadTitle('');
    }
  };

  // Modal Quarter change handler — filters only from MSWD assigned topics
  const handleModalQuarterChange = (newQ) => {
    setUploadQuarter(newQ);
    const matching =
      mswdTopicChoices.find((c) => c.level === uploadCurriculumLevel && Number(c.quarter) === Number(newQ)) ||
      mswdTopicChoices.find((c) => Number(c.quarter) === Number(newQ)) ||
      mswdTopicChoices[0] ||
      null;

    if (matching) {
      setActiveAssignmentId(matching.assignmentId || null);
      setActiveAssignmentDeadline(matching.deadline || null);
      setUploadWeek(matching.week);
      setUploadTheme(matching.theme || '');
      setUploadSubTheme(matching.subTheme);
      setUploadTitle(`[${uploadCurriculumLevel} Q${newQ} ${matching.week}] ${matching.subTheme}`);
    } else {
      setUploadWeek('');
      setUploadTheme('');
      setUploadSubTheme('');
      setUploadTitle('');
    }
  };

  // Handle Save Uploaded Material
  async function handleSaveMaterial(e) {
    if (e) e.preventDefault();
    if (!uploadTitle.trim()) {
      setUploadMsg({ text: 'Please enter a title for this material.', type: 'error' });
      return;
    }

    let rawUploadUrl = typeof uploadUrl === 'string' ? uploadUrl.trim() : '';
    if (uploadFile) {
      try {
        const idbKey = await saveMediaBlobToIndexedDB(uploadFile, uploadTitle.trim());
        if (!rawUploadUrl && idbKey) {
          rawUploadUrl = idbKey;
        }
      } catch { }

      if (!rawUploadUrl.startsWith('data:') && uploadFile.size <= 15 * 1024 * 1024) {
        try {
          const dataUrl = await new Promise((resolve) => {
            const r = new FileReader();
            r.onload = (ev) => resolve(ev.target?.result || '');
            r.onerror = () => resolve('');
            r.readAsDataURL(uploadFile);
          });
          if (dataUrl) rawUploadUrl = dataUrl;
        } catch { }
      }
    }

    const effectiveUrl = rawUploadUrl || uploadFilePreview || null;
    const effectiveFileName = uploadFileName || uploadFile?.name || null;
    const idbFallbackUrl = effectiveFileName
      ? `idb://filename/${effectiveFileName.trim().toLowerCase()}`
      : null;
    const effectiveFileSize = uploadFileSize || '2.4 MB';
    const effectiveFileType = uploadFileType || (uploadType === 'video' ? 'MP4' : uploadType === 'file' ? 'PDF' : uploadType.toUpperCase());

    const catId = categoryOptions.length > 0 ? categoryOptions[0].id : null;

    // Persist large video/file uploads to Supabase chunks so both Teacher and Student can play inline on any device without downloading
    let supabaseSyncedUrl = effectiveUrl;
    if (uploadFile || (rawUploadUrl && rawUploadUrl.startsWith('data:'))) {
      try {
        const chunkedOrDirectUrl = await saveMediaToSupabaseChunks({
          file: uploadFile,
          dataUrl: rawUploadUrl.startsWith('data:') ? rawUploadUrl : '',
          fileName: effectiveFileName,
          titleHint: uploadTitle.trim(),
          userId: currentUserId,
          categoryId: catId,
        });
        if (chunkedOrDirectUrl) {
          supabaseSyncedUrl = chunkedOrDirectUrl;
        }
      } catch { }
    }

    // 1. Insert to Supabase materials (with status 'pending' awaiting MSWD Admin approval)
    const metadataPayload = {
      __metadata: true,
      assignment_id: activeAssignmentId || null,
      description: uploadDescription.trim() || '',
      teacher_name: profile?.full_name || 'Teacher',
      cdc_name: myCdcName || profile?.cdc_name || 'Manolo Fortich CDC',
      barangay: myBarangay || profile?.barangay || 'Manolo Fortich',
      level: uploadCurriculumLevel === 'PRE-K1' ? 'Pre-K1' : 'Pre-K2',
      quarter: parseInt(uploadQuarter, 10),
      week: uploadWeek || 'Week 1',
      sub_theme: uploadSubTheme || '',
      theme: uploadTheme || '',
      module_type:
        uploadType === 'activity'
          ? 'Activity Worksheet'
          : uploadType === 'file'
            ? 'Official PDF Document'
            : uploadType === 'video'
              ? 'Video Lesson'
              : uploadType === 'image'
                ? 'Worksheet Image'
                : 'Reading Story',
      file_type: effectiveFileType,
      file_size: effectiveFileSize,
      file_name: effectiveFileName,
      posted_to_students: false,
      target_student_id: null,
      target_student_name: null,
    };

    const dbType = ['image', 'video', 'text'].includes(uploadType) ? uploadType : 'activity';
    const normNewTitle = uploadTitle.trim().toLowerCase().replace(/\s+/g, ' ');
    const existingMat = (myMaterials || []).find(
      (m) => (m.title || '').trim().toLowerCase().replace(/\s+/g, ' ') === normNewTitle
    );
    let dbMaterialId = existingMat?.id || null;
    let savedToSupabase = false;

    try {
      if (existingMat?.id) {
        let { data: updatedMat, error: matErr } = await supabase
          .from('materials')
          .update({
            category_id: catId,
            type: dbType,
            title: uploadTitle.trim(),
            age_range: uploadCurriculumLevel === 'PRE-K1' ? '3-4' : '4-5',
            content_url: supabaseSyncedUrl || effectiveUrl,
            content_text: JSON.stringify(metadataPayload),
            status: 'pending',
          })
          .eq('id', existingMat.id)
          .select()
          .single();

        if (matErr && idbFallbackUrl && effectiveUrl && effectiveUrl.length > 500000) {
          const retry = await supabase
            .from('materials')
            .update({
              category_id: catId,
              type: dbType,
              title: uploadTitle.trim(),
              age_range: uploadCurriculumLevel === 'PRE-K1' ? '3-4' : '4-5',
              content_url: supabaseSyncedUrl?.startsWith('sbchunk://') ? supabaseSyncedUrl : idbFallbackUrl,
              content_text: JSON.stringify(metadataPayload),
              status: 'pending',
            })
            .eq('id', existingMat.id)
            .select()
            .single();
          updatedMat = retry.data;
          matErr = retry.error;
        }

        if (!matErr && updatedMat) {
          dbMaterialId = updatedMat.id;
          savedToSupabase = true;
        }
      } else {
        let { data: insertedMat, error: matErr } = await supabase
          .from('materials')
          .insert({
            category_id: catId,
            type: dbType,
            title: uploadTitle.trim(),
            age_range: uploadCurriculumLevel === 'PRE-K1' ? '3-4' : '4-5',
            content_url: supabaseSyncedUrl || effectiveUrl,
            content_text: JSON.stringify(metadataPayload),
            created_by: currentUserId,
            status: 'pending',
          })
          .select()
          .single();

        if (matErr && idbFallbackUrl && effectiveUrl && effectiveUrl.length > 500000) {
          const retry = await supabase
            .from('materials')
            .insert({
              category_id: catId,
              type: dbType,
              title: uploadTitle.trim(),
              age_range: uploadCurriculumLevel === 'PRE-K1' ? '3-4' : '4-5',
              content_url: supabaseSyncedUrl?.startsWith('sbchunk://') ? supabaseSyncedUrl : idbFallbackUrl,
              content_text: JSON.stringify(metadataPayload),
              created_by: currentUserId,
              status: 'pending',
            })
            .select()
            .single();
          insertedMat = retry.data;
          matErr = retry.error;
        }

        if (!matErr && insertedMat) {
          dbMaterialId = insertedMat.id;
          savedToSupabase = true;
        } else if (matErr) {
          console.warn('Note on Supabase materials insert:', matErr);
        }
      }
    } catch (err) {
      console.warn('Note on Supabase insert:', err);
    }

    // 2. Insert/replace in localTeacherModules for cross-dashboard visibility & MSWD activity monitoring (1 record per title)
    const localSafeUrl =
      supabaseSyncedUrl && supabaseSyncedUrl.startsWith('sbchunk://')
        ? supabaseSyncedUrl
        : effectiveUrl && effectiveUrl.startsWith('data:') && effectiveUrl.length > 2000000 && idbFallbackUrl
          ? idbFallbackUrl
          : supabaseSyncedUrl || effectiveUrl;

    const newMod = {
      id: dbMaterialId || ('mod-' + Date.now()),
      assignment_id: activeAssignmentId || null,
      title: uploadTitle.trim(),
      teacher_name: profile?.full_name || 'Teacher',
      teacher_id: currentUserId,
      cdc_name: myCdcName || profile?.cdc_name || 'Manolo Fortich CDC',
      barangay: myBarangay || profile?.barangay || 'Manolo Fortich',
      level: uploadCurriculumLevel === 'PRE-K1' ? 'Pre-K1' : 'Pre-K2',
      quarter: parseInt(uploadQuarter, 10),
      week: uploadWeek || 'Week 1',
      sub_theme: uploadSubTheme || '',
      theme: uploadTheme || '',
      module_type:
        uploadType === 'activity'
          ? 'Activity Worksheet'
          : uploadType === 'file'
            ? 'Official PDF Document'
            : uploadType === 'video'
              ? 'Video Lesson'
              : uploadType === 'image'
                ? 'Worksheet Image'
                : 'Reading Story',
      file_type: effectiveFileType,
      file_size: effectiveFileSize,
      file_name: effectiveFileName,
      upload_date: new Date().toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric' }),
      status: 'Pending Review',
      verified_by_mswd: false,
      posted_to_students: false,
      target_student_id: null,
      target_student_name: null,
      mswd_comments: '',
      description: uploadDescription.trim() || `${uploadCurriculumLevel} ${uploadWeek} ECCD learning activity on ${uploadSubTheme}`,
      content_url: localSafeUrl,
      content_text: uploadDescription.trim() || null,
      downloads_count: 0,
      type: uploadType,
      is_custom_teacher_upload: true,
    };

    const filteredLocal = (localTeacherModules || []).filter(
      (m) =>
        m.id !== newMod.id &&
        (m.title || '').trim().toLowerCase().replace(/\s+/g, ' ') !== normNewTitle
    );
    const updated = [newMod, ...filteredLocal];
    setLocalTeacherModules(updated);
    try {
      const storageSafeList = updated.map((m) =>
        m.content_url && String(m.content_url).startsWith('data:') && String(m.content_url).length > 2000000 && m.file_name
          ? { ...m, content_url: `idb://filename/${String(m.file_name).trim().toLowerCase()}` }
          : m
      );
      localStorage.setItem('earlylearn_teacher_modules', JSON.stringify(storageSafeList));
      window.dispatchEvent(new CustomEvent('earlylearn_modules_updated', { detail: storageSafeList }));
    } catch {
      // Ignored
    }

    // 3. If fulfilling an admin assigned topic, mark it as Completed across devices!
    if (activeAssignmentId) {
      const updatedAssignments = assignments.map((a) =>
        a.id === activeAssignmentId
          ? {
            ...a,
            status: 'Completed',
            completedDate: new Date().toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric' }),
          }
          : a
      );
      setAssignments(updatedAssignments);
      try {
        localStorage.setItem('earlylearn_curriculum_assignments', JSON.stringify(updatedAssignments));
        window.dispatchEvent(new CustomEvent('earlylearn_assignments_updated', { detail: updatedAssignments }));
      } catch (err) {
        console.warn('Failed saving assignment status:', err);
      }

      // Synchronize completed status to Supabase so it reflects across all teacher & admin devices
      const targetAsg = updatedAssignments.find((a) => a.id === activeAssignmentId);
      if (targetAsg) {
        try {
          if (targetAsg._sbMaterialId) {
            await supabase
              .from('materials')
              .update({
                content_text: JSON.stringify({
                  __mswd_assignment: true,
                  assignment: targetAsg,
                }),
              })
              .eq('id', targetAsg._sbMaterialId);
          } else {
            const { data: rows } = await supabase
              .from('materials')
              .select('id, content_text')
              .ilike('title', '[MSWD_ASSIGNMENT]%');
            if (Array.isArray(rows)) {
              for (const r of rows) {
                try {
                  const p = JSON.parse(r.content_text || '{}');
                  if (p?.assignment?.id === activeAssignmentId) {
                    await supabase
                      .from('materials')
                      .update({
                        content_text: JSON.stringify({
                          __mswd_assignment: true,
                          assignment: targetAsg,
                        }),
                      })
                      .eq('id', r.id);
                  }
                } catch { }
              }
            }
          }
        } catch { }
      }
    }

    loadMyMaterials();
    setUploadMsg({
      text: savedToSupabase
        ? 'Activity submitted to MSWD! Once MSWD approves it, you can post it to your Student Dashboard.'
        : 'Activity submitted to MSWD for review! Once approved, you can post it to your Student Dashboard.',
      type: 'ok',
    });
    setTimeout(() => {
      setIsUploadModalOpen(false);
      setUploadMsg({ text: '', type: '' });
      setActiveAssignmentId(null);
      setActiveAssignmentDeadline(null);
      handleRemoveSelectedFile();
    }, 1400);
  }

  // Open modal to post an MSWD-approved activity to a specific Student Dashboard (or all learners in class)
  const handleOpenPostToStudentModal = (mat) => {
    setPostingMaterial(mat);
    setSelectedTargetStudentId(mat.target_student_id || 'all');
    setPostModalMsg({ text: '', type: '' });
  };

  // Confirm posting the MSWD-approved activity to the selected Student Dashboard
  async function handleConfirmPostToStudent(e) {
    if (e) e.preventDefault();
    if (!postingMaterial) return;

    const chosenLearner =
      selectedTargetStudentId !== 'all'
        ? myLearners.find(
            (l) =>
              String(l.id) === String(selectedTargetStudentId) ||
              String(l.profile_id) === String(selectedTargetStudentId)
          )
        : null;

    const targetStudentIdToSave =
      selectedTargetStudentId === 'all'
        ? 'all'
        : chosenLearner?.profile_id || chosenLearner?.id || selectedTargetStudentId;

    const targetName =
      selectedTargetStudentId === 'all'
        ? `All Class Learners (${myCdcName || 'My CDC'})`
        : cleanStudentName(chosenLearner?.full_name || '') || chosenLearner?.full_name || 'Selected Student';

    const nowFormatted = new Date().toLocaleDateString('en-US', {
      month: 'short',
      day: '2-digit',
      year: 'numeric',
    });

    // Ensure any local idb:// video is synced to Supabase chunks so the Student Dashboard can play it on any device without downloading
    let resolvedPostUrl = postingMaterial.content_url || null;
    const catId = categoryOptions.length > 0 ? categoryOptions[0].id : null;
    if (resolvedPostUrl && String(resolvedPostUrl).startsWith('idb://')) {
      try {
        const localBlob = await getMediaBlobFromIndexedDB(
          resolvedPostUrl,
          postingMaterial.file_name,
          postingMaterial.title
        );
        if (localBlob) {
          const syncedChunkUrl = await saveMediaToSupabaseChunks({
            file: localBlob,
            fileName: postingMaterial.file_name || 'video-lesson.mp4',
            titleHint: postingMaterial.title,
            userId: currentUserId,
            categoryId: catId,
          });
          if (syncedChunkUrl) {
            resolvedPostUrl = syncedChunkUrl;
          }
        }
      } catch { }
    }

    // 1. Update localTeacherModules (or insert if it came from Supabase only)
    let foundInLocal = false;
    const updatedLocal = localTeacherModules.map((m) => {
      if (m.id === postingMaterial.id || m.title === postingMaterial.title) {
        foundInLocal = true;
        return {
          ...m,
          status: 'Approved',
          verified_by_mswd: true,
          posted_to_students: true,
          target_student_id: targetStudentIdToSave,
          target_student_name: targetName,
          content_url: resolvedPostUrl || m.content_url || null,
          posted_at: nowFormatted,
        };
      }
      return m;
    });

    if (!foundInLocal) {
      updatedLocal.unshift({
        id: postingMaterial.id,
        assignment_id: postingMaterial.assignment_id || null,
        title: postingMaterial.title,
        teacher_name: myFullName || profile?.full_name || 'Teacher',
        teacher_id: currentUserId,
        cdc_name: myCdcName || profile?.cdc_name || 'Manolo Fortich CDC',
        barangay: myBarangay || profile?.barangay || 'Manolo Fortich',
        level: postingMaterial.level || 'Pre-K1',
        quarter: postingMaterial.quarter || 1,
        week: postingMaterial.week || 'Week 1',
        sub_theme: postingMaterial.sub_theme || '',
        theme: postingMaterial.theme || '',
        module_type: postingMaterial.formatLabel || 'Activity Worksheet',
        type: postingMaterial.type || 'activity',
        status: 'Approved',
        verified_by_mswd: true,
        posted_to_students: true,
        target_student_id: targetStudentIdToSave,
        target_student_name: targetName,
        posted_at: nowFormatted,
        description: postingMaterial.content_text || '',
        content_url: resolvedPostUrl || postingMaterial.content_url || null,
        file_name: postingMaterial.file_name || null,
        file_size: postingMaterial.file_size || null,
        file_type: postingMaterial.file_type || null,
        upload_date: postingMaterial.created_at || nowFormatted,
        is_custom_teacher_upload: true,
      });
    }

    setLocalTeacherModules(updatedLocal);
    try {
      const storageSafeLocal = updatedLocal.map((m) =>
        m.content_url && String(m.content_url).startsWith('data:') && String(m.content_url).length > 2000000 && m.file_name
          ? { ...m, content_url: `idb://filename/${String(m.file_name).trim().toLowerCase()}` }
          : m
      );
      localStorage.setItem('earlylearn_teacher_modules', JSON.stringify(storageSafeLocal));
      window.dispatchEvent(new CustomEvent('earlylearn_modules_updated', { detail: storageSafeLocal }));
    } catch { }

    // 2. Always sync posted activity & attached file metadata to Supabase materials for cross-device student access
    try {
      const updatedMeta = {
        ...(postingMaterial.raw_meta || {}),
        __metadata: true,
        assignment_id: postingMaterial.assignment_id || null,
        description: postingMaterial.content_text || '',
        teacher_name: myFullName || profile?.full_name || 'Teacher',
        cdc_name: myCdcName || profile?.cdc_name || 'Manolo Fortich CDC',
        barangay: myBarangay || profile?.barangay || 'Manolo Fortich',
        level: postingMaterial.level || 'Pre-K1',
        quarter: postingMaterial.quarter || 1,
        week: postingMaterial.week || 'Week 1',
        sub_theme: postingMaterial.sub_theme || '',
        theme: postingMaterial.theme || '',
        module_type: postingMaterial.formatLabel || 'Activity Worksheet',
        file_name: postingMaterial.file_name || null,
        file_size: postingMaterial.file_size || null,
        file_type: postingMaterial.file_type || null,
        posted_to_students: true,
        target_student_id: targetStudentIdToSave,
        target_student_name: targetName,
        posted_at: nowFormatted,
      };

      const isUuid =
        postingMaterial.id &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(postingMaterial.id));

      const urlToPersist =
        resolvedPostUrl &&
          (String(resolvedPostUrl).startsWith('data:') ||
            String(resolvedPostUrl).startsWith('http') ||
            String(resolvedPostUrl).startsWith('sbchunk://') ||
            String(resolvedPostUrl).startsWith('idb://'))
          ? resolvedPostUrl
          : undefined;

      if (isUuid) {
        const updatePayload = {
          status: 'approved',
          content_text: JSON.stringify(updatedMeta),
        };
        if (urlToPersist && !String(urlToPersist).startsWith('idb://')) {
          updatePayload.content_url = urlToPersist;
        }
        await supabase
          .from('materials')
          .update(updatePayload)
          .eq('id', postingMaterial.id);
      } else {
        const { data: inserted } = await supabase
          .from('materials')
          .insert({
            category_id: catId,
            type: postingMaterial.type === 'video' ? 'video' : 'activity',
            title: postingMaterial.title,
            age_range: postingMaterial.level?.toLowerCase().includes('1') ? '3-4' : '4-5',
            content_url: urlToPersist || null,
            content_text: JSON.stringify(updatedMeta),
            created_by: currentUserId,
            status: 'approved',
          })
          .select()
          .single();

        if (inserted?.id) {
          const syncedLocal = updatedLocal.map((m) =>
            m.id === postingMaterial.id ? { ...m, id: inserted.id } : m
          );
          setLocalTeacherModules(syncedLocal);
          const storageSafeSynced = syncedLocal.map((m) =>
            m.content_url && String(m.content_url).startsWith('data:') && String(m.content_url).length > 2000000 && m.file_name
              ? { ...m, content_url: `idb://filename/${String(m.file_name).trim().toLowerCase()}` }
              : m
          );
          localStorage.setItem('earlylearn_teacher_modules', JSON.stringify(storageSafeSynced));
        }
      }
      loadMyMaterials();
    } catch { }

    setPostModalMsg({
      text: `Activity successfully posted to Student Dashboard (${targetName})!`,
      type: 'ok',
    });

    setTimeout(() => {
      setPostingMaterial(null);
      setPostModalMsg({ text: '', type: '' });
    }, 1100);
  }

  // Soft-Delete material (moves to Deleted / Retrieve tab so it can be retrieved or permanently deleted)
  async function handleDeleteMaterial(mat) {
    const deletedAt = new Date().toLocaleDateString('en-US', {
      month: 'short',
      day: '2-digit',
      year: 'numeric',
    });

    if (!mat.isLocal && mat.id && !String(mat.id).startsWith('mod-')) {
      try {
        const updatedMeta = {
          ...(mat.raw_meta || {}),
          __metadata: true,
          assignment_id: mat.assignment_id || null,
          description: mat.content_text || '',
          teacher_name: myFullName || profile?.full_name || 'Teacher',
          cdc_name: myCdcName || profile?.cdc_name || 'Manolo Fortich CDC',
          barangay: myBarangay || profile?.barangay || 'Manolo Fortich',
          level: mat.level || 'Pre-K1',
          quarter: mat.quarter || 1,
          week: mat.week || 'Week 1',
          sub_theme: mat.sub_theme || '',
          theme: mat.theme || '',
          module_type: mat.formatLabel || 'Activity Worksheet',
          file_name: mat.file_name || null,
          file_size: mat.file_size || null,
          file_type: mat.file_type || null,
          posted_to_students: Boolean(mat.posted_to_students),
          target_student_id: mat.target_student_id || null,
          target_student_name: mat.target_student_name || null,
          is_deleted: true,
          deleted_at: deletedAt,
        };
        await supabase
          .from('materials')
          .update({ content_text: JSON.stringify(updatedMeta) })
          .eq('id', mat.id);
        loadMyMaterials();
      } catch { }
    }

    let foundInLocal = false;
    const updated = localTeacherModules.map((m) => {
      if (m.id === mat.id || m.title === mat.title) {
        foundInLocal = true;
        return { ...m, is_deleted: true, deleted_at: deletedAt };
      }
      return m;
    });
    if (!foundInLocal) {
      updated.unshift({
        ...mat,
        is_deleted: true,
        deleted_at: deletedAt,
        is_custom_teacher_upload: true,
      });
    }
    setLocalTeacherModules(updated);
    try {
      localStorage.setItem('earlylearn_teacher_modules', JSON.stringify(updated));
      window.dispatchEvent(new CustomEvent('earlylearn_modules_updated', { detail: updated }));
    } catch { }

    showTeacherToast(`Deleted "${mat.title}". Moved to Deleted / Retrieve tab.`, () =>
      handleRetrieveMaterial(mat)
    );
  }

  // Retrieve a soft-deleted material back to active status
  async function handleRetrieveMaterial(mat) {
    if (!mat.isLocal && mat.id && !String(mat.id).startsWith('mod-')) {
      try {
        const updatedMeta = {
          ...(mat.raw_meta || {}),
          __metadata: true,
          assignment_id: mat.assignment_id || null,
          description: mat.content_text || '',
          teacher_name: myFullName || profile?.full_name || 'Teacher',
          cdc_name: myCdcName || profile?.cdc_name || 'Manolo Fortich CDC',
          barangay: myBarangay || profile?.barangay || 'Manolo Fortich',
          level: mat.level || 'Pre-K1',
          quarter: mat.quarter || 1,
          week: mat.week || 'Week 1',
          sub_theme: mat.sub_theme || '',
          theme: mat.theme || '',
          module_type: mat.formatLabel || 'Activity Worksheet',
          file_name: mat.file_name || null,
          file_size: mat.file_size || null,
          file_type: mat.file_type || null,
          posted_to_students: Boolean(mat.posted_to_students),
          target_student_id: mat.target_student_id || null,
          target_student_name: mat.target_student_name || null,
          is_deleted: false,
          deleted_at: null,
        };
        await supabase
          .from('materials')
          .update({ content_text: JSON.stringify(updatedMeta) })
          .eq('id', mat.id);
        loadMyMaterials();
      } catch { }
    }

    const updated = localTeacherModules.map((m) =>
      m.id === mat.id || m.title === mat.title
        ? { ...m, is_deleted: false, deleted_at: null }
        : m
    );
    setLocalTeacherModules(updated);
    try {
      localStorage.setItem('earlylearn_teacher_modules', JSON.stringify(updated));
      window.dispatchEvent(new CustomEvent('earlylearn_modules_updated', { detail: updated }));
    } catch { }

    showTeacherToast(`Retrieved "${mat.title}" back to your active uploaded materials!`);
  }

  // Permanently delete a material from Deleted / Retrieve tab
  async function handlePermanentDeleteMaterial(mat) {
    const ok = await feedback.confirm({
      title: 'Permanently Delete Material?',
      message: `Permanently delete "${mat.title}"? This action cannot be undone.`,
      confirmLabel: 'Delete Forever',
    });
    if (!ok) return;
    if (!mat.isLocal && mat.id && !String(mat.id).startsWith('mod-')) {
      await supabase.from('materials').delete().eq('id', mat.id);
      loadMyMaterials();
    }
    const updated = localTeacherModules.filter((m) => m.id !== mat.id && m.title !== mat.title);
    setLocalTeacherModules(updated);
    try {
      localStorage.setItem('earlylearn_teacher_modules', JSON.stringify(updated));
      window.dispatchEvent(new CustomEvent('earlylearn_modules_updated', { detail: updated }));
    } catch { }
    showTeacherToast(`Permanently deleted "${mat.title}".`);
  }

  // Soft-Delete an Assigned Topic & Task (moves to Deleted / Retrieve tab and syncs with Supabase)
  async function handleDeleteAssignedTopic(asg) {
    const deletedAt = new Date().toLocaleDateString('en-US', {
      month: 'short',
      day: '2-digit',
      year: 'numeric',
    });

    const updatedAsg = { ...asg, is_deleted: true, deleted_at: deletedAt };
    const updatedList = assignments.map((a) => (a.id === asg.id ? updatedAsg : a));
    setAssignments(updatedList);
    try {
      localStorage.setItem('earlylearn_curriculum_assignments', JSON.stringify(updatedList));
      window.dispatchEvent(new CustomEvent('earlylearn_assignments_updated', { detail: updatedList }));
    } catch { }

    try {
      if (asg._sbMaterialId) {
        await supabase
          .from('materials')
          .update({
            content_text: JSON.stringify({
              __mswd_assignment: true,
              assignment: updatedAsg,
            }),
          })
          .eq('id', asg._sbMaterialId);
      } else {
        const { data: rows } = await supabase
          .from('materials')
          .select('id, content_text')
          .ilike('title', '[MSWD_ASSIGNMENT]%');
        if (Array.isArray(rows)) {
          for (const r of rows) {
            try {
              const p = JSON.parse(r.content_text || '{}');
              if (p?.assignment?.id === asg.id) {
                await supabase
                  .from('materials')
                  .update({
                    content_text: JSON.stringify({
                      __mswd_assignment: true,
                      assignment: updatedAsg,
                    }),
                  })
                  .eq('id', r.id);
              }
            } catch { }
          }
        }
      }
    } catch { }

    const topicName = asg.topicTitle || asg.subTheme || 'Assigned Topic';
    showTeacherToast(
      `Removed "${topicName}" from your active Assigned Topics. Moved to Deleted / Retrieve tab.`,
      () => handleRetrieveAssignedTopic(asg)
    );
  }

  // Retrieve a Soft-Deleted Assigned Topic & Task back to active list
  async function handleRetrieveAssignedTopic(asg) {
    const restoredAsg = { ...asg, is_deleted: false, deleted_at: null };
    const updatedList = assignments.map((a) => (a.id === asg.id ? restoredAsg : a));
    setAssignments(updatedList);
    try {
      localStorage.setItem('earlylearn_curriculum_assignments', JSON.stringify(updatedList));
      window.dispatchEvent(new CustomEvent('earlylearn_assignments_updated', { detail: updatedList }));
    } catch { }

    try {
      if (asg._sbMaterialId) {
        await supabase
          .from('materials')
          .update({
            content_text: JSON.stringify({
              __mswd_assignment: true,
              assignment: restoredAsg,
            }),
          })
          .eq('id', asg._sbMaterialId);
      } else {
        const { data: rows } = await supabase
          .from('materials')
          .select('id, content_text')
          .ilike('title', '[MSWD_ASSIGNMENT]%');
        if (Array.isArray(rows)) {
          for (const r of rows) {
            try {
              const p = JSON.parse(r.content_text || '{}');
              if (p?.assignment?.id === asg.id) {
                await supabase
                  .from('materials')
                  .update({
                    content_text: JSON.stringify({
                      __mswd_assignment: true,
                      assignment: restoredAsg,
                    }),
                  })
                  .eq('id', r.id);
              }
            } catch { }
          }
        }
      }
    } catch { }

    const topicName = asg.topicTitle || asg.subTheme || 'Assigned Topic';
    showTeacherToast(`Retrieved "${topicName}" back to your active Assigned Topics & Tasks!`);
  }

  // Permanently delete an Assigned Topic & Task from Deleted / Retrieve tab
  async function handlePermanentDeleteAssignedTopic(asg) {
    const topicName = asg.topicTitle || asg.subTheme || 'Assigned Topic';
    const ok = await feedback.confirm({
      title: 'Permanently Delete Topic?',
      message: `Permanently delete "${topicName}" from your Assigned Topics & Tasks? This cannot be undone.`,
      confirmLabel: 'Delete Forever',
    });
    if (!ok) {
      return;
    }

    const updatedList = assignments.filter((a) => a.id !== asg.id);
    setAssignments(updatedList);
    try {
      localStorage.setItem('earlylearn_curriculum_assignments', JSON.stringify(updatedList));
      const rawPerm = localStorage.getItem('earlylearn_deleted_assignment_ids');
      const permArr = rawPerm ? JSON.parse(rawPerm) : [];
      if (!permArr.includes(asg.id)) permArr.push(asg.id);
      localStorage.setItem('earlylearn_deleted_assignment_ids', JSON.stringify(permArr));
      window.dispatchEvent(new CustomEvent('earlylearn_assignments_updated', { detail: updatedList }));
    } catch { }

    try {
      if (asg._sbMaterialId) {
        await supabase.from('materials').delete().eq('id', asg._sbMaterialId);
      } else {
        const { data: rows } = await supabase
          .from('materials')
          .select('id, content_text')
          .ilike('title', '[MSWD_ASSIGNMENT]%');
        if (Array.isArray(rows)) {
          for (const r of rows) {
            try {
              const p = JSON.parse(r.content_text || '{}');
              if (p?.assignment?.id === asg.id) {
                await supabase.from('materials').delete().eq('id', r.id);
              }
            } catch { }
          }
        }
      }
    } catch { }

    showTeacherToast(`Permanently deleted "${topicName}".`);
  }

  // --- Announcements (Supports All Class Learners or Specific Student + Cross-Device Sync via Supabase) ---
  const loadAnnouncements = useCallback(async () => {
    if (!currentUserId || currentUserId === 'demo-teacher') return;
    const mergedMap = new Map();

    // 1. Authoritative announcements from `public.announcements` (class or specific student)
    try {
      const data = await dedupeInFlight(
        `teacher-announcements:${currentUserId}`,
        async () => {
          const { data: rows, error } = await supabase
            .from('announcements')
            .select(
              'id, title, body, class_id, cdc_id, author_id, target_type, target_student_id, created_at, ' +
              'students:target_student_id(id, first_name, middle_name, last_name), classes(name)'
            )
            .order('created_at', { ascending: false });
          if (error) throw error;
          return rows || [];
        },
        { ttlMs: 4000 }
      );

      data.forEach((a) => {
        const studentFull = a.students
          ? [a.students.first_name, a.students.middle_name, a.students.last_name].filter(Boolean).join(' ').trim()
          : '';
        const matchedRosterChild =
          a.target_student_id &&
          (myLearnersRef.current || []).find((l) => String(l.id) === String(a.target_student_id));
        const isStudentTarget = a.target_type === 'student' && Boolean(a.target_student_id);
        const resolvedTargetName = isStudentTarget
          ? `Student: ${studentFull || matchedRosterChild?.full_name || 'Specific Student'}`
          : `All Class Learners (${a.classes?.name || myClassNameRef.current || myCdcNameRef.current || 'My Class'})`;

        mergedMap.set(a.id, {
          id: a.id,
          _sbAnnouncementId: a.id,
          title: a.title,
          message: a.body || '',
          target_type: isStudentTarget ? 'student' : 'class',
          target_student_id: isStudentTarget ? a.target_student_id : 'all',
          target_student_name: resolvedTargetName,
          created_at: a.created_at || new Date().toISOString(),
        });
      });
    } catch (err) {
      if (!isAuthStatusOrError(err)) {
        console.warn('Could not load announcements:', err?.message || 'Announcements unavailable');
      }
    }

    // 2. Legacy `materials` `[TEACHER_ANNOUNCEMENT]` fallback (runs at most ONCE per mount)
    if (!legacyAnnouncementsLoadedRef.current) {
      legacyAnnouncementsLoadedRef.current = true;
      try {
        const { data: matAnns, error: legErr } = await supabase
          .from('materials')
          .select('id, title, content_text, created_by, created_at')
          .ilike('title', '[TEACHER_ANNOUNCEMENT]%')
          .eq('created_by', currentUserId)
          .order('created_at', { ascending: false });

        if (!legErr && Array.isArray(matAnns)) {
          cachedLegacyAnnouncementsRef.current = matAnns;
        }
      } catch {}
    }

    (cachedLegacyAnnouncementsRef.current || []).forEach((row) => {
      try {
        const parsed = JSON.parse(row.content_text || '{}');
        if (parsed && parsed.__teacher_announcement) {
          const key = `${(parsed.title || '').trim().toLowerCase()}::${(parsed.message || '').trim().toLowerCase()}`;
          const exists = Array.from(mergedMap.values()).some(
            (x) => `${(x.title || '').trim().toLowerCase()}::${(x.message || '').trim().toLowerCase()}` === key
          );
          if (!exists) {
            mergedMap.set(row.id, {
              id: row.id,
              _sbMaterialId: row.id,
              title: parsed.title || row.title.replace(/^\[TEACHER_ANNOUNCEMENT\]\s*/, ''),
              message: parsed.message || '',
              target_type: parsed.target_student_id && parsed.target_student_id !== 'all' ? 'student' : 'class',
              target_student_id: parsed.target_student_id || 'all',
              target_student_name: parsed.target_student_name || 'All Class Learners',
              created_at: parsed.created_at || row.created_at || new Date().toISOString(),
            });
          }
        }
      } catch {}
    });

    const finalList = Array.from(mergedMap.values()).sort(
      (a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
    );
    setAnnouncements(finalList);
  }, [currentUserId]);

  async function postAnnouncement() {
    if (!annTitle.trim() || !annMessage.trim()) {
      setAnnStatusMsg({ text: 'Please enter a title and message', type: 'error' });
      return;
    }

    const chosenLearner =
      annTargetStudentId !== 'all'
        ? myLearners.find((l) => String(l.id) === String(annTargetStudentId))
        : null;

    if (annTargetStudentId !== 'all' && !chosenLearner) {
      setAnnStatusMsg({ text: 'Please select an enrolled learner from your class.', type: 'error' });
      return;
    }

    let targetClassId = chosenLearner?.class_id || myClassId;
    if (!targetClassId && currentUserId) {
      const { data: clsRows } = await supabase
        .from('classes')
        .select('id, name')
        .eq('teacher_id', currentUserId)
        .eq('is_active', true)
        .limit(1);
      if (clsRows?.[0]?.id) {
        targetClassId = clsRows[0].id;
        setMyClassId(clsRows[0].id);
        setMyClassName(clsRows[0].name || '');
      }
    }

    if (!targetClassId) {
      setAnnStatusMsg({
        text: 'No active class is assigned to your teacher account yet. Contact MSWDO before posting announcements.',
        type: 'error',
      });
      return;
    }

    const isSpecificStudent = Boolean(chosenLearner);
    const targetStudentNameToSave = chosenLearner
      ? chosenLearner.studentDisplayName || cleanStudentName(chosenLearner.full_name) || chosenLearner.full_name
      : `All Class Learners (${myClassName || myCdcName || 'Class'})`;

    const { error } = await supabase.from('announcements').insert({
      title: annTitle.trim(),
      body: annMessage.trim(),
      author_id: currentUserId,
      cdc_id: chosenLearner?.cdc_id || myCdcId || null,
      class_id: targetClassId,
      target_type: isSpecificStudent ? 'student' : 'class',
      target_student_id: isSpecificStudent ? chosenLearner.id : null,
    });

    if (error) {
      setAnnStatusMsg({
        text: error.message || 'Could not post announcement. Please check your class assignment and try again.',
        type: 'error',
      });
      return;
    }

    setAnnStatusMsg({
      text: isSpecificStudent
        ? `Announcement posted and sent directly to ${targetStudentNameToSave}'s confirmed parent/guardian.`
        : `Announcement posted to ${targetStudentNameToSave}!`,
      type: 'ok',
    });
    setAnnTitle('');
    setAnnMessage('');
    setAnnTargetStudentId('all');
    loadAnnouncements();
  }

  async function deleteAnnouncement(annOrId) {
    const ok = await feedback.confirm({
      title: 'Delete Announcement?',
      message: 'This announcement will be removed for the recipients.',
      confirmLabel: 'Delete',
    });
    if (!ok) return;
    const targetId = typeof annOrId === 'object' ? annOrId.id : annOrId;
    const sbMatId = typeof annOrId === 'object' ? annOrId._sbMaterialId : null;
    const sbAnnId = typeof annOrId === 'object' ? annOrId._sbAnnouncementId : targetId;

    try {
      if (sbAnnId) {
        await supabase.from('announcements').delete().eq('id', sbAnnId);
      }
    } catch { }
    try {
      if (sbMatId) {
        await supabase.from('materials').delete().eq('id', sbMatId);
      }
    } catch { }

    loadAnnouncements();
  }

  // --- Submissions (legacy unlinked rows only; curriculum submissions come from fetchTeacherAssignmentSubmissions) ---
  const loadSubmissions = useCallback(async (scopedLearners = null) => {
    if (!currentUserId || currentUserId === 'demo-teacher') return;
    if (legacySubmissionsLoadedRef.current && !Array.isArray(scopedLearners)) return;
    legacySubmissionsLoadedRef.current = true;

    const targetLearners = Array.isArray(scopedLearners)
      ? scopedLearners
      : (myLearnersRef.current || []);

    const learnerNameById = new Map();
    targetLearners.forEach((l) => {
      const cleanName = cleanStudentName(l.full_name || '');
      if (!cleanName) return;
      if (l.id) learnerNameById.set(String(l.id).trim(), cleanName);
      if (l.student_id) learnerNameById.set(String(l.student_id).trim(), cleanName);
      if (l.user_id) learnerNameById.set(String(l.user_id).trim(), cleanName);
      if (l.profile_id) learnerNameById.set(String(l.profile_id).trim(), cleanName);
    });

    let rawList = [];
    try {
      const data = await dedupeInFlight(
        `teacher-legacy-submissions:${currentUserId}`,
        async () => {
          const { data: rows, error } = await supabase
            .from('submissions')
            .select('id, assignment_id, student_id, notes, status, submitted_at')
            .is('assignment_id', null)
            .order('submitted_at', { ascending: false });
          if (error) throw error;
          return rows || [];
        },
        { ttlMs: 30000 }
      );
      if (data) {
        rawList = data.map((s) => {
          let parsedMeta = null;
          if (s.notes && String(s.notes).trim().startsWith('{')) {
            try {
              const p = JSON.parse(s.notes);
              if (p && p.__submission_meta) parsedMeta = p;
            } catch { }
          }
          const studentOnlyName = cleanStudentName(
            learnerNameById.get(String(s.student_id || '').trim()) ||
              parsedMeta?.student_name ||
              'Learner'
          );
          const isChecked =
            s.status === 'checked' ||
            s.status === 'reviewed' ||
            s.status === 'approved' ||
            parsedMeta?.teacher_checked === true;

          return {
            ...s,
            raw_answer_text: s.notes || '',
            parsed_meta: parsedMeta,
            answer_text: parsedMeta ? parsedMeta.answer_text || '' : (s.notes || ''),
            status: isChecked ? 'checked' : 'submitted',
            profiles: {
              full_name: studentOnlyName || 'Learner',
              barangay: parsedMeta?.barangay || '',
              cdc_name: parsedMeta?.cdc_name || myCdcNameRef.current || '',
            },
            materials: {
              title:
                parsedMeta?.material_title ||
                parsedMeta?.category ||
                'Activity Submission',
              created_by: null,
            },
            mediaUrl: parsedMeta?.file_url || null,
            fileName: parsedMeta?.file_name || null,
            fileType: parsedMeta?.file_type || null,
            fileSize: parsedMeta?.file_size || null,
            is_deleted: Boolean(parsedMeta?.is_deleted),
            deleted_at: parsedMeta?.deleted_at || null,
          };
        });
      }
    } catch (err) {
      if (!isAuthStatusOrError(err)) {
        console.warn('Could not load legacy submissions:', err?.message || 'Network or query error');
      }
    }

    // Build sets of known student IDs and lowercase cleaned student names for this teacher
    const knownStudentIds = new Set();
    const knownStudentNames = new Set();
    targetLearners.forEach((l) => {
      if (l.id) knownStudentIds.add(String(l.id).trim());
      if (l.student_id) knownStudentIds.add(String(l.student_id).trim());
      if (l.user_id) knownStudentIds.add(String(l.user_id).trim());
      if (l.profile_id) knownStudentIds.add(String(l.profile_id).trim());
      const cleanName = cleanStudentName(l.full_name || '');
      if (cleanName) knownStudentNames.add(cleanName.toLowerCase());
    });

    const cleanCdc = (c) =>
      String(c || '')
        .toLowerCase()
        .replace(/\b(child\s*development\s*center|day\s*care\s*center|daycare\s*center|cdc|manolo\s*fortich)\b/gi, '')
        .trim();
    const myCdcClean = cleanCdc(myCdcNameRef.current);
    const myNameNorm = normalizeTeacherName(myFullNameRef.current || profile?.full_name || '');

    // Filter rawList strictly to this teacher's jurisdiction
    const teacherFilteredList = rawList.filter((item) => {
      const itemStudentId = item.student_id ? String(item.student_id).trim() : '';
      const itemStudentName = cleanStudentName(
        item.profiles?.full_name || item.parsed_meta?.student_name || ''
      ).toLowerCase();

      // 1. Direct learner match by ID or student name in this teacher's roster
      if (itemStudentId && knownStudentIds.has(itemStudentId)) return true;
      if (itemStudentName && knownStudentNames.has(itemStudentName)) return true;

      // 2. Direct teacher ID or teacher name match in submission metadata
      const subTeacherId = item.parsed_meta?.teacher_id || item.materials?.created_by;
      if (subTeacherId && currentUserId && String(subTeacherId).trim() === String(currentUserId).trim()) {
        return true;
      }
      const subTeacherName = normalizeTeacherName(
        item.parsed_meta?.teacher_name || item.parsed_meta?.adviser_name || ''
      );
      if (myNameNorm.length >= 3 && subTeacherName.length >= 3 && (subTeacherName === myNameNorm || subTeacherName.includes(myNameNorm))) {
        return true;
      }

      // 3. Direct CDC match if submission or student profile indicates this teacher's CDC
      const subCdc = cleanCdc(item.parsed_meta?.cdc_name || item.profiles?.cdc_name);
      if (myCdcClean.length >= 3 && subCdc.length >= 3 && subCdc === myCdcClean) {
        return true;
      }

      // Otherwise, this submission belongs to a student under a different teacher/CDC
      return false;
    });

    // Strictly 1 record per student only (merging any duplicate submission rows for the same student)
    const byStudent = new Map();
    teacherFilteredList.forEach((item) => {
      const cleanedName = cleanStudentName(item.profiles?.full_name || '');
      const studentKey = cleanedName.toLowerCase();
      if (!studentKey || isPlaceholderStudentName(cleanedName)) return;

      if (!byStudent.has(studentKey)) {
        byStudent.set(studentKey, {
          ...item,
          allIds: [item.id],
          rawRows: [item],
        });
      } else {
        const existing = byStudent.get(studentKey);
        if (!existing.allIds.includes(item.id)) {
          existing.allIds.push(item.id);
          existing.rawRows.push(item);
        }
        // Prefer keeping mediaUrl/fileName if the latest row didn't have one
        if (!existing.mediaUrl && item.mediaUrl) {
          existing.mediaUrl = item.mediaUrl;
          existing.fileName = item.fileName;
          existing.fileType = item.fileType;
          existing.fileSize = item.fileSize;
        }
        if (item.status === 'checked') {
          existing.status = 'checked';
        }
        if (item.is_deleted) {
          existing.is_deleted = true;
          existing.deleted_at = item.deleted_at || existing.deleted_at || null;
        }
      }
    });

    setSubmissions(Array.from(byStudent.values()));
  }, [currentUserId, profile]);

  async function markChecked(submissionOrId) {
    const targetSub =
      typeof submissionOrId === 'object' && submissionOrId !== null
        ? submissionOrId
        : submissions.find((s) => s.id === submissionOrId);

    const idsToMark = targetSub?.allIds || [targetSub?.id || submissionOrId];
    const rawRows = targetSub?.rawRows || (targetSub ? [targetSub] : []);
    const checkedAt = new Date().toISOString();

    for (const row of rawRows) {
      if (!row?.id || String(row.id).startsWith('stu-')) continue;
      let updatedAnswerText = row.raw_answer_text;
      if (row.parsed_meta) {
        updatedAnswerText = JSON.stringify({
          ...row.parsed_meta,
          teacher_checked: true,
          checked_at: checkedAt,
        });
      }
      try {
        const { error } = await supabase
          .from('submissions')
          .update({
            status: 'checked',
            ...(updatedAnswerText ? { answer_text: updatedAnswerText } : {}),
          })
          .eq('id', row.id);

        if (error) {
          await supabase
            .from('submissions')
            .update({
              status: 'reviewed',
              ...(updatedAnswerText ? { answer_text: updatedAnswerText } : {}),
            })
            .eq('id', row.id);
        }
      } catch {
        // ignore
      }
    }

    try {
      const targetStudentName = cleanStudentName(targetSub?.profiles?.full_name || '').toLowerCase();
      const localStudentUploads = JSON.parse(localStorage.getItem('earlylearn_student_uploads') || '[]');
      const updated = localStudentUploads.map((u) => {
        const uStudent = cleanStudentName(u.studentName || '').toLowerCase();
        if (idsToMark.includes(u.id) || (targetStudentName && uStudent === targetStudentName)) {
          return { ...u, status: 'Checked by Teacher', teacherChecked: true, checkedAt };
        }
        return u;
      });
      localStorage.setItem('earlylearn_student_uploads', JSON.stringify(updated));
      if (targetSub?.student_id) {
        localStorage.setItem(`earlylearn_student_uploads_${targetSub.student_id}`, JSON.stringify(updated));
      }
      window.dispatchEvent(new CustomEvent('earlylearn_modules_updated'));
    } catch {
      // ignore
    }

    if (previewModalItem && idsToMark.includes(previewModalItem.submissionId)) {
      setPreviewModalItem((prev) => (prev ? { ...prev, status: 'checked' } : null));
    }

    loadSubmissions();
    loadProgress();
  }

  // Soft-Delete student submission (moves to Deleted / Retrieve tab)
  async function handleDeleteSubmission(targetSub) {
    if (!targetSub) return;
    const idsToDelete = targetSub.allIds || [targetSub.id];
    const rawRows = targetSub.rawRows || [targetSub];
    const deletedAt = new Date().toLocaleDateString('en-US', {
      month: 'short',
      day: '2-digit',
      year: 'numeric',
    });

    for (const row of rawRows) {
      if (!row?.id || String(row.id).startsWith('stu-')) continue;
      const baseMeta = row.parsed_meta || {
        __submission_meta: true,
        student_name: cleanStudentName(targetSub.profiles?.full_name || 'Learner'),
        material_title: targetSub.materials?.title || 'Activity Submission',
        answer_text: row.answer_text || '',
        file_url: row.mediaUrl || null,
        file_name: row.fileName || null,
        file_type: row.fileType || null,
        file_size: row.fileSize || null,
        teacher_checked: targetSub.status === 'checked',
      };
      const updatedAnswerText = JSON.stringify({
        ...baseMeta,
        is_deleted: true,
        deleted_at: deletedAt,
      });
      try {
        await supabase
          .from('submissions')
          .update({ answer_text: updatedAnswerText })
          .eq('id', row.id);
      } catch { }
    }

    try {
      const targetStudentName = cleanStudentName(targetSub.profiles?.full_name || '').toLowerCase();
      const localStudentUploads = JSON.parse(localStorage.getItem('earlylearn_student_uploads') || '[]');
      const updated = localStudentUploads.map((u) => {
        const uStudent = cleanStudentName(u.studentName || '').toLowerCase();
        if (idsToDelete.includes(u.id) || (targetStudentName && uStudent === targetStudentName)) {
          return { ...u, is_deleted: true, deleted_at: deletedAt };
        }
        return u;
      });
      localStorage.setItem('earlylearn_student_uploads', JSON.stringify(updated));
      if (targetSub.student_id) {
        localStorage.setItem(`earlylearn_student_uploads_${targetSub.student_id}`, JSON.stringify(updated));
      }
    } catch { }

    loadSubmissions();
    showTeacherToast(
      `Deleted submission for ${cleanStudentName(targetSub.profiles?.full_name || 'Student')}. Moved to Deleted / Retrieve tab.`,
      () => handleRetrieveSubmission(targetSub)
    );
  }

  // Retrieve soft-deleted student submission
  async function handleRetrieveSubmission(targetSub) {
    if (!targetSub) return;
    const idsToRestore = targetSub.allIds || [targetSub.id];
    const rawRows = targetSub.rawRows || [targetSub];

    for (const row of rawRows) {
      if (!row?.id || String(row.id).startsWith('stu-')) continue;
      if (row.parsed_meta) {
        const updatedAnswerText = JSON.stringify({
          ...row.parsed_meta,
          is_deleted: false,
          deleted_at: null,
        });
        try {
          await supabase
            .from('submissions')
            .update({ answer_text: updatedAnswerText })
            .eq('id', row.id);
        } catch { }
      }
    }

    try {
      const targetStudentName = cleanStudentName(targetSub.profiles?.full_name || '').toLowerCase();
      const localStudentUploads = JSON.parse(localStorage.getItem('earlylearn_student_uploads') || '[]');
      const updated = localStudentUploads.map((u) => {
        const uStudent = cleanStudentName(u.studentName || '').toLowerCase();
        if (idsToRestore.includes(u.id) || (targetStudentName && uStudent === targetStudentName)) {
          return { ...u, is_deleted: false, deleted_at: null };
        }
        return u;
      });
      localStorage.setItem('earlylearn_student_uploads', JSON.stringify(updated));
      if (targetSub.student_id) {
        localStorage.setItem(`earlylearn_student_uploads_${targetSub.student_id}`, JSON.stringify(updated));
      }
    } catch { }

    loadSubmissions();
    showTeacherToast(
      `Retrieved submission for ${cleanStudentName(targetSub.profiles?.full_name || 'Student')}!`
    );
  }

  // Permanently delete student submission
  async function handlePermanentDeleteSubmission(targetSub) {
    if (!targetSub) return;
    const stName = cleanStudentName(targetSub.profiles?.full_name || 'Student');
    if (!confirm(`Permanently delete submission for ${stName}? This cannot be undone.`)) return;

    const idsToRemove = targetSub.allIds || [targetSub.id];
    for (const id of idsToRemove) {
      if (!id || String(id).startsWith('stu-')) continue;
      try {
        await supabase.from('submissions').delete().eq('id', id);
      } catch { }
    }

    try {
      const targetStudentName = stName.toLowerCase();
      const localStudentUploads = JSON.parse(localStorage.getItem('earlylearn_student_uploads') || '[]');
      const updated = localStudentUploads.filter((u) => {
        const uStudent = cleanStudentName(u.studentName || '').toLowerCase();
        return !idsToRemove.includes(u.id) && (!targetStudentName || uStudent !== targetStudentName);
      });
      localStorage.setItem('earlylearn_student_uploads', JSON.stringify(updated));
      if (targetSub.student_id) {
        localStorage.setItem(`earlylearn_student_uploads_${targetSub.student_id}`, JSON.stringify(updated));
      }
    } catch { }

    loadSubmissions();
    loadProgress();
    showTeacherToast(`Permanently deleted submission for ${stName}.`);
  }

  // --- Progress (1 record per student only, student name only without parent name) ---
  const loadProgress = useCallback(async (scopedLearners = null) => {
    // Strictly scope progress to learners belonging to this teacher's CDC
    const targetLearners = Array.isArray(scopedLearners)
      ? scopedLearners
      : (myLearnersRef.current || []);

    if (!targetLearners || targetLearners.length === 0) {
      setTotalStudents(0);
      setProgressRows([]);
      return;
    }

    const { data: subs, error: progErr } = await supabase
      .from('submissions')
      .select('id, student_id, assignment_id, status, is_current')
      .eq('is_current', true);

    if (progErr) {
      console.warn('Could not load student progress submissions:', progErr.message);
    }

    // Group students by cleaned student name so there is strictly 1 record per student
    const studentMap = new Map();
    targetLearners.forEach((st) => {
      const cleaned = cleanStudentName(st.full_name || '');
      if (!cleaned || isPlaceholderStudentName(cleaned)) return;
      const key = cleaned.toLowerCase();
      const stIds = new Set();
      if (st.id) stIds.add(st.id);
      if (st.student_id) stIds.add(st.student_id);
      if (st.user_id) stIds.add(st.user_id);
      if (st.profile_id) stIds.add(st.profile_id);

      if (!studentMap.has(key)) {
        studentMap.set(key, {
          id: st.id || key,
          name: cleaned,
          studentIds: stIds,
        });
      } else {
        stIds.forEach((id) => studentMap.get(key).studentIds.add(id));
      }
    });

    const uniqueStudents = Array.from(studentMap.values());
    setTotalStudents(uniqueStudents.length);

    const rows = uniqueStudents.map((st) => {
      const mine = (subs || []).filter((s) => s.student_id && st.studentIds.has(s.student_id));

      // Deduplicate by assignment_id (or row id) so 1 assignment = 1 count
      const byActivity = new Map();
      mine.forEach((s) => {
        const actKey = String(s.assignment_id || s.id);
        const isChecked =
          s.status === 'checked' || s.status === 'reviewed' || s.status === 'approved';
        if (!byActivity.has(actKey)) {
          byActivity.set(actKey, { isChecked });
        } else if (isChecked) {
          byActivity.get(actKey).isChecked = true;
        }
      });

      const uniqueActs = Array.from(byActivity.values());
      const checkedCount = uniqueActs.filter((a) => a.isChecked).length;
      return {
        id: st.id,
        name: st.name,
        submitted: uniqueActs.length,
        checked: checkedCount,
      };
    });
    setProgressRows(rows);
  }, []);

  // --- My Profile (Only Essential Volunteer Teacher Information) ---
  const loadMyProfile = useCallback(async () => {
    let rawLoadedName = '';
    let loadedBarangay = '';
    let loadedContact = '';
    let loadedEmail = '';
    let loadedCdcId = '';
    let loadedCdcName = '';
    let loadedBio = '';
    let loadedBaselineId = '';

    // 1. Query Supabase profiles & teachers table first as base
    try {
      const { data: profData } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', currentUserId)
        .single();
      if (profData) {
        if (profData.full_name) rawLoadedName = profData.full_name;
        if (profData.barangay) loadedBarangay = profData.barangay;
        if (profData.contact_number) loadedContact = profData.contact_number;
        if (profData.cdc_name) loadedCdcName = profData.cdc_name;
      }

      const { data: teachData } = await supabase
        .from('teachers')
        .select('full_name, barangay, contact_number, email, cdc_id, child_development_centers(name)')
        .eq('id', currentUserId)
        .single();
      if (teachData) {
        if (teachData.full_name) rawLoadedName = teachData.full_name;
        if (teachData.barangay) loadedBarangay = teachData.barangay;
        if (teachData.contact_number) loadedContact = teachData.contact_number;
        if (teachData.email) loadedEmail = teachData.email;
        if (teachData.cdc_id) loadedCdcId = teachData.cdc_id;
        if (teachData.cdcs?.name) loadedCdcName = teachData.cdcs.name;
      }
    } catch {
      // ignore
    }

    // 2. Overlay fresh Supabase Auth metadata (cross-device sync)
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (user?.user_metadata) {
        const meta = user.user_metadata;
        if (meta.full_name) rawLoadedName = meta.full_name;
        if (meta.barangay) loadedBarangay = meta.barangay;
        if (meta.contact_number) loadedContact = meta.contact_number;
        if (meta.email || user.email) loadedEmail = meta.email || user.email;
        if (meta.cdc_name) loadedCdcName = meta.cdc_name;
        if (meta.cdc_id) loadedCdcId = meta.cdc_id;
        if (meta.bio) loadedBio = meta.bio;
        if (meta.baseline_id) loadedBaselineId = meta.baseline_id;
      }
    } catch {
      // ignore
    }

    // 3. Check local override if saved for this user ID
    try {
      const overrides = JSON.parse(localStorage.getItem('earlylearn_teacher_profiles_override') || '{}');
      const localOv = overrides[currentUserId] || (loadedBaselineId && overrides[loadedBaselineId]);
      if (localOv) {
        if (localOv.full_name) rawLoadedName = localOv.full_name;
        if (localOv.barangay) loadedBarangay = localOv.barangay;
        if (localOv.contact_number) loadedContact = localOv.contact_number;
        if (localOv.cdc_name) loadedCdcName = localOv.cdc_name;
        if (localOv.cdc_id) loadedCdcId = localOv.cdc_id;
        if (localOv.bio) loadedBio = localOv.bio;
        if (localOv.baseline_id) loadedBaselineId = localOv.baseline_id;
      }
    } catch {
      // ignore
    }

    // 4. Fallback to passed profile props if still empty
    if (!rawLoadedName && profile?.full_name) rawLoadedName = profile.full_name;
    if (!loadedBarangay && profile?.barangay) loadedBarangay = profile.barangay;
    if (!loadedContact && profile?.contact_number) loadedContact = profile.contact_number;
    if (!loadedEmail && profile?.email) loadedEmail = profile.email;
    if (!loadedCdcName && profile?.cdc_name) loadedCdcName = profile.cdc_name;

    // Extract any parenthetical CDC name e.g. "(DALIRIG CHILD DEVELOPMENT CENTER)" before cleaning
    const parenMatch = String(rawLoadedName || '').match(/\(([^)]+)\)/);
    if (parenMatch && parenMatch[1] && !loadedCdcName) {
      const parenText = parenMatch[1].trim();
      if (/center|cdc|play/i.test(parenText)) {
        const matchedCdc = dbCdcs.find(
          (c) => c.name.toLowerCase() === parenText.toLowerCase()
        );
        loadedCdcName = matchedCdc ? matchedCdc.name : parenText;
        if (matchedCdc && !loadedBarangay) loadedBarangay = matchedCdc.barangay;
      }
    }

    try {
      const { data: cdcRows } = await supabase
        .from('child_development_centers')
        .select('id, name, barangay, barangays(name)')
        .is('deleted_at', null)
        .order('name');
      if (Array.isArray(cdcRows)) {
        setDbCdcs(cdcRows.map((c) => ({ ...c, barangay: c.barangay || c.barangays?.name || '' })));
      }
    } catch {}

    const finalCleanName = cleanTeacherDisplayName(rawLoadedName);

    const { contactNumber: cleanLoadedContact, registrationCode: loadedRegCode } =
      parseTeacherContactAndCode(loadedContact);
    if (loadedRegCode && loadedRegCode !== teacherRegCodeRef.current) {
      teacherRegCodeRef.current = loadedRegCode;
      setTeacherRegCode(loadedRegCode);
    }

    if (finalCleanName) setMyFullName((prev) => (prev === finalCleanName ? prev : finalCleanName));
    if (loadedBarangay) setMyBarangay((prev) => (prev === loadedBarangay ? prev : loadedBarangay));
    if (cleanLoadedContact) setMyContact((prev) => (prev === cleanLoadedContact ? prev : cleanLoadedContact));
    if (loadedEmail) setMyEmail((prev) => (prev === loadedEmail ? prev : loadedEmail));
    if (loadedCdcId) setMyCdcId((prev) => (prev === loadedCdcId ? prev : loadedCdcId));
    if (loadedCdcName) setMyCdcName((prev) => (prev === loadedCdcName ? prev : loadedCdcName));
    if (loadedBio) setMyBio((prev) => (prev === loadedBio ? prev : loadedBio));
  }, [currentUserId, profile]);

  // Handle Save & Sync Teacher Profile (updates Supabase Auth + Supabase DB + broadcasts to MSWD Admin)
  async function handleSaveTeacherProfile(e) {
    if (e) e.preventDefault();
    const cleanedName = cleanTeacherDisplayName(myFullName.trim());
    if (!cleanedName) {
      setProfileMsg({ text: 'Please enter your full name.', type: 'error' });
      return;
    }
    if (!myBarangay) {
      setProfileMsg({ text: 'Please select your assigned barangay.', type: 'error' });
      return;
    }

    const finalCdc = customCdcMode && customCdcInput.trim() ? customCdcInput.trim() : myCdcName;
    if (!finalCdc) {
      setProfileMsg({ text: 'Please select or enter your Child Development Center (CDC).', type: 'error' });
      return;
    }

    setProfileSaving(true);
    setProfileMsg({ text: '', type: '' });

    const cleanContact = parseTeacherContactAndCode(myContact).contactNumber;
    const packedContact = cleanContact;

    let supabaseSaved = false;

    try {
      const { error: authErr } = await supabase.auth.updateUser({
        data: {
          full_name: cleanedName,
          barangay: myBarangay,
          cdc_name: finalCdc,
          contact_number: cleanContact || null,
          bio: myBio.trim() || null,
        },
      });
      if (!authErr) supabaseSaved = true;
    } catch (err) {
      console.warn('Note on Supabase auth.updateUser:', err);
    }

    // Save & sync across `profiles`, `teachers`, `child_development_centers`, `[TEACHER_PROFILE_SYNC]` in `materials`, and `localStorage`
    const syncedTeacher = await saveTeacherProfileSyncToSupabase(supabase, {
      id: currentUserId,
      baseline_id: null,
      baseline_name: cleanTeacherDisplayName(profile?.full_name || '') || cleanedName,
      baseline_email: '',
      previous_name: cleanTeacherDisplayName(profile?.full_name || '') || cleanedName,
      full_name: cleanedName,
      email: myEmail.trim() || profile?.email || '',
      barangay: myBarangay,
      cdc_id: myCdcId || null,
      cdc_name: finalCdc,
      contact_number: cleanContact || null,
      packed_contact: packedContact,
      registration_code: teacherRegCode,
      bio: myBio.trim() || null,
    });

    if (syncedTeacher) supabaseSaved = true;

    // Also update teacher name, barangay, and CDC on this teacher's uploaded activities so MSWD Activity Monitoring stays in sync
    try {
      const updatedMods = (localTeacherModules || []).map((m) => {
        if (m.teacher_id === currentUserId || normalizeTeacherName(m.teacher_name) === normalizeTeacherName(profile?.full_name || cleanedName)) {
          return {
            ...m,
            teacher_name: cleanedName,
            barangay: myBarangay,
            cdc_name: finalCdc,
          };
        }
        return m;
      });
      setLocalTeacherModules(updatedMods);
      localStorage.setItem('earlylearn_teacher_modules', JSON.stringify(updatedMods));
      window.dispatchEvent(new CustomEvent('earlylearn_modules_updated', { detail: updatedMods }));
    } catch {
      // ignore
    }

    if (profile) {
      profile.full_name = cleanedName;
      profile.barangay = myBarangay;
      profile.cdc_name = finalCdc;
      profile.contact_number = cleanContact;
    }
    setMyFullName(cleanedName);
    setMyCdcName(finalCdc);
    if (syncedTeacher?.cdc_id) {
      setMyCdcId(syncedTeacher.cdc_id);
    }

    loadMyLearners();

    setProfileSaving(false);
    setProfileMsg({
      text: supabaseSaved
        ? `Profile saved and synced to MSWD! Updated: Teacher ${cleanedName} (${finalCdc}, Brgy. ${myBarangay}).`
        : `Profile saved! Updated: Teacher ${cleanedName} (${finalCdc}, Brgy. ${myBarangay}).`,
      type: 'ok',
    });
  }

  // --- My Learners: find this teacher's CDC and Barangay, then list learners in that jurisdiction ---
  const loadMyLearners = useCallback(async () => {
    setLearnersLoading(true);

    let dbTeacher = null;
    try {
      const { data } = await supabase
        .from('teachers')
        .select('id, full_name, barangay, contact_number, cdc_id, child_development_centers(id, name, barangay)')
        .eq('id', currentUserId)
        .single();
      dbTeacher = data;
    } catch {
      // ignore
    }

    let override = null;
    try {
      const overrides = JSON.parse(localStorage.getItem('earlylearn_teacher_profiles_override') || '{}');
      override =
        overrides[currentUserId] ||
        (profile?.email && overrides[profile.email.toLowerCase()]);
    } catch {
      // ignore
    }

    const teacherName = profile?.full_name || '';

    const effectiveBarangay =
      myBarangayRef.current ||
      override?.barangay ||
      dbTeacher?.barangay ||
      profile?.barangay ||
      '';

    const effectiveCdcId = override?.cdc_id || dbTeacher?.cdc_id || null;

    let effectiveCdcName =
      override?.cdc_name ||
      myCdcNameRef.current ||
      profile?.cdc_name ||
      dbTeacher?.child_development_centers?.name ||
      '';

    if (!effectiveCdcName && effectiveBarangay) {
      effectiveCdcName = getCdcForBarangay(effectiveBarangay)?.name || `${effectiveBarangay} Child Development Center`;
    }

    const nextCdc = effectiveCdcName || (effectiveBarangay ? `${effectiveBarangay} Child Development Center` : null);
    if (nextCdc && nextCdc !== myCdcNameRef.current) {
      myCdcNameRef.current = nextCdc;
      setMyCdcName(nextCdc);
    }
    if (effectiveBarangay && !myBarangayRef.current) {
      myBarangayRef.current = effectiveBarangay;
      setMyBarangay(effectiveBarangay);
    }

    try {
      const resolvedCode = await dedupeInFlight(
        `teacher-reg-code:${currentUserId}`,
        () =>
          getTeacherRegistrationCode({
            teacherId: currentUserId,
            teacherName,
            barangay: effectiveBarangay,
          }),
        { ttlMs: 15000 }
      );
      if (resolvedCode && resolvedCode !== teacherRegCodeRef.current) {
        teacherRegCodeRef.current = resolvedCode;
        setTeacherRegCode(resolvedCode);
      }
    } catch {
      // ignore
    }

    try {
      const { activeLearners, pendingRequests } = await dedupeInFlight(
        `teacher-roster:${currentUserId}`,
        () =>
          getTeacherClassRoster({
            teacherId: currentUserId,
            teacherName,
            barangay: effectiveBarangay,
            cdcName: effectiveCdcName,
            cdcId: effectiveCdcId,
          }),
        { ttlMs: 3000 }
      );

      const cleanList = activeLearners || [];
      setMyLearners(cleanList);
      setPendingLinkRequests(pendingRequests || []);
      setTotalStudents(cleanList.length);
      loadProgress(cleanList);
      loadSubmissions(cleanList);
    } catch (err) {
      if (!isAuthStatusOrError(err)) {
        console.warn('Failed loading learners for teacher:', err?.message || err);
      }
      if ((myLearnersRef.current || []).length === 0) {
        setMyLearners([]);
        setPendingLinkRequests([]);
        setTotalStudents(0);
      }
    } finally {
      setLearnersLoading(false);
    }
  }, [currentUserId, profile, loadProgress, loadSubmissions]);

  // Regenerate Teacher's Parent Registration Code & save to Supabase (behind confirm + cooldown + audit)
  async function handleRegenerateTeacherCode() {
    const now = Date.now();
    if (now - lastCodeRegenAt < 60000) {
      setLearnerActionMsg({
        text: 'Please wait at least 1 minute before generating another registration code.',
        type: 'error',
      });
      return;
    }
    const ok = await feedback.confirm({
      title: 'Generate New Registration Code?',
      message: 'Your old code will stop working for new parent link requests only. Your existing class roster and already linked parents are not affected.',
      confirmLabel: 'Generate New Code',
    });
    if (!ok) {
      return;
    }
    setCodeSaving(true);
    setLearnerActionMsg({ text: '', type: '' });
    try {
      const freshCode = generateNewTeacherCode(myBarangay || profile?.barangay || 'MF');
      try {
        await setTeacherRegistrationCodeState({ enabled: true, newCode: freshCode });
      } catch {
        await saveTeacherRegistrationCode({
          teacherId: currentUserId,
          contactNumber: myContact,
          registrationCode: freshCode,
        });
      }
      setLastCodeRegenAt(Date.now());
      setTeacherRegCode(freshCode);
      setRegCodeEnabled(true);
      setTeacherCodeStatus({ checked: true, active: true, reason: '', dbCode: freshCode });
      setLearnerActionMsg({
        text: `New Parent Registration Code (${freshCode}) saved. Old codes can no longer be used; existing linked parents remain unaffected.`,
        type: 'ok',
      });
    } catch (err) {
      setLearnerActionMsg({
        text: `Could not update registration code: ${err.message}`,
        type: 'error',
      });
    } finally {
      setCodeSaving(false);
    }
  }

  async function handleToggleRegCodeEnabled() {
    const nextEnabled = !regCodeEnabled;
    const ok = await feedback.confirm({
      title: nextEnabled ? 'Enable Class Registration Code?' : 'Pause / Disable Class Registration Code?',
      message: nextEnabled
        ? 'Parents will be able to verify this code and submit new child link requests to your class.'
        : 'Parents entering this code will receive a notice that it is disabled. Already linked learners in your class are unaffected.',
      confirmLabel: nextEnabled ? 'Enable Code' : 'Disable Code',
    });
    if (!ok) return;

    setCodeSaving(true);
    setLearnerActionMsg({ text: '', type: '' });
    try {
      const res = await setTeacherRegistrationCodeState({ enabled: nextEnabled });
      const active = res?.registration_code_active !== false;
      setRegCodeEnabled(active);
      setTeacherCodeStatus((prev) => ({
        ...prev,
        checked: true,
        active,
        reason: active ? '' : 'Disabled by you. Parents cannot submit new link requests until you re-enable it.',
      }));
      setLearnerActionMsg({
        text: active
          ? `Registration code (${teacherRegCode}) is now active.`
          : 'Registration code disabled. Existing class learners remain unaffected.',
        type: 'ok',
      });
    } catch (err) {
      setLearnerActionMsg({
        text: `Could not update code state: ${err.message}`,
        type: 'error',
      });
    } finally {
      setCodeSaving(false);
    }
  }

  // Approve or Reject a Pending Child Link Request in Supabase
  async function handleApproveOrRejectParent(learner, nextStatus, reason = null) {
    if (!learner) return;
    setApprovingLearnerId(learner.id || learner.full_name);
    setLearnerActionMsg({ text: '', type: '' });
    try {
      await updateParentApprovalStatus(learner, nextStatus, reason);
      await loadMyLearners();
      setLearnerActionMsg({
        text:
          nextStatus === 'approved'
            ? `Confirmed child link for "${cleanStudentName(learner.full_name)}". They now appear in My Learners and on their parent's dashboard.`
            : `Declined child link request for "${cleanStudentName(learner.full_name)}". The parent can review this notice in their dashboard.`,
        type: nextStatus === 'approved' ? 'ok' : 'error',
      });
    } catch (err) {
      setLearnerActionMsg({
        text: `Failed updating child link status: ${err.message}`,
        type: 'error',
      });
    } finally {
      setApprovingLearnerId(null);
    }
  }

  // Teacher directly creates a Parent & Child Account (saved directly to Supabase as Approved)
  async function handleCreateParentAccount(e) {
    e.preventDefault();
    if (!newParentName.trim() || !newChildName.trim()) {
      feedback.warning({ title: 'Missing Details', message: 'Please enter both the Parent/Guardian name and the Child/Learner name.' });
      return;
    }
    if (!newChildBirthdate) {
      feedback.warning({ title: 'Missing Birthdate', message: 'Please select the child’s birthdate.' });
      return;
    }
    const ageCheck = computeChildAge(newChildBirthdate);
    if (!ageCheck.valid) {
      feedback.warning({ title: 'Invalid Birthdate', message: ageCheck.eligibilityMessage });
      return;
    }
    if (!ageCheck.inPreKRange) {
      feedback.warning({ title: 'Age Eligibility Notice', message: ageCheck.eligibilityMessage });
      return;
    }
    if (!newParentIdentifier.trim()) {
      feedback.warning({ title: 'Missing Contact', message: 'Please enter a mobile phone number or email address for the parent.' });
      return;
    }

    setCreatingParent(true);
    setLearnerActionMsg({ text: '', type: '' });
    try {
      const res = await feedback.withLoader(async () => {
        const effectiveBrgy = myBarangay || profile?.barangay || 'Dalirig';
        const effectiveCdc =
          myCdcName ||
          profile?.cdc_name ||
          `${effectiveBrgy} Child Development Center`;
        const effectiveTeacherName = myFullName || profile?.full_name || 'Day Care Teacher';

        const created = await createParentAccountByTeacher({
          parentName: newParentName.trim(),
          childName: newChildName.trim(),
          birthdate: ageCheck.birthdate,
          identifier: newParentIdentifier.trim(),
          teacherId: currentUserId,
          teacherName: effectiveTeacherName,
          barangay: effectiveBrgy,
          cdcName: effectiveCdc,
          cdcId: myCdcId || null,
          registrationCode: teacherRegCode,
        });

        await loadMyLearners();
        return created;
      });

      setCreateParentModalOpen(false);
      setNewParentName('');
      setNewChildName('');
      setNewChildBirthdate('');
      setNewParentIdentifier('');
      setCreatedParentCredentials(res.credentials);
      setLearnerActionMsg({
        text: `Parent & Learner account for "${res.credentials.childName}" created and approved in Supabase!`,
        type: 'ok',
      });
    } catch (err) {
      feedback.error({ title: 'Could Not Create Account', message: err.message });
    } finally {
      setCreatingParent(false);
    }
  }

  // Live synchronization: auto-reload learners when a student signs up or logs in
  useEffect(() => {
    function handleLearnerSync(e) {
      if (
        e.type === 'earlylearn_learners_updated' ||
        e.type === 'focus' ||
        (e.type === 'earlylearn_realtime_sync' &&
          ['students', 'enrollments', 'student_parents'].includes(e?.detail?.table)) ||
        (e.type === 'storage' && e.key === 'earlylearn_registered_learners')
      ) {
        loadMyLearners();
      }
    }

    window.addEventListener('storage', handleLearnerSync);
    window.addEventListener('earlylearn_learners_updated', handleLearnerSync);
    window.addEventListener('earlylearn_realtime_sync', handleLearnerSync);
    window.addEventListener('focus', handleLearnerSync);
    const intervalId = setInterval(() => {
      if (!document.hidden) loadMyLearners();
    }, 30000);
    return () => {
      clearInterval(intervalId);
      window.removeEventListener('storage', handleLearnerSync);
      window.removeEventListener('earlylearn_learners_updated', handleLearnerSync);
      window.removeEventListener('earlylearn_realtime_sync', handleLearnerSync);
      window.removeEventListener('focus', handleLearnerSync);
    };
  }, [loadMyLearners]);

  // Live synchronization: auto-reload admin-assigned curriculum topics, guides, and modules
  useEffect(() => {
    if (currentUserId && currentUserId !== 'demo-teacher') {
      (async () => {
        try {
          const [tRes, cRes] = await Promise.all([
            supabase
              .from('teachers')
              .select('status, is_active, cdc_id, registration_code, registration_code_active')
              .eq('id', currentUserId)
              .maybeSingle(),
            supabase
              .from('classes')
              .select('id, name')
              .eq('teacher_id', currentUserId)
              .eq('is_active', true)
              .order('created_at', { ascending: false }),
          ]);
          const clsList = Array.isArray(cRes.data) ? cRes.data : [];
          if (clsList[0]?.id) {
            setMyClassId(clsList[0].id);
            setMyClassName(clsList[0].name || '');
          }
          const tRow = tRes.data;
          if (!tRow) return;
          const dbCode = normalizeRegistrationCode(tRow.registration_code);
          const isCodeActive = tRow.registration_code_active !== false;
          setRegCodeEnabled(isCodeActive);
          if (dbCode && teacherRegCode && dbCode !== normalizeRegistrationCode(teacherRegCode)) {
            setTeacherRegCode(tRow.registration_code);
          } else if (dbCode && !teacherRegCode) {
            setTeacherRegCode(tRow.registration_code);
          }
          if (tRow.status !== 'approved' || tRow.is_active === false) {
            setTeacherCodeStatus({
              checked: true,
              active: false,
              reason: `Your teacher account status is "${tRow.status || 'inactive'}". Parents cannot use your code until MSWDO approves/reactivates your account.`,
              dbCode,
            });
          } else if (!isCodeActive) {
            setTeacherCodeStatus({
              checked: true,
              active: false,
              reason: 'You disabled this registration code. Click "Enable Code" to accept new parent link requests.',
              dbCode,
            });
          } else if (!tRow.cdc_id || clsList.length === 0) {
            setTeacherCodeStatus({
              checked: true,
              active: false,
              reason: 'No active class or CDC is assigned to your account yet. Contact MSWDO so parents can verify your code.',
              dbCode,
            });
          } else if (!dbCode) {
            setTeacherCodeStatus({
              checked: true,
              active: false,
              reason: 'No registration code is saved in the database yet. Click "New Code" to generate one.',
              dbCode: '',
            });
          } else {
            setTeacherCodeStatus({ checked: true, active: true, reason: '', dbCode });
          }
        } catch {
          // Non-blocking status check
        }
      })();
    }
    setAssignments(getCleanCurriculumAssignments());
    (async () => {
      try {
        const guides = await fetchCurriculaFromDb();
        setAssignedGuides(guides);
      } catch {
        setAssignedGuides([]);
      }
    })();

    function handleAssignmentsSync(e) {
      if (
        e.type === 'earlylearn_assignments_updated' ||
        (e.type === 'storage' && e.key === 'earlylearn_curriculum_assignments')
      ) {
        setAssignments(getCleanCurriculumAssignments());
      }
      if (
        e.type === 'earlylearn_modules_updated' ||
        (e.type === 'storage' && e.key === 'earlylearn_teacher_modules')
      ) {
        try {
          const savedMods = localStorage.getItem('earlylearn_teacher_modules');
          if (savedMods) setLocalTeacherModules(JSON.parse(savedMods));
        } catch (err) {
          console.warn('Failed syncing modules:', err);
        }
      }
    }

    window.addEventListener('storage', handleAssignmentsSync);
    window.addEventListener('earlylearn_assignments_updated', handleAssignmentsSync);
    window.addEventListener('earlylearn_modules_updated', handleAssignmentsSync);
    return () => {
      window.removeEventListener('storage', handleAssignmentsSync);
      window.removeEventListener('earlylearn_assignments_updated', handleAssignmentsSync);
      window.removeEventListener('earlylearn_modules_updated', handleAssignmentsSync);
    };
  }, []);

  // Enriched topics with deadline calculation and active filter matching
  const filteredAssignedTopics = useMemo(() => {
    return myAssignedTopics
      .map((asg) => {
        const isPastDeadline = Boolean(asg.deadline && new Date(asg.deadline + 'T23:59:59') < new Date());
        const matchingUpload = combinedUploadedMaterials.find(
          (m) =>
            !m.is_deleted &&
            (m.assignment_id === asg.id ||
              (asg.topicTitle && m.sub_theme && m.sub_theme.toLowerCase() === asg.topicTitle.toLowerCase()) ||
              (asg.topicTitle && m.title && m.title.toLowerCase().includes(asg.topicTitle.toLowerCase())))
        );
        const isCompleted = asg.status === 'Completed' || Boolean(matchingUpload);

        return {
          ...asg,
          isPastDeadline,
          isCompleted,
          matchingUpload,
        };
      })
      .filter((asg) => {
        if (topicStatusFilter === 'deleted') {
          if (!asg.is_deleted) return false;
        } else {
          if (asg.is_deleted) return false;
          if (topicStatusFilter === 'pending' && (asg.isCompleted || asg.isPastDeadline)) return false;
          if (topicStatusFilter === 'completed' && !asg.isCompleted) return false;
          if (topicStatusFilter === 'expired' && (!asg.isPastDeadline || asg.isCompleted)) return false;
        }

        if (topicLevelFilter !== 'all' && asg.level?.toLowerCase() !== topicLevelFilter.toLowerCase()) return false;

        if (topicQuarterFilter !== 'all') {
          const qInt = parseInt(topicQuarterFilter, 10);
          const hasQ = asg.quarters ? asg.quarters.includes(qInt) : asg.quarter === qInt;
          if (!hasQ) return false;
        }

        if (topicSearchQuery.trim()) {
          const q = topicSearchQuery.toLowerCase();
          const match =
            (asg.topicTitle || '').toLowerCase().includes(q) ||
            (asg.subTheme || '').toLowerCase().includes(q) ||
            (asg.theme || '').toLowerCase().includes(q) ||
            (asg.suggestedActivities || '').toLowerCase().includes(q) ||
            (asg.notes || '').toLowerCase().includes(q) ||
            (asg.cdcName || '').toLowerCase().includes(q) ||
            (asg.barangay || '').toLowerCase().includes(q);
          if (!match) return false;
        }

        return true;
      });
  }, [myAssignedTopics, combinedUploadedMaterials, topicStatusFilter, topicLevelFilter, topicQuarterFilter, topicSearchQuery]);

  // Aggregate counts for assigned topics
  const assignedCounts = useMemo(() => {
    let total = 0;
    let pending = 0;
    let completed = 0;
    let expired = 0;
    let deleted = 0;

    myAssignedTopics.forEach((asg) => {
      if (asg.is_deleted) {
        deleted++;
        return;
      }
      total++;
      const isPast = Boolean(asg.deadline && new Date(asg.deadline + 'T23:59:59') < new Date());
      const hasUpload = combinedUploadedMaterials.some(
        (m) =>
          !m.is_deleted &&
          (m.assignment_id === asg.id ||
            (asg.topicTitle && m.sub_theme && m.sub_theme.toLowerCase() === asg.topicTitle.toLowerCase()) ||
            (asg.topicTitle && m.title && m.title.toLowerCase().includes(asg.topicTitle.toLowerCase())))
      );
      const isComp = asg.status === 'Completed' || hasUpload;

      if (isComp) completed++;
      else if (isPast) expired++;
      else pending++;
    });

    return { total, pending, completed, expired, deleted };
  }, [myAssignedTopics, combinedUploadedMaterials]);

  useEffect(() => {
    if (!currentUserId || currentUserId === 'demo-teacher') return;
    if (bootstrappedUserIdRef.current === currentUserId) return;
    bootstrappedUserIdRef.current = currentUserId;

    loadCategoryOptions();
    loadMyMaterials();
    loadAnnouncements();
    loadSubmissions();
    loadProgress();
    loadMyProfile();
    loadMyLearners();
  }, [
    currentUserId,
    loadCategoryOptions,
    loadMyMaterials,
    loadAnnouncements,
    loadSubmissions,
    loadProgress,
    loadMyProfile,
    loadMyLearners,
  ]);

  const approvedReadyToPost = useMemo(
    () => combinedUploadedMaterials.filter((m) => m.status === 'Approved' && !m.posted_to_students),
    [combinedUploadedMaterials]
  );

  if (!routeInfo.valid || routeInfo.redirectTo) {
    return <Navigate to={`${routeInfo.redirectTo || '/teacher/overview'}${location.search || ''}`} replace />;
  }

  return (
    <DashboardLayout
      logoSubtitle="Teacher"
      tabs={TABS}
      title="Teacher Dashboard"
      subtitle="Manolo Fortich, Bukidnon · EarlyLearn Hub"
      avatar="TC"
      notificationSlot={<NotificationBell userId={currentUserId} />}
      stats={[
        { label: 'Materials Uploaded', value: combinedUploadedMaterials.length || 0 },
        {
          label: 'Pending Submissions',
          value:
            submissions.filter((s) => s.status === 'submitted').length +
            (classProgressSummary?.pending_check_count || 0),
        },
        { label: 'Total Students', value: myLearners?.length ?? 0 },
      ]}
      activeTab={activeTab}
      onTabChange={setActiveTab}
    >
      {/* OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="space-y-5">
          <div className={cardBox}>
            <p className="text-sm text-[#5c5342] m-0">
              Comply with the topics assigned by MSWD, wait for MSWD approval, and then post approved activities directly to your Student Dashboard.
            </p>

            {/* Quick Workflow Summary Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mt-4">
              <div
                onClick={() => setActiveTab('assigned_topics')}
                className="p-4 rounded-xl bg-amber-50/70 border border-amber-200 cursor-pointer hover:bg-amber-50 transition-colors"
              >
                <div className="text-[11px] font-bold text-amber-800 uppercase">1. MSWD Assigned Topics</div>
                <div className="text-2xl font-bold text-amber-950 mt-1">
                  {teacherSummaryLoading ? '…' : (dbTeacherSummary?.assigned_topics_total ?? assignedCounts.total)}
                </div>
                <div className="text-[11px] text-amber-700 mt-0.5">
                  {teacherSummaryLoading ? 'Loading…' : `${dbTeacherSummary?.assigned_topics_pending ?? assignedCounts.pending} open to comply →`}
                </div>
              </div>

              <div
                onClick={() => {
                  setUploadedFilterStatus('pending');
                  setActiveTab('upload');
                }}
                className="p-4 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer hover:bg-slate-100/70 transition-colors"
              >
                <div className="text-[11px] font-bold text-slate-600 uppercase">2. Pending MSWD Decision</div>
                <div className="text-2xl font-bold text-slate-900 mt-1">
                  {teacherSummaryLoading ? '…' : (dbTeacherSummary?.materials_pending ?? combinedUploadedMaterials.filter((m) => m.status === 'Pending Review').length)}
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">Awaiting MSWD review →</div>
              </div>

              <div
                onClick={() => {
                  setUploadedFilterStatus('approved');
                  setActiveTab('upload');
                }}
                className="p-4 rounded-xl bg-emerald-50/70 border border-emerald-200 cursor-pointer hover:bg-emerald-50 transition-colors"
              >
                <div className="text-[11px] font-bold text-emerald-800 uppercase">3. Approved by MSWD</div>
                <div className="text-2xl font-bold text-emerald-900 mt-1">
                  {teacherSummaryLoading ? '…' : (dbTeacherSummary?.materials_approved ?? combinedUploadedMaterials.filter((m) => m.status === 'Approved').length)}
                </div>
                <div className="text-[11px] text-emerald-700 mt-0.5">
                  {approvedReadyToPost.length} ready to post to students →
                </div>
              </div>

              <div
                onClick={() => {
                  setUploadedFilterStatus('posted');
                  setActiveTab('upload');
                }}
                className="p-4 rounded-xl bg-blue-50/70 border border-blue-200 cursor-pointer hover:bg-blue-50 transition-colors"
              >
                <div className="text-[11px] font-bold text-blue-800 uppercase">4. Posted to Students</div>
                <div className="text-2xl font-bold text-blue-900 mt-1">
                  {teacherSummaryLoading ? '…' : (dbTeacherSummary?.materials_posted ?? combinedUploadedMaterials.filter((m) => m.posted_to_students).length)}
                </div>
                <div className="text-[11px] text-blue-700 mt-0.5">Live on Student Dashboard →</div>
              </div>
            </div>
          </div>

          {/* Pending Child Link Requests Banner on Overview */}
          {pendingLinkRequests.length > 0 && (
            <div className="bg-amber-50 border border-amber-300 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xs">
              <div>
                <div className="text-xs font-bold text-amber-900 uppercase tracking-wider flex items-center gap-1.5">
                  <Icon name="clock" size={14} />
                  <span>Pending Child Link Requests</span>
                </div>
                <p className="text-xs text-amber-800 mt-1 m-0">
                  You have <strong>{pendingLinkRequests.length}</strong> pending parent link request(s) waiting for your confirmation in My Learners.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('mylearners')}
                className="min-h-[44px] px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs shadow-xs cursor-pointer shrink-0 border-none"
              >
                Review Requests in My Learners →
              </button>
            </div>
          )}

          {/* Ready-to-Post Banner when MSWD Approves an Activity */}
          {approvedReadyToPost.length > 0 && (
            <div className="bg-emerald-50 border border-emerald-300 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xs">
              <div>
                <div className="text-xs font-bold text-emerald-900 uppercase tracking-wider flex items-center gap-1.5">
                  <Icon name="check-circle" size={15} />
                  <span>MSWD Approved Your Complied Activity!</span>
                </div>
                <p className="text-xs text-emerald-800 mt-1 m-0">
                  You have <strong>{approvedReadyToPost.length}</strong> MSWD-approved{' '}
                  {approvedReadyToPost.length === 1 ? 'activity' : 'activities'} ready to post to a specific Student Dashboard or your entire CDC class.
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleOpenPostToStudentModal(approvedReadyToPost[0])}
                className="px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs shadow-xs cursor-pointer shrink-0 inline-flex items-center gap-1.5"
              >
                <Icon name="upload" size={14} />
                <span>Post to Student Dashboard →</span>
              </button>
            </div>
          )}

          {/* Curriculum Progress & Parent Submissions Summary Card */}
          <div className={cardBox}>
            <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
              <div>
                <h3 className={`${cardBoxTitle} mb-0`}>Class Curriculum Checking &amp; Mastery</h3>
                <p className="text-xs text-slate-500 m-0">
                  Live overview of parent photo/video submissions and average topic mastery across your class.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActiveTab('assigned_topics')}
                  className="px-3 py-1.5 rounded-xl bg-[#FAF5EC] border border-[#E5DCC9] text-[#1E3F2B] font-bold text-xs cursor-pointer"
                >
                  Assign Weekly Topic
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('submissions')}
                  className="px-3 py-1.5 rounded-xl bg-[#1E3F2B] text-white font-bold text-xs border-none cursor-pointer"
                >
                  Check Submissions ({classProgressSummary?.pending_check_count || 0}) →
                </button>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200">
                <div className="font-bold text-amber-900">Pending Check</div>
                <div className="text-xl font-extrabold text-amber-950 mt-0.5">
                  {classProgressSummary?.pending_check_count || 0}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
                <div className="font-bold text-emerald-900">Checked Submissions</div>
                <div className="text-xl font-extrabold text-emerald-950 mt-0.5">
                  {classProgressSummary?.checked_count || 0}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200">
                <div className="font-bold text-rose-900">Redo Requested</div>
                <div className="text-xl font-extrabold text-rose-950 mt-0.5">
                  {classProgressSummary?.redo_requested_count || 0}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ASSIGNED TOPICS & TASKS (MSWD CURRICULUM ASSIGNMENTS WITH DEADLINE) */}
      {(activeTab === 'assigned_topics' || activeTab === 'curriculum') && (
        <div className="space-y-6">
          {/* Top Header & Status Banner */}
          <div className="bg-white p-5 sm:p-6 rounded-2xl border border-card-border shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-900 text-xs font-bold">
                <Icon name="clipboard-check" size={13} />
                <span>Official DepEd ECCD • MSWDO Manolo Fortich Assigned Topics</span>
              </div>
              <h3 className="text-xl sm:text-2xl font-bold text-slate-900 m-0 mt-2 tracking-tight">
                Assigned Topics &amp; Tasks
              </h3>
              <p className="text-xs sm:text-sm text-slate-500 mt-1 max-w-2xl">
                Official curriculum topics assigned by MSWDO Manolo Fortich. Upload your complied activity for MSWD review; once MSWD approves it, post it to your Student Dashboard.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row items-start sm:items-center gap-2 shrink-0">
              <span className="text-xs font-bold text-emerald-800 bg-emerald-50 px-3 py-1.5 rounded-xl border border-emerald-200 flex items-center gap-1.5">
                <Icon name="school" size={14} />
                <span>{myCdcName || 'Manolo Fortich Day Care Center'}</span>
              </span>
              {myBarangay && (
                <span className="text-xs font-semibold text-slate-600 bg-slate-100 px-2.5 py-1.5 rounded-xl border border-slate-200">
                  Brgy. {myBarangay}
                </span>
              )}
            </div>
          </div>

          <TeacherAssignedCurriculumPanel
            teacherId={currentUserId}
            approvedMaterials={approvedReadyToPost}
            onAssignmentCreated={loadCurriculumProgressData}
            refreshTrigger={curriculumRefreshTick}
          />

          {assignedGuides.length > 0 && (
            <div className="bg-white p-5 rounded-2xl border border-card-border shadow-xs space-y-3">
              <div>
                <h4 className="font-fraunces text-base font-bold text-slate-900 m-0">
                  Assigned Curriculum Guides ({assignedGuides.length})
                </h4>
                <p className="text-xs text-slate-500 m-0 mt-0.5">
                  Official ECCD curriculum guide documents assigned to you, your CDC, or your class.
                </p>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {assignedGuides.map((g) => (
                  <div
                    key={g.id}
                    className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 flex items-start justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 truncate">{g.title}</div>
                      <div className="text-[11px] text-slate-500">
                        {g.level} • SY {g.school_year}
                      </div>
                      {g.description && (
                        <div className="text-[11px] text-slate-600 mt-1 line-clamp-2">{g.description}</div>
                      )}
                    </div>
                    {g.file_path && (
                      <button
                        type="button"
                        onClick={async () => {
                          const { data, error } = await supabase.storage
                            .from('teacher-materials')
                            .createSignedUrl(g.file_path, 300);
                          if (error) {
                            feedback.error({ title: 'Could Not Open Guide', message: error.message });
                            return;
                          }
                          if (data?.signedUrl) window.open(data.signedUrl, '_blank', 'noopener');
                        }}
                        className="px-3 py-1.5 rounded-lg bg-brand-forest text-white font-bold border-none cursor-pointer shrink-0"
                      >
                        Open Guide
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {teacherToast && (
            <div className="p-3.5 rounded-2xl bg-slate-900 text-white text-xs font-bold flex items-center justify-between gap-3 shadow-md">
              <span>{teacherToast.message}</span>
              <div className="flex items-center gap-2 shrink-0">
                {teacherToast.undoAction && (
                  <button
                    type="button"
                    onClick={() => {
                      teacherToast.undoAction();
                      setTeacherToast(null);
                    }}
                    className="px-3 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white font-bold cursor-pointer inline-flex items-center gap-1"
                  >
                    <Icon name="restore" size={12} />
                    <span>Retrieve / Undo</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setTeacherToast(null)}
                  aria-label="Dismiss notification"
                  className="text-slate-400 hover:text-white cursor-pointer inline-flex items-center justify-center"
                >
                  <Icon name="close" size={14} />
                </button>
              </div>
            </div>
          )}

          {/* Quick Metrics Bar */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-white p-4 rounded-xl border border-card-border shadow-xs">
              <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                Total Assigned Topics
              </div>
              <div className="text-2xl font-bold text-slate-900 mt-1">
                {assignedCounts.total}
              </div>
              <div className="text-[10.5px] text-slate-500 mt-0.5">MSWD Deployed</div>
            </div>

            <div className="bg-white p-4 rounded-xl border border-card-border shadow-xs">
              <div className="text-[11px] font-bold text-amber-700 uppercase tracking-wider">
                Open &amp; Pending
              </div>
              <div className="text-2xl font-bold text-amber-800 mt-1">
                {assignedCounts.pending}
              </div>
              <div className="text-[10.5px] text-amber-600 mt-0.5">Awaiting teacher upload</div>
            </div>

            <div className="bg-white p-4 rounded-xl border border-card-border shadow-xs">
              <div className="text-[11px] font-bold text-emerald-700 uppercase tracking-wider">
                Complied &amp; Submitted
              </div>
              <div className="text-2xl font-bold text-emerald-800 mt-1">
                {assignedCounts.completed}
              </div>
              <div className="text-[10.5px] text-emerald-600 mt-0.5">Sent to MSWD</div>
            </div>

            <div className="bg-white p-4 rounded-xl border border-card-border shadow-xs">
              <div className="text-[11px] font-bold text-rose-700 uppercase tracking-wider">
                Past Deadline (Locked)
              </div>
              <div className="text-2xl font-bold text-rose-800 mt-1">
                {assignedCounts.expired}
              </div>
              <div className="text-[10.5px] text-rose-600 mt-0.5">Upload closed</div>
            </div>
          </div>

          {/* Controls: Easy Navigation Status Tabs, Level & Quarter Selector, Search */}
          <div className="bg-white p-4 rounded-2xl border border-card-border shadow-xs space-y-3.5">
            <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 pb-3">
              <button
                type="button"
                onClick={() => setTopicStatusFilter('all')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${topicStatusFilter === 'all'
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
              >
                <span>All Topics</span>
                <span className={`px-1.5 py-0.2 rounded-full text-[10px] ${topicStatusFilter === 'all' ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-700'}`}>
                  {assignedCounts.total}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setTopicStatusFilter('pending')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${topicStatusFilter === 'pending'
                  ? 'bg-amber-600 text-white shadow-xs'
                  : 'bg-amber-50 text-amber-900 hover:bg-amber-100'
                  }`}
              >
                <Icon name="clock" size={13} />
                <span>Open / Pending</span>
                <span className={`px-1.5 py-0.2 rounded-full text-[10px] ${topicStatusFilter === 'pending' ? 'bg-white/20 text-white' : 'bg-amber-200 text-amber-900'}`}>
                  {assignedCounts.pending}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setTopicStatusFilter('completed')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${topicStatusFilter === 'completed'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
                  }`}
              >
                <Icon name="check-circle" size={13} />
                <span>Complied</span>
                <span className={`px-1.5 py-0.2 rounded-full text-[10px] ${topicStatusFilter === 'completed' ? 'bg-white/20 text-white' : 'bg-emerald-200 text-emerald-900'}`}>
                  {assignedCounts.completed}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setTopicStatusFilter('expired')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${topicStatusFilter === 'expired'
                  ? 'bg-rose-600 text-white shadow-xs'
                  : 'bg-rose-50 text-rose-900 hover:bg-rose-100'
                  }`}
              >
                <Icon name="warning" size={13} />
                <span>Past Deadline</span>
                <span className={`px-1.5 py-0.2 rounded-full text-[10px] ${topicStatusFilter === 'expired' ? 'bg-white/20 text-white' : 'bg-rose-200 text-rose-900'}`}>
                  {assignedCounts.expired}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setTopicStatusFilter('deleted')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${topicStatusFilter === 'deleted'
                  ? 'bg-slate-700 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
              >
                <Icon name="trash" size={13} />
                <span>Deleted / Retrieve</span>
                <span className={`px-1.5 py-0.2 rounded-full text-[10px] ${topicStatusFilter === 'deleted' ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-700'}`}>
                  {assignedCounts.deleted}
                </span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
              <div>
                <select
                  value={topicLevelFilter}
                  onChange={(e) => setTopicLevelFilter(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-800 outline-none"
                >
                  <option value="all">All Curriculum Levels</option>
                  <option value="Pre-K1">PRE-K 1 (3.11 years old)</option>
                  <option value="Pre-K2">PRE-K 2 (4.11 years old)</option>
                </select>
              </div>

              <div>
                <select
                  value={topicQuarterFilter}
                  onChange={(e) => setTopicQuarterFilter(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-800 outline-none"
                >
                  <option value="all">All Quarters (Q1 - Q4)</option>
                  <option value="1">Quarter 1</option>
                  <option value="2">Quarter 2</option>
                  <option value="3">Quarter 3</option>
                  <option value="4">Quarter 4</option>
                </select>
              </div>

              <div className="sm:col-span-2 relative">
                <IconSearch className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Search topic title, week, competencies, or notes..."
                  value={topicSearchQuery}
                  onChange={(e) => setTopicSearchQuery(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-800 outline-none focus:border-slate-800"
                />
              </div>
            </div>
          </div>

          {/* Assigned Topics Cards List */}
          <div className="space-y-4">
            {filteredAssignedTopics.map((item) => {
              const weekLabel = item.week || (Array.isArray(item.weeks) ? item.weeks.join(', ') : 'Week 1');
              const quarterNum = item.quarter || (item.quarters && item.quarters[0]) || 1;
              const matchedMod = item.matchingUpload;

              return (
                <div
                  key={item.id}
                  className={`p-5 rounded-2xl border transition-all ${item.isCompleted
                    ? 'bg-[#F9FCFA] border-emerald-300 shadow-xs'
                    : item.isPastDeadline
                      ? 'bg-[#FFF8F8] border-rose-300 shadow-xs'
                      : 'bg-white border-card-border hover:border-accent shadow-xs'
                    }`}
                >
                  <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                    <div className="space-y-2 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`text-[10.5px] px-2.5 py-0.5 rounded-full font-bold uppercase ${item.level === 'Pre-K1'
                            ? 'bg-[#DCEBDD] text-[#2E6B38]'
                            : 'bg-[#E0EFFE] text-[#1E5B94]'
                            }`}
                        >
                          {item.level || 'Pre-K1'}
                        </span>

                        <span className="text-[11px] font-bold text-[#8C6200] bg-[#FFF3D6] px-2.5 py-0.5 rounded-md">
                          Quarter {quarterNum} • {weekLabel}
                        </span>

                        {matchedMod ? (
                          matchedMod.status === 'Approved' ? (
                            <span className="text-[10.5px] px-2.5 py-0.5 rounded-full font-bold bg-emerald-100 text-emerald-800 border border-emerald-300 flex items-center gap-1">
                              <Icon name="check-circle" size={12} />
                              <span>
                                {matchedMod.posted_to_students
                                  ? `Approved & Posted (${matchedMod.target_student_name || 'Students'})`
                                  : 'Approved by MSWD'}
                              </span>
                            </span>
                          ) : matchedMod.status === 'Rejected' ? (
                            <span className="text-[10.5px] px-2.5 py-0.5 rounded-full font-bold bg-rose-100 text-rose-800 border border-rose-300 flex items-center gap-1">
                              <Icon name="x-circle" size={12} />
                              <span>Rejected by MSWD</span>
                            </span>
                          ) : (
                            <span className="text-[10.5px] px-2.5 py-0.5 rounded-full font-bold bg-amber-100 text-amber-800 border border-amber-300 flex items-center gap-1">
                              <Icon name="clock" size={12} />
                              <span>Complied • Pending MSWD Decision</span>
                            </span>
                          )
                        ) : item.isPastDeadline ? (
                          <span className="text-[10.5px] px-2.5 py-0.5 rounded-full font-bold bg-rose-100 text-rose-800 border border-rose-300 flex items-center gap-1">
                            <Icon name="warning" size={12} />
                            <span>Deadline Passed (Locked)</span>
                          </span>
                        ) : (
                          <span className="text-[10.5px] px-2.5 py-0.5 rounded-full font-bold bg-amber-100 text-amber-800 border border-amber-300 flex items-center gap-1">
                            <Icon name="clock" size={12} />
                            <span>Open for Compliance</span>
                          </span>
                        )}
                      </div>

                      <h4 className="text-lg font-bold text-slate-900 m-0">
                        {item.topicTitle || item.subTheme || 'Prescribed ECCD Topic'}
                      </h4>

                      <div className="text-xs text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="font-semibold text-amber-900">
                          Focus: {item.subTheme || item.topicTitle}
                        </span>
                        <span>•</span>
                        <span className="text-slate-500">
                          Theme: {item.theme || 'TELL ME ABOUT YOURSELF'}
                        </span>
                      </div>

                      <div className="text-[11.5px] text-slate-500 flex items-center gap-1.5 flex-wrap">
                        <span className="font-semibold text-slate-700 inline-flex items-center gap-1">
                          <Icon name="school" size={13} className="text-accent" />
                          <span>{item.cdcName}</span>
                        </span>
                        <span>•</span>
                        <span>Brgy. {item.barangay}</span>
                        {item.assignedDate && (
                          <>
                            <span>•</span>
                            <span>Assigned: {item.assignedDate}</span>
                          </>
                        )}
                      </div>

                      {(item.suggestedActivities || item.suggestedContent) && (
                        <div className="p-3 rounded-xl bg-[#FAF5EC] border border-[#EBE1CF] text-xs text-[#524430] leading-relaxed mt-2">
                          <span className="font-bold block text-slate-800 mb-0.5">
                            DepEd ECCD Suggested Content &amp; Activities:
                          </span>
                          {item.suggestedActivities || item.suggestedContent}
                        </div>
                      )}

                      {item.notes && (
                        <div className="p-2.5 rounded-xl bg-blue-50 border border-blue-200 text-xs text-blue-900">
                          <strong>Note from MSWDO Admin:</strong> {item.notes}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-col items-start md:items-end justify-between gap-3 shrink-0 pt-2 md:pt-0 border-t md:border-t-0 border-slate-100">
                      <div className="text-left md:text-right">
                        <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                          Submission Deadline
                        </div>
                        {item.deadline ? (
                          <div className="mt-1">
                            <span
                              className={`px-3 py-1 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 ${item.isCompleted
                                ? 'bg-emerald-50 text-emerald-800 border border-emerald-300'
                                : item.isPastDeadline
                                  ? 'bg-rose-100 text-rose-800 border border-rose-300 animate-pulse'
                                  : 'bg-amber-50 text-amber-900 border border-amber-300'
                                }`}
                            >
                              <Icon name="calendar" size={13} />
                              <span>{item.deadline}</span>
                            </span>
                          </div>
                        ) : (
                          <div className="text-xs text-slate-400 italic mt-1">
                            Flexible schedule
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center justify-end gap-2">
                        {item.is_deleted ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleRetrieveAssignedTopic(item)}
                              className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-xs transition-colors cursor-pointer flex items-center gap-1.5"
                            >
                              <Icon name="restore" size={13} />
                              <span>Retrieve</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handlePermanentDeleteAssignedTopic(item)}
                              className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs shadow-xs transition-colors cursor-pointer flex items-center gap-1.5"
                            >
                              <Icon name="trash" size={13} />
                              <span>Delete Forever</span>
                            </button>
                          </div>
                        ) : item.isPastDeadline && !item.isCompleted ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled
                              className="px-4 py-2.5 rounded-xl bg-slate-100 border border-slate-300 text-slate-400 font-bold text-xs cursor-not-allowed flex items-center gap-1.5 opacity-60"
                            >
                              <Icon name="lock" size={13} />
                              <span>Upload Closed (Deadline Passed)</span>
                            </button>
                          </div>
                        ) : matchedMod && matchedMod.status === 'Approved' ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleOpenPostToStudentModal(matchedMod)}
                              className="px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs shadow-xs transition-colors cursor-pointer flex items-center gap-1.5"
                            >
                              <Icon name="upload" size={13} />
                              <span>{matchedMod.posted_to_students ? 'Repost / Change Student' : 'Post to Student Dashboard'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                handleOpenPreviewModal({
                                  kind: 'material',
                                  title: matchedMod.title,
                                  subtitle: `${matchedMod.level} • Q${matchedMod.quarter} ${matchedMod.week} • ${matchedMod.sub_theme || matchedMod.theme}`,
                                  description: matchedMod.content_text,
                                  fileUrl: matchedMod.content_url,
                                  fileName: matchedMod.file_name,
                                  fileType: matchedMod.file_type || matchedMod.type,
                                  fileSize: matchedMod.file_size,
                                  status: matchedMod.status,
                                })
                              }
                              className="px-3 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 text-xs font-bold transition-colors cursor-pointer flex items-center gap-1"
                            >
                              <Icon
                                name={
                                  isVideoItem({
                                    url: matchedMod.content_url,
                                    file_name: matchedMod.file_name,
                                    file_type: matchedMod.file_type,
                                    type: matchedMod.type,
                                  })
                                    ? 'play'
                                    : 'eye'
                                }
                                size={13}
                              />
                              <span>
                                {isVideoItem({
                                  url: matchedMod.content_url,
                                  file_name: matchedMod.file_name,
                                  file_type: matchedMod.file_type,
                                  type: matchedMod.type,
                                })
                                  ? 'Play / View Material'
                                  : 'View Material'}
                              </span>
                            </button>
                          </div>
                        ) : matchedMod && matchedMod.status === 'Rejected' ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleOpenUploadForAssignedTopic(item)}
                              className="px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs shadow-xs transition-colors cursor-pointer flex items-center gap-1.5"
                            >
                              <Icon name="refresh" size={13} />
                              <span>Re-upload Revised Activity →</span>
                            </button>
                          </div>
                        ) : item.isCompleted ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-bold inline-flex items-center gap-1.5">
                              <Icon name="clock" size={13} />
                              <span>Pending MSWD Approval</span>
                            </span>
                            {matchedMod && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleOpenPreviewModal({
                                    kind: 'material',
                                    title: matchedMod.title,
                                    subtitle: `${matchedMod.level} • Q${matchedMod.quarter} ${matchedMod.week} • ${matchedMod.sub_theme || matchedMod.theme}`,
                                    description: matchedMod.content_text,
                                    fileUrl: matchedMod.content_url,
                                    fileName: matchedMod.file_name,
                                    fileType: matchedMod.file_type || matchedMod.type,
                                    fileSize: matchedMod.file_size,
                                    status: matchedMod.status,
                                  })
                                }
                                className="px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 text-xs font-bold transition-colors cursor-pointer flex items-center gap-1"
                              >
                                <Icon
                                  name={
                                    isVideoItem({
                                      url: matchedMod.content_url,
                                      file_name: matchedMod.file_name,
                                      file_type: matchedMod.file_type,
                                      type: matchedMod.type,
                                    })
                                      ? 'play'
                                      : 'eye'
                                  }
                                  size={13}
                                />
                                <span>
                                  {isVideoItem({
                                    url: matchedMod.content_url,
                                    file_name: matchedMod.file_name,
                                    file_type: matchedMod.file_type,
                                    type: matchedMod.type,
                                  })
                                    ? 'Play / View Material'
                                    : 'View Material'}
                                </span>
                              </button>
                            )}
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleOpenUploadForAssignedTopic(item)}
                              className="px-4 py-2.5 rounded-xl bg-accent hover:bg-[#B5673C] text-white font-bold text-xs shadow-xs transition-colors cursor-pointer flex items-center gap-1.5"
                            >
                              <Icon name="upload" size={13} />
                              <span>Comply &amp; Upload Activity →</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}

            {filteredAssignedTopics.length === 0 && (
              <div className="bg-white p-10 rounded-2xl border border-card-border text-center space-y-3">
                <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 text-amber-800 flex items-center justify-center mx-auto">
                  <Icon name="clipboard-check" size={24} />
                </div>
                <div className="font-fraunces font-bold text-slate-800 text-base">
                  {myAssignedTopics.length === 0 ? 'No Topics or Tasks Assigned by MSWD Yet' : 'No Matching Assigned Topics Found'}
                </div>
                <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                  {myAssignedTopics.length === 0
                    ? 'When MSWDO Manolo Fortich assigns a curriculum topic for you or your Child Development Center, it will automatically appear here and in your Uploaded Materials choices.'
                    : 'Try adjusting your status filter or search query.'}
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* MY LEARNERS — auto-matched by CDC and Barangay + Parent Registration Code, Direct Parent Account Creation & Approval */}
      {activeTab === 'mylearners' && (
        <div className="space-y-4">
          {/* Teacher's Unique Parent Registration Code & Direct Account Creation Card */}
          <div className="bg-white p-5 rounded-2xl border border-amber-200 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-900 text-xs font-bold">
                <Icon name="key" size={13} />
                <span>Parent Registration &amp; Approval Center</span>
              </div>
              <h4 className="text-base font-bold text-slate-900 m-0 flex flex-wrap items-center gap-2">
                <span>Your Class Parent Registration Code:</span>
                <span className="font-mono text-emerald-800 bg-emerald-50 px-2.5 py-0.5 rounded-lg border border-emerald-200 select-all">
                  {teacherRegCode || 'Not Set'}
                </span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-bold border ${
                    regCodeEnabled
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : 'bg-rose-50 text-rose-800 border-rose-200'
                  }`}
                >
                  {regCodeEnabled ? 'Active' : 'Disabled'}
                </span>
              </h4>
              <p className="text-xs text-slate-500 m-0">
                Share this code with parents so they can link their children inside their dashboard, or create a parent account directly. Pending requests appear separately below for your confirmation.
              </p>
              {teacherCodeStatus.checked && !teacherCodeStatus.active && (
                <div className="mt-2 p-2.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-xs font-semibold">
                  Code Not Active: {teacherCodeStatus.reason}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(teacherRegCode || '');
                  setCodeCopied(true);
                  setTimeout(() => setCodeCopied(false), 2000);
                }}
                className="min-h-[42px] px-3 py-2 rounded-xl bg-[#FAF5EC] hover:bg-[#F2E8D5] text-slate-800 font-bold text-xs border border-[#E5DAC4] cursor-pointer flex items-center gap-1.5"
              >
                <Icon name={codeCopied ? 'check' : 'copy'} size={14} />
                <span>{codeCopied ? 'Copied!' : 'Copy Code'}</span>
              </button>

              <button
                type="button"
                disabled={codeSaving}
                onClick={handleRegenerateTeacherCode}
                className="min-h-[42px] px-3 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 font-semibold text-xs border border-slate-200 cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
                title="Generate a new unique registration code and retire the old one"
              >
                <Icon name="refresh" size={14} className={codeSaving ? 'animate-spin' : ''} />
                <span>{codeSaving ? 'Saving...' : 'New Code'}</span>
              </button>

              <button
                type="button"
                disabled={codeSaving}
                onClick={handleToggleRegCodeEnabled}
                className={`min-h-[42px] px-3 py-2 rounded-xl font-bold text-xs border cursor-pointer disabled:opacity-50 ${
                  regCodeEnabled
                    ? 'bg-rose-50 hover:bg-rose-100 text-rose-800 border-rose-200'
                    : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-200'
                }`}
              >
                {regCodeEnabled ? 'Disable Code' : 'Enable Code'}
              </button>

              <button
                type="button"
                onClick={() => {
                  setCreateParentModalOpen(true);
                }}
                className="min-h-[42px] px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs shadow-xs cursor-pointer flex items-center gap-1.5"
              >
                <Icon name="plus" size={14} />
                <span>Create Parent Account</span>
              </button>
            </div>
          </div>

          {learnerActionMsg.text && (
            <div
              aria-live="polite"
              className={`p-3 rounded-xl text-xs font-bold flex items-center justify-between gap-2 ${learnerActionMsg.type === 'error'
                  ? 'bg-rose-50 text-rose-800 border border-rose-200'
                  : 'bg-emerald-50 text-emerald-900 border border-emerald-200'
                }`}
            >
              <span className="inline-flex items-center gap-1.5">
                <Icon name={learnerActionMsg.type === 'error' ? 'alert-circle' : 'check-circle'} size={14} />
                <span>{learnerActionMsg.text}</span>
              </span>
              <button
                type="button"
                onClick={() => setLearnerActionMsg({ text: '', type: '' })}
                aria-label="Dismiss message"
                className="text-xs font-bold px-2 cursor-pointer bg-transparent border-none inline-flex items-center justify-center"
              >
                <Icon name="close" size={14} />
              </button>
            </div>
          )}

          {/* Separate Section: Pending Link Requests (never mixed into active My Learners count) */}
          {pendingLinkRequests.length > 0 && (
            <div className="bg-amber-50/70 rounded-2xl border border-amber-300 p-5 space-y-3 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="font-fraunces text-base font-bold text-amber-950 m-0">
                    Pending Link Requests ({pendingLinkRequests.length})
                  </h4>
                  <p className="text-xs text-amber-900 m-0 mt-0.5">
                    Parents who entered your registration code and are waiting for your confirmation before their child joins your active class roster.
                  </p>
                </div>
              </div>

              <div className="space-y-2.5">
                {pendingLinkRequests.map((req) => {
                  const isBusy = approvingLearnerId === req.id;
                  const guardianSummary = (req.guardians || []).length
                    ? req.guardians.map((g) => `${g.full_name}${g.contact_number ? ` (${g.contact_number})` : ''}`).join(', ')
                    : req.parent_name || 'Parent/Guardian';
                  return (
                    <div
                      key={req.id}
                      className="p-3.5 rounded-xl bg-white border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                    >
                      <div className="space-y-0.5">
                        <div className="font-bold text-sm text-slate-900 flex items-center gap-2">
                          <Icon name="child" size={15} />
                          <span>{cleanStudentName(req.full_name)}</span>
                          <span className="px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-amber-100 text-amber-900 border border-amber-300">
                            Pending Request
                          </span>
                        </div>
                        <div className="text-slate-700">
                          <strong>Parent/Guardian:</strong> {guardianSummary}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          Age: {formatAgeLabel(req.birthdate)} ({formatBirthdateDisplay(req.birthdate)}) •{' '}
                          {req.class_name ? `Class: ${req.class_name}` : req.cdc_name}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleApproveOrRejectParent(req, 'approved')}
                          className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs cursor-pointer disabled:opacity-50 inline-flex items-center gap-1 border-none"
                        >
                          <Icon name="check" size={13} />
                          <span>Confirm Link</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            setDeclineLinkModal({
                              learner: req,
                              reason: '',
                              loading: false,
                              error: '',
                            })
                          }
                          className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 font-bold text-xs cursor-pointer disabled:opacity-50 inline-flex items-center gap-1"
                        >
                          <Icon name="close" size={13} />
                          <span>Decline</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className={cardBox}>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
              <div>
                <h3 className={cardBoxTitle}>My Learners (Children Enrolled in Your Class)</h3>
                <p className="text-[12.5px] text-dash-ink-soft m-0">
                  Showing verified children enrolled in your class at{' '}
                  <strong>
                    {myCdcName ||
                      (myBarangay ? `${myBarangay} Child Development Center` : 'Child Development Center')}
                  </strong>
                  .
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {pendingLinkRequests.length > 0 && (
                  <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-amber-100 text-amber-900 border border-amber-300 inline-flex items-center gap-1">
                    <Icon name="clock" size={13} />
                    <span>{pendingLinkRequests.length} Pending Request{pendingLinkRequests.length === 1 ? '' : 's'}</span>
                  </span>
                )}
                <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 inline-flex items-center gap-1">
                  <Icon name="users" size={13} />
                  <span>{myLearners.length} {myLearners.length === 1 ? 'Learner' : 'Learners'}</span>
                </span>
                <button
                  type="button"
                  onClick={loadMyLearners}
                  className="px-2.5 py-1 text-xs rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold cursor-pointer flex items-center gap-1"
                  title="Refresh learner list from Supabase"
                >
                  <Icon name="refresh" size={13} />
                  <span>Refresh</span>
                </button>
              </div>
            </div>

            {learnersLoading && myLearners.length === 0 && (
              <p className="text-[13px] text-dash-ink-soft">Loading learners from Supabase...</p>
            )}

            {(myLearners.length > 0 || !learnersLoading) && (
              <>
                <div className="overflow-x-auto">
                  <table className={table}>
                    <thead>
                      <tr>
                        <th className={`${th} sticky left-0 z-10 bg-[#FAF5EC] min-w-[210px] shadow-[2px_0_4px_-2px_rgba(0,0,0,0.08)]`}>
                          CHILD / LEARNER NAME
                        </th>
                        <th className={th}>AGE / BIRTHDATE</th>
                        <th className={th}>BARANGAY</th>
                        <th className={th}>GUARDIAN CONTACT</th>
                        <th className={th}>STATUS</th>
                        <th className={th}>TOPIC PROGRESS</th>
                        <th className={`${th} text-right`}>ACTIONS</th>
                      </tr>
                    </thead>
                    <tbody>
                      {myLearners.map((l) => {
                        const guardians = l.guardians || [];
                        const ageInfo = computeChildAge(l.birthdate);
                        const rawContact = String(l.parent_contact || '').split('||META:')[0].split('||CODE:')[0].trim();
                        const realStatus =
                          l.approval_status === 'pending'
                            ? 'Pending'
                            : l.approval_status === 'rejected'
                              ? 'Declined'
                              : l.enrollment_status && l.enrollment_status !== 'active'
                                ? l.enrollment_status.charAt(0).toUpperCase() + l.enrollment_status.slice(1)
                                : 'Enrolled';
                        const isEnrolled = realStatus === 'Enrolled';
                        const isMenuOpen = openLearnerActionId === l.id;

                        return (
                          <tr key={l.id} className="group">
                            <td className={`${td} sticky left-0 z-10 bg-white group-hover:bg-[#FFFDF9] min-w-[210px] shadow-[2px_0_4px_-2px_rgba(0,0,0,0.08)]`}>
                              <div className="flex items-start gap-2">
                                <span className="w-7 h-7 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 flex items-center justify-center shrink-0 mt-0.5">
                                  <Icon name="child" size={15} />
                                </span>
                                <div className="min-w-0">
                                  <div className="font-bold text-slate-900">
                                    {cleanStudentName(l.full_name)}
                                  </div>
                                  {guardians.length > 0 && (
                                    <div className="text-[11px] text-slate-500">
                                      Parent/Guardian: {guardians.map((g) => g.full_name).join(', ')}
                                    </div>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td className={`${td} whitespace-nowrap`}>
                              <div className={`font-bold text-xs ${ageInfo.valid ? 'text-slate-900' : 'text-rose-700'}`}>
                                {ageInfo.label}
                              </div>
                              {ageInfo.valid && (
                                <div className="text-[11px] text-slate-500">{ageInfo.birthdate}</div>
                              )}
                            </td>
                            <td className={td}>{l.barangay || myBarangay || '—'}</td>
                            <td className={`${td} whitespace-nowrap`}>
                              {rawContact ? (
                                <span className="font-mono text-slate-800">{rawContact}</span>
                              ) : (
                                <span className="text-slate-400 italic">No contact number</span>
                              )}
                            </td>
                            <td className={td}>
                              <span
                                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border whitespace-nowrap ${
                                  isEnrolled
                                    ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                                    : realStatus === 'Pending'
                                      ? 'bg-amber-100 text-amber-900 border-amber-300'
                                      : 'bg-slate-100 text-slate-700 border-slate-300'
                                }`}
                              >
                                <Icon name={isEnrolled ? 'check' : 'clock'} size={11} />
                                <span>{realStatus}</span>
                              </span>
                            </td>
                            <td className={td}>
                              {(() => {
                                const entry = (classProgressSummary?.learner_topics || []).find(
                                  (lt) => lt.student_id === l.student_id || lt.student_id === l.id
                                );
                                const topicsList = entry?.topics || [];
                                if (topicsList.length === 0) {
                                  return (
                                    <button
                                      type="button"
                                      onClick={() => setActiveTab('submissions')}
                                      className="text-[11px] font-semibold text-slate-500 hover:text-[#1E3F2B] bg-transparent border-none p-0 cursor-pointer underline"
                                    >
                                      No ratings yet • Check Submissions
                                    </button>
                                  );
                                }
                                return (
                                  <div className="flex flex-wrap items-center gap-1 max-w-xs">
                                    {topicsList.slice(0, 2).map((t) => {
                                      const meta = getSkillLevelMeta(t.level_code);
                                      return (
                                        <span
                                          key={t.topic_id}
                                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10.5px] font-bold ${meta.badgeClass}`}
                                          title={`${t.topic_title}: ${t.level_label} (${t.progress_pct}%)`}
                                        >
                                          <span className="truncate max-w-[90px]">{t.topic_title}</span>
                                          <span>• {t.level_label}</span>
                                        </span>
                                      );
                                    })}
                                    <button
                                      type="button"
                                      onClick={() => setActiveTab('submissions')}
                                      className="text-[10.5px] font-bold text-[#1E3F2B] underline bg-transparent border-none p-0 cursor-pointer"
                                    >
                                      Submissions →
                                    </button>
                                  </div>
                                );
                              })()}
                            </td>
                            <td className={`${td} text-right whitespace-nowrap relative`}>
                              <div className="inline-block text-left">
                                <button
                                  type="button"
                                  aria-haspopup="menu"
                                  aria-expanded={isMenuOpen}
                                  onClick={() => setOpenLearnerActionId(isMenuOpen ? null : l.id)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Escape') setOpenLearnerActionId(null);
                                  }}
                                  className="min-h-[44px] px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs border border-slate-200 cursor-pointer inline-flex items-center gap-1.5"
                                >
                                  <span>Actions</span>
                                  <span aria-hidden="true">▾</span>
                                </button>
                                {isMenuOpen && (
                                  <div
                                    role="menu"
                                    onKeyDown={(e) => {
                                      if (e.key === 'Escape') setOpenLearnerActionId(null);
                                    }}
                                    className="absolute right-0 mt-1 w-44 rounded-xl bg-white border border-slate-200 shadow-lg z-30 py-1 overflow-hidden"
                                  >
                                    <button
                                      type="button"
                                      role="menuitem"
                                      onClick={() => {
                                        setOpenLearnerActionId(null);
                                        setLearnerDetailModal(l);
                                      }}
                                      className="w-full min-h-[44px] px-3.5 py-2 text-left text-xs font-bold text-slate-800 hover:bg-slate-50 bg-transparent border-none cursor-pointer"
                                    >
                                      View Details
                                    </button>
                                    <button
                                      type="button"
                                      role="menuitem"
                                      onClick={() => {
                                        setOpenLearnerActionId(null);
                                        setActiveTab('child_development');
                                      }}
                                      className="w-full min-h-[44px] px-3.5 py-2 text-left text-xs font-bold text-emerald-800 hover:bg-emerald-50 bg-transparent border-none cursor-pointer flex items-center gap-1.5"
                                    >
                                      <Icon name="seedling" size={13} />
                                      <span>Assess ECCD</span>
                                    </button>
                                    <button
                                      type="button"
                                      role="menuitem"
                                      onClick={() => {
                                        setOpenLearnerActionId(null);
                                        setWithdrawModal({
                                          learner: l,
                                          status: 'withdrawn',
                                          reason: '',
                                          loading: false,
                                          error: '',
                                        });
                                      }}
                                      className="w-full min-h-[44px] px-3.5 py-2 text-left text-xs font-bold text-rose-700 hover:bg-rose-50 bg-transparent border-none cursor-pointer"
                                    >
                                      Withdraw / Transfer
                                    </button>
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

                {myLearners.length === 0 && (
                  <p className="text-[13px] mt-3 text-dash-ink-soft">
                    No active enrolled children in your class yet. Share your Registration Code (<strong>{teacherRegCode}</strong>) or click{' '}
                    <strong>Create Parent Account</strong> above.
                  </p>
                )}
              </>
            )}
          </div>

          {/* Modal: Learner & Parent/Guardian Details */}
          {learnerDetailModal && (
            <div className="fixed inset-0 bg-black/40 backdrop-blur-xs flex items-center justify-center z-50 p-4">
              <div className="bg-white rounded-2xl p-6 max-w-md w-full shadow-xl border border-slate-200 space-y-4 text-xs">
                <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
                  <div>
                    <h4 className="font-fraunces text-base font-bold text-slate-900 m-0">
                      {cleanStudentName(learnerDetailModal.full_name)}
                    </h4>
                    <p className="text-[11px] text-slate-500 m-0 mt-0.5">
                      {learnerDetailModal.class_name || learnerDetailModal.cdc_name || 'Class Learner'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setLearnerDetailModal(null)}
                    aria-label="Close learner details"
                    className="text-slate-400 hover:text-slate-700 bg-transparent border-none cursor-pointer"
                  >
                    <Icon name="close" size={16} />
                  </button>
                </div>

                <div className="space-y-2">
                  <div>
                    <strong>Age:</strong> {formatAgeLabel(learnerDetailModal.birthdate)}
                    {computeChildAge(learnerDetailModal.birthdate).valid
                      ? ` (${computeChildAge(learnerDetailModal.birthdate).birthdate})`
                      : ''}
                  </div>
                  <div><strong>Barangay:</strong> {learnerDetailModal.barangay || myBarangay || '—'}</div>
                  <div className="pt-2 border-t border-slate-100">
                    <div className="font-bold text-slate-800 mb-1.5">
                      Parent / Guardian Contact{(learnerDetailModal.guardians || []).length > 1 ? 's' : ''}
                    </div>
                    {(learnerDetailModal.guardians || []).length === 0 ? (
                      <p className="text-slate-500 m-0">No contact number recorded.</p>
                    ) : (
                      <ul className="space-y-1.5 list-none p-0 m-0">
                        {learnerDetailModal.guardians.map((g) => {
                          const cleanGContact = String(g.contact_number || '').split('||META:')[0].split('||CODE:')[0].trim();
                          return (
                            <li key={g.id} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                              <div className="font-bold text-slate-900">
                                {g.full_name}{' '}
                                <span className="text-[10.5px] font-semibold text-slate-500">
                                  ({g.relationship || 'Parent/Guardian'})
                                </span>
                              </div>
                              <div className="text-slate-600 mt-0.5">
                                Contact:{' '}
                                {cleanGContact ? (
                                  <span className="font-mono text-slate-800">{cleanGContact}</span>
                                ) : (
                                  <span className="text-slate-400 italic">No contact number</span>
                                )}
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setLearnerDetailModal(null)}
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-[#1E3F2B] text-white font-bold text-xs border-none cursor-pointer"
                  >
                    Close
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Modal: Decline Pending Link Request with Optional Reason */}
          {declineLinkModal && (
            <div className="fixed inset-0 bg-black/40 backdrop-blur-xs flex items-center justify-center z-50 p-4">
              <div className="bg-white rounded-2xl p-6 max-w-md w-full shadow-xl border border-slate-200 space-y-4 text-xs">
                <h4 className="font-fraunces text-base font-bold text-rose-800 m-0">
                  Decline Link Request: {cleanStudentName(declineLinkModal.learner.full_name)}
                </h4>
                <p className="text-slate-600 m-0">
                  Parent/Guardian: <strong>{declineLinkModal.learner.parent_name || 'Parent'}</strong>
                </p>
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setDeclineLinkModal((p) => ({ ...p, loading: true, error: '' }));
                    try {
                      await handleApproveOrRejectParent(
                        declineLinkModal.learner,
                        'rejected',
                        declineLinkModal.reason
                      );
                      setDeclineLinkModal(null);
                    } catch (err) {
                      setDeclineLinkModal((p) => ({
                        ...p,
                        loading: false,
                        error: err.message || 'Could not decline link request.',
                      }));
                    }
                  }}
                  className="space-y-3"
                >
                  <div>
                    <label htmlFor="decline-link-reason" className="block font-bold text-slate-800 mb-1">
                      Reason / Note for Parent (Optional)
                    </label>
                    <input
                      id="decline-link-reason"
                      type="text"
                      value={declineLinkModal.reason}
                      onChange={(e) => setDeclineLinkModal((p) => ({ ...p, reason: e.target.value }))}
                      placeholder="e.g. Child is enrolled in another section or CDC"
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-300"
                    />
                  </div>
                  {declineLinkModal.error && (
                    <p className="text-rose-700 font-semibold m-0">{declineLinkModal.error}</p>
                  )}
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setDeclineLinkModal(null)}
                      className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-100 text-slate-700 font-bold border-none cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={declineLinkModal.loading}
                      className="min-h-[40px] px-4 py-2 rounded-xl bg-rose-600 text-white font-bold border-none cursor-pointer disabled:opacity-50"
                    >
                      {declineLinkModal.loading ? 'Declining...' : 'Confirm Decline'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}

          {/* Modal: Teacher Directly Creates a Parent & Child Account */}
          {createParentModalOpen && (
            <div className="fixed inset-0 bg-black/40 backdrop-blur-xs flex items-center justify-center z-50 p-4">
              <div className="bg-white rounded-2xl p-6 max-w-md w-full shadow-xl border border-slate-200 space-y-4 max-h-[90vh] overflow-y-auto">
                <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                  <div>
                    <h4 className="font-fraunces text-lg font-bold text-slate-900 m-0">
                      Create Parent &amp; Learner Account
                    </h4>
                    <p className="text-xs text-slate-500 m-0 mt-0.5">
                      Directly register a parent and child under {myCdcName || 'your Day Care Center'}.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCreateParentModalOpen(false)}
                    aria-label="Close parent account modal"
                    className="text-slate-400 hover:text-slate-700 bg-transparent border-none cursor-pointer text-base font-bold inline-flex items-center justify-center"
                  >
                    <Icon name="close" size={16} />
                  </button>
                </div>

                <form onSubmit={handleCreateParentAccount} className="space-y-3 text-left">
                  <div>
                    <label className="block text-xs font-bold text-slate-800 mb-1">
                      Child / Learner Full Name *
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Lucas Dela Cruz"
                      value={newChildName}
                      onChange={(e) => setNewChildName(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs outline-none focus:border-slate-800"
                    />
                  </div>

                  <div>
                    <label htmlFor="teacher-create-child-bdate" className="block text-xs font-bold text-slate-800 mb-1">
                      Child Birthdate *
                    </label>
                    <input
                      id="teacher-create-child-bdate"
                      type="date"
                      required
                      min={MIN_CHILD_BIRTHDATE}
                      max={getTodayLocalIso()}
                      value={newChildBirthdate}
                      onChange={(e) => setNewChildBirthdate(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs bg-white outline-none focus:border-slate-800"
                    />
                    {newChildBirthdate && (
                      <div className="mt-1 text-[11px]">
                        <span className="font-bold text-slate-700">
                          Current Age: {formatAgeLongLabel(newChildBirthdate)}
                        </span>
                        {!computeChildAge(newChildBirthdate).inPreKRange && (
                          <div className="text-rose-700 font-semibold mt-0.5">
                            {computeChildAge(newChildBirthdate).eligibilityMessage}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-800 mb-1">
                      Parent / Guardian Full Name *
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Maria Dela Cruz"
                      value={newParentName}
                      onChange={(e) => setNewParentName(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs outline-none focus:border-slate-800"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-800 mb-1">
                      Parent Mobile Number or Email (Login Username) *
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="09123456789 or parent@example.com"
                      value={newParentIdentifier}
                      onChange={(e) => setNewParentIdentifier(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs outline-none focus:border-slate-800"
                    />
                  </div>

                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                    A secure one-time temporary password (valid for 24 hours) will be generated by the server and shown once after creation. The parent must change it on first login.
                  </div>

                  <div className="pt-2 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setCreateParentModalOpen(false)}
                      className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={creatingParent}
                      className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs cursor-pointer disabled:opacity-50"
                    >
                      {creatingParent ? 'Creating in Supabase...' : 'Create & Approve Account'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}

          {/* Modal: Created Parent Account Credentials Summary */}
          {createdParentCredentials && (
            <div className="fixed inset-0 bg-black/40 backdrop-blur-xs flex items-center justify-center z-50 p-4">
              <div className="bg-white rounded-2xl p-6 max-w-md w-full shadow-xl border border-slate-200 text-center space-y-4">
                <div className="w-12 h-12 rounded-2xl bg-emerald-100 text-emerald-800 flex items-center justify-center mx-auto">
                  <Icon name="check-circle" size={24} />
                </div>
                <div>
                  <h4 className="font-fraunces text-base font-bold text-slate-900 m-0">
                    Parent Account Created &amp; Approved
                  </h4>
                  <p className="text-xs text-slate-500 mt-1 m-0">
                    Share these login credentials with the parent.
                  </p>
                </div>

                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-left text-xs font-mono space-y-1.5">
                  <div>
                    <span className="text-slate-500">Child / Learner:</span>{' '}
                    <strong>{createdParentCredentials.childName}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">Parent / Guardian:</span>{' '}
                    <strong>{createdParentCredentials.parentName}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">Login ID:</span>{' '}
                    <strong className="select-all">{createdParentCredentials.identifier}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">One-Time Password (shown once):</span>{' '}
                    <strong className="text-rose-700 select-all">{createdParentCredentials.temporaryPassword}</strong>
                  </div>
                </div>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const text = `EarlyLearn Hub Parent Account:\nLearner: ${createdParentCredentials.childName}\nLogin: ${createdParentCredentials.identifier}\nOne-Time Password: ${createdParentCredentials.temporaryPassword}\nCenter: ${createdParentCredentials.cdcName}\n(Expires in 24h; change on first login)`;
                      navigator.clipboard?.writeText(text);
                      feedback.toast('Parent credentials copied.');
                    }}
                    className="flex-1 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs cursor-pointer inline-flex items-center justify-center gap-1.5"
                  >
                    <Icon name="copy" size={14} />
                    <span>Copy Credentials</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCreatedParentCredentials(null)}
                    className="flex-1 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs cursor-pointer"
                  >
                    Done
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Modal: Withdraw / Transfer Learner (preserves submission history) */}
          {withdrawModal && (
            <div className="fixed inset-0 bg-black/40 backdrop-blur-xs flex items-center justify-center z-50 p-4">
              <div className="bg-white rounded-2xl p-6 max-w-md w-full shadow-xl border border-slate-200 space-y-4">
                <h4 className="font-fraunces text-base font-bold text-rose-800 m-0">
                  Withdraw / Transfer Learner: {withdrawModal.learner.full_name}
                </h4>
                <p className="text-xs text-slate-600 m-0">
                  This updates the learner&apos;s enrollment status and keeps all submission and assessment history intact.
                </p>
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setWithdrawModal((p) => ({ ...p, loading: true, error: '' }));
                    try {
                      const nowIso = new Date().toISOString();
                      const { error: enrErr } = await supabase
                        .from('enrollments')
                        .update({
                          status: withdrawModal.status,
                          withdrawal_reason: withdrawModal.reason.trim(),
                          withdrawn_at: nowIso,
                          withdrawn_by: currentUserId,
                        })
                        .eq('student_id', withdrawModal.learner.id);
                      if (enrErr) throw enrErr;

                      await supabase.rpc('log_event', {
                        p_event_type: 'learner_withdrawn',
                        p_metadata: {
                          student_id: withdrawModal.learner.id,
                          status: withdrawModal.status,
                          reason: withdrawModal.reason.trim(),
                        },
                      });
                      setWithdrawModal(null);
                      await loadMyLearners();
                      setLearnerActionMsg({
                        text: `Updated enrollment status for "${withdrawModal.learner.full_name}" to ${withdrawModal.status}.`,
                        type: 'ok',
                      });
                    } catch (err) {
                      setWithdrawModal((p) => ({
                        ...p,
                        loading: false,
                        error: err.message || 'Failed to update enrollment.',
                      }));
                    }
                  }}
                  className="space-y-3"
                >
                  <div>
                    <label className="block text-xs font-bold text-slate-800 mb-1">Status</label>
                    <select
                      value={withdrawModal.status}
                      onChange={(e) => setWithdrawModal((p) => ({ ...p, status: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs bg-white"
                    >
                      <option value="withdrawn">Withdrawn</option>
                      <option value="transferred">Transferred</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-800 mb-1">Reason *</label>
                    <input
                      type="text"
                      required
                      minLength={5}
                      value={withdrawModal.reason}
                      onChange={(e) => setWithdrawModal((p) => ({ ...p, reason: e.target.value }))}
                      placeholder="e.g. Family relocated to another barangay"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
                    />
                  </div>
                  {withdrawModal.error && (
                    <p className="text-xs text-rose-700 font-semibold m-0">{withdrawModal.error}</p>
                  )}
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setWithdrawModal(null)}
                      className="px-4 py-2 rounded-xl bg-slate-100 text-xs font-bold border-none cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={withdrawModal.loading}
                      className="px-4 py-2 rounded-xl bg-rose-700 text-white text-xs font-bold border-none cursor-pointer"
                    >
                      {withdrawModal.loading ? 'Saving...' : 'Confirm'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </div>
      )}

      {/* CHILD DEVELOPMENT MONITORING */}
      {activeTab === 'child_development' && (
        <TeacherChildDevelopment
          teacherProfile={profile}
          teacherBarangay={myBarangay}
          cdcName={myCdcName}
          learners={myLearners}
          onRefreshLearners={loadMyLearners}
        />
      )}

      {/* UPLOADED MATERIALS — Concise & Easy to Navigate, Based Strictly on MSWD Assigned Topics */}
      {activeTab === 'upload' && (
        <div className="space-y-4">
          {/* Header Card */}
          <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-900 text-xs font-bold">
                <IconMaterials className="w-3.5 h-3.5 text-amber-700" />
                <span>MSWD Topic Compliance &amp; Student Activity Publishing</span>
              </div>
              <h3 className="text-xl font-bold text-slate-900 m-0 mt-1.5 tracking-tight">
                Uploaded Materials &amp; Complied Activities
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                1. Select an MSWD-assigned topic to upload • 2. MSWD views &amp; decides (Approve / Reject) • 3. Post approved activity to Student Dashboard.
              </p>
            </div>

            <button
              type="button"
              onClick={handleOpenNewUpload}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs shadow-xs transition-colors self-start sm:self-auto cursor-pointer shrink-0"
            >
              <IconUpload className="w-4 h-4" />
              <span>Upload for MSWD Topic</span>
            </button>
          </div>

          {/* Concise MSWD Assigned Topics Bar — 1-Click Upload per MSWD Topic */}
          <div className="bg-white p-4 rounded-2xl border border-amber-200 shadow-xs space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <Icon name="push-pin" size={14} className="text-amber-700" />
                <span>MSWD Assigned Topics for You ({mswdTopicChoices.length})</span>
              </div>
              <span className="text-[11px] text-slate-500">
                Click any MSWD topic below to immediately upload your complied activity:
              </span>
            </div>

            {mswdTopicChoices.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {mswdTopicChoices.map((c) => {
                  const alreadyComplied = combinedUploadedMaterials.some(
                    (m) =>
                      (c.assignmentId && m.assignment_id === c.assignmentId) ||
                      (m.sub_theme && m.sub_theme.toLowerCase() === c.subTheme.toLowerCase())
                  );
                  return (
                    <button
                      key={c.choiceKey}
                      type="button"
                      onClick={() => {
                        handleRemoveSelectedFile();
                        handleSelectMswdTopicChoice(c);
                        setUploadMsg({ text: '', type: '' });
                        setIsUploadModalOpen(true);
                      }}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer flex items-center gap-1.5 ${alreadyComplied
                        ? 'bg-emerald-50 border-emerald-300 text-emerald-900 hover:bg-emerald-100'
                        : 'bg-amber-50/70 border-amber-300 text-amber-950 hover:bg-amber-100'
                        }`}
                    >
                      <Icon name={alreadyComplied ? 'check' : 'upload'} size={13} />
                      <span>
                        {c.week}: {c.subTheme}
                      </span>
                      <span className="text-[10px] opacity-75">
                        ({c.level} • Q{c.quarter})
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 flex items-center justify-between gap-3">
                <span>
                  No topic has been assigned by MSWD yet. Curriculum Guide topics are hidden until MSWD assigns a topic to you.
                </span>
                <button
                  type="button"
                  onClick={() => setActiveTab('assigned_topics')}
                  className="text-xs font-bold text-accent hover:underline shrink-0 cursor-pointer"
                >
                  Check Assigned Topics →
                </button>
              </div>
            )}
          </div>

          {/* Toast Notification for Delete / Retrieve */}
          {teacherToast && (
            <div className="p-3 rounded-2xl bg-slate-900 text-white text-xs font-bold flex items-center justify-between gap-3 shadow-md">
              <span>{teacherToast.message}</span>
              <div className="flex items-center gap-2 shrink-0">
                {teacherToast.undoAction && (
                  <button
                    type="button"
                    onClick={() => {
                      teacherToast.undoAction();
                      setTeacherToast(null);
                    }}
                    className="px-3 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white font-extrabold text-xs cursor-pointer inline-flex items-center gap-1"
                  >
                    <Icon name="restore" size={12} />
                    <span>Retrieve / Undo</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setTeacherToast(null)}
                  aria-label="Dismiss notification"
                  className="text-slate-300 hover:text-white cursor-pointer px-1 inline-flex items-center justify-center"
                >
                  <Icon name="close" size={14} />
                </button>
              </div>
            </div>
          )}

          {/* Concise Status Navigation Pills + Search */}
          <div className="p-3.5 bg-white border border-slate-200 rounded-2xl flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                {
                  key: 'all',
                  icon: null,
                  label: 'All',
                  count: combinedUploadedMaterials.filter((m) => !m.is_deleted).length,
                },
                {
                  key: 'pending',
                  icon: 'clock',
                  label: 'Pending MSWD',
                  count: combinedUploadedMaterials.filter((m) => !m.is_deleted && m.status === 'Pending Review').length,
                },
                {
                  key: 'approved',
                  icon: 'check-circle',
                  label: 'MSWD Approved',
                  count: combinedUploadedMaterials.filter((m) => !m.is_deleted && m.status === 'Approved').length,
                },
                {
                  key: 'posted',
                  icon: 'rocket',
                  label: 'Posted to Students',
                  count: combinedUploadedMaterials.filter((m) => !m.is_deleted && m.posted_to_students).length,
                },
                {
                  key: 'rejected',
                  icon: 'x-circle',
                  label: 'Rejected',
                  count: combinedUploadedMaterials.filter((m) => !m.is_deleted && m.status === 'Rejected').length,
                },
                {
                  key: 'deleted',
                  icon: 'restore',
                  label: 'Deleted / Retrieve',
                  count: combinedUploadedMaterials.filter((m) => m.is_deleted).length,
                },
              ].map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setUploadedFilterStatus(tab.key)}
                  className={`px-3 py-1.5 rounded-xl font-bold transition-all cursor-pointer flex items-center gap-1.5 ${uploadedFilterStatus === tab.key
                    ? tab.key === 'deleted'
                      ? 'bg-rose-600 text-white shadow-2xs'
                      : 'bg-slate-900 text-white shadow-2xs'
                    : tab.key === 'deleted'
                      ? 'bg-rose-50 text-rose-800 hover:bg-rose-100 border border-rose-200'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                >
                  {tab.icon && <Icon name={tab.icon} size={13} />}
                  <span>{tab.label}</span>
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-[10px] ${uploadedFilterStatus === tab.key
                      ? 'bg-white/20 text-white'
                      : tab.key === 'deleted'
                        ? 'bg-rose-200/70 text-rose-900'
                        : 'bg-slate-200 text-slate-700'
                      }`}
                  >
                    {tab.count}
                  </span>
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <div className="relative min-w-[210px] flex-1">
                <input
                  type="text"
                  placeholder="Search complied activity or topic..."
                  value={uploadedSearch}
                  onChange={(e) => setUploadedSearch(e.target.value)}
                  className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs outline-none focus:border-slate-800"
                />
                <IconSearch className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              </div>

              {(uploadedFilterStatus !== 'all' || uploadedSearch) && (
                <button
                  type="button"
                  onClick={() => {
                    setUploadedFilterStatus('all');
                    setUploadedFilterLevel('all');
                    setUploadedFilterQuarter('all');
                    setUploadedFilterType('all');
                    setUploadedSearch('');
                  }}
                  className="text-xs text-accent hover:underline font-bold cursor-pointer px-2"
                >
                  Reset
                </button>
              )}
            </div>
          </div>

          {/* Applicable File Size Limits Indicator Banner */}
          <div className="px-4 py-2.5 rounded-xl bg-amber-50/90 border border-amber-200/90 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <Icon name="ruler" size={14} className="shrink-0" />
              <span className="font-bold">Applicable File Size Limits for Posting &amp; Submitting Activities:</span>
              <span className="font-semibold">Images (PNG/JPG/WebP/GIF): Max 10 MB</span>
              <span>•</span>
              <span className="font-semibold">Files/Docs (PDF/Word/PPT): Max 15 MB</span>
              <span>•</span>
              <span className="font-semibold">Videos (MP4/WebM/MOV): Max 50 MB</span>
            </div>
            <span className="text-[11px] font-bold text-emerald-800 bg-emerald-100/80 px-2.5 py-0.5 rounded-full inline-flex items-center gap-1">
              <Icon name="eye" size={12} />
              <span>All Files, Images &amp; Videos Viewable Before &amp; After Checking</span>
            </span>
          </div>

          {/* Uploaded Materials Table */}
          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                    <th className="px-4 py-3">Complied Activity &amp; MSWD Topic</th>
                    <th className="px-4 py-3">Level &amp; Week</th>
                    <th className="px-4 py-3 text-center">MSWD Decision</th>
                    <th className="px-4 py-3 text-center">Student Dashboard</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredUploadedMaterials.map((m) => {
                    const isApproved = m.status === 'Approved' || m.verified_by_mswd;
                    const isRejected = m.status === 'Rejected';
                    const isVidMat = isVideoItem({
                      url: m.content_url,
                      file_name: m.file_name,
                      file_type: m.file_type,
                      type: m.type,
                    });

                    return (
                      <tr key={m.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="px-4 py-3.5">
                          <div className="font-bold text-slate-900 text-xs flex items-center gap-1.5">
                            {isVidMat && <Icon name="film" size={14} className="text-purple-700 shrink-0" title="Video Lesson" />}
                            <span>{m.title}</span>
                          </div>
                          {m.sub_theme && (
                            <div className="text-[11px] text-amber-900 font-semibold mt-0.5">
                              MSWD Topic: {m.sub_theme}
                            </div>
                          )}
                          {m.file_name && (
                            <div className="text-[11px] text-blue-700 font-medium mt-1 flex items-center gap-1">
                              <Icon name={isVidMat ? 'film' : 'paperclip'} size={12} className="shrink-0" />
                              <span className="font-semibold">{m.file_name}</span>
                              {m.file_size && <span className="text-slate-400">({m.file_size})</span>}
                            </div>
                          )}
                          {m.content_text && (
                            <div className="text-[11px] text-slate-500 mt-0.5 line-clamp-1">
                              {m.content_text}
                            </div>
                          )}
                          {m.mswd_comments && (
                            <div className="mt-1.5 p-2 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-900 flex items-start gap-1.5">
                              <Icon name="comment" size={13} className="mt-0.5 shrink-0" />
                              <span><span className="font-bold">MSWD Note:</span> {m.mswd_comments}</span>
                            </div>
                          )}
                          {m.revision_notes && (
                            <div className="mt-1.5 p-2 rounded-lg bg-rose-50 border border-rose-200 text-[11px] text-rose-900 flex items-start gap-1.5">
                              <Icon name="warning" size={13} className="mt-0.5 shrink-0" />
                              <span><span className="font-bold">MSWD Rejection / Revision Note:</span> {m.revision_notes}</span>
                            </div>
                          )}
                        </td>

                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <div className="flex flex-col gap-1">
                            <span
                              className={`inline-block px-2 py-0.5 rounded text-[10.5px] font-bold w-fit ${m.level?.toLowerCase().includes('pre-k1')
                                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                : 'bg-blue-50 text-blue-800 border border-blue-200'
                                }`}
                            >
                              {m.level?.toUpperCase().includes('PRE-K') ? m.level : 'Pre-K1'}
                            </span>
                            <span className="text-[11px] font-semibold text-slate-700">
                              Q{m.quarter} • {m.week}
                            </span>
                          </div>
                        </td>

                        <td className="px-4 py-3.5 text-center whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold ${isApproved
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-300'
                              : isRejected
                                ? 'bg-rose-50 text-rose-800 border border-rose-300'
                                : 'bg-amber-50 text-amber-800 border border-amber-300'
                              }`}
                          >
                            <Icon name={isApproved ? 'check-circle' : isRejected ? 'x-circle' : 'clock'} size={12} />
                            <span>
                              {isApproved
                                ? 'Approved by MSWD'
                                : isRejected
                                  ? 'Rejected by MSWD'
                                  : 'Pending MSWD Decision'}
                            </span>
                          </span>
                        </td>

                        <td className="px-4 py-3.5 text-center whitespace-nowrap">
                          {isApproved ? (
                            m.posted_to_students ? (
                              <div className="inline-flex flex-col items-center gap-0.5">
                                <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-blue-50 text-blue-800 border border-blue-200 inline-flex items-center gap-1">
                                  <Icon name="rocket" size={12} />
                                  <span>Posted to Student Dashboard</span>
                                </span>
                                <span className="text-[10px] text-slate-500 font-semibold">
                                  Target: {m.target_student_name || 'All Class Learners'}
                                </span>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleOpenPostToStudentModal(m)}
                                className="px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-[11px] shadow-2xs transition-colors cursor-pointer inline-flex items-center gap-1"
                              >
                                <Icon name="upload" size={12} />
                                <span>Post to Student Dashboard</span>
                              </button>
                            )
                          ) : isRejected ? (
                            <span className="text-[11px] text-rose-600 font-semibold">
                              Cannot post (Rejected)
                            </span>
                          ) : (
                            <span className="text-[11px] text-slate-400 font-medium">
                              Locked until MSWD approves
                            </span>
                          )}
                        </td>

                        <td className="px-4 py-3.5 text-right whitespace-nowrap">
                          <div className="flex items-center justify-end gap-1.5">
                            {!m.is_deleted && isApproved && m.posted_to_students && (
                              <button
                                type="button"
                                onClick={() => handleOpenPostToStudentModal(m)}
                                className="px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-800 text-xs font-bold transition-colors cursor-pointer"
                                title="Change target student or repost"
                              >
                                Target Student
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                handleOpenPreviewModal({
                                  kind: 'material',
                                  materialObj: m,
                                  title: m.title,
                                  subtitle: m.sub_theme
                                    ? `MSWD Topic: ${m.sub_theme} (${m.level || 'Pre-K1'} • Q${m.quarter} ${m.week})`
                                    : `${m.level || 'Pre-K1'} • Q${m.quarter} ${m.week}`,
                                  description: m.content_text || '',
                                  fileUrl: m.content_url || null,
                                  fileName: m.file_name || m.title,
                                  fileType: m.file_type || m.type?.toUpperCase() || 'FILE',
                                  fileSize: m.file_size || '',
                                  status: m.status,
                                  postedToStudents: m.posted_to_students,
                                  targetStudentName: m.target_student_name,
                                })
                              }
                              className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-bold transition-colors inline-flex items-center gap-1 cursor-pointer"
                              title="View or Play Uploaded Activity File, Image, or Video"
                            >
                              <Icon name={isVidMat ? 'play' : 'eye'} size={12} />
                              <span>{isVidMat ? 'Play / View' : 'View'}</span>
                            </button>

                            {!m.is_deleted ? (
                              <button
                                type="button"
                                onClick={() => handleDeleteMaterial(m)}
                                className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold transition-colors cursor-pointer inline-flex items-center gap-1"
                                title="Delete activity (can be retrieved from Deleted / Retrieve tab)"
                              >
                                <Icon name="trash" size={12} />
                                <span>Delete</span>
                              </button>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleRetrieveMaterial(m)}
                                  className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-colors cursor-pointer inline-flex items-center gap-1"
                                  title="Retrieve and restore this deleted activity"
                                >
                                  <Icon name="restore" size={12} />
                                  <span>Retrieve</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handlePermanentDeleteMaterial(m)}
                                  className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition-colors cursor-pointer inline-flex items-center gap-1"
                                  title="Permanently delete this activity"
                                >
                                  <Icon name="trash" size={12} />
                                  <span>Delete Forever</span>
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {filteredUploadedMaterials.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                        <div className="w-10 h-10 rounded-xl bg-slate-100 border border-slate-200 text-slate-400 flex items-center justify-center mx-auto mb-1.5">
                          <Icon name="folder-open" size={20} />
                        </div>
                        <div className="font-semibold text-xs">No uploaded activities match your filter</div>
                        <div className="text-[11px] text-slate-400 mt-0.5">
                          Select an MSWD-assigned topic above to upload your complied activity.
                        </div>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ANNOUNCEMENTS */}
      {activeTab === 'announcements' && (
        <div className={cardBox}>
          <div className="mb-3">
            <h3 className={`${cardBoxTitle} mb-0.5`}>Post Announcement to Student Dashboard</h3>
            <p className="text-xs text-slate-500 m-0">
              Send an announcement to all class learners in your Daycare Center or directly to a specific student&apos;s dashboard.
            </p>
          </div>

          <label className={label}>Target Student / Recipient</label>
          <select
            value={annTargetStudentId}
            onChange={(e) => setAnnTargetStudentId(e.target.value)}
            className={input}
          >
            <option value="all">
              All Class Learners ({myCdcName || profile?.cdc_name || 'My Daycare Center'})
            </option>
            {myLearners.map((l) => {
              const sName = l.studentDisplayName || cleanStudentName(l.full_name) || l.full_name;
              return (
                <option key={l.id} value={l.id}>
                  Specific Student: {sName}
                </option>
              );
            })}
          </select>

          <label className={label}>Title</label>
          <input
            type="text"
            placeholder="e.g. Attention Parents / No classes tomorrow"
            value={annTitle}
            onChange={(e) => setAnnTitle(e.target.value)}
            className={input}
          />
          <label className={label}>Message</label>
          <textarea
            placeholder="Write the announcement details here..."
            value={annMessage}
            onChange={(e) => setAnnMessage(e.target.value)}
            className={`${input} min-h-[70px] resize-y`}
          />
          <button onClick={postAnnouncement} className={btnPrimary}>
            Post Announcement
          </button>
          {annStatusMsg.text && (
            <p className={annStatusMsg.type === 'error' ? msgError : msgOk}>{annStatusMsg.text}</p>
          )}

          <h3 className={`${cardBoxTitle} mt-7`}>Recent Announcements</h3>
          <div className="overflow-x-auto">
            <table className={table}>
              <thead>
                <tr>
                  <th className={th}>Title</th>
                  <th className={th}>Message</th>
                  <th className={th}>Target Student / Recipient</th>
                  <th className={th}>Posted</th>
                  <th className={th}></th>
                </tr>
              </thead>
              <tbody>
                {announcements.length === 0 ? (
                  <tr>
                    <td colSpan={5} className={`${td} text-center text-slate-400 py-5`}>
                      No announcements posted yet.
                    </td>
                  </tr>
                ) : (
                  announcements.map((a) => (
                    <tr key={a.id}>
                      <td className={`${td} font-bold text-slate-900`}>{a.title}</td>
                      <td className={`${td} max-w-[320px]`}>{a.message}</td>
                      <td className={td}>
                        {a.target_student_id && a.target_student_id !== 'all' ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                            <Icon name="target" size={12} />
                            <span>{a.target_student_name || 'Specific Student'}</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                            <Icon name="users" size={12} />
                            <span>{a.target_student_name || 'All Class Learners'}</span>
                          </span>
                        )}
                      </td>
                      <td className={td}>
                        {a.created_at ? new Date(a.created_at).toLocaleDateString() : 'Recent'}
                      </td>
                      <td className={td}>
                        <button
                          onClick={() => deleteAnnouncement(a)}
                          aria-label="Delete announcement"
                          className={`${delBtn} inline-flex items-center justify-center`}
                        >
                          <Icon name="close" size={14} />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUBMISSIONS */}
      {activeTab === 'submissions' && (
        <div className="space-y-3">
          {curriculumSubmissionsError && (
            <div className="px-4 py-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-800 flex items-center justify-between gap-3">
              <span>{curriculumSubmissionsError}</span>
              <button
                type="button"
                onClick={() => loadCurriculumProgressData()}
                className="px-3 py-1 rounded-lg bg-white border border-rose-300 text-rose-800 font-bold cursor-pointer shrink-0"
              >
                Retry
              </button>
            </div>
          )}
          <TeacherSubmissionsCheckingPanel
            curriculumSubmissions={curriculumSubmissions}
            curriculumLoading={curriculumSubmissionsLoading}
            legacySubmissions={submissions}
            submissionFilter={submissionFilter}
            setSubmissionFilter={setSubmissionFilter}
            onOpenLegacyPreview={handleOpenPreviewModal}
            onMarkLegacyChecked={markChecked}
            teacherToast={teacherToast}
            setTeacherToast={setTeacherToast}
            onRefreshAll={() => {
              loadSubmissions();
              loadProgress();
              return loadCurriculumProgressData();
            }}
            tableClasses={{ cardBox, cardBoxTitle, table, th, td, pillClass, btnSmall }}
          />
        </div>
      )}

      {/* PROGRESS */}
      {activeTab === 'progress' && (
        <div className="space-y-5">
          {/* Curriculum Topic Mastery Overview */}
          <div className={cardBox}>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div>
                <h3 className={`${cardBoxTitle} mb-0`}>Class Topic Mastery Summary</h3>
                <p className="text-xs text-slate-500 m-0">
                  Average topic ratings computed from checked child submissions across your class.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('submissions')}
                className="px-3 py-1.5 rounded-xl bg-[#1E3F2B] text-white font-bold text-xs border-none cursor-pointer"
              >
                Check &amp; Rate Submissions →
              </button>
            </div>
            {(classProgressSummary?.topic_averages || []).length === 0 ? (
              <p className="text-xs text-slate-500 m-0">
                No rated skills yet. Rate a child&apos;s submitted activity under Check Submissions to see topic progress here.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {classProgressSummary.topic_averages.map((t) => {
                  const meta = getSkillLevelMeta(String(t.avg_level_label || '').toLowerCase().replace(/\s+/g, '_'));
                  return (
                    <div key={t.topic_id} className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 space-y-2 text-xs">
                      <div className="font-bold text-slate-900">{t.topic_title}</div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] text-slate-500">
                          {t.quarter ? `Q${t.quarter} • ` : ''}{t.learners_rated} rated
                        </span>
                        <span className={`px-2 py-0.5 rounded-full border text-[11px] font-bold ${meta.badgeClass}`}>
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

          <div className={cardBox}>
            <h3 className={cardBoxTitle}>Student Activity Progress</h3>
            <div className="overflow-x-auto">
              <table className={table}>
                <thead>
                  <tr>
                    <th className={th}>Student</th>
                    <th className={th}>Submitted</th>
                    <th className={th}>Checked</th>
                  </tr>
                </thead>
                <tbody>
                  {progressRows.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="px-4 py-8 text-center text-sm text-slate-500">
                        No learners recorded yet for this Child Development Center.
                      </td>
                    </tr>
                  ) : (
                    progressRows.map((r) => (
                      <tr key={r.id}>
                        <td className={td}>{r.name}</td>
                        <td className={td}>{r.submitted}</td>
                        <td className={td}>{r.checked}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* MY PROFILE — Simplified & Volunteer-Friendly for Child Development Workers */}
      {activeTab === 'reports' && (
        <Reports
          userRole="teacher"
          learners={myLearners}
          activityReports={combinedUploadedMaterials}
        />
      )}

      {activeTab === 'profile' && (
        <div className="space-y-6">
          <div className="bg-white p-5 sm:p-6 rounded-2xl border border-card-border shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="w-16 h-16 rounded-2xl bg-[#FFF5EE] border border-accent/20 text-accent flex items-center justify-center font-bold shadow-xs shrink-0">
                <Icon name="teachers" size={30} />
              </div>
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-xl font-bold text-slate-900 m-0">
                    Teacher {cleanTeacherDisplayName(myFullName || profile?.full_name || '') || 'Child Development Worker'}
                  </h3>
                  <span className="text-[10.5px] px-2.5 py-0.5 rounded-full font-bold bg-[#DCEBDD] text-[#2E6B38] border border-emerald-300">
                    Child Development Worker (CDW)
                  </span>
                </div>
                <div className="text-xs text-slate-500">
                  <span>Community Volunteer Educator • Municipality of Manolo Fortich</span>
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#8C6200] bg-[#FFF3D6] px-2.5 py-0.5 rounded-md">
                    <IconBuilding className="w-3 h-3 text-amber-700" />
                    <span>{myCdcName || 'Child Development Center'}</span>
                  </span>
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-600 bg-slate-100 px-2.5 py-0.5 rounded-md">
                    <IconPin className="w-3 h-3 text-slate-500" />
                    <span>Brgy. {myBarangay || 'Manolo Fortich'}</span>
                  </span>
                </div>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-amber-50/80 border border-amber-200 text-xs text-amber-900 max-w-sm">
              <span className="font-bold flex items-center gap-1.5 text-amber-900 mb-1">
                <Icon name="flower" size={14} />
                <span>Teacher Profile &amp; MSWD Sync</span>
              </span>
              Keep your full name, phone number, and assigned Day Care Center accurate. Saving your profile automatically updates the MSWDO Admin Dashboard.
            </div>
          </div>

          <NotificationEmailSettings userId={currentUserId} role="teacher" />

          {profileMsg.text && (
            <div
              className={`p-4 rounded-2xl text-xs font-bold flex items-center justify-between shadow-xs animate-fadeIn ${profileMsg.type === 'error'
                ? 'bg-rose-50 border border-rose-300 text-rose-800'
                : 'bg-[#DCEBDD] border border-emerald-300 text-[#2E6B38]'
                }`}
            >
              <div className="flex items-center gap-2">
                <Icon name={profileMsg.type === 'error' ? 'warning' : 'check-circle'} size={16} />
                <span>{profileMsg.text}</span>
              </div>
              <button
                type="button"
                onClick={() => setProfileMsg({ text: '', type: '' })}
                aria-label="Dismiss profile message"
                className="text-slate-500 hover:text-slate-900 font-bold px-2 cursor-pointer inline-flex items-center justify-center"
              >
                <Icon name="close" size={14} />
              </button>
            </div>
          )}

          <form onSubmit={handleSaveTeacherProfile} className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div className="bg-white p-5 rounded-2xl border border-card-border shadow-xs space-y-4">
                <div className="border-b border-slate-100 pb-3">
                  <h4 className="font-fraunces text-base font-bold text-slate-900 m-0 flex items-center gap-2">
                    <Icon name="user" size={16} className="text-accent" />
                    <span>1. Personal Details</span>
                  </h4>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Your full name and contact number for MSWDO and parent communication.
                  </p>
                </div>

                <div className="space-y-3.5 text-xs">
                  <div>
                    <label className="font-bold text-slate-800 block mb-1">
                      Full Legal Name <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={myFullName}
                      onChange={(e) => setMyFullName(e.target.value)}
                      placeholder="e.g. Juliet Paduhilag Pastrano"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-[#FFFDF8] font-bold text-slate-800 outline-none focus:border-accent text-sm"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="font-bold text-slate-800">
                        Mobile / Phone Number <span className="text-red-500">*</span>
                      </label>
                      {myContact && (
                        <button
                          type="button"
                          onClick={() => setMyContact('')}
                          className="text-[10.5px] text-rose-600 hover:underline cursor-pointer inline-flex items-center gap-0.5"
                        >
                          <Icon name="close" size={11} />
                          <span>Clear</span>
                        </button>
                      )}
                    </div>
                    <input
                      type="text"
                      required
                      value={myContact}
                      onChange={(e) => setMyContact(e.target.value)}
                      placeholder="e.g. 0917-889-2345"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-[#FFFDF8] font-semibold text-slate-800 outline-none focus:border-accent font-mono text-sm"
                    />
                  </div>

                  <div>
                    <label className="font-bold text-slate-800 block mb-1">
                      Email Address (Account Login)
                    </label>
                    <input
                      type="email"
                      value={myEmail}
                      onChange={(e) => setMyEmail(e.target.value)}
                      placeholder="e.g. teacher@earlylearn.ph"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-slate-50 font-medium text-slate-700 outline-none focus:border-accent"
                    />
                  </div>
                </div>
              </div>

              <div className="bg-white p-5 rounded-2xl border border-card-border shadow-xs space-y-4">
                <div className="border-b border-slate-100 pb-3">
                  <h4 className="font-fraunces text-base font-bold text-slate-900 m-0 flex items-center gap-2">
                    <Icon name="school" size={16} className="text-accent" />
                    <span>2. Assigned Day Care Center &amp; Barangay</span>
                  </h4>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    The barangay and Child Development Center where you teach.
                  </p>
                </div>

                <div className="space-y-3.5 text-xs">
                  <div>
                    <label className="font-bold text-slate-800 block mb-1">
                      Assigned Barangay <span className="text-red-500">*</span>
                    </label>
                    <select
                      value={myBarangay}
                      onChange={(e) => {
                        const newBrgy = e.target.value;
                        setMyBarangay(newBrgy);
                        const matchingCdcs = dbCdcs.filter(
                          (c) => c.barangay?.toLowerCase() === newBrgy?.toLowerCase()
                        );
                        if (matchingCdcs.length > 0) {
                          setMyCdcName(matchingCdcs[0].name);
                          setMyCdcId(matchingCdcs[0].id);
                          setCustomCdcMode(false);
                        } else if (newBrgy) {
                          setMyCdcName(`${newBrgy} Child Development Center`);
                          setMyCdcId(null);
                        }
                      }}
                      required
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-[#FFFDF8] font-bold text-slate-800 outline-none focus:border-accent cursor-pointer text-sm"
                    >
                      <option value="">-- Select Barangay --</option>
                      {barangays.map((b) => (
                        <option key={b} value={b}>
                          Barangay {b}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="font-bold text-slate-800">
                        Child Development Center (CDC) <span className="text-red-500">*</span>
                      </label>
                      <button
                        type="button"
                        onClick={() => setCustomCdcMode(!customCdcMode)}
                        className="text-[10.5px] text-accent font-bold hover:underline cursor-pointer inline-flex items-center gap-1"
                      >
                        {customCdcMode ? (
                          <span>← Select from List</span>
                        ) : (
                          <>
                            <Icon name="plus" size={11} />
                            <span>Enter Custom Center</span>
                          </>
                        )}
                      </button>
                    </div>

                    {!customCdcMode ? (
                      <select
                        value={myCdcName || ''}
                        onChange={(e) => {
                          const val = e.target.value;
                          setMyCdcName(val);
                          const found = dbCdcs.find((c) => c.name === val);
                          if (found) setMyCdcId(found.id);
                        }}
                        required
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-[#FFFDF8] font-bold text-slate-800 outline-none focus:border-accent cursor-pointer text-sm"
                      >
                        <option value="">-- Select Child Development Center --</option>
                        {dbCdcs
                          .filter(
                            (c) => !myBarangay || c.barangay?.toLowerCase() === myBarangay?.toLowerCase()
                          )
                          .map((c) => (
                            <option key={c.id} value={c.name}>
                              {c.name}
                            </option>
                          ))}
                        {myBarangay && (
                          <optgroup label="Other Centers in Manolo Fortich">
                            {dbCdcs
                              .filter(
                                (c) => c.barangay?.toLowerCase() !== myBarangay?.toLowerCase()
                              )
                              .map((c) => (
                                <option key={c.id} value={c.name}>
                                  {c.name} (Brgy. {c.barangay})
                                </option>
                              ))}
                          </optgroup>
                        )}
                      </select>
                    ) : (
                      <input
                        type="text"
                        required
                        placeholder="e.g. Sitio Impahanong Child Development Center"
                        value={customCdcInput}
                        onChange={(e) => setCustomCdcInput(e.target.value)}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-[#FFFDF8] font-bold text-slate-800 outline-none focus:border-accent text-sm"
                      />
                    )}
                  </div>

                  <div>
                    <label className="font-bold text-slate-800 block mb-1">
                      Class Schedule / Short Note
                    </label>
                    <textarea
                      rows={2}
                      value={myBio}
                      onChange={(e) => setMyBio(e.target.value)}
                      placeholder="e.g. Monday to Friday: Morning Session 8:00 AM - 10:30 AM"
                      className="w-full px-3.5 py-2 rounded-xl border border-slate-300 bg-[#FFFDF8] font-medium text-slate-800 outline-none focus:border-accent resize-none text-xs leading-relaxed"
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <button
                type="button"
                onClick={loadMyProfile}
                className="px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs shadow-xs transition-colors cursor-pointer flex items-center gap-1.5"
              >
                <IconRefresh className="w-3.5 h-3.5" />
                <span>Reset</span>
              </button>

              <button
                type="submit"
                disabled={profileSaving}
                className="px-6 py-3 rounded-xl bg-accent hover:bg-[#B5673C] text-white font-bold text-xs sm:text-sm shadow-md transition-all cursor-pointer flex items-center gap-2 hover:scale-[1.01]"
              >
                <Icon name="save" className="w-4 h-4 shrink-0" />
                <span>
                  {profileSaving ? 'Saving Profile...' : 'Save Profile'}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* POST APPROVED ACTIVITY TO SPECIFIC STUDENT DASHBOARD MODAL */}
      {postingMaterial && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 max-w-md w-full p-5 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div>
                <span className="inline-flex items-center gap-1 text-[10.5px] font-bold uppercase tracking-wider text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                  <Icon name="check-circle" className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>Approved by MSWD</span>
                </span>
                <h3 className="text-base font-bold text-slate-900 m-0 mt-1">
                  Post Activity to Student Dashboard
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPostingMaterial(null)}
                className="p-1 rounded-md text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <IconClose className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmPostToStudent} className="space-y-4 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                <div className="font-bold text-slate-900 text-xs">{postingMaterial.title}</div>
                <div className="text-[11px] text-amber-900 font-semibold">
                  Topic: {postingMaterial.sub_theme || postingMaterial.theme || 'MSWD Assigned Topic'} ({postingMaterial.level} • Q{postingMaterial.quarter} {postingMaterial.week})
                </div>
              </div>

              <div>
                <label className="font-bold text-slate-800 block mb-1.5">
                  Select Target Student Dashboard:
                </label>
                <select
                  value={selectedTargetStudentId}
                  onChange={(e) => setSelectedTargetStudentId(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white font-bold text-slate-900 outline-none focus:border-slate-900"
                >
                  <option value="all">
                    All Learners in My CDC ({myCdcName || 'My Class'}) — {myLearners.length} Enrolled
                  </option>
                  {myLearners.map((learner) => (
                    <option key={learner.id} value={learner.id}>
                      {cleanStudentName(learner.full_name)}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-slate-500 mt-1.5 mb-0">
                  Choose whether to post this MSWD-approved activity to a specific learner&apos;s Student Dashboard or to all learners in your assigned CDC class.
                </p>
              </div>

              {postModalMsg.text && (
                <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 font-bold text-xs">
                  {postModalMsg.text}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setPostingMaterial(null)}
                  className="px-3.5 py-2 rounded-xl border border-slate-300 hover:bg-slate-50 text-slate-700 font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold shadow-xs cursor-pointer flex items-center gap-1.5"
                >
                  <Icon name="rocket" className="w-4 h-4 shrink-0" />
                  <span>Post to Student Dashboard</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* IN-APP ACTIVITY & FILE VIEWER MODAL (View / Play File, Image, or Video Before & After Checking) */}
      {previewModalItem && (() => {
        const fUrl = previewModalItem.fileUrl || '';
        const fName = previewModalItem.fileName || '';
        const fType = (previewModalItem.fileType || '').toUpperCase();
        const rawCandidate = previewBlobUrl || fUrl;
        const displayUrl =
          rawCandidate && !rawCandidate.startsWith('idb://') && !rawCandidate.startsWith('sbchunk://')
            ? rawCandidate
            : '';
        const embedUrl = getEmbeddedVideoUrl(displayUrl);

        const isImg = isImageItem({ url: displayUrl || fUrl, file_name: fName, file_type: fType });
        const isVid = Boolean(embedUrl) || isVideoItem({ url: displayUrl || fUrl, file_name: fName, file_type: fType });
        const isPdf = isPdfItem({ url: displayUrl || fUrl, file_name: fName, file_type: fType });

        return (
          <div
            className="fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-4"
            onClick={handleClosePreviewModal}
          >
            <div
              className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-2xl w-full max-h-[90vh] overflow-y-auto p-5 sm:p-6 space-y-4"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
                <div>
                  <span className="inline-flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wider text-emerald-800 bg-emerald-50 px-2.5 py-0.5 rounded border border-emerald-200">
                    <Icon name={previewModalItem.kind === 'submission' ? 'clipboard' : 'folder'} className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                    <span>
                      {previewModalItem.kind === 'submission'
                        ? 'Student Activity Submission (Viewable Before & After Checking)'
                        : 'Teacher Uploaded Material'}
                    </span>
                  </span>
                  <h3 className="text-base sm:text-lg font-bold text-slate-900 m-0 mt-1.5">
                    {previewModalItem.title}
                  </h3>
                  {previewModalItem.subtitle && (
                    <div className="text-xs font-semibold text-amber-900 mt-0.5">
                      {previewModalItem.subtitle}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={handleClosePreviewModal}
                  className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 cursor-pointer shrink-0"
                >
                  <IconClose className="w-5 h-5" />
                </button>
              </div>

              {previewModalItem.description && (
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs sm:text-sm text-slate-800 leading-relaxed">
                  <div className="text-[10.5px] font-bold text-slate-500 uppercase mb-1">
                    {previewModalItem.kind === 'submission'
                      ? "Student's Answer / Comment:"
                      : 'Activity Instructions / Description:'}
                  </div>
                  <div>{previewModalItem.description}</div>
                </div>
              )}

              {(displayUrl || fUrl || fName) ? (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5 min-w-0">
                      <Icon name={isVid ? 'film' : 'paperclip'} size={14} className="shrink-0" />
                      <span className="truncate">{fName || 'Attached File'}</span>
                      {previewModalItem.fileSize && (
                        <span className="text-slate-400">({previewModalItem.fileSize})</span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleOpenInNewTabOrDownload(fUrl, fName, 'view', previewModalItem.title)}
                        className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer flex items-center gap-1"
                      >
                        <Icon name="external-link" size={13} />
                        <span>Open in New Tab</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenInNewTabOrDownload(fUrl, fName, 'download', previewModalItem.title)}
                        className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 text-xs font-bold cursor-pointer flex items-center gap-1"
                      >
                        <Icon name="download" size={13} />
                        <span>Download</span>
                      </button>
                    </div>
                  </div>

                  {embedUrl ? (
                    <iframe
                      src={embedUrl}
                      title={fName || previewModalItem.title}
                      className="w-full rounded-xl aspect-video border border-slate-200 bg-black"
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                      allowFullScreen
                    />
                  ) : isVid ? (
                    displayUrl ? (
                      <video
                        key={displayUrl}
                        controls
                        playsInline
                        preload="auto"
                        src={displayUrl}
                        onLoadedMetadata={(e) => {
                          try {
                            if (e.currentTarget.currentTime === 0) {
                              e.currentTarget.currentTime = 0.05;
                            }
                          } catch { }
                        }}
                        className="w-full rounded-xl aspect-video border border-slate-200 bg-black"
                      >
                        Your browser does not support HTML5 video playback.
                      </video>
                    ) : (
                      <div className="p-6 text-center bg-slate-900 text-white rounded-xl border border-slate-700 space-y-2">
                        <div className="flex justify-center">
                          <Icon name="film" size={26} />
                        </div>
                        <div className="text-xs font-bold">Loading video stream...</div>
                      </div>
                    )
                  ) : isImg ? (
                    <div className="rounded-xl overflow-hidden border border-slate-200 bg-white p-2">
                      <img
                        src={displayUrl}
                        alt={fName || previewModalItem.title}
                        className="w-full max-h-[460px] object-contain mx-auto block"
                      />
                    </div>
                  ) : isPdf ? (
                    <iframe
                      src={displayUrl}
                      title={fName || previewModalItem.title}
                      className="w-full h-[460px] rounded-xl border border-slate-200 bg-white"
                    />
                  ) : (
                    <div className="p-6 text-center bg-white rounded-xl border border-slate-200 space-y-2">
                      <div className="flex justify-center text-slate-400">
                        <Icon name="file" size={30} />
                      </div>
                      <div className="text-xs font-bold text-slate-800">
                        {fName || 'Document File'} ({fType || 'FILE'})
                      </div>
                      <p className="text-[11px] text-slate-500 m-0">
                        Click &ldquo;Open in New Tab&rdquo; above to view this document directly in your browser.
                      </p>
                    </div>
                  )}
                </div>
              ) : (
                <div className="p-4 rounded-xl bg-amber-50/70 border border-amber-200 text-xs text-amber-900">
                  No file attachment was uploaded with this item.
                </div>
              )}

              <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-100 flex-wrap">
                <div className="text-xs font-bold">
                  {previewModalItem.kind === 'submission' ? (
                    previewModalItem.status === 'checked' ? (
                      <span className="text-emerald-700 inline-flex items-center gap-1">
                        <Icon name="check-circle" size={14} />
                        <span>Checked by Teacher</span>
                      </span>
                    ) : (
                      <span className="text-amber-700 inline-flex items-center gap-1">
                        <Icon name="clock" size={14} />
                        <span>Pending Teacher Check</span>
                      </span>
                    )
                  ) : (
                    <span className="text-slate-600">Status: {previewModalItem.status || 'Uploaded'}</span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {/* Submission deletion is disabled to preserve student work history */}

                  {previewModalItem.kind === 'material' && previewModalItem.materialObj && (
                    !previewModalItem.materialObj.is_deleted ? (
                      <button
                        type="button"
                        onClick={() => {
                          handleDeleteMaterial(previewModalItem.materialObj);
                          handleClosePreviewModal();
                        }}
                        className="px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold text-xs cursor-pointer inline-flex items-center gap-1.5"
                      >
                        <Icon name="trash" size={13} />
                        <span>Delete</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          handleRetrieveMaterial(previewModalItem.materialObj);
                          handleClosePreviewModal();
                        }}
                        className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs cursor-pointer inline-flex items-center gap-1.5"
                      >
                        <Icon name="restore" size={13} />
                        <span>Retrieve</span>
                      </button>
                    )
                  )}

                  {previewModalItem.kind === 'submission' && previewModalItem.status !== 'checked' && (
                    <button
                      type="button"
                      onClick={() => markChecked(previewModalItem.submissionObj || previewModalItem.submissionId)}
                      className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs cursor-pointer shadow-xs inline-flex items-center gap-1.5"
                    >
                      <Icon name="check-circle" size={14} />
                      <span>Mark Checked</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleClosePreviewModal}
                    className="px-4 py-2 rounded-xl border border-slate-300 hover:bg-slate-50 text-slate-700 font-bold text-xs cursor-pointer"
                  >
                    Close
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Global Upload Modal (choices based strictly on MSWD-assigned topics) */}
      <TeacherUploadModal
        isOpen={isUploadModalOpen}
        onClose={() => setIsUploadModalOpen(false)}
        activeAssignmentId={activeAssignmentId}
        activeAssignmentDeadline={activeAssignmentDeadline}
        uploadCurriculumLevel={uploadCurriculumLevel}
        uploadQuarter={uploadQuarter}
        uploadWeek={uploadWeek}
        uploadSubTheme={uploadSubTheme}
        uploadTitle={uploadTitle}
        setUploadTitle={setUploadTitle}
        uploadDescription={uploadDescription}
        setUploadDescription={setUploadDescription}
        uploadType={uploadType}
        setUploadType={setUploadType}
        uploadUrl={uploadUrl}
        setUploadUrl={setUploadUrl}
        uploadFileName={uploadFileName}
        uploadFileSize={uploadFileSize}
        uploadFileType={uploadFileType}
        uploadFilePreview={uploadFilePreview}
        isDraggingFile={isDraggingFile}
        setIsDraggingFile={setIsDraggingFile}
        fileInputRef={fileInputRef}
        uploadMsg={uploadMsg}
        handleFileSelected={handleFileSelected}
        handleRemoveSelectedFile={handleRemoveSelectedFile}
        handleModalLevelChange={handleModalLevelChange}
        handleModalQuarterChange={handleModalQuarterChange}
        handleSelectMswdTopicChoice={handleSelectMswdTopicChoice}
        handleSaveMaterial={handleSaveMaterial}
        mswdTopicChoices={mswdTopicChoices}
      />
    </DashboardLayout>
  );
}
