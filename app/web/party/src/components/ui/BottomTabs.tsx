import type { ReactNode } from "react";

export interface BottomTab<K extends string> {
  key: K;
  label: string;
  icon?: ReactNode;
  /** A small count badge ("needs you"). */
  badge?: number;
}

export interface BottomTabsProps<K extends string> {
  /** Accessible name of the tab list. */
  label: string;
  tabs: BottomTab<K>[];
  value: K;
  onChange: (key: K) => void;
  /** id of the tab panel these tabs control. */
  panelId: string;
}

/** UI-1: the phone's bottom tab bar (Buddy · Stage · Party). Each tab has data-testid="tab-<key>"; arrows move. */
export function BottomTabs<K extends string>({ label, tabs, value, onChange, panelId }: BottomTabsProps<K>) {
  const move = (dir: 1 | -1) => {
    const i = tabs.findIndex((t) => t.key === value);
    const next = tabs[(i + dir + tabs.length) % tabs.length]!;
    onChange(next.key);
    document.getElementById(`${panelId}-tab-${next.key}`)?.focus();
  };
  return (
    <div
      role="tablist"
      aria-label={label}
      className="bottom-tabs"
      onKeyDown={(e) => {
        if (e.key === "ArrowRight") move(1);
        if (e.key === "ArrowLeft") move(-1);
      }}
    >
      {tabs.map((t) => (
        <button
          key={t.key}
          id={`${panelId}-tab-${t.key}`}
          data-testid={`tab-${t.key}`}
          type="button"
          role="tab"
          aria-selected={value === t.key}
          aria-controls={panelId}
          tabIndex={value === t.key ? 0 : -1}
          onClick={() => onChange(t.key)}
        >
          {t.icon && <span className="tab-icon" aria-hidden="true">{t.icon}</span>}
          {t.label}
          {!!t.badge && (
            <span className="tab-badge">
              {t.badge}
              <span className="visually-hidden"> need you</span>
            </span>
          )}
        </button>
      ))}
    </div>
  );
}
