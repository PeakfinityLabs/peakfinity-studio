"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { pillStyle, useSlidingPill } from "@/components/ui/sliding-pill";

const baseLinks = [
  { href: "/studio", label: "Studio" },
  { href: "/library", label: "Library" },
  // Admins + strategists only (hidden from editors).
  { href: "/tracker", label: "Tracker" },
  // Everyone can browse; only admins + strategists can add/manage.
  { href: "/voices", label: "Voices" },
  { href: "/leaderboard", label: "Leaderboard" },
  { href: "/store", label: "Point Store" },
];

// Rewards admin, Usage (team spend) and Admin are admin-only.
const adminLinks = [
  { href: "/rewards", label: "Rewards" },
  { href: "/usage", label: "Usage" },
  { href: "/admin", label: "Admin" },
];

export function MainNav({
  isAdmin = false,
  showTracker = false,
  pendingCount = 0,
}: {
  isAdmin?: boolean;
  showTracker?: boolean;
  pendingCount?: number;
}) {
  const pathname = usePathname();
  const [hoverIndex, setHoverIndex] = useState(-1);
  const base = showTracker ? baseLinks : baseLinks.filter((l) => l.href !== "/tracker");
  const links = isAdmin ? [...base, ...adminLinks] : base;
  const activeIndex = links.findIndex(
    (link) => pathname === link.href || pathname.startsWith(`${link.href}/`)
  );
  // One pill slides to the active tab; a fainter one trails the cursor.
  const { containerRef, itemRef, active, hover } = useSlidingPill<HTMLElement>(
    activeIndex,
    hoverIndex
  );

  return (
    <nav
      ref={containerRef}
      onMouseLeave={() => setHoverIndex(-1)}
      className="no-scrollbar relative flex w-fit max-w-full items-center gap-0 overflow-x-auto rounded-full border bg-card/60 p-1"
    >
      <span aria-hidden className="nav-pill nav-pill-hover" style={pillStyle(hover)} />
      <span aria-hidden className="nav-pill nav-pill-active" style={pillStyle(active)} />
      {links.map((link, i) => {
        const isActive = pathname === link.href || pathname.startsWith(`${link.href}/`);
        const showBadge = link.href === "/admin" && pendingCount > 0;
        return (
          <Link
            key={link.href}
            href={link.href}
            ref={itemRef(i)}
            onMouseEnter={() => setHoverIndex(i)}
            onFocus={() => setHoverIndex(i)}
            aria-current={isActive ? "page" : undefined}
            className={cn(
              "relative z-10 flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[13px] font-medium whitespace-nowrap transition-colors",
              isActive ? "text-background" : "text-muted-foreground hover:text-foreground"
            )}
          >
            {link.label}
            {showBadge && (
              <span
                className={cn(
                  "flex h-4 min-w-4 items-center justify-center rounded-full px-1 font-mono text-[10px] leading-none",
                  isActive ? "bg-background/20 text-background" : "bg-foreground text-background"
                )}
              >
                {pendingCount}
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
