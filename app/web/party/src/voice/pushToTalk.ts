/**
 * T-50 mic gestures: hold to talk (release sends), or a quick tap to toggle
 * (tap again to send). Keyboard: Enter or Space toggles.
 */
export const HOLD_MS = 350;

export interface PttHandlers {
  start(): void;
  stop(): void;
  isListening(): boolean;
  now?: () => number;
}

export function pushToTalk(h: PttHandlers) {
  const now = h.now ?? (() => Date.now());
  let downAt = 0;
  let stopOnUp = false;
  return {
    down() {
      downAt = now();
      stopOnUp = h.isListening();
      if (!stopOnUp) h.start();
    },
    up() {
      if (stopOnUp || now() - downAt >= HOLD_MS) h.stop();
      stopOnUp = false;
    },
    /** Enter, Space, or a click with no pointer (screen readers). */
    toggle() {
      if (h.isListening()) h.stop();
      else h.start();
    },
  };
}
