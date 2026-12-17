import Link from "next/link";
import { VideoQa } from "@/components/qa/video-qa";
import { MODEL_ACCENT, ModelGlyph } from "@/components/studio/model-glyph";

export const metadata = { title: "Video QA — Peakfinity Studio" };

export default function VideoQaPage() {
  return (
    <div className="space-y-8">
      <div
        className="studio-hero flex items-start gap-4"
        style={{ "--tint": MODEL_ACCENT.WORKSPACE } as React.CSSProperties}
      >
        <ModelGlyph slug="qa" className="glass-glyph studio-hero-glyph h-12 w-12 shrink-0" />
        <div className="min-w-0">
          <p className="label-mono mb-1.5">Workspace</p>
          <h1 className="text-display text-2xl">Video QA</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Check a finished edit before it ships. ffmpeg measures the file and Gemini watches and
            listens to it, the same checks the video-editor agent runs.
          </p>
        </div>
        <Link
          href="/studio"
          className="ml-auto shrink-0 rounded-full border bg-card/60 px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          ← Studio
        </Link>
      </div>
      <VideoQa />
    </div>
  );
}
