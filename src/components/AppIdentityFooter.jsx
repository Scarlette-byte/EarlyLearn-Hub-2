import { Link } from 'react-router-dom';

export const APP_CONTACT_EMAIL = 'mswdo@manolofortich.gov.ph';

/**
 * Shared footer identifying the application, operator, Data Privacy Notice link,
 * and official MSWDO contact email across auth, public, and dashboard pages.
 */
export default function AppIdentityFooter({ variant = 'light', className = '' }) {
  const isDark = variant === 'dark';

  return (
    <footer
      className={`text-center text-[11px] leading-relaxed flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 ${
        isDark ? 'text-white/85' : 'text-ui-ink-muted'
      } ${className}`}
    >
      <span className="font-bold">EarlyLearn Hub</span>
      <span aria-hidden="true">•</span>
      <span>Municipality of Manolo Fortich MSWDO</span>
      <span aria-hidden="true">•</span>
      <Link
        to="/privacy"
        className={`font-bold underline ${
          isDark ? 'text-white hover:text-brand-yellow' : 'text-[#123B29] hover:text-[#0D2B1E]'
        }`}
      >
        Data Privacy Notice
      </Link>
      <span aria-hidden="true">•</span>
      <a
        href={`mailto:${APP_CONTACT_EMAIL}`}
        className={`font-semibold underline ${
          isDark ? 'text-white/95 hover:text-brand-yellow' : 'text-ui-ink-secondary hover:text-ui-ink'
        }`}
      >
        {APP_CONTACT_EMAIL}
      </a>
    </footer>
  );
}
