import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { OverlayStudio } from "@/components/overlays/overlay-studio";
import { MODEL_ACCENT, ModelGlyph } from "@/components/studio/model-glyph";

export const metadata = { title: "Overlay Studio — Peakfinity Studio" };

export default function OverlaysPage() {
  return (
    <div className="space-y-8">
      <div
        className="studio-hero flex items-start gap-4"
        style={{ "--tint": MODEL_ACCENT.WORKSPACE } as React.CSSProperties}
      >
        <ModelGlyph slug="overlays" className="glass-glyph studio-hero-glyph h-12 w-12 shrink-0" />
        <div className="min-w-0">
          <p className="label-mono mb-1.5">Workspace</p>
          <h1 className="text-display flex items-center gap-2.5 text-2xl">
            Overlay Studio <Badge variant="outline">Beta</Badge>
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Scientific proof overlays for video: labeled diagrams, journal charts and citation
            cards, rendered with GPT Image 2.
          </p>
        </div>
        <Link
          href="/studio"
          className="ml-auto shrink-0 rounded-full border bg-card/60 px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          ← Studio
        </Link>
      </div>
      <OverlayStudio />
    </div>
  );
}
