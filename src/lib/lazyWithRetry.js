import { lazy } from 'react';

const RELOAD_FLAG_KEY = 'earlylearn_chunk_reload_at';
const RELOAD_COOLDOWN_MS = 30000;

export function isChunkLoadError(err) {
  const msg = String(err?.message || err || '').toLowerCase();
  return (
    msg.includes('failed to fetch dynamically imported module') ||
    msg.includes('importing a module script failed') ||
    msg.includes('loading chunk') ||
    msg.includes('loading css chunk') ||
    msg.includes('mime type') ||
    msg.includes('expected a javascript-or-wasm module script')
  );
}

export function triggerGuardedReload() {
  if (typeof window === 'undefined') return false;
  try {
    const last = Number(sessionStorage.getItem(RELOAD_FLAG_KEY) || '0');
    const now = Date.now();
    if (!last || now - last > RELOAD_COOLDOWN_MS) {
      sessionStorage.setItem(RELOAD_FLAG_KEY, String(now));
      window.location.reload();
      return true;
    }
  } catch {
    // sessionStorage unavailable
  }
  return false;
}

export function clearChunkReloadFlag() {
  try {
    sessionStorage.removeItem(RELOAD_FLAG_KEY);
  } catch {
    // ignore
  }
}

/**
 * Wraps React.lazy() so dynamic chunk imports retry once on transient failure,
 * then trigger at most ONE guarded full reload before bubbling to ErrorBoundary.
 */
export function lazyWithRetry(importer) {
  return lazy(async () => {
    try {
      const mod = await importer();
      clearChunkReloadFlag();
      return mod;
    } catch (firstErr) {
      if (!isChunkLoadError(firstErr)) throw firstErr;
      try {
        const retryMod = await importer();
        clearChunkReloadFlag();
        return retryMod;
      } catch (secondErr) {
        triggerGuardedReload();
        throw secondErr;
      }
    }
  });
}

let preloadGuardInstalled = false;

export function installVitePreloadErrorGuard() {
  if (typeof window === 'undefined' || preloadGuardInstalled) return;
  preloadGuardInstalled = true;
  window.addEventListener('vite:preloadError', (event) => {
    if (triggerGuardedReload()) {
      event.preventDefault();
    }
  });
}
