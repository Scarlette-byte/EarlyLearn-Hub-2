import { QueryClient } from '@tanstack/react-query';

export const QUERY_KEYS = {
  students: ['students'],
  teachers: ['teachers'],
  cdcs: ['cdcs'],
  classes: ['classes'],
  enrollments: ['enrollments'],
  curricula: ['curricula'],
  assignments: ['assignments'],
  materials: ['materials'],
  submissions: ['submissions'],
  announcements: ['announcements'],
  notifications: ['notifications'],
  adminSummary: ['admin-summary'],
  teacherSummary: ['teacher-summary'],
  studentSummary: ['student-summary'],
  generatedReports: ['generated-reports'],
};

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      refetchOnWindowFocus: true,
      refetchOnReconnect: true,
      retry: 1,
      placeholderData: (prev) => prev,
    },
  },
});

export function invalidateAllDashboardData() {
  return queryClient.invalidateQueries();
}
