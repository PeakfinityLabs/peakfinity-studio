"use client";

import { useEffect, useState } from "react";
import { Loader2Icon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { pillStyle, useSlidingPill } from "@/components/ui/sliding-pill";
import { fetchJson } from "@/lib/http";
import { renderPrompt, type OverlayType, type Shot } from "@/lib/overlays";
import { cn } from "@/lib/utils";

/**
 * Overlay Studio, ported from the Reclaime hub: plan proof overlays from a
 * script (Claude) or describe one yourself, then render each with GPT Image 2.
 * Renders go through the normal GPT Image 2 route, so they're tracked in Usage
 * and land in the Library like any other generation.
 */

type ShotState = Shot & {
  id: string;
  custom: boolean;
  state: "idle" | "working" | "done" | "failed";
  imageUrl: string | null;
  err: string | null;
};

type PolledJob = {
  status: string;
  errorMessage: string | null;
  assets: { kind: string; url: string }[];
};

const STORE = "overlay-script";

const MODES = [
  { id: "script", label: "From a script" },
  { id: "custom", label: "Generate your own overlay" },
] as const;
type Mode = (typeof MODES)[number]["id"];

const TYPES: Record<OverlayType, { label: string; sub: string; about: string; tag: string }> = {
  diagram: {
    label: "Diagram",
    sub: "Textbook figure",
    about: "Labeled textbook figure of the mechanism",
    tag: "bg-emerald-400/15 text-emerald-300 ring-emerald-400/30",
  },
  chart: {
    label: "Chart",
    sub: "Journal bar chart",
    about: "Bar chart of a real study result",
    tag: "bg-sky-400/15 text-sky-300 ring-sky-400/30",
  },
  card: {
    label: "Study",
    sub: "Citation card",
    about: "Citation card from a peer-reviewed paper",
    tag: "bg-amber-400/15 text-amber-300 ring-amber-400/30",
  },
};
const TYPE_KEYS = Object.keys(TYPES) as OverlayType[];

let seq = 0;
const fresh = (s: Shot, custom = false): ShotState => ({
  ...s,
  id: `overlay-${++seq}`,
  custom,
  state: "idle",
  imageUrl: null,
  err: null,
});

/** Submits one GPT Image 2 render and waits for the image URL. */
async function renderOverlay(prompt: string, type: OverlayType): Promise<string> {
  if (prompt.trim().length < 10) throw new Error("Describe the overlay in a sentence or two.");
  const { jobId } = await fetchJson<{ jobId: string }>("/api/generate/gpt-image-2", {
    method: "POST",
    headers: { "content-type": "application/json" },
    // The hub's render settings: landscape 16:9 only, high quality, PNG.
    body: JSON.stringify({
      prompt: renderPrompt(prompt, type),
      image_size: "landscape_16_9",
      quality: "high",
      num_images: 1,
      output_format: "png",
    }),
  });
  // ponytail: 40 × 4s ≈ 2.7 min, the hub's budget; GPT Image 2 lands well inside it
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 4000));
    let job: PolledJob;
    try {
      ({ job } = await fetchJson<{ job: PolledJob }>(`/api/jobs/${jobId}`, { cache: "no-store" }));
    } catch {
      continue; // a network blip or a redeploy; the render keeps going on fal
    }
    if (job.status === "COMPLETED") {
      const out = job.assets.find((a) => a.kind === "OUTPUT");
      if (out) return out.url;
      throw new Error("The render finished without an image.");
    }
    if (job.status === "FAILED" || job.status === "CANCELLED") {
      throw new Error(job.errorMessage || "Render failed.");
    }
  }
  throw new Error("Still rendering. It will land in your Library when it finishes.");
}

function TypeTag({ type }: { type: OverlayType }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold tracking-wider uppercase ring-1 ring-inset",
        TYPES[type].tag
      )}
    >
      {TYPES[type].label}
    </span>
  );
}

/** Where an overlay sits: lower third, under the captions, clear of the face (the hub's frame). */
function FrameDemo() {
  return (
    <div aria-hidden className="relative h-[170px] w-24 rounded-xl border bg-muted/40">
      <div className="absolute top-[30px] left-[30px] size-9 rounded-full bg-muted-foreground/30" />
      <div className="absolute inset-x-[18px] top-[92px] grid h-3 place-items-center rounded-[3px] bg-foreground text-[7px] leading-none font-bold text-background">
        caption
      </div>
      <div className="absolute inset-x-2 top-[110px] aspect-video rounded border border-emerald-300/80 bg-emerald-300/15" />
    </div>
  );
}

export function OverlayStudio() {
  const [mode, setMode] = useState<Mode>("script");
  const [modeHover, setModeHover] = useState(-1);
  const pills = useSlidingPill(
    MODES.findIndex((m) => m.id === mode),
    modeHover
  );

  const [script, setScript] = useState("");
  const [planning, setPlanning] = useState(false);
  const [planErr, setPlanErr] = useState("");

  const [customPrompt, setCustomPrompt] = useState("");
  const [customType, setCustomType] = useState<OverlayType>("diagram");
  const [customErr, setCustomErr] = useState("");

  const [shots, setShots] = useState<ShotState[]>([]);
  const [renderingAll, setRenderingAll] = useState(false);

  // ?script= prefills from a link; otherwise the last script pasted here.
  useEffect(() => {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(STORE);
    } catch {
      // private mode
    }
    setScript(new URLSearchParams(window.location.search).get("script") ?? saved ?? "");
  }, []);

  const editScript = (value: string) => {
    setScript(value);
    try {
      localStorage.setItem(STORE, value);
    } catch {
      // private mode: the script still works for this visit
    }
  };
  const words = script.trim() ? script.trim().split(/\s+/).length : 0;

  const patch = (id: string, p: Partial<ShotState>) =>
    setShots((prev) => prev.map((s) => (s.id === id ? { ...s, ...p } : s)));

  async function renderShot(s: ShotState) {
    if (s.state === "working" || !s.prompt.trim()) return;
    patch(s.id, { state: "working", err: null });
    try {
      patch(s.id, { state: "done", imageUrl: await renderOverlay(s.prompt, s.type) });
    } catch (error) {
      patch(s.id, {
        state: "failed",
        err: error instanceof Error ? error.message : "Render failed.",
      });
    }
  }

  async function renderAll() {
    setRenderingAll(true);
    // fal queues server-side, so rendering in parallel is fine.
    await Promise.all(shots.filter((s) => s.state !== "done").map(renderShot));
    setRenderingAll(false);
  }

  async function plan() {
    const text = script.trim();
    if (text.split(/\s+/).length < 20) {
      setPlanErr("Paste the full script first, at least a body paragraph.");
      return;
    }
    setPlanning(true);
    setPlanErr("");
    try {
      const d = await fetchJson<{ shots: Shot[] }>("/api/overlays/plan", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ script: text }),
      });
      // A re-plan replaces the planned overlays and keeps the custom ones.
      setShots((prev) => [...prev.filter((s) => s.custom), ...d.shots.map((s) => fresh(s))]);
    } catch (error) {
      setPlanErr(error instanceof Error ? error.message : "Could not plan overlays. Try again.");
    } finally {
      setPlanning(false);
    }
  }

  // A custom overlay joins the same list, so render, retry and download are shared.
  function addCustom() {
    const prompt = customPrompt.trim();
    if (prompt.length < 10) {
      setCustomErr("Describe the overlay in a sentence or two.");
      return;
    }
    setCustomErr("");
    const shot = fresh(
      {
        type: customType,
        source: "",
        cite: "",
        title: "Custom overlay",
        caption: "",
        voiceover: "",
        prompt,
      },
      true
    );
    setShots((prev) => [shot, ...prev]);
    setCustomPrompt("");
    void renderShot(shot);
    requestAnimationFrame(() =>
      document.getElementById(shot.id)?.scrollIntoView({ behavior: "smooth", block: "center" })
    );
  }

  async function copy(text: string, what: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`${what} copied`);
    } catch {
      toast.error("Copy failed");
    }
  }

  return (
    <div className="space-y-5">
      <div
        ref={pills.containerRef}
        onMouseLeave={() => setModeHover(-1)}
        role="tablist"
        aria-label="Overlay mode"
        className="relative inline-grid grid-cols-2 gap-1 rounded-lg bg-muted p-1"
      >
        <span aria-hidden className="nav-pill nav-pill-hover" style={pillStyle(pills.hover)} />
        <span aria-hidden className="nav-pill nav-pill-tab" style={pillStyle(pills.active)} />
        {MODES.map((m, i) => (
          <button
            key={m.id}
            ref={pills.itemRef(i)}
            type="button"
            role="tab"
            aria-selected={mode === m.id}
            onMouseEnter={() => setModeHover(i)}
            onFocus={() => setModeHover(i)}
            onClick={() => setMode(m.id)}
            className={cn(
              "relative z-10 rounded-md px-3.5 py-1.5 text-sm font-medium transition-colors",
              mode === m.id ? "text-foreground" : "text-muted-foreground hover:text-foreground"
            )}
          >
            {m.label}
          </button>
        ))}
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_260px]">
        {mode === "script" ? (
          <Card>
            <CardContent className="space-y-3">
              <Label htmlFor="overlay-script">Paste your script</Label>
              <Textarea
                id="overlay-script"
                value={script}
                onChange={(e) => editScript(e.target.value)}
                placeholder="Paste the full script. It reads the mechanism lines and plans diagrams for them."
                className="max-h-[480px] min-h-[300px] leading-relaxed"
              />
              {words > 0 && (
                <p className="font-mono text-xs text-muted-foreground tabular-nums">
                  {words} words · {script.length} characters
                </p>
              )}
              <div className="flex flex-wrap items-center gap-3">
                <Button onClick={() => void plan()} disabled={planning}>
                  {planning && <Loader2Icon className="animate-spin" />}
                  {planning ? "Reading the script…" : "Plan overlays"}
                </Button>
                <p className="text-xs text-muted-foreground">
                  Claude picks the claims worth proving and matches them to real studies.
                </p>
              </div>
              {planErr && (
                <p role="alert" className="text-sm text-destructive">
                  {planErr}
                </p>
              )}
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardContent className="space-y-3">
              <Label htmlFor="overlay-custom">Describe your overlay</Label>
              <Textarea
                id="overlay-custom"
                value={customPrompt}
                maxLength={2000}
                onChange={(e) => setCustomPrompt(e.target.value)}
                placeholder="e.g. Side-by-side cross-section of a healthy artery and an artery narrowed by plaque, labeled Lumen, Endothelium, Plaque."
                className="max-h-[360px] min-h-[140px] leading-relaxed"
              />
              <div className="omni-settings">
                <div className="omni-setting">
                  <span id="overlayStyleLabel" className="omni-setting-label">
                    Style
                  </span>
                  <div
                    role="radiogroup"
                    aria-labelledby="overlayStyleLabel"
                    className="omni-seg grid grid-cols-3"
                  >
                    {TYPE_KEYS.map((t) => (
                      <button
                        key={t}
                        type="button"
                        role="radio"
                        aria-checked={customType === t}
                        onClick={() => setCustomType(t)}
                        className="omni-seg-btn flex-col"
                      >
                        <span>{TYPES[t].label}</span>
                        <span className="omni-seg-sub">{TYPES[t].sub}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <Button onClick={addCustom}>Generate overlay</Button>
                <p className="text-xs text-muted-foreground">
                  Put any exact text in quotes. For charts and study cards, use real numbers and
                  sources.
                </p>
              </div>
              {customErr && (
                <p role="alert" className="text-sm text-destructive">
                  {customErr}
                </p>
              )}
            </CardContent>
          </Card>
        )}

        <Card>
          <CardContent className="space-y-4">
            <div>
              <p className="label-mono mb-2">Format</p>
              <FrameDemo />
              <p className="mt-2.5 text-xs text-muted-foreground">
                <span className="font-medium text-foreground">Landscape 16:9 only.</span> Place it
                in the lower third, under the captions, so it never covers the speaker.
              </p>
            </div>
            <div>
              <p className="label-mono mb-2">Overlay types</p>
              <ul className="space-y-2 text-xs text-muted-foreground">
                {TYPE_KEYS.map((t) => (
                  <li key={t} className="grid grid-cols-[4.25rem_minmax(0,1fr)] items-center gap-2">
                    <span>
                      <TypeTag type={t} />
                    </span>
                    {TYPES[t].about}
                  </li>
                ))}
              </ul>
            </div>
            <p className="text-xs text-muted-foreground">
              Every citation and number comes from a verified study library. Nothing is invented.
            </p>
          </CardContent>
        </Card>
      </div>

      {shots.length > 0 && (
        <section aria-label="Overlays" className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => void renderAll()} disabled={renderingAll}>
              Render all overlays
            </Button>
            <Button variant="outline" onClick={() => setShots([])}>
              Start over
            </Button>
            <p className="ml-auto text-xs text-muted-foreground">
              {shots.length} overlay{shots.length === 1 ? "" : "s"} planned · landscape 16:9 · edit
              any prompt before rendering
            </p>
          </div>

          {shots.map((s, i) => {
            const url = s.state === "done" ? s.imageUrl : null;
            return (
              <Card key={s.id} id={s.id}>
                <CardContent className="grid gap-4 md:grid-cols-[minmax(0,300px)_minmax(0,1fr)]">
                  <div>
                    <div className="grid aspect-video place-items-center overflow-hidden rounded-lg border bg-muted/40">
                      {s.state === "working" ? (
                        <Loader2Icon
                          aria-label="Rendering"
                          className="size-5 animate-spin text-muted-foreground"
                        />
                      ) : url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={url}
                          alt={`${s.title} overlay`}
                          className="size-full object-contain"
                        />
                      ) : s.state === "failed" ? (
                        <p className="px-4 text-center text-xs text-destructive">
                          {s.err || "Render failed."}
                          <br />
                          Press Retry.
                        </p>
                      ) : (
                        <p className="text-xs text-muted-foreground">Not rendered yet</p>
                      )}
                    </div>
                    <div className="mt-2 flex gap-2">
                      {url ? (
                        <>
                          <Button
                            variant="outline"
                            size="sm"
                            className="flex-1"
                            nativeButton={false}
                            render={
                              <a href={url} target="_blank" rel="noopener" download>
                                Download
                              </a>
                            }
                          />
                          <Button
                            variant="outline"
                            size="sm"
                            className="flex-1"
                            onClick={() =>
                              void copy(new URL(url, window.location.href).href, "Link")
                            }
                          >
                            Copy link
                          </Button>
                        </>
                      ) : s.state === "working" ? (
                        <Button size="sm" className="flex-1" disabled>
                          Rendering…
                        </Button>
                      ) : (
                        <Button size="sm" className="flex-1" onClick={() => void renderShot(s)}>
                          {s.state === "failed" ? "Retry" : "Render"}
                        </Button>
                      )}
                    </div>
                  </div>

                  <div className="min-w-0 space-y-2.5">
                    <div className="flex items-start gap-3">
                      <div className="shrink-0 space-y-1.5">
                        <p className="label-mono">Overlay {i + 1}</p>
                        <TypeTag type={s.type} />
                      </div>
                      <div className="min-w-0">
                        <p className="font-medium">{s.title}</p>
                        {s.voiceover && (
                          <p className="mt-0.5 text-sm text-muted-foreground italic">
                            “{s.voiceover}”
                          </p>
                        )}
                        {s.cite && (
                          <p className="mt-1 text-xs text-muted-foreground">
                            Source: <span className="text-foreground/80">{s.cite}</span>
                          </p>
                        )}
                      </div>
                    </div>
                    <Textarea
                      aria-label={`Prompt for overlay ${i + 1}`}
                      value={s.prompt}
                      onChange={(e) => patch(s.id, { prompt: e.target.value })}
                      className="max-h-72 min-h-24 text-xs leading-relaxed md:text-xs"
                    />
                    {s.caption && (
                      <div className="flex items-center gap-2 text-xs text-muted-foreground">
                        <span className="min-w-0">
                          Caption:{" "}
                          <span className="font-medium text-foreground/80">{s.caption}</span>
                        </span>
                        <Button
                          variant="ghost"
                          size="xs"
                          className="ml-auto"
                          onClick={() => void copy(s.caption, "Caption")}
                        >
                          Copy caption
                        </Button>
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </section>
      )}
    </div>
  );
}
