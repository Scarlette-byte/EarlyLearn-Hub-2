import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Mail, ShieldCheck, ArrowLeft } from 'lucide-react';
import PineappleLogo from '../components/PineappleLogo.jsx';

export const CONTACT_EMAIL = 'mswdo@manolofortich.gov.ph';

export default function PrivacyNotice() {
  useEffect(() => {
    document.title = 'Data Privacy Notice | EarlyLearn Hub';
  }, []);

  return (
    <div className="min-h-screen min-h-[100dvh] bg-ui-bg font-nunito text-ui-ink py-8 px-4 sm:px-6">
      <div className="max-w-3xl mx-auto bg-white rounded-3xl border border-ui-border shadow-md p-6 sm:p-10 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-ui-border">
          <PineappleLogo
            variant="horizontal"
            size={40}
            subtitle="MSWDO • Municipality of Manolo Fortich"
          />
          <Link
            to="/login"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-ui-surface-subtle border border-ui-border text-xs font-bold text-ui-ink hover:bg-ui-bg no-underline"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Sign In</span>
          </Link>
        </div>

        <div className="flex items-center gap-2.5 text-[#0D2B1E]">
          <ShieldCheck className="w-6 h-6 text-[#123B29] shrink-0" />
          <h1 className="font-baloo text-2xl sm:text-3xl font-extrabold m-0">
            Data Privacy Notice
          </h1>
        </div>

        <p className="text-sm text-ui-ink-secondary leading-relaxed m-0">
          <strong>EarlyLearn Hub</strong> is the official Early Childhood Care and Development (ECCD)
          portal operated for the{' '}
          <strong>Municipal Social Welfare and Development Office (MSWDO)</strong> of the{' '}
          <strong>Municipality of Manolo Fortich, Bukidnon</strong>. We process personal information
          in accordance with the Philippine Data Privacy Act of 2012 (Republic Act No. 10173).
        </p>

        <section className="space-y-2">
          <h2 className="font-baloo text-lg font-bold text-ui-ink m-0">
            1. Information We Collect
          </h2>
          <ul className="text-sm text-ui-ink-secondary space-y-1.5 pl-5 m-0 leading-relaxed">
            <li>
              <strong>Account &amp; Identity Details:</strong> Full name, email address or mobile
              number, assigned Child Development Center (CDC) and barangay, and role (Parent/Guardian,
              Day Care Teacher / CDW, or MSWDO Administrator).
            </li>
            <li>
              <strong>Optional Google Sign-In:</strong> If you choose Sign in with Google, we receive
              only your name and verified email address via Supabase Auth to authenticate your account.
              Google OAuth access tokens are not stored by the application.
            </li>
            <li>
              <strong>Child, Activity Submissions &amp; Progress Records:</strong> Parent accounts are
              created first. Child enrollment and development progress details are linked only after
              verification with your assigned Day Care Teacher. When you submit your child&apos;s
              activity photos or videos, your assigned Day Care Teacher views those private files
              and records observable curriculum skill ratings, badges, and written feedback about
              your child, which you can view in your Progress tab and are restricted by role-based
              access controls.
            </li>
            <li>
              <strong>Optional Email Notifications:</strong> If you verify a notification email
              address, official class/CDC alerts are sent via Brevo using only your email address,
              first name, role, and class/CDC name — never child names, evaluation scores, or health
              details. You may unsubscribe at any time.
            </li>
          </ul>
        </section>

        <section className="space-y-2">
          <h2 className="font-baloo text-lg font-bold text-ui-ink m-0">
            2. Purpose &amp; Access Control
          </h2>
          <p className="text-sm text-ui-ink-secondary leading-relaxed m-0">
            Information is used solely to deliver early childhood learning materials, monitor CDC
            attendance and developmental milestones, and coordinate official MSWDO communications.
            Access is restricted to authorized MSWDO staff, your assigned CDC teacher, and verified
            parents/guardians.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="font-baloo text-lg font-bold text-ui-ink m-0">
            3. Contact &amp; Data Privacy Inquiries
          </h2>
          <p className="text-sm text-ui-ink-secondary leading-relaxed m-0">
            For questions, corrections, account deletion requests, or privacy concerns, please
            contact the Municipality of Manolo Fortich MSWDO:
          </p>
          <div className="p-4 rounded-2xl bg-ui-surface-subtle border border-ui-border flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs sm:text-sm text-ui-ink">
              <div className="font-bold">MSWDO — Municipality of Manolo Fortich</div>
              <div className="text-ui-ink-secondary">Manolo Fortich, Bukidnon, Philippines</div>
            </div>
            <a
              href={`mailto:${CONTACT_EMAIL}`}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#123B29] text-white text-xs font-bold no-underline hover:bg-[#0D2B1E]"
            >
              <Mail className="w-4 h-4" />
              <span>{CONTACT_EMAIL}</span>
            </a>
          </div>
        </section>
      </div>
    </div>
  );
}
