import { cn } from "@/lib/utils";
import type { ModelSlug } from "@/lib/models/registry";

/** Glass theme only: RGB accent per category (card glow, glyph tile, rail). */
export const MODEL_ACCENT: Record<string, string> = {
  IMAGE: "236 176 122",
  VIDEO: "150 152 255",
  WORKSPACE: "126 224 192",
};

/**
 * Distinct monochrome geometric mark per model, on an elevated tile.
 * Purely decorative — gives each model card a visual identity within the
 * strict black/grey/white system.
 */
export function ModelGlyph({
  slug,
  className,
}: {
  slug: ModelSlug | "omni-zone" | "muse-zone" | "overlays" | "qa" | "factory";
  className?: string;
}) {
  return (
    <span
      className={cn(
        "flex items-center justify-center rounded-xl border bg-elevated text-foreground",
        className
      )}
    >
      <svg viewBox="0 0 24 24" className="h-1/2 w-1/2" fill="none" aria-hidden>
        {glyphs[slug]}
      </svg>
    </span>
  );
}

const glyphs: Record<ModelSlug | "omni-zone" | "muse-zone" | "overlays" | "qa" | "factory", React.ReactNode> = {
  // Nano Banana 3 — aperture with an inner ring
  "nano-banana-3": (
    <>
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="12" cy="12" r="5.2" stroke="currentColor" strokeWidth="1.4" />
      <circle cx="12" cy="12" r="2.2" fill="currentColor" />
      <path d="M12 3v3.5M12 17.5V21M3 12h3.5M17.5 12H21" stroke="currentColor" strokeWidth="1.6" />
    </>
  ),
  // GPT Image 2 — stacked frames
  "gpt-image-2": (
    <>
      <rect x="4" y="4" width="12" height="12" rx="2" stroke="currentColor" strokeWidth="1.6" />
      <rect x="9" y="9" width="11" height="11" rx="2" fill="var(--card)" stroke="currentColor" strokeWidth="1.6" />
      <path d="M12.5 15.5l2-2.2 2 2.2 1.5-1.8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  // Kling 4.5 — play triangle in motion (same family mark), narrower frame
  "kling-4-5": (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2.5" stroke="currentColor" strokeWidth="1.6" />
      <path d="M10 9.5l5 2.5-5 2.5z" fill="currentColor" />
      <path d="M6.5 8.5h3M6.5 12h3M6.5 15.5h3" stroke="currentColor" strokeWidth="1.2" opacity="0.5" />
    </>
  ),
  // Kling O3 — play triangle in motion
  "kling-o3": (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2.5" stroke="currentColor" strokeWidth="1.6" />
      <path d="M10 9.5l5 2.5-5 2.5z" fill="currentColor" />
      <path d="M3 8.5h18" stroke="currentColor" strokeWidth="1.2" opacity="0.5" />
    </>
  ),
  // Seedance 2.0 — layered reference streams
  "seedance-2": (
    <>
      <path d="M4 8c4-3 12-3 16 0" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M4 12c4-3 12-3 16 0" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" opacity="0.7" />
      <path d="M4 16c4-3 12-3 16 0" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" opacity="0.4" />
      <circle cx="12" cy="10.5" r="1.6" fill="currentColor" />
    </>
  ),
  // Wan 4.0 — a wave (Wan) inside a film frame
  "wan-4": (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2.5" stroke="currentColor" strokeWidth="1.6" />
      <path d="M5.5 13.5c2-3.6 4-3.6 6 0s4 3.6 6 0" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="17.2" cy="8.4" r="1.2" fill="currentColor" />
    </>
  ),
  // Veo 3 — film frame with sound wave
  "veo-3": (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2.5" stroke="currentColor" strokeWidth="1.6" />
      <path d="M7 12h1.5M10 9.5v5M13 8v8M16 10.5v3" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </>
  ),
  // Omni Zone — clips joined on a timeline
  "omni-zone": (
    <>
      <rect x="3" y="7" width="6" height="10" rx="1.5" stroke="currentColor" strokeWidth="1.6" />
      <rect x="9" y="7" width="6" height="10" rx="1.5" fill="currentColor" opacity="0.35" stroke="currentColor" strokeWidth="1.6" />
      <rect x="15" y="7" width="6" height="10" rx="1.5" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="12" cy="4" r="1.4" fill="currentColor" />
    </>
  ),
  // Muse Zone — a film frame with a play wedge and a sound wave
  "muse-zone": (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2.5" stroke="currentColor" strokeWidth="1.6" />
      <path d="M8.5 9.2v5.6l4.6-2.8z" fill="currentColor" />
      <path d="M15.5 10v4M18 8.8v6.4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </>
  ),
  // Overlay Studio — a proof card with a bar chart
  overlays: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2.5" stroke="currentColor" strokeWidth="1.6" />
      <path d="M8 15v-3M12 15V9M16 15v-5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </>
  ),
  // Video QA — a frame with a check mark
  qa: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2.5" stroke="currentColor" strokeWidth="1.6" />
      <path d="M8.5 12.2l2.4 2.4 4.6-4.9" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  // Ad Factory — lightning bolt (the factory "ships fast")
  factory: (
    <>
      <path d="M13 3L5.5 13.5h5L10.5 21 18.5 10.5h-5L13 3z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
    </>
  ),
};
