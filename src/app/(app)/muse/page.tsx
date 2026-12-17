import Link from "next/link";
import { getSessionUser } from "@/lib/authz";
import { MODEL_ACCENT, ModelGlyph } from "@/components/studio/model-glyph";
import { OmniHome } from "@/components/omni/omni-home";

export const metadata = { title: "Muse Zone — Peakfinity Studio" };

export default async function MusePage() {
  const me = (await getSessionUser())!;
  return (
    <div className="space-y-8">
      <div
        className="studio-hero flex items-start gap-4"
        style={{ "--tint": MODEL_ACCENT.WORKSPACE } as React.CSSProperties}
      >
        <ModelGlyph slug="muse-zone" className="glass-glyph studio-hero-glyph h-12 w-12 shrink-0" />
        <div className="min-w-0">
          <p className="label-mono mb-1.5">Workspace</p>
          <h1 className="text-display text-2xl">Muse Zone</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Create, animate, edit and continue scenes with Meta&apos;s Muse Video 2 (720p with
            sound, 4–30s), then stitch them into one video. Runs on fal · $0.08 per second.
          </p>
        </div>
        <Link
          href="/studio"
          className="ml-auto shrink-0 rounded-full border bg-card/60 px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          ← Studio
        </Link>
      </div>
      <OmniHome isAdmin={me.role === "ADMIN"} zone="muse" />
    </div>
  );
}
