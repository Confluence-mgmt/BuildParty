import type { ButtonHTMLAttributes } from "react";

export interface PrimaryActionProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Phone: full width and sticky above the bottom tabs. */
  sticky?: boolean;
}

/** UI-1: the one big action of a phase: a 56 px pill (spec 1.2 and 1.7). */
export function PrimaryAction({ sticky, className, type = "button", ...rest }: PrimaryActionProps) {
  return <button type={type} className={`primary-action${sticky ? " sticky" : ""}${className ? ` ${className}` : ""}`} {...rest} />;
}
