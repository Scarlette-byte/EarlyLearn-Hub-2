import React, { useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import Login from '../pages/Login.jsx';
import SignUp from '../pages/SignUp.jsx';
import PineappleLogo from './PineappleLogo.jsx';
import AppIdentityFooter from './AppIdentityFooter.jsx';

export default function AuthBookShell({ mode = 'login' }) {
  const prefersReducedMotion = useReducedMotion();
  const isSignUp = mode === 'signup';
  const [announcement, setAnnouncement] = useState('');
  const [panelContentMode, setPanelContentMode] = useState(mode);
  const [isFlipping, setIsFlipping] = useState(false);
  const prevModeRef = useRef(mode);
  const loginPanelRef = useRef(null);
  const signUpPanelRef = useRef(null);

  // Update page title & aria-live announcement on mode change
  useEffect(() => {
    document.title = isSignUp ? 'Create Account | EarlyLearn Hub' : 'Sign In | EarlyLearn Hub';

    if (prevModeRef.current !== mode) {
      prevModeRef.current = mode;
      setIsFlipping(true);
      setAnnouncement(isSignUp ? 'Sign up form shown' : 'Sign in form shown');

      // Swap brand panel text at midpoint of 800ms turn so it is never mirrored
      const midTimer = setTimeout(() => {
        setPanelContentMode(mode);
      }, prefersReducedMotion ? 0 : 400);

      const endTimer = setTimeout(() => {
        setIsFlipping(false);
        const targetContainer = isSignUp ? signUpPanelRef.current : loginPanelRef.current;
        const firstInput = targetContainer?.querySelector('input, select, button');
        if (firstInput && typeof firstInput.focus === 'function') {
          firstInput.focus({ preventScroll: true });
        }
      }, prefersReducedMotion ? 150 : 820);

      return () => {
        clearTimeout(midTimer);
        clearTimeout(endTimer);
      };
    } else {
      setPanelContentMode(mode);
    }
  }, [mode, isSignUp, prefersReducedMotion]);

  const panelIsSignUp = panelContentMode === 'signup';

  return (
    <div className="min-h-screen min-h-[100dvh] bg-ui-panel text-ui-ink font-nunito flex flex-col items-center justify-center p-3 sm:p-6 lg:p-8 relative overflow-x-hidden">
      {/* Screen-reader live announcement */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>

      {/* Shared Wallpaper */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden" aria-hidden="true">
        <img
          src="/login-landscape-bg.png"
          alt=""
          loading="lazy"
          className="w-full h-full object-cover object-center"
        />
        <div className="absolute inset-0 bg-gradient-to-br from-[#0D2B1E]/65 via-[#123B29]/50 to-[#1B5139]/60 backdrop-blur-[2px]" />
      </div>

      {/* Shared Split Card */}
      <div
        className="relative z-10 w-full max-w-4xl bg-ui-surface rounded-3xl shadow-2xl border border-white/15 overflow-hidden max-h-[calc(100dvh-1.5rem)] sm:max-h-[calc(100dvh-3rem)] flex flex-col md:block"
        style={{ perspective: prefersReducedMotion ? undefined : '1600px' }}
      >
        {/* MOBILE / TABLET (<768px): Compact Top Banner */}
        <div className="md:hidden relative overflow-hidden bg-ui-panel text-white p-5 shrink-0">
          <img
            src="/login-landscape-bg.png"
            alt=""
            aria-hidden="true"
            loading="lazy"
            className="absolute inset-0 w-full h-full object-cover object-center"
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-br from-[#0D2B1E]/85 via-[#123B29]/75 to-[#1B5139]/80"
          />
          <div className="relative z-10 flex items-center justify-between gap-3">
            <PineappleLogo size={36} showText />
            <span className="text-xs font-bold text-white/85">
              {isSignUp ? 'Create Account' : 'Welcome Back'}
            </span>
          </div>
        </div>

        {/* DESKTOP (>=768px): Two-column grid holding both forms + sweeping 3D Brand Panel */}
        <div className="relative flex-1 overflow-y-auto md:overflow-visible md:grid md:grid-cols-12 md:min-h-[560px]">
          {/* LEFT HALF: Sign-Up Form (visible when mode === 'signup', hidden/inert on login) */}
          <div
            ref={signUpPanelRef}
            aria-hidden={!isSignUp}
            inert={!isSignUp ? '' : undefined}
            className={`md:col-span-6 md:max-h-[calc(100dvh-3rem)] md:overflow-y-auto transition-all duration-500 ${
              isSignUp
                ? 'block opacity-100 translate-x-0 pointer-events-auto'
                : 'hidden md:block md:opacity-0 md:-translate-x-3 md:pointer-events-none'
            }`}
          >
            <SignUp embedded isFlipping={isFlipping} />
          </div>

          {/* RIGHT HALF: Login Form (visible when mode === 'login', hidden/inert on signup) */}
          <div
            ref={loginPanelRef}
            aria-hidden={isSignUp}
            inert={isSignUp ? '' : undefined}
            className={`md:col-span-6 md:max-h-[calc(100dvh-3rem)] md:overflow-y-auto transition-all duration-500 ${
              !isSignUp
                ? 'block opacity-100 translate-x-0 pointer-events-auto'
                : 'hidden md:block md:opacity-0 md:translate-x-3 md:pointer-events-none'
            }`}
          >
            <Login embedded isFlipping={isFlipping} />
          </div>

          {/* DESKTOP OVERLAYING BRAND PANEL (sweeps between Left & Right with 3D book-page turn) */}
          <motion.div
            initial={false}
            animate={
              prefersReducedMotion
                ? { x: isSignUp ? '100%' : '0%', rotateY: 0 }
                : { x: isSignUp ? '100%' : '0%', rotateY: isSignUp ? 180 : 0 }
            }
            transition={{
              duration: prefersReducedMotion ? 0.2 : 0.8,
              ease: 'easeInOut',
            }}
            style={{
              transformStyle: 'preserve-3d',
              willChange: 'transform',
            }}
            className="hidden md:block absolute inset-y-0 left-0 w-1/2 z-20 shadow-2xl"
          >
            {/* FRONT FACE (Login state: visible at rotateY 0deg) */}
            <div
              style={{ backfaceVisibility: 'hidden' }}
              className={`absolute inset-0 overflow-hidden bg-ui-panel text-white flex flex-col justify-between p-8 lg:p-10 ${
                prefersReducedMotion && isSignUp ? 'opacity-0 pointer-events-none' : 'opacity-100'
              }`}
            >
              <img
                src="/login-landscape-bg.png"
                alt=""
                aria-hidden="true"
                loading="lazy"
                className="absolute inset-0 w-full h-full object-cover object-center"
              />
              <div
                aria-hidden="true"
                className="absolute inset-0 bg-gradient-to-br from-[#0D2B1E]/85 via-[#123B29]/75 to-[#1B5139]/80"
              />
              <div className="absolute inset-0 pointer-events-none overflow-hidden" aria-hidden="true">
                <div className="hidden lg:block absolute -right-28 top-1/2 -translate-y-1/2 w-80 h-80 rounded-full bg-gradient-to-br from-brand-leaf/45 to-brand-forest-deep/80 shadow-inner" />
                <div className="absolute bottom-6 left-1/2 -translate-x-1/2 w-44 h-44 rounded-full bg-gradient-to-tr from-brand-forest-deep via-brand-leaf/60 to-brand-yellow/35 opacity-80 shadow-lg" />
                <div className="absolute -bottom-16 -left-16 w-56 h-56 rounded-full bg-gradient-to-tr from-brand-yellow/25 to-brand-leaf/35" />
              </div>
              <div className="relative z-10 space-y-4">
                <PineappleLogo size={48} showText />
                <h2 className="font-baloo text-3xl font-extrabold leading-tight">Welcome Back</h2>
                <p className="text-sm text-white/80 leading-relaxed">
                  Sign in to access your Manolo Fortich MSWDO Early Childhood Care &amp; Development dashboard.
                </p>
              </div>
              <div className="relative z-10 mt-6 pt-4 border-t border-white/15 text-xs text-white/75">
                Protected access for MSWDO staff, CDC teachers, and approved parents.
              </div>
            </div>

            {/* BACK FACE (Sign-Up state: visible at rotateY 180deg) */}
            <div
              style={{
                backfaceVisibility: 'hidden',
                transform: prefersReducedMotion ? 'none' : 'rotateY(180deg)',
              }}
              className={`absolute inset-0 overflow-hidden bg-ui-panel text-white flex flex-col justify-between p-8 lg:p-10 ${
                prefersReducedMotion && !isSignUp ? 'opacity-0 pointer-events-none' : 'opacity-100'
              }`}
            >
              <img
                src="/login-landscape-bg.png"
                alt=""
                aria-hidden="true"
                loading="lazy"
                className="absolute inset-0 w-full h-full object-cover object-center"
              />
              <div
                aria-hidden="true"
                className="absolute inset-0 bg-gradient-to-br from-[#0D2B1E]/85 via-[#123B29]/75 to-[#1B5139]/80"
              />
              <div className="absolute inset-0 pointer-events-none overflow-hidden" aria-hidden="true">
                <div className="hidden lg:block absolute -left-28 top-1/2 -translate-y-1/2 w-80 h-80 rounded-full bg-gradient-to-br from-brand-leaf/45 to-brand-forest-deep/80 shadow-inner" />
                <div className="absolute bottom-6 left-1/2 -translate-x-1/2 w-44 h-44 rounded-full bg-gradient-to-tr from-brand-forest-deep via-brand-leaf/60 to-brand-yellow/35 opacity-80 shadow-lg" />
                <div className="absolute -bottom-16 -right-16 w-56 h-56 rounded-full bg-gradient-to-tr from-brand-yellow/25 to-brand-leaf/35" />
              </div>
              <div className="relative z-10 space-y-4">
                <PineappleLogo size={48} showText />
                <h2 className="font-baloo text-3xl font-extrabold leading-tight">Join EarlyLearn Hub</h2>
                <p className="text-sm text-white/80 leading-relaxed">
                  Create your parent or teacher account for the Manolo Fortich MSWDO Early Childhood Care &amp; Development Portal.
                </p>
              </div>
              <div className="relative z-10 mt-6 pt-4 border-t border-white/15 text-xs text-white/75">
                Parent accounts are created first; your child&apos;s details are collected after you sign in and connect with your teacher.
              </div>
            </div>
          </motion.div>
        </div>
      </div>

      <AppIdentityFooter variant="dark" className="relative z-10 mt-3 px-2" />
    </div>
  );
}
