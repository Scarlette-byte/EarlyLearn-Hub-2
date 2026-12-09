import { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react';
import Icon from '../Icons.jsx';
import Toast from './Toast.jsx';
import { LoaderOverlay } from './Loader.jsx';
import { ACTION_LOADER_MIN_MS, LOADER_SAFETY_TIMEOUT_MS } from '../../lib/loadingTimings.js';

const FeedbackContext = createContext(null);

/**
 * Rewrites raw Supabase / HTTP / technical errors into plain-language sentences
 * with a clear next step. Technical details are logged to console.
 */
export function formatFriendlyError(raw) {
  const text = String(raw || '').trim();
  if (!text) return 'Something went wrong. Please try again.';
  const lower = text.toLowerCase();

  if (lower.includes('invalid login credentials') || lower.includes('invalid password')) {
    return 'That login ID or password did not match. Please double-check and try again.';
  }
  if (lower.includes('rate limit') || lower.includes('too many') || lower.includes('429')) {
    return 'Too many attempts in a short time. Please wait a few minutes and try again.';
  }
  if (lower.includes('expired')) {
    return 'This code or link has expired. Please request a new one.';
  }
  if (lower.includes('forbidden') || lower.includes('403') || lower.includes('row-level security')) {
    return 'You do not have permission to perform this action.';
  }
  if (lower.includes('already registered') || lower.includes('duplicate')) {
    return 'An account or record with this information already exists.';
  }
  if (lower.includes('network') || lower.includes('failed to fetch')) {
    return 'Could not reach the server. Please check your internet connection and try again.';
  }
  if (lower.includes('app_metadata') || lower.includes('jwt')) {
    return 'Your account is still being set up. Please try signing in again, or contact your teacher or administrator.';
  }
  return text;
}

let globalEnqueue = null;
let globalToast = null;
let globalWithLoader = null;

function enqueue(item) {
  if (globalEnqueue) {
    return globalEnqueue(item);
  }
  if (item.type === 'confirm') {
    return Promise.resolve(false);
  }
  return Promise.resolve();
}

export const feedback = {
  error: (opts) =>
    enqueue(typeof opts === 'string' ? { type: 'error', message: opts } : { type: 'error', ...opts }),
  warning: (opts) =>
    enqueue(typeof opts === 'string' ? { type: 'warning', message: opts } : { type: 'warning', ...opts }),
  info: (opts) =>
    enqueue(typeof opts === 'string' ? { type: 'info', message: opts } : { type: 'info', ...opts }),
  confirm: (opts) =>
    enqueue(typeof opts === 'string' ? { type: 'confirm', message: opts } : { type: 'confirm', ...opts }),
  withLoader: (fn, opts = {}) => {
    if (globalWithLoader) return globalWithLoader(fn, opts);
    return Promise.resolve().then(fn);
  },
  toast: (message, type = 'success') => {
    if (globalToast) globalToast({ message, type });
  },
  success: (opts) => {
    if (typeof opts === 'string') {
      if (globalToast) {
        globalToast({ message: opts, type: 'success' });
        return Promise.resolve();
      }
      return enqueue({ type: 'success', message: opts });
    }
    return enqueue({ type: 'success', ...opts });
  },
};

export function useFeedback() {
  const ctx = useContext(FeedbackContext);
  return ctx || feedback;
}

const TYPE_META = {
  error: {
    title: 'Something Went Wrong',
    icon: 'alert-circle',
    badgeClass: 'bg-status-error-bg text-status-error border border-status-error-border',
    btnClass: 'bg-status-error hover:opacity-90 text-white',
    critical: true,
  },
  warning: {
    title: 'Please Check',
    icon: 'warning',
    badgeClass: 'bg-status-warn-bg text-status-warn border border-status-warn-border',
    btnClass: 'bg-status-warn hover:opacity-90 text-white',
    critical: true,
  },
  confirm: {
    title: 'Please Confirm',
    icon: 'warning',
    badgeClass: 'bg-status-warn-bg text-status-warn border border-status-warn-border',
    btnClass: 'bg-status-error hover:opacity-90 text-white',
    critical: true,
  },
  info: {
    title: 'Notice',
    icon: 'info',
    badgeClass: 'bg-ui-surface-subtle text-brand-forest border border-ui-border',
    btnClass: 'bg-brand-forest hover:bg-brand-forest-deep text-white',
    critical: false,
  },
  success: {
    title: 'Success',
    icon: 'check-circle',
    badgeClass: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
    btnClass: 'bg-brand-forest hover:bg-brand-forest-deep text-white',
    critical: false,
  },
};

export function FeedbackProvider({ children }) {
  const [queue, setQueue] = useState([]);
  const [overlayCount, setOverlayCount] = useState(0);
  const [toastState, setToastState] = useState(null);
  const [showTechDetails, setShowTechDetails] = useState(false);

  const prevFocusRef = useRef(null);
  const primaryBtnRef = useRef(null);
  const current = overlayCount === 0 ? queue[0] || null : null;

  const enqueueItem = useCallback((rawItem) => {
    return new Promise((resolve) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const isError = rawItem.type === 'error';
      const friendlyMsg = isError ? formatFriendlyError(rawItem.message) : rawItem.message;
      if (isError && rawItem.technicalDetail) {
        console.warn('[Feedback detail]', rawItem.technicalDetail);
      }
      setQueue((prev) => [
        ...prev,
        {
          ...rawItem,
          id,
          message: friendlyMsg,
          technicalDetail:
            rawItem.technicalDetail || (isError && friendlyMsg !== rawItem.message ? rawItem.message : null),
          resolve,
        },
      ]);
    });
  }, []);

  const runWithLoader = useCallback(async (fn, { minMs = ACTION_LOADER_MIN_MS } = {}) => {
    setOverlayCount((c) => c + 1);
    const started = Date.now();
    let safetyTimer = null;
    let cleared = false;

    const clearOnce = () => {
      if (!cleared) {
        cleared = true;
        if (safetyTimer) clearTimeout(safetyTimer);
        setOverlayCount((c) => Math.max(0, c - 1));
      }
    };

    try {
      const timeoutPromise = new Promise((_, reject) => {
        safetyTimer = setTimeout(() => {
          reject(new Error('This request took too long. Please try again.'));
        }, LOADER_SAFETY_TIMEOUT_MS);
      });

      const result = await Promise.race([Promise.resolve().then(fn), timeoutPromise]);
      const elapsed = Date.now() - started;
      if (elapsed < minMs) {
        await new Promise((r) => setTimeout(r, minMs - elapsed));
      }
      return result;
    } catch (err) {
      const elapsed = Date.now() - started;
      if (elapsed < minMs) {
        await new Promise((r) => setTimeout(r, minMs - elapsed));
      }
      throw err;
    } finally {
      clearOnce();
    }
  }, []);

  useEffect(() => {
    globalEnqueue = enqueueItem;
    globalWithLoader = runWithLoader;
    globalToast = (t) => {
      setToastState(t);
      setTimeout(() => {
        setToastState((prev) => (prev?.message === t.message ? null : prev));
      }, 2200);
    };
    return () => {
      globalEnqueue = null;
      globalWithLoader = null;
      globalToast = null;
    };
  }, [enqueueItem, runWithLoader]);

  const closeCurrent = useCallback((result = true) => {
    setShowTechDetails(false);
    setQueue((prev) => {
      const [head, ...rest] = prev;
      if (head?.resolve) head.resolve(result);
      return rest;
    });
    const el = prevFocusRef.current;
    prevFocusRef.current = null;
    if (el && typeof el.focus === 'function') {
      setTimeout(() => el.focus(), 0);
    }
  }, []);

  useEffect(() => {
    if (!current) return;
    if (!prevFocusRef.current) {
      prevFocusRef.current = document.activeElement;
    }
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    setTimeout(() => primaryBtnRef.current?.focus(), 0);

    const meta = TYPE_META[current.type] || TYPE_META.info;
    function onKeyDown(e) {
      if (e.key === 'Escape') {
        if (current.type === 'confirm') closeCurrent(false);
        else if (!meta.critical) closeCurrent(true);
      }
    }
    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [current, closeCurrent]);

  const isPlayful =
    current?.playful ||
    (typeof window !== 'undefined' &&
      (window.location.pathname.startsWith('/parent') ||
        window.location.pathname.includes('student-dashboard')));

  const meta = current ? TYPE_META[current.type] || TYPE_META.info : null;
  const displayTitle = current?.title || meta?.title || 'Notice';
  const primaryLabel =
    current?.confirmLabel || (current?.type === 'confirm' ? 'Confirm' : 'OK');
  const cancelLabel = current?.cancelLabel || 'Cancel';

  return (
    <FeedbackContext.Provider value={feedback}>
      {children}

      {/* Full-screen blocking Lottie LoaderOverlay (takes priority; never stacks with pop-ups) */}
      <LoaderOverlay open={overlayCount > 0} />

      {/* Tiny non-blocking toast for micro-confirmations like "Copied" */}
      {overlayCount === 0 && toastState && (
        <Toast
          message={toastState.message}
          type={toastState.type || 'success'}
          onClose={() => setToastState(null)}
        />
      )}

      {/* Centered Pop-ups for Errors, Warnings, Info, and Confirmations */}
      {overlayCount === 0 && current && meta && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/45 backdrop-blur-xs p-4 overflow-y-auto motion-safe:transition-opacity"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="feedback-modal-title"
          aria-describedby="feedback-modal-desc"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              if (current.type === 'confirm') closeCurrent(false);
              else if (!meta.critical) closeCurrent(true);
            }
          }}
        >
          <div
            className={`w-full max-w-md max-h-[90vh] overflow-y-auto bg-ui-surface border border-ui-border shadow-2xl text-center space-y-4 motion-safe:animate-pop ${
              isPlayful ? 'rounded-3xl p-7' : 'rounded-2xl p-6'
            }`}
          >
            <div
              className={`mx-auto flex items-center justify-center ${
                isPlayful ? 'w-16 h-16 rounded-3xl' : 'w-14 h-14 rounded-2xl'
              } ${meta.badgeClass}`}
            >
              <Icon name={current.icon || meta.icon} size={isPlayful ? 30 : 26} />
            </div>

            <div className="space-y-1.5">
              <h3
                id="feedback-modal-title"
                className={`font-fraunces font-bold text-ui-ink m-0 break-words ${
                  isPlayful ? 'text-xl' : 'text-lg'
                }`}
              >
                {displayTitle}
              </h3>
              <p
                id="feedback-modal-desc"
                className="text-sm text-ui-ink-secondary m-0 leading-relaxed break-words"
              >
                {current.message}
              </p>
            </div>

            {current.technicalDetail && current.showAdminDetails && (
              <div className="text-left">
                <button
                  type="button"
                  onClick={() => setShowTechDetails((v) => !v)}
                  className="text-[11px] font-semibold text-ui-ink-muted underline bg-transparent border-none p-0 cursor-pointer"
                >
                  {showTechDetails ? 'Hide technical details' : 'Details'}
                </button>
                {showTechDetails && (
                  <pre className="mt-1.5 p-2.5 rounded-xl bg-ui-surface-subtle border border-ui-border text-[11px] text-ui-ink-secondary whitespace-pre-wrap break-all m-0">
                    {current.technicalDetail}
                  </pre>
                )}
              </div>
            )}

            <div className="flex flex-col-reverse sm:flex-row gap-2 justify-center pt-1">
              {current.type === 'confirm' && (
                <button
                  type="button"
                  onClick={() => closeCurrent(false)}
                  className="flex-1 py-2.5 px-4 rounded-xl bg-ui-surface-subtle hover:bg-ui-border/40 text-ui-ink text-xs font-bold border border-ui-border cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-ui-focus"
                >
                  {cancelLabel}
                </button>
              )}
              <button
                ref={primaryBtnRef}
                type="button"
                onClick={() => closeCurrent(true)}
                className={`flex-1 py-2.5 px-5 text-xs font-bold border-none cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-ui-focus ${
                  isPlayful ? 'rounded-2xl py-3 text-sm' : 'rounded-xl'
                } ${current.danger === false ? 'bg-brand-forest hover:bg-brand-forest-deep text-white' : meta.btnClass}`}
              >
                {primaryLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </FeedbackContext.Provider>
  );
}
