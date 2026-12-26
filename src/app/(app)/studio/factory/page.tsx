import Link from "next/link";
import { MODEL_ACCENT, ModelGlyph } from "@/components/studio/model-glyph";
import { FactoryPanel } from "@/components/factory/factory-panel";
import { getSessionUser } from "@/lib/authz";
import { factoryUrl } from "@/lib/factory-endpoint";

export const metadata = { title: "Ad Factory — Peakfinity Studio" };

export default async function FactoryPage() {
  const me = await getSessionUser();
  const baseUrl = process.env.APP_BASE_URL ?? "https://peakfinity-studio.onrender.com";
  const strategist = (me?.jobTitle ?? "").toLowerCase() === "strategist";
  return (
    <div className="space-y-4 sm:space-y-8">
      <div
        className="studio-hero flex flex-wrap items-start gap-3 sm:gap-4"
        style={{ "--tint": MODEL_ACCENT.WORKSPACE } as React.CSSProperties}
      >
        <ModelGlyph slug="factory" className="glass-glyph studio-hero-glyph h-10 w-10 shrink-0 sm:h-12 sm:w-12" />
        <div className="min-w-0">
          <p className="label-mono mb-1.5">Workspace</p>
          <h1 className="text-display text-xl sm:text-2xl">Ad Factory</h1>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
            Submit new ads, review cuts, push revisions and send finished videos to Frame.io.
            Renders run on the Ad Factory VPS.
          </p>
        </div>
        <Link
          href="/studio"
          className="ml-auto shrink-0 rounded-full border bg-card/60 px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          ← Studio
        </Link>
      </div>
      <FactoryPanel
        factoryUrl={await factoryUrl()}
        baseUrl={baseUrl}
        canApprove={me?.role === "ADMIN" || strategist}
      />
    </div>
  );
}
