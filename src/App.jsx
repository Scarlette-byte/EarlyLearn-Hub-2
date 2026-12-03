import { lazy, Suspense, useEffect, useState } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from './lib/queryClient.js';
import Login from './pages/Login.jsx';
import SignUp from './pages/SignUp.jsx';
import TeacherSignUp from './pages/TeacherSignUp.jsx';
import AdminInviteAccept from './pages/AdminInviteAccept.jsx';
import EmailAction from './pages/EmailAction.jsx';
import PrivacyNotice from './pages/PrivacyNotice.jsx';
import ProtectedRoute from './components/ProtectedRoute.jsx';
import AuthBookShell from './components/AuthBookShell.jsx';
import AuthCallback from './pages/AuthCallback.jsx';
import GoogleSetup from './pages/GoogleSetup.jsx';
import { FeedbackProvider, feedback } from './components/ui/index.js';
import { LoaderOverlay } from './components/ui/Loader.jsx';
import { DashboardTabSkeleton } from './components/ui/Skeleton.jsx';
import { supabase } from './lib/supabaseClient.js';
import { getEffectiveRole, getRoleDashboardPath } from './lib/roles.js';
import { translateLegacyRoute } from './lib/routes.js';

const AdminDashboard = lazy(() => import('./pages/AdminDashboard.jsx'));
const TeacherDashboard = lazy(() => import('./pages/TeacherDashboard.jsx'));
const StudentDashboard = lazy(() => import('./pages/StudentDashboard.jsx'));

function LegacyRouteRedirect() {
  const location = useLocation();
  const target = translateLegacyRoute(location.pathname, location.search) || '/login';
  return <Navigate to={target} replace />;
}

function NotFoundRedirect() {
  const [target, setTarget] = useState(null);

  useEffect(() => {
    let active = true;
    supabase.auth.getSession().then(async ({ data: { session } }) => {
      if (!active) return;
      if (!session?.user) {
        setTarget('/login');
        return;
      }
      const { data: { user } } = await supabase.auth.getUser();
      if (!active) return;
      const role = user
        ? getEffectiveRole({ user, app_metadata: user.app_metadata, access_token: session.access_token })
        : null;
      if (role) {
        feedback.info({
          title: 'Page Not Found',
          message: "That page doesn't exist, so we brought you back to your dashboard.",
        });
        setTarget(getRoleDashboardPath(role));
      } else {
        setTarget('/login');
      }
    });
    return () => {
      active = false;
    };
  }, []);

  if (!target) return <LoaderOverlay open />;
  return <Navigate to={target} replace />;
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <FeedbackProvider>
      <Suspense fallback={<div className="min-h-screen bg-ui-bg p-6"><DashboardTabSkeleton /></div>}>
        <Routes>
          <Route path="/" element={<Navigate to="/login" replace />} />
          <Route path="/login" element={<AuthBookShell mode="login" />} />
          <Route path="/signup" element={<AuthBookShell mode="signup" />} />
          <Route path="/auth/callback" element={<AuthCallback />} />
          <Route path="/auth/setup" element={<GoogleSetup />} />
          <Route path="/teacher-signup" element={<Navigate to="/signup?type=teacher" replace />} />
          <Route path="/admin-invite" element={<AdminInviteAccept />} />
          <Route path="/email-action" element={<EmailAction />} />
          <Route path="/privacy" element={<PrivacyNotice />} />

          {/* Nested URL-driven dashboards per role */}
          <Route
            path="/admin/*"
            element={
              <ProtectedRoute allowedRoles={['admin']}>
                {(profile) => <AdminDashboard profile={profile} />}
              </ProtectedRoute>
            }
          />

          <Route
            path="/teacher/*"
            element={
              <ProtectedRoute allowedRoles={['teacher']}>
                {(profile) => <TeacherDashboard profile={profile} />}
              </ProtectedRoute>
            }
          />

          <Route
            path="/parent/*"
            element={
              <ProtectedRoute allowedRoles={['student']}>
                {(profile) => <StudentDashboard profile={profile} />}
              </ProtectedRoute>
            }
          />

          {/* Backward-compatible legacy URL redirects */}
          <Route path="/admin-dashboard" element={<LegacyRouteRedirect />} />
          <Route path="/teacher-dashboard" element={<LegacyRouteRedirect />} />
          <Route path="/student-dashboard" element={<LegacyRouteRedirect />} />
          <Route path="/manage-users" element={<LegacyRouteRedirect />} />
          <Route path="/manage-teachers" element={<LegacyRouteRedirect />} />

          <Route path="*" element={<NotFoundRedirect />} />
        </Routes>
      </Suspense>
    </FeedbackProvider>
    </QueryClientProvider>
  );
}
