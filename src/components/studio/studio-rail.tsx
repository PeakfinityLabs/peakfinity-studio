"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { HomeIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { MODELS, MODEL_SLUGS, type ModelSlug } from "@/lib/models/registry";
import { MODEL_ACCENT, ModelGlyph } from "@/components/studio/model-glyph";

/**
 * Persistent model rail for the Studio section (Glass theme only — the shell
 * hides it under Default / Jarvis, so nothing changes there). Navigation only:
 * the model pages and forms are untouched.
 */

// Page order of the grid on /studio, so the rail reads the same way.
const GROUPS = [
  { type: "IMAGE", label: "Image" },
  { type: "VIDEO", label: "Video" },
] as const;

// Seedance 2.0 is retired from the generation options (last ad: J1233, Dec 2026).
const RETIRED = new Set<string>(["seedance-2", "kling-o3"]);
const byType = (type: string) => MODEL_SLUGS.filter((slug) => MODELS[slug].type === type && !RETIRED.has(slug));

/** Dots the row you clicked while its page is loading (Next's useLinkStatus). */
function PendingDot() {
  const { pending } = useLinkStatus();
  return <span aria-hidden className={cn("studio-pending", pending && "is-pending")} />;
}

function Row({
  href,
  active,
  accent,
  glyph,
  icon,
  i,
  children,
}: {
  href: string;
  active: boolean;
  accent?: string;
  glyph?: ModelSlug | "omni-zone" | "muse-zone" | "overlays" | "qa" | "factory";
  icon?: React.ReactNode;
  i: number;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      data-active={active}
      style={{ "--tint": accent, "--i": i } as React.CSSProperties}
      className="studio-rail-row"
    >
      {glyph ? (
        <ModelGlyph slug={glyph} className="glass-glyph h-7 w-7 shrink-0" />
      ) : (
        <span className="flex h-7 w-7 shrink-0 items-center justify-center text-muted-foreground">
          {icon}
        </span>
      )}
      <span className="truncate">{children}</span>
      <PendingDot />
    </Link>
  );
}

export function StudioRail() {
  const pathname = usePathname();
  // Render-order index for the entrance stagger (CSS reads --i).
  let i = 0;
  const label = (text: string) => (
    <span className="studio-rail-label" style={{ "--i": i++ } as React.CSSProperties}>
      {text}
    </span>
  );

  return (
    <aside className="studio-rail" aria-label="Studio models">
      <Row
        href="/studio"
        active={pathname === "/studio"}
        icon={<HomeIcon className="h-4 w-4" />}
        i={i++}
      >
        Overview
      </Row>

      {GROUPS.map((group) => (
        <div key={group.type} className="contents">
          {label(group.label)}
          {byType(group.type).map((slug) => (
            <Row
              key={slug}
              href={`/studio/${slug}`}
              active={pathname === `/studio/${slug}`}
              accent={MODEL_ACCENT[group.type]}
              glyph={slug}
              i={i++}
            >
              {MODELS[slug].label}
            </Row>
          ))}
        </div>
      ))}

      {label("Workspace")}
      <Row
        href="/omni"
        active={pathname.startsWith("/omni")}
        accent={MODEL_ACCENT.WORKSPACE}
        glyph="omni-zone"
        i={i++}
      >
        Omni Zone
      </Row>
      <Row
        href="/muse"
        active={pathname.startsWith("/muse")}
        accent={MODEL_ACCENT.WORKSPACE}
        glyph="muse-zone"
        i={i++}
      >
        Muse Zone
      </Row>
      <Row
        href="/studio/overlays"
        active={pathname === "/studio/overlays"}
        accent={MODEL_ACCENT.WORKSPACE}
        glyph="overlays"
        i={i++}
      >
        Overlay Studio
      </Row>
      <Row
        href="/studio/qa"
        active={pathname === "/studio/qa"}
        accent={MODEL_ACCENT.WORKSPACE}
        glyph="qa"
        i={i++}
      >
        Video QA
      </Row>
      <Row
        href="/studio/factory"
        active={pathname === "/studio/factory"}
        accent={MODEL_ACCENT.WORKSPACE}
        glyph="factory"
        i={i++}
      >
        Ad Factory
      </Row>
    </aside>
  );
}
