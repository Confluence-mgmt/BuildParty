import type { ReactNode } from "react";
import { seatStyle } from "./seatStyle";

export interface ToastProps {
  children: ReactNode;
  /** The friend this is about (their colour edge); undefined = neutral. */
  seatIndex?: number;
  tone?: "info" | "ready" | "stop";
  action?: { label: string; onClick: () => void };
  onDismiss?: () => void;
  /** Fixed at the bottom of the screen (default) or inline (gallery, lists). */
  floating?: boolean;
}

/** UI-1: a short toast ("Ana's buddy made jumps higher · v4 · Undo"). WorldToast moves onto it in UI-5. */
export function Toast({ children, seatIndex, tone = "info", action, onDismiss, floating = true }: ToastProps) {
  return (
    <div className={`toast toast-${tone}${floating ? " floating" : ""}`} role={tone === "stop" ? "alert" : "status"} style={seatStyle(seatIndex)}>
      <span className="toast-text">{children}</span>
      {action && (
        <button type="button" className="secondary" onClick={action.onClick}>
          {action.label}
        </button>
      )}
      {onDismiss && (
        <button type="button" className="link" aria-label="Dismiss" onClick={onDismiss}>
          ×
        </button>
      )}
    </div>
  );
}
