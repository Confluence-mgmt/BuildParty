import { useSyncExternalStore } from "react";

/** UI-1 breakpoints (spec section 3): phone under 720 px, tablet 720 to 1099 px, desktop from 1100 px. */
export type Layout = "phone" | "tablet" | "desktop";
export const TABLET_MIN = 720;
export const DESKTOP_MIN = 1100;

export function layoutFor(width: number): Layout {
  if (width >= DESKTOP_MIN) return "desktop";
  if (width >= TABLET_MIN) return "tablet";
  return "phone";
}

const QUERIES = [`(min-width: ${TABLET_MIN}px)`, `(min-width: ${DESKTOP_MIN}px)`];

/** The current layout, updated when the window crosses a breakpoint. */
export function useLayout(): Layout {
  return useSyncExternalStore(
    (cb) => {
      const mqs = QUERIES.map((q) => window.matchMedia?.(q));
      mqs.forEach((mq) => mq?.addEventListener("change", cb));
      return () => mqs.forEach((mq) => mq?.removeEventListener("change", cb));
    },
    () => {
      const [tablet, desktop] = QUERIES.map((q) => window.matchMedia?.(q).matches ?? false);
      return desktop ? "desktop" : tablet ? "tablet" : "phone";
    },
  );
}
