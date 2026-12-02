import { useEffect, useRef, useState } from 'react';
import Icon from '../Icons.jsx';

/**
 * Shared row action cluster: renders at most one primary action button
 * and places all secondary actions inside a clean "..." overflow menu.
 */
export default function ActionOverflowMenu({ primaryAction, secondaryActions = [] }) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    function handleOutside(e) {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  const visibleSecondary = secondaryActions.filter(Boolean);

  return (
    <div className="relative inline-flex items-center gap-1.5" ref={menuRef}>
      {primaryAction && (
        <button
          type="button"
          onClick={primaryAction.onClick}
          disabled={primaryAction.disabled}
          title={primaryAction.title || primaryAction.label}
          className={`px-3 py-1.5 rounded-xl font-semibold text-xs transition-colors cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50 ${
            primaryAction.variant === 'success'
              ? 'bg-emerald-700 hover:bg-emerald-800 text-white'
              : primaryAction.variant === 'danger'
                ? 'bg-rose-600 hover:bg-rose-700 text-white'
                : 'bg-slate-900 hover:bg-slate-800 text-white'
          }`}
        >
          {primaryAction.icon && <Icon name={primaryAction.icon} size={13} />}
          <span>{primaryAction.label}</span>
        </button>
      )}

      {visibleSecondary.length > 0 && (
        <>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-label="More actions"
            aria-expanded={open}
            className="w-8 h-8 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 flex items-center justify-center cursor-pointer font-bold text-sm leading-none"
          >
            &hellip;
          </button>

          {open && (
            <div className="absolute right-0 top-full mt-1.5 w-44 rounded-xl bg-white border border-slate-200 shadow-lg z-40 py-1">
              {visibleSecondary.map((act, idx) => (
                <button
                  key={act.label || idx}
                  type="button"
                  disabled={act.disabled}
                  onClick={() => {
                    setOpen(false);
                    act.onClick?.();
                  }}
                  className={`w-full text-left px-3 py-2 text-xs font-semibold flex items-center gap-2 bg-transparent border-none cursor-pointer transition-colors disabled:opacity-50 ${
                    act.variant === 'danger'
                      ? 'text-rose-700 hover:bg-rose-50'
                      : act.variant === 'success'
                        ? 'text-emerald-700 hover:bg-emerald-50'
                        : 'text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {act.icon && <Icon name={act.icon} size={13} />}
                  <span className="truncate">{act.label}</span>
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
