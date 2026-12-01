import { useEffect } from 'react';
import Icon from '../Icons.jsx';

/**
 * Shared Modal dialog with dimmed blurred backdrop, sticky header/footer,
 * internal scroll, Esc close, body scroll lock, and text-overflow safety.
 */
export default function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  maxWidth = 'max-w-lg',
  closeOnBackdrop = true,
  role = 'dialog',
  zIndexClass = 'z-50',
}) {
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    function onKeyDown(e) {
      if (e.key === 'Escape' && onClose) {
        onClose();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className={`fixed inset-0 ${zIndexClass} flex items-center justify-center bg-black/45 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto`}
      role={role}
      aria-modal="true"
      onClick={(e) => {
        if (closeOnBackdrop && e.target === e.currentTarget && onClose) onClose();
      }}
    >
      <div
        className={`w-full ${maxWidth} max-h-[90vh] flex flex-col bg-ui-surface rounded-2xl border border-ui-border shadow-2xl overflow-hidden min-w-0`}
      >
        {(title || onClose) && (
          <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-ui-border bg-ui-surface shrink-0 min-w-0">
            <div className="min-w-0 flex-1">
              {title && (
                <h3 className="font-fraunces text-base font-bold text-ui-ink m-0 break-words">
                  {title}
                </h3>
              )}
              {subtitle && (
                <p className="text-xs text-ui-ink-secondary mt-0.5 m-0 break-words">
                  {subtitle}
                </p>
              )}
            </div>
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Close modal"
                className="shrink-0 w-8 h-8 rounded-lg flex items-center justify-center text-ui-ink-secondary hover:bg-ui-surface-subtle cursor-pointer border-none bg-transparent focus:outline-none focus-visible:ring-2 focus-visible:ring-ui-focus"
              >
                <Icon name="close" size={16} />
              </button>
            )}
          </div>
        )}
        <div className="p-5 overflow-y-auto min-w-0 break-words flex-1">{children}</div>
        {footer && (
          <div className="px-5 py-3.5 bg-ui-surface-subtle border-t border-ui-border flex items-center justify-end gap-2 shrink-0">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
