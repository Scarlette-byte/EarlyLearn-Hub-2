import { useEffect, useState, useCallback, useRef } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabaseClient';
import {
  getTrustedAppMetadata,
  getEffectiveRole,
  getRoleDashboardPath,
} from '../lib/roles.js';
import { getStudentApprovalStatus } from '../lib/learnersService.js';
import Icon from './Icons.jsx';
import { LoaderOverlay } from './ui/Loader.jsx';
import { feedback } from './ui/index.js';

/**
 * Wraps a dashboard page and guarantees:
 *  1. The visitor has a valid Supabase session (else -> /login).
 *  2. Authorization uses ONLY the server-trusted JWT `app_metadata` claim (`roles.js`).
 *     - Missing trusted role claim -> denied -> /login.
 *     - Authenticated with a different valid role -> redirected to that role's dashboard.
 *  3. Teachers (or any account) flagged with `must_change_password` are redirected to /login
 *     to complete forced password change before accessing the dashboard.
 *  4. Parent/Student ('student') accounts must be approved by their assigned teacher.
 */
export default function ProtectedRoute({ allowedRoles, children }) {
  const navigate = useNavigate();
  const location = useLocation();
  const wrongRoleNotifiedRef = useRef(false);
  const accessCheckedRef = useRef(false);
  const [status, setStatus] = useState('checking'); // checking | ok | must_change_password | wrong_role | pending_approval | rejected_approval | denied | anon
  const [redirectPath, setRedirectPath] = useState('/login');
  const [profile, setProfile] = useState(null);
  const [approvalInfo, setApprovalInfo] = useState(null);
  const [rechecking, setRechecking] = useState(false);

  const checkAccess = useCallback(async () => {
    try {
      const {
        data: { session },
        error: sessErr,
      } = await supabase.auth.getSession();

      if (sessErr || !session?.user) {
        if (sessErr) {
          try {
            await supabase.auth.signOut();
          } catch {}
        }
        setStatus('anon');
        return;
      }

      const {
        data: { user },
        error: userErr,
      } = await supabase.auth.getUser();

      if (userErr || !user) {
        if (userErr) {
          try {
            await supabase.auth.signOut();
          } catch {}
          feedback.info({
            title: 'Session Expired',
            message: 'Your sign-in session expired. Please sign in again.',
          });
        }
        setStatus('anon');
        return;
      }

    const authSubject = {
      user,
      app_metadata: user.app_metadata,
      access_token: session.access_token,
    };

    const effectiveRole = getEffectiveRole(authSubject);

    if (!effectiveRole) {
      setStatus('needs_setup');
      return;
    }

    const isAuthorized = allowedRoles.includes(effectiveRole);

    if (!isAuthorized) {
      setRedirectPath(getRoleDashboardPath(effectiveRole));
      setStatus('wrong_role');
      return;
    }

    // Enforce forced password change before allowing dashboard access
    let mustChangePassword = Boolean(user.app_metadata?.must_change_password);
    if (!mustChangePassword && effectiveRole === 'teacher') {
      const { data: teacherRow } = await supabase
        .from('teachers')
        .select('must_change_password')
        .eq('id', user.id)
        .maybeSingle();
      if (teacherRow?.must_change_password === true) {
        mustChangePassword = true;
      }
    }

    if (mustChangePassword) {
      setStatus('must_change_password');
      return;
    }

    // Load display profile fields (never used to override server-trusted role)
    const { data: prof } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', user.id)
      .maybeSingle();

    const trustedAppMeta = getTrustedAppMetadata(authSubject);
    const resolvedProfile = {
      ...(prof || {
        full_name: user.user_metadata?.full_name || user.email?.split('@')[0] || 'User',
        barangay: user.user_metadata?.barangay || null,
      }),
      id: user.id,
      email: user.email,
      role: effectiveRole,
      app_metadata: trustedAppMeta,
      adviser_name: prof?.adviser_name || user.user_metadata?.adviser_name || null,
      teacher_name: user.user_metadata?.teacher_name || user.user_metadata?.adviser_name || null,
      cdc_name: prof?.cdc_name || user.user_metadata?.cdc_name || null,
      child_name: user.user_metadata?.child_name || null,
      parent_name: user.user_metadata?.parent_name || null,
    };

    // Enforce Teacher Approval status gate
    if (effectiveRole === 'teacher' && allowedRoles.includes('teacher')) {
      const claimStatus = String(user.app_metadata?.teacher_status || '').toLowerCase().trim();
      const { data: teacherStatusRow } = await supabase
        .from('teachers')
        .select('status, is_active, rejection_reason, suspension_reason')
        .eq('id', user.id)
        .maybeSingle();

      const dbStatus = String(teacherStatusRow?.status || '').toLowerCase().trim();
      const effectiveTeacherStatus =
        dbStatus || claimStatus || (teacherStatusRow?.is_active === false ? 'suspended' : 'approved');

      if (effectiveTeacherStatus !== 'approved' || teacherStatusRow?.is_active === false) {
        setApprovalInfo({
          teacherStatus: effectiveTeacherStatus === 'approved' ? 'suspended' : effectiveTeacherStatus,
          reason:
            effectiveTeacherStatus === 'rejected'
              ? teacherStatusRow?.rejection_reason
              : teacherStatusRow?.suspension_reason,
        });
        setProfile({
          id: user.id,
          email: user.email,
          full_name: user.user_metadata?.full_name || user.email?.split('@')[0] || 'Teacher',
          role: effectiveRole,
        });
        setStatus(
          effectiveTeacherStatus === 'rejected'
            ? 'teacher_rejected'
            : effectiveTeacherStatus === 'suspended'
              ? 'teacher_suspended'
              : 'teacher_pending'
        );
        return;
      }
    }

    // Hydrate Parent/Student link metadata without blocking dashboard onboarding
    if (effectiveRole === 'student' && allowedRoles.includes('student')) {
      const check = await getStudentApprovalStatus(user, resolvedProfile);
      setApprovalInfo(check);
      if (check.adviser_name) {
        resolvedProfile.adviser_name = check.adviser_name;
        resolvedProfile.teacher_name = check.adviser_name;
      }
      if (check.cdc_name) resolvedProfile.cdc_name = check.cdc_name;
      if (check.barangay) resolvedProfile.barangay = check.barangay;
    }

    setProfile(resolvedProfile);
    setStatus('ok');
    } catch {
      try {
        await supabase.auth.signOut();
      } catch {}
      setStatus('anon');
    }
  }, [allowedRoles]);

  useEffect(() => {
    if (!accessCheckedRef.current) {
      accessCheckedRef.current = true;
      checkAccess();
    }
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      // Never refetch the entire dashboard on TOKEN_REFRESHED or INITIAL_SESSION
      if (event === 'SIGNED_OUT' || (!session && event !== 'INITIAL_SESSION')) {
        setStatus('anon');
      }
    });
    return () => {
      subscription?.unsubscribe();
    };
  }, [checkAccess]);

  useEffect(() => {
    if (status === 'wrong_role' && !wrongRoleNotifiedRef.current) {
      wrongRoleNotifiedRef.current = true;
      feedback.info({
        title: 'Redirected to Your Dashboard',
        message: "You don't have access to that section, so we brought you to your dashboard.",
      });
    }
  }, [status]);

  if (status === 'checking') {
    return (
      <div className="min-h-screen bg-ui-bg font-nunito">
        <LoaderOverlay open />
      </div>
    );
  }

  if (status === 'anon') {
    const requested = `${location.pathname}${location.search || ''}`;
    const loginUrl =
      requested && requested !== '/' && requested !== '/login'
        ? `/login?next=${encodeURIComponent(requested)}`
        : '/login';
    return <Navigate to={loginUrl} replace state={{ from: requested }} />;
  }

  if (status === 'needs_setup') {
    return <Navigate to="/auth/setup" replace />;
  }

  if (status === 'must_change_password' || status === 'denied') {
    return <Navigate to="/login" replace />;
  }

  if (status === 'wrong_role') {
    return <Navigate to={redirectPath} replace />;
  }

  if (status === 'teacher_pending' || status === 'teacher_rejected' || status === 'teacher_suspended') {
    const isRejected = status === 'teacher_rejected';
    const isSuspended = status === 'teacher_suspended';
    return (
      <div className="min-h-screen flex items-center justify-center bg-ui-bg p-5 font-nunito">
        <div className="bg-white max-w-md w-full rounded-3xl p-7 shadow-lg border border-ui-border text-center space-y-4">
          <div
            className={`w-16 h-16 rounded-2xl flex items-center justify-center mx-auto ${
              isRejected || isSuspended ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-800'
            }`}
          >
            <Icon name={isRejected || isSuspended ? 'x-circle' : 'clock'} size={32} />
          </div>
          <h2 className="font-fraunces text-2xl text-ui-ink m-0">
            {isRejected
              ? 'Application Declined'
              : isSuspended
                ? 'Account Suspended'
                : 'Pending MSWDO Approval'}
          </h2>
          <p className="text-xs text-ui-ink-secondary leading-relaxed m-0">
            {isRejected
              ? 'Your Day Care Teacher application was declined by the MSWDO Administrator. You may contact the MSWDO office to appeal or clarify your assignment.'
              : isSuspended
                ? 'Your Day Care Teacher account has been suspended. Please contact the MSWDO Administrator for assistance.'
                : 'Your Day Care Teacher application is under review by the MSWDO Administrator. You will gain dashboard access once approved.'}
          </p>
          {approvalInfo?.reason && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-left text-xs text-rose-900">
              <strong>Reason:</strong> {approvalInfo.reason}
            </div>
          )}
          <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
            {!isRejected && !isSuspended && (
              <button
                type="button"
                disabled={rechecking}
                onClick={async () => {
                  setRechecking(true);
                  await checkAccess();
                  setRechecking(false);
                }}
                className="flex-1 py-2.5 px-4 rounded-xl bg-brand-forest text-white font-bold text-xs cursor-pointer border-none disabled:opacity-60 inline-flex items-center justify-center gap-1.5"
              >
                <Icon name="refresh" size={14} className={rechecking ? 'animate-spin' : ''} />
                <span>{rechecking ? 'Checking...' : 'Check Status'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={async () => {
                await supabase.auth.signOut();
                navigate('/login');
              }}
              className="flex-1 py-2.5 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs cursor-pointer border-none"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (status === 'pending_approval' || status === 'rejected_approval') {
    const isRejected = status === 'rejected_approval';
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-b from-[#FFF3C4] via-[#FFF9E6] to-[#E8F6FF] p-5 font-nunito">
        <div className="bg-white max-w-md w-full rounded-3xl p-7 shadow-lg border-2 border-amber-200 text-center space-y-4">
          <div
            className={`w-16 h-16 rounded-2xl flex items-center justify-center mx-auto ${
              isRejected ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-800'
            }`}
          >
            <Icon name={isRejected ? 'x-circle' : 'clock'} size={32} label={isRejected ? 'Registration declined' : 'Pending approval'} />
          </div>
          <h2 className="font-baloo text-2xl text-slate-900 m-0">
            {isRejected ? 'Registration Not Approved' : 'Waiting for Teacher Approval'}
          </h2>
          <p className="text-xs text-slate-600 leading-relaxed m-0">
            {isRejected
              ? 'Your parent account registration was declined by the assigned teacher. Please coordinate directly with your Day Care Center.'
              : 'Your parent account has been registered, but must be approved by your assigned teacher before you can open your child’s dashboard.'}
          </p>

          <div className="p-3.5 rounded-2xl bg-[#FAF5EC] border border-[#E5DAC4] text-left text-xs space-y-1.5">
            <div>
              <span className="text-slate-500">Child / Learner:</span>{' '}
              <strong className="text-slate-900">{profile?.full_name}</strong>
            </div>
            <div>
              <span className="text-slate-500">Assigned Teacher:</span>{' '}
              <strong className="text-emerald-800">
                {approvalInfo?.adviser_name || profile?.adviser_name || 'Assigned Day Care Teacher'}
              </strong>
            </div>
            <div>
              <span className="text-slate-500">Center &amp; Barangay:</span>{' '}
              <strong className="text-slate-800">
                {approvalInfo?.cdc_name || profile?.cdc_name || 'Child Development Center'} (Brgy.{' '}
                {approvalInfo?.barangay || profile?.barangay || 'Manolo Fortich'})
              </strong>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
            {!isRejected && (
              <button
                type="button"
                disabled={rechecking}
                onClick={async () => {
                  setRechecking(true);
                  await checkAccess();
                  setRechecking(false);
                }}
                className="flex-1 py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs cursor-pointer transition-colors disabled:opacity-60 inline-flex items-center justify-center gap-1.5"
              >
                <Icon name="refresh" size={14} className={rechecking ? 'animate-spin' : ''} />
                <span>{rechecking ? 'Checking Supabase...' : 'Check Approval Status'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={async () => {
                await supabase.auth.signOut();
                navigate('/login');
              }}
              className="flex-1 py-2.5 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs cursor-pointer transition-colors"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  return children(profile);
}
