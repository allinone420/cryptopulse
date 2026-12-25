import confetti from 'canvas-confetti';

let cleanupTimer: ReturnType<typeof setTimeout> | null = null;

export function clearConfetti() {
  if (cleanupTimer) {
    clearTimeout(cleanupTimer);
    cleanupTimer = null;
  }
  try {
    confetti.reset();
  } catch {}
}

/**
 * Lightweight, WebView-safe confetti burst.
 * Caps particle count and enforces a hard canvas cleanup timer so particles can never freeze stuck on screen.
 */
export function fireConfetti(options: confetti.Options = {}) {
  try {
    clearConfetti();
    const safeParticleCount = Math.min(Math.max(20, options.particleCount ?? 55), 70);
    confetti({
      origin: { y: 0.6 },
      spread: 65,
      ticks: 85,
      gravity: 1.2,
      ...options,
      particleCount: safeParticleCount,
      disableForReducedMotion: true
    });
    cleanupTimer = setTimeout(() => {
      try {
        confetti.reset();
      } catch {}
      cleanupTimer = null;
    }, 2000);
  } catch {}
}
