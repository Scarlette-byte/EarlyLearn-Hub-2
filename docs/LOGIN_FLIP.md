# Book-Style Flip Transition Between Login & Sign Up

## 1. Animation Approach & Architecture
- **Shared Shell ([src/components/AuthBookShell.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/AuthBookShell.jsx)):**
  - Both `/login` and `/signup` in [src/App.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/App.jsx) render `<AuthBookShell mode="login" | "signup" />`, keeping the card and both forms mounted in memory across route transitions so non-password draft values are preserved and browser Back/Forward plays the flip in reverse.
  - **Desktop (`>= 768px`):** Uses `framer-motion` (`duration: 0.8s`, `ease: 'easeInOut'`) to sweep the brand panel between the left (`login`) and right (`signup`) halves while rotating `rotateY(0deg -> 180deg)` inside a `perspective: 1600px` container (`transformStyle: 'preserve-3d'`, `backfaceVisibility: 'hidden'`). Inner brand content is counter-rotated and swapped at the 400ms midpoint so text is never mirrored.
  - **Fallbacks (`< 768px` mobile/tablet & `prefers-reduced-motion`):** Uses a vertical compact banner + form stack on `< 768px` and a 200ms fade/slide without 3D rotation when `prefers-reduced-motion` is enabled.
- **Accessibility & Guards:**
  - Updates `document.title` per route (`Sign In | EarlyLearn Hub` / `Create Account | EarlyLearn Hub`).
  - Announces `"Sign up form shown"` / `"Sign in form shown"` via an `aria-live="polite"` region.
  - Marks the inactive form `aria-hidden` and `inert` so it is not tabbable, and moves focus to the first input of the newly active form after the transition completes.
  - Disables the toggle links while `isFlipping` or a form submission is in progress.

## 2. How I Can Check It Myself
1. Open `/login` on desktop (`>= 768px`), click **Sign Up**: confirm the brand panel sweeps to the right with a 3D page turn and the sign-up form appears on the left.
2. Click **Log in**: confirm it reverses smoothly back to `/login`.
3. Use the browser **Back** and **Forward** buttons: confirm the flip plays in reverse/forward.
4. Refresh directly on `/signup`: confirm it loads directly into the sign-up state with no initial flip animation.
5. Resize to `320px`–`390px` phone width: confirm the compact top banner + form stack renders with no horizontal overflow.
6. Enable **Reduce motion** in OS accessibility settings: confirm the 3D flip is replaced by a quick fade.
