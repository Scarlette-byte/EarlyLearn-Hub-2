import { lazy, Suspense } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import Login from './pages/Login.jsx';
import SignUp from './pages/SignUp.jsx';
import TeacherSignUp from './pages/TeacherSignUp.jsx';
import AdminInviteAccept from './pages/AdminInviteAccept.jsx';
import EmailAction from './pages/EmailAction.jsx';
import ProtectedRoute from './components/ProtectedRoute.jsx';
import { FeedbackProvider, Loader } from './components/ui/index.js';
import { DashboardTabSkeleton } from './components/ui/Skeleton.jsx';

const AdminDashboard = lazy(() => import('./pages/AdminDashboard.jsx'));
const TeacherDashboard = lazy(() => import('./pages/TeacherDashboard.jsx'));
const StudentDashboard = lazy(() => import('./pages/StudentDashboard.jsx'));

export default function App() {
  return (
    <FeedbackProvider>
      <Suspense fallback={<div className="min-h-screen bg-ui-bg flex items-center justify-center"><Loader size="lg" /></div>}>
      <Routes>
        <Route path="/" element={<Navigate to="/login" replace />} />
        <Route path="/login" element={<Login />} />
        <Route path="/signup" element={<SignUp />} />
        <Route path="/teacher-signup" element={<TeacherSignUp />} />
        <Route path="/admin-invite" element={<AdminInviteAccept />} />
        <Route path="/email-action" element={<EmailAction />} />

        <Route
          path="/admin-dashboard"
          element={
            <ProtectedRoute allowedRoles={['admin']}>
              {(profile) => <AdminDashboard profile={profile} />}
            </ProtectedRoute>
          }
        />

        <Route
          path="/teacher-dashboard"
          element={
            <ProtectedRoute allowedRoles={['teacher']}>
              {(profile) => <TeacherDashboard profile={profile} />}
            </ProtectedRoute>
          }
        />

        <Route
          path="/student-dashboard"
          element={
            <ProtectedRoute allowedRoles={['student']}>
              {(profile) => <StudentDashboard profile={profile} />}
            </ProtectedRoute>
          }
        />

        <Route path="/manage-users" element={<Navigate to="/admin-dashboard?tab=users" replace />} />
        <Route path="/manage-teachers" element={<Navigate to="/admin-dashboard?tab=users" replace />} />

        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    </Suspense>
    </FeedbackProvider>
  );
}
