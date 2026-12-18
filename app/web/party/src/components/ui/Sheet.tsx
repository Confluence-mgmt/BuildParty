import { useEffect, useId, useRef, type ReactNode } from "react";

export interface SheetProps {
  open: boolean;
  title: string;
  onClose: () => void;
  /** bottom (phone, default), left or right (tablet drawers). */
  side?: "bottom" | "left" | "right";
  children: ReactNode;
  /** Test id on the panel. */
  testId?: string;
}

/** UI-1: a sheet or drawer over the page: labelled dialog, Escape and the scrim close it, focus moves in. */
export function Sheet({ open, title, onClose, side = "bottom", children, testId }: SheetProps) {
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open) return;
    const back = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close.current();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      back?.focus?.();
    };
  }, [open]);
  if (!open) return null;
  return (
    <div className={`sheet-layer sheet-${side}`}>
      <div className="sheet-scrim" aria-hidden="true" onClick={onClose} />
      <div ref={panel} className="sheet" role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1} data-testid={testId}>
        <div className="sheet-head">
          {side === "bottom" && <span className="sheet-grip" aria-hidden="true" />}
          <h2 id={id} className="sheet-title">
            {title}
          </h2>
          <button type="button" className="secondary sheet-close" onClick={onClose}>
            Close
          </button>
        </div>
        <div className="sheet-body">{children}</div>
      </div>
    </div>
  );
}
