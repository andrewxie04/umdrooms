// src/lib/motion.ts — Apple HIG / SwiftUI-calibrated spring & easing presets.

export const APPLE_SPRING = {
  type: 'spring' as const,
  stiffness: 420,
  damping: 34,
  mass: 0.9,
};

export const APPLE_SPRING_GENTLE = {
  type: 'spring' as const,
  stiffness: 320,
  damping: 30,
  mass: 1,
};

export const APPLE_SPRING_QUICK = {
  type: 'spring' as const,
  stiffness: 520,
  damping: 36,
  mass: 0.7,
};

export const APPLE_EASE = [0.25, 0.1, 0.25, 1] as const;

export const APPLE_SPRING_POP_EASE = 'cubic-bezier(0.34, 1.56, 0.64, 1)';

export const APPLE_REDUCED_TRANSITION = {
  duration: 0.01,
} as const;

/** Returns true when the user has requested reduced motion at the OS/browser level. */
export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Resolves a Framer Motion transition to an instant transition under reduced motion. */
export function motionTransition<T extends object>(transition: T): T | typeof APPLE_REDUCED_TRANSITION {
  return prefersReducedMotion() ? APPLE_REDUCED_TRANSITION : transition;
}
