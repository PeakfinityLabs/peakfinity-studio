"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { pillStyle, useSlidingPill } from "@/components/ui/sliding-pill";

const KEY = "studio-theme";
type Theme = "studio" | "jarvis" | "glass";
const THEMES: Theme[] = ["studio", "jarvis", "glass"];
const LABEL: Record<Theme, string> = { studio: "Studio", jarvis: "Jarvis", glass: "Glass" };

/** Three-way switch: default Studio, the Jarvis HUD, or the Glass theme. */
export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>("studio");
  const [hoverIndex, setHoverIndex] = useState(-1);
  useEffect(() => {
    const saved = document.documentElement.dataset.theme;
    setTheme(saved === "jarvis" || saved === "glass" ? saved : "studio");
  }, []);

  const { containerRef, itemRef, active, hover } = useSlidingPill(
    THEMES.indexOf(theme),
    hoverIndex
  );

  const choose = (next: Theme) => {
    setTheme(next);
    if (next === "studio") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem(KEY, next);
    } catch {
      // private mode — theme still applies for this page view
    }
  };

  return (
    <div
      ref={containerRef}
      role="radiogroup"
      aria-label="Theme"
      onMouseLeave={() => setHoverIndex(-1)}
      className="relative flex items-center gap-0.5 rounded-full border bg-card/60 p-1"
    >
      <span aria-hidden className="nav-pill nav-pill-hover" style={pillStyle(hover)} />
      <span aria-hidden className="nav-pill nav-pill-active" style={pillStyle(active)} />
      {THEMES.map((t, i) => (
        <button
          key={t}
          ref={itemRef(i)}
          type="button"
          role="radio"
          aria-checked={theme === t}
          onMouseEnter={() => setHoverIndex(i)}
          onFocus={() => setHoverIndex(i)}
          onClick={() => choose(t)}
          className={cn(
            "relative z-10 rounded-full px-3 py-1 text-xs font-medium transition-colors",
            theme === t ? "text-background" : "text-muted-foreground hover:text-foreground"
          )}
        >
          {LABEL[t]}
        </button>
      ))}
    </div>
  );
}
