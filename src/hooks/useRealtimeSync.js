import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabaseClient.js';
import { QUERY_KEYS } from '../lib/queryClient.js';
import { invalidateCache } from '../lib/requestGuard.js';

const TABLE_TO_KEYS = {
  teachers: [QUERY_KEYS.teachers, QUERY_KEYS.adminSummary, QUERY_KEYS.teacherSummary],
  profiles: [QUERY_KEYS.teachers],
  students: [QUERY_KEYS.students, QUERY_KEYS.adminSummary, QUERY_KEYS.teacherSummary, QUERY_KEYS.studentSummary],
  learners: [QUERY_KEYS.students],
  student_parents: [QUERY_KEYS.students, QUERY_KEYS.teacherSummary],
  enrollments: [QUERY_KEYS.enrollments, QUERY_KEYS.students, QUERY_KEYS.adminSummary, QUERY_KEYS.teacherSummary],
  classes: [QUERY_KEYS.classes, QUERY_KEYS.students, QUERY_KEYS.teachers],
  child_development_centers: [QUERY_KEYS.cdcs, QUERY_KEYS.adminSummary],
  curricula: [QUERY_KEYS.curricula],
  curriculum_guide_assignments: [QUERY_KEYS.curricula],
  assignments: [QUERY_KEYS.assignments, QUERY_KEYS.teacherSummary, QUERY_KEYS.studentSummary],
  materials: [QUERY_KEYS.materials, QUERY_KEYS.adminSummary, QUERY_KEYS.teacherSummary, QUERY_KEYS.studentSummary],
  submissions: [QUERY_KEYS.submissions, QUERY_KEYS.teacherSummary, QUERY_KEYS.studentSummary],
  submission_feedback: [QUERY_KEYS.submissions],
  submission_teacher_feedback: [QUERY_KEYS.submissions],
  topic_skill_ratings: [QUERY_KEYS.submissions, QUERY_KEYS.teacherSummary, QUERY_KEYS.studentSummary],
  student_badges: [QUERY_KEYS.studentSummary],
  eccd_assessments: [QUERY_KEYS.adminSummary, QUERY_KEYS.studentSummary],
  announcements: [QUERY_KEYS.announcements, QUERY_KEYS.studentSummary],
  notifications: [QUERY_KEYS.notifications],
  generated_reports: [QUERY_KEYS.generatedReports],
};

let activeChannelUsers = 0;
let sharedChannel = null;
const pendingDebounceTimers = new Map();
const REALTIME_DEBOUNCE_MS = 500;

/**
 * Single shared Supabase Realtime listener that invalidates TanStack Query caches
 * and dispatches debounced `earlylearn_realtime_sync` events.
 */
export function useRealtimeSync(enabled = true) {
  const qc = useQueryClient();

  useEffect(() => {
    if (!enabled) return undefined;

    activeChannelUsers += 1;
    if (!sharedChannel) {
      const channel = supabase.channel('earlylearn-global-realtime');
      Object.entries(TABLE_TO_KEYS).forEach(([table, keys]) => {
        channel.on(
          'postgres_changes',
          { event: '*', schema: 'public', table },
          () => {
            const existing = pendingDebounceTimers.get(table);
            if (existing) clearTimeout(existing);
            const timer = setTimeout(() => {
              pendingDebounceTimers.delete(table);
              if (table === 'materials') {
                invalidateCache('teacher-materials:');
                invalidateCache('parent-materials:');
                invalidateCache('admin-program-monitoring-materials');
                invalidateCache('admin-overview-materials');
                invalidateCache('admin-materials');
                invalidateCache('synced-teachers-list');
              } else if (table === 'teachers' || table === 'profiles') {
                invalidateCache('synced-teachers-list');
                invalidateCache('admin-teachers');
              } else if (table === 'students' || table === 'enrollments' || table === 'student_parents') {
                invalidateCache('teacher-roster:');
                invalidateCache('parent-children:');
                invalidateCache('parent-curriculum-flow:');
                invalidateCache('admin-learners');
              } else if (table === 'submissions' || table === 'assignments' || table === 'topic_skill_ratings' || table === 'submission_teacher_feedback' || table === 'student_badges') {
                invalidateCache('teacher-progress:');
                invalidateCache('teacher-legacy-submissions:');
                invalidateCache('parent-curriculum-flow:');
              } else if (table === 'announcements') {
                invalidateCache('teacher-announcements:');
                invalidateCache('parent-announcements:');
              } else if (table === 'eccd_assessments' || table === 'learners') {
                invalidateCache('eccd-assessments:');
              } else if (table === 'child_development_centers') {
                invalidateCache('admin-cdcs');
              }
              keys.forEach((key) => qc.invalidateQueries({ queryKey: key }));
              window.dispatchEvent(new CustomEvent('earlylearn_realtime_sync', { detail: { table } }));
            }, REALTIME_DEBOUNCE_MS);
            pendingDebounceTimers.set(table, timer);
          }
        );
      });
      channel.subscribe();
      sharedChannel = channel;
    }

    return () => {
      activeChannelUsers = Math.max(0, activeChannelUsers - 1);
      if (activeChannelUsers === 0 && sharedChannel) {
        for (const timer of pendingDebounceTimers.values()) {
          clearTimeout(timer);
        }
        pendingDebounceTimers.clear();
        supabase.removeChannel(sharedChannel);
        sharedChannel = null;
      }
    };
  }, [enabled, qc]);
}
