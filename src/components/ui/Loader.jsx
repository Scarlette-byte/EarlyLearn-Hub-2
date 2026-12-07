import { useEffect, useState, useRef } from 'react';

const SIZE_MAP = {
  sm: 'w-10 h-6',
  md: 'w-28 h-16',
  lg: 'w-52 h-32',
};

function DotsFallback({ size = 'md', animated = true }) {
  const dotSize = size === 'sm' ? 'w-1.5 h-1.5' : size === 'lg' ? 'w-3.5 h-3.5' : 'w-2.5 h-2.5';
  const anim = animated ? 'animate-bounce' : '';
  return (
    <span className="inline-flex items-center gap-1.5" aria-hidden="true">
      <span
        className={`${dotSize} rounded-full bg-brand-forest ${anim}`}
        style={animated ? { animationDelay: '0ms' } : undefined}
      />
      <span
        className={`${dotSize} rounded-full bg-brand-yellow ${anim}`}
        style={animated ? { animationDelay: '150ms' } : undefined}
      />
      <span
        className={`${dotSize} rounded-full bg-dash-burnt ${anim}`}
        style={animated ? { animationDelay: '300ms' } : undefined}
      />
    </span>
  );
}

function decodeDataUriToArrayBuffer(dataUri) {
  const commaIdx = dataUri.indexOf(',');
  if (commaIdx === -1) return null;
  const meta = dataUri.slice(0, commaIdx);
  const payload = dataUri.slice(commaIdx + 1);
  if (!meta.includes(';base64')) {
    const text = decodeURIComponent(payload);
    return new TextEncoder().encode(text).buffer;
  }
  const binary = atob(payload);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

/**
 * Shared DotLottie Loader (.lottie).
 * Lazy-loads @lottiefiles/dotlottie-react and src/assets/lottie/loader.lottie.
 * Respects prefers-reduced-motion and pauses when tab is hidden.
 */
export default function Loader({ size = 'md', label, className = '' }) {
  const [DotLottieComp, setDotLottieComp] = useState(null);
  const [lottieSrc, setLottieSrc] = useState(null);
  const [lottieData, setLottieData] = useState(null);
  const [reducedMotion, setReducedMotion] = useState(false);
  const playerRef = useRef(null);

  useEffect(() => {
    if (typeof window !== 'undefined' && window.matchMedia) {
      setReducedMotion(window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    }
    let mounted = true;
    Promise.all([
      import('@lottiefiles/dotlottie-react'),
      import('../../assets/lottie/loader.lottie?url'),
      import('@lottiefiles/dotlottie-web/dotlottie-player.wasm?url'),
    ])
      .then(([mod, urlMod, wasmMod]) => {
        if (!mounted) return;
        const wasmUrl = wasmMod?.default || wasmMod;
        if (wasmUrl && typeof mod.setWasmUrl === 'function') {
          mod.setWasmUrl(wasmUrl);
        }
        const Comp = mod.DotLottieReact || mod.default?.DotLottieReact || mod.default;
        if (Comp) setDotLottieComp(() => Comp);
        const resolvedUrl = urlMod.default || urlMod;
        if (typeof resolvedUrl === 'string' && resolvedUrl.startsWith('data:')) {
          const buf = decodeDataUriToArrayBuffer(resolvedUrl);
          if (buf) {
            setLottieData(buf);
            return;
          }
        }
        setLottieSrc(resolvedUrl);
      })
      .catch(() => {});

    return () => {
      mounted = false;
    };
  }, []);

  // Pause animation when browser tab is hidden, resume when visible
  useEffect(() => {
    let playPromise = null;
    function onVisibilityChange() {
      const player = playerRef.current;
      if (!player) return;
      try {
        if (document.hidden) {
          if (playPromise && typeof playPromise.then === 'function') {
            playPromise.then(() => player.pause?.()).catch(() => {});
          } else {
            player.pause?.();
          }
        } else if (!reducedMotion) {
          const res = player.play?.();
          if (res && typeof res.catch === 'function') {
            playPromise = res.catch(() => {});
          }
        }
      } catch {}
    }
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [reducedMotion]);

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={label || 'Loading'}
      className={`inline-flex flex-col items-center justify-center gap-2 ${className}`}
    >
      <div className={`relative overflow-hidden flex items-center justify-center ${SIZE_MAP[size] || SIZE_MAP.md}`}>
        {reducedMotion ? (
          <DotsFallback size={size} animated={false} />
        ) : !DotLottieComp || (!lottieSrc && !lottieData) ? (
          <DotsFallback size={size} animated />
        ) : (
          <DotLottieComp
            src={lottieData ? undefined : lottieSrc}
            data={lottieData || undefined}
            loop
            autoplay
            layout={{ fit: 'cover', align: [0.5, 0.5] }}
            dotLottieRefCallback={(instance) => {
              playerRef.current = instance;
            }}
            className="w-full h-full"
          />
        )}
      </div>
      {label && (
        <span className="text-xs font-semibold text-ui-ink-muted">{label}</span>
      )}
    </div>
  );
}

/**
 * Blocking LoaderOverlay: transparent by default so the page behind is never tinted or blurred,
 * with optional `variant="fullscreen"` for a full-screen wash. Locks body scroll while active.
 */
export function LoaderOverlay({ open, variant = 'transparent', label = 'Loading' }) {
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  if (!open) return null;

  const backdropClass =
    variant === 'fullscreen'
      ? 'bg-ui-bg/90 backdrop-blur-xs'
      : 'bg-transparent';

  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      aria-label={label}
      className={`fixed inset-0 z-[110] flex items-center justify-center select-none pointer-events-auto ${backdropClass}`}
    >
      <span className="sr-only">{label}</span>
      <div className="scale-125 drop-shadow-[0_2px_10px_rgba(0,0,0,0.18)]">
        <Loader size="lg" />
      </div>
    </div>
  );
}
