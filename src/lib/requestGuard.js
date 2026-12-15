/**
 * Shared client-side safeguards against request storms and infinite retry loops:
 * 1. In-flight deduplication (`dedupeInFlight`)
 * 2. Circuit breaker (`circuitGuard`) stopping 401/403/4xx and repeated failures
 * 3. Exponential backoff (`withBackoff`) for transient network errors (max 3 tries, never 4xx)
 * 4. Dev-only loop detector warning (>20 requests to the same URL in 10 seconds)
 */

const inFlightMap = new Map();
const cacheMap = new Map();
const circuitMap = new Map(); // key -> { failures, openedAt }

const MAX_CONSECUTIVE_FAILURES = 3;
const CIRCUIT_OPEN_MS = 30000;

export function isAuthStatusOrError(err) {
  const status = Number(err?.status || err?.code || 0);
  const msg = String(err?.message || err || '').toLowerCase();
  return (
    status === 401 ||
    status === 403 ||
    msg.includes('jwt expired') ||
    msg.includes('invalid refresh token') ||
    msg.includes('refresh_token_not_found') ||
    msg.includes('not authenticated') ||
    msg.includes('unauthorized')
  );
}

export function isClient4xxError(err) {
  const status = Number(err?.status || 0);
  return status >= 400 && status < 500;
}

export function isCircuitOpen(key) {
  const rec = circuitMap.get(key);
  if (!rec || rec.failures < MAX_CONSECUTIVE_FAILURES) return false;
  if (Date.now() - rec.openedAt > CIRCUIT_OPEN_MS) {
    circuitMap.delete(key);
    return false;
  }
  return true;
}

export function invalidateCache(keyOrPrefix) {
  if (!keyOrPrefix) {
    cacheMap.clear();
    return;
  }
  for (const k of cacheMap.keys()) {
    if (k === keyOrPrefix || k.startsWith(keyOrPrefix)) {
      cacheMap.delete(k);
    }
  }
}

export function resetCircuit(key) {
  if (key) circuitMap.delete(key);
  else circuitMap.clear();
}

export function recordCircuitFailure(key, err) {
  if (!key) return;
  const prev = circuitMap.get(key) || { failures: 0, openedAt: 0 };
  const failures = isAuthStatusOrError(err) || isClient4xxError(err)
    ? MAX_CONSECUTIVE_FAILURES
    : prev.failures + 1;
  circuitMap.set(key, { failures, openedAt: Date.now() });
}

export async function dedupeInFlight(key, fn, { ttlMs = 0, force = false } = {}) {
  if (isCircuitOpen(key)) {
    throw new Error('This section is temporarily unavailable. Please try again in a moment.');
  }

  if (!force && ttlMs > 0) {
    const cached = cacheMap.get(key);
    if (cached && Date.now() - cached.ts < ttlMs) {
      return cached.value;
    }
  }

  if (inFlightMap.has(key)) {
    return inFlightMap.get(key);
  }

  const promise = Promise.resolve()
    .then(fn)
    .then((val) => {
      resetCircuit(key);
      if (ttlMs > 0) cacheMap.set(key, { value: val, ts: Date.now() });
      return val;
    })
    .catch((err) => {
      recordCircuitFailure(key, err);
      throw err;
    })
    .finally(() => {
      inFlightMap.delete(key);
    });

  inFlightMap.set(key, promise);
  return promise;
}

export async function withBackoff(fn, { maxTries = 3, baseDelayMs = 400 } = {}) {
  let lastErr;
  for (let attempt = 0; attempt < maxTries; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (isClient4xxError(err) || isAuthStatusOrError(err) || attempt === maxTries - 1) {
        throw err;
      }
      const delay = baseDelayMs * Math.pow(2, attempt);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  throw lastErr;
}

let loopGuardInstalled = false;

export function installDevRequestLoopGuard() {
  if (loopGuardInstalled || typeof window === 'undefined' || typeof window.fetch !== 'function') {
    return;
  }
  const isDev = typeof import.meta !== 'undefined' && Boolean(import.meta.env?.DEV);
  if (!isDev) return;

  loopGuardInstalled = true;
  const origFetch = window.fetch.bind(window);
  const hitsByUrl = new Map(); // normalizedUrl -> timestamps[]

  window.fetch = function guardedFetch(input, init) {
    try {
      const rawUrl = typeof input === 'string' ? input : input?.url || '';
      const base = rawUrl.split('?')[0];
      const now = Date.now();
      const recent = (hitsByUrl.get(base) || []).filter((ts) => now - ts < 10000);
      recent.push(now);
      hitsByUrl.set(base, recent);
      if (recent.length === 21) {
        console.warn(
          `[DevLoopGuard] High request rate detected: "${base}" called >20 times in 10s.`
        );
      }
    } catch {
      // never break fetch
    }
    return origFetch(input, init);
  };
}
