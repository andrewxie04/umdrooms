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
