import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabaseClient.js';
import { QUERY_KEYS } from '../lib/queryClient.js';

const TABLE_TO_KEYS = {
  teachers: [QUERY_KEYS.teachers, QUERY_KEYS.adminSummary, QUERY_KEYS.teacherSummary],
  students: [QUERY_KEYS.students, QUERY_KEYS.adminSummary, QUERY_KEYS.teacherSummary, QUERY_KEYS.studentSummary],
  enrollments: [QUERY_KEYS.enrollments, QUERY_KEYS.students, QUERY_KEYS.adminSummary, QUERY_KEYS.teacherSummary],
  classes: [QUERY_KEYS.classes, QUERY_KEYS.students, QUERY_KEYS.teachers],
  child_development_centers: [QUERY_KEYS.cdcs, QUERY_KEYS.adminSummary],
  curricula: [QUERY_KEYS.curricula],
  curriculum_guide_assignments: [QUERY_KEYS.curricula],
  assignments: [QUERY_KEYS.assignments, QUERY_KEYS.teacherSummary, QUERY_KEYS.studentSummary],
  materials: [QUERY_KEYS.materials, QUERY_KEYS.adminSummary, QUERY_KEYS.teacherSummary, QUERY_KEYS.studentSummary],
  submissions: [QUERY_KEYS.submissions, QUERY_KEYS.teacherSummary, QUERY_KEYS.studentSummary],
  submission_feedback: [QUERY_KEYS.submissions],
  announcements: [QUERY_KEYS.announcements, QUERY_KEYS.studentSummary],
  notifications: [QUERY_KEYS.notifications],
  generated_reports: [QUERY_KEYS.generatedReports],
};

let activeChannelUsers = 0;
let sharedChannel = null;

/**
 * Single shared Supabase Realtime listener that invalidates TanStack Query caches
 * and dispatches `earlylearn_realtime_sync` for legacy components.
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
            keys.forEach((key) => qc.invalidateQueries({ queryKey: key }));
            window.dispatchEvent(new CustomEvent('earlylearn_realtime_sync', { detail: { table } }));
          }
        );
      });
      channel.subscribe();
      sharedChannel = channel;
    }

    return () => {
      activeChannelUsers = Math.max(0, activeChannelUsers - 1);
      if (activeChannelUsers === 0 && sharedChannel) {
        supabase.removeChannel(sharedChannel);
        sharedChannel = null;
      }
    };
  }, [enabled, qc]);
}
