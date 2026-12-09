import React from 'react';
import { supabase } from '../../lib/supabaseClient.js';
import { clearChunkReloadFlag, isChunkLoadError } from '../../lib/lazyWithRetry.js';

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, info) {
    if (typeof console !== 'undefined') {
      console.error('[ErrorBoundary]', error, info?.componentStack || '');
    }
  }

  handleReload = () => {
    clearChunkReloadFlag();
    window.location.reload();
  };

  handleLogout = async () => {
    clearChunkReloadFlag();
    try {
      await supabase.auth.signOut();
    } catch {
      // ignore signOut failure on stale session
    }
    window.location.href = '/login';
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const { error } = this.state;
    const isUpdateError = isChunkLoadError(error);
    const isAdmin = this.props.userRole === 'admin';

    return (
      <div className="min-h-screen flex items-center justify-center bg-[#FDF8EF] p-5 font-nunito">
        <div
          role="alert"
          className="bg-white max-w-md w-full rounded-3xl p-7 shadow-lg border border-[#E5DCC9] text-center space-y-4"
        >
          <div className="w-12 h-12 rounded-2xl bg-amber-100 text-amber-800 flex items-center justify-center mx-auto font-extrabold text-xl">
            !
          </div>
          <h2 className="font-fraunces text-2xl font-bold text-slate-900 m-0">
            {isUpdateError ? 'The app was updated. Please reload.' : 'Something went wrong'}
          </h2>
          <p className="text-xs text-slate-600 leading-relaxed m-0">
            {isUpdateError
              ? 'A newer version of EarlyLearn Hub is live. Reload this page to load the latest files.'
              : 'We hit an unexpected issue loading this screen. Reloading usually resolves it.'}
          </p>

          <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
            <button
              type="button"
              onClick={this.handleReload}
              className="flex-1 min-h-[44px] py-2.5 px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs cursor-pointer border-none"
            >
              Reload
            </button>
            <button
              type="button"
              onClick={this.handleLogout}
              className="flex-1 min-h-[44px] py-2.5 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs cursor-pointer border-none"
            >
              Log out
            </button>
          </div>

          {isAdmin && error && (
            <details className="text-left text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-xl p-3">
              <summary className="cursor-pointer font-bold text-slate-700">
                Technical details (Admin only)
              </summary>
              <pre className="mt-2 whitespace-pre-wrap break-all font-mono text-[10.5px] m-0">
                {String(error?.stack || error?.message || error)}
              </pre>
            </details>
          )}
        </div>
      </div>
    );
  }
}
