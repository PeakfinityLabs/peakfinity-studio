"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2Icon, Trash2Icon, UploadIcon } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { fetchJson } from "@/lib/http";
import { cn } from "@/lib/utils";
import type { QaIssue, QaReport, Severity } from "@/lib/video-qa";

type RunSummary = {
  id: string;
  fileName: string;
  fileSize: number;
  status: "queued" | "running" | "done" | "failed";
  verdict: QaReport["verdict"] | null;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
};
type Run = RunSummary & { brief: string | null; report: QaReport | null };

const MAX_MB = 200;

const VERDICT: Record<QaReport["verdict"], { label: string; tone: string; about: string }> = {
  PASS: {
    label: "Pass",
    tone: "bg-emerald-400/15 text-emerald-300 ring-emerald-400/30",
    about: "Nothing found in the checks that ran.",
  },
  PASS_WITH_WARNINGS: {
    label: "Pass with warnings",
    tone: "bg-amber-400/15 text-amber-300 ring-amber-400/30",
    about: "Reviewable notes. Nothing blocking, but look at each one.",
  },
  FAIL: {
    label: "Fail",
    tone: "bg-red-400/15 text-red-300 ring-red-400/30",
    about: "At least one critical or high issue. Fix and re-check before it ships.",
  },
};

const SEVERITY: Record<Severity, string> = {
  CRITICAL: "bg-red-500 text-white ring-red-500",
  HIGH: "bg-red-400/15 text-red-300 ring-red-400/30",
  MEDIUM: "bg-amber-400/15 text-amber-300 ring-amber-400/30",
  LOW: "bg-muted text-muted-foreground ring-border",
};

const LAYER_LABEL = {
  technical: "Technical (ffmpeg)",
  semantic: "Watch + listen (Gemini)",
} as const;

const clock = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

function Pill({ className, children }: { className: string; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1",
        className
      )}
    >
      {children}
    </span>
  );
}

function IssueRow({ issue, onSeek }: { issue: QaIssue; onSeek: (t: number) => void }) {
  return (
    <li className="grid items-start gap-1.5 py-3 sm:grid-cols-[8.5rem_minmax(0,1fr)] sm:gap-4">
      <div className="flex flex-col items-start gap-1">
        <Pill className={SEVERITY[issue.severity]}>{issue.severity.toLowerCase()}</Pill>
        <button
          type="button"
          onClick={() => onSeek(issue.start)}
          className="font-mono text-xs text-muted-foreground tabular-nums underline-offset-2 hover:text-foreground hover:underline"
        >
          {clock(issue.start)}
          {issue.end - issue.start >= 0.1 ? `–${clock(issue.end)}` : ""}
        </button>
      </div>
      <div className="min-w-0 space-y-1">
        <p className="text-sm">{issue.message}</p>
        <p className="text-xs text-muted-foreground">
          {issue.category.replaceAll("_", " ")} ·{" "}
          {issue.source === "technical" ? "measured by ffmpeg" : "Gemini (±2s, a pointer)"}
          {issue.corroborated ? " · confirmed by both checks" : ""}
          {issue.objective ? "" : " · suggestion"}
        </p>
      </div>
    </li>
  );
}

function ReportView({ run, videoUrl }: { run: Run; videoUrl: string | null }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const report = run.report!;
  const v = VERDICT[report.verdict];
  const seek = (t: number) => {
    const el = videoRef.current;
    if (!el) return;
    el.currentTime = Math.max(0, t - 0.5);
    void el.play().catch(() => {});
    el.scrollIntoView({ block: "nearest", behavior: "smooth" });
  };
  const layers = (Object.keys(LAYER_LABEL) as Array<keyof typeof LAYER_LABEL>).map((k) => ({
    key: k,
    ...report.layers[k],
  }));

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
      <Card>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <Pill className={cn("px-3 py-1 text-sm", v.tone)}>{v.label}</Pill>
            <p className="text-sm text-muted-foreground">{v.about}</p>
          </div>
          <p className="font-mono text-xs text-muted-foreground tabular-nums">
            {report.summary.CRITICAL} critical · {report.summary.HIGH} high ·{" "}
            {report.summary.MEDIUM} medium · {report.summary.LOW} low
          </p>
          {report.issues.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {report.coverage.complete
                ? "No issues found."
                : "No issues found in the checks that ran. A skipped check isn't proof the video is clean."}
            </p>
          ) : (
            <ul className="divide-y divide-border/60">
              {report.issues.map((i) => (
                <IssueRow key={i.id} issue={i} onSeek={seek} />
              ))}
            </ul>
          )}
          {report.overallNotes && (
            <div className="rounded-lg border bg-muted/30 p-3">
              <p className="label-mono mb-1">Gemini&apos;s notes</p>
              <p className="text-sm text-muted-foreground">{report.overallNotes}</p>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="space-y-4">
        {videoUrl && (
          <video
            ref={videoRef}
            src={videoUrl}
            controls
            playsInline
            className="max-h-[520px] w-full rounded-xl border bg-black"
          />
        )}
        <Card>
          <CardContent className="space-y-3 text-sm">
            <p className="label-mono">Checks</p>
            <ul className="space-y-1.5">
              {layers.map((l) => (
                <li key={l.key} className="flex items-start justify-between gap-3">
                  <span>{LAYER_LABEL[l.key]}</span>
                  <span
                    className={cn(
                      "text-right text-xs",
                      l.status === "skipped" || l.status === "degraded"
                        ? "text-amber-300"
                        : "text-muted-foreground"
                    )}
                  >
                    {l.status === "skipped" || l.status === "degraded"
                      ? `skipped: ${l.reason ?? ""}`
                      : `${l.issues.length} found`}
                  </span>
                </li>
              ))}
            </ul>
            <p className="label-mono pt-1">File</p>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
              <dt>Length</dt>
              <dd className="text-right">{report.duration.toFixed(1)}s</dd>
              {report.width && (
                <>
                  <dt>Size</dt>
                  <dd className="text-right">
                    {report.width}×{report.height}
                    {report.fps ? ` · ${Math.round(report.fps * 100) / 100} fps` : ""}
                  </dd>
                </>
              )}
              {report.integratedLufs != null && (
                <>
                  <dt>Loudness</dt>
                  <dd className="text-right">
                    {report.integratedLufs.toFixed(1)} LUFS (target −14)
                  </dd>
                </>
              )}
              {report.truePeakDb != null && (
                <>
                  <dt>True peak</dt>
                  <dd className="text-right">{report.truePeakDb.toFixed(1)} dBTP</dd>
                </>
              )}
            </dl>
            {run.brief && (
              <>
                <p className="label-mono pt-1">Brief</p>
                <p className="text-xs whitespace-pre-wrap text-muted-foreground">{run.brief}</p>
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export function VideoQa() {
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [geminiReady, setGeminiReady] = useState(true);
  const [active, setActive] = useState<Run | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [brief, setBrief] = useState("");
  const [uploading, setUploading] = useState(0);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  // Local preview of the file just checked, so issue timestamps can be played.
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const inputRef = useRef<HTMLInputElement>(null);

  const loadRuns = useCallback(async () => {
    const d = await fetchJson<{ runs: RunSummary[]; geminiReady: boolean }>("/api/qa");
    setRuns(d.runs);
    setGeminiReady(d.geminiReady);
  }, []);

  useEffect(() => {
    void loadRuns().catch((e: Error) => toast.error(e.message));
  }, [loadRuns]);

  const open = useCallback(async (id: string) => {
    const { run } = await fetchJson<{ run: Run }>(`/api/qa/${id}`);
    setActive(run);
    return run;
  }, []);

  // Poll the open run while it's working.
  useEffect(() => {
    if (!active || (active.status !== "running" && active.status !== "queued")) return;
    const t = setTimeout(() => {
      void open(active.id)
        .then((run) => {
          if (run.status === "done" || run.status === "failed") void loadRuns();
        })
        .catch(() => {});
    }, 4000);
    return () => clearTimeout(t);
  }, [active, open, loadRuns]);

  const pick = (f: File | undefined) => {
    if (!f) return;
    if (!f.type.startsWith("video/")) return toast.error("Pick a video file (mp4 or mov)");
    if (f.size > MAX_MB * 1024 * 1024)
      return toast.error(`Videos up to ${MAX_MB} MB can be checked`);
    setFile(f);
  };

  const start = () => {
    if (!file) return;
    setBusy(true);
    setUploading(0);
    // XHR (not fetch) so the upload shows progress.
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/qa");
    xhr.setRequestHeader("content-type", file.type || "video/mp4");
    xhr.setRequestHeader("x-file-name", encodeURIComponent(file.name).slice(0, 200));
    if (brief.trim()) xhr.setRequestHeader("x-qa-brief", encodeURIComponent(brief.trim()));
    xhr.upload.onprogress = (e) =>
      e.lengthComputable && setUploading(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => {
      setBusy(false);
      let data: { run?: RunSummary; error?: string } = {};
      try {
        data = JSON.parse(xhr.responseText);
      } catch {}
      if (xhr.status !== 202 || !data.run) {
        toast.error(data.error ?? `Upload failed (${xhr.status})`);
        return;
      }
      const run = data.run;
      setPreviews((p) => ({ ...p, [run.id]: URL.createObjectURL(file) }));
      setRuns((r) => [run, ...r]);
      setActive({ ...run, brief: brief.trim() || null, report: null });
      setFile(null);
      if (inputRef.current) inputRef.current.value = "";
    };
    xhr.onerror = () => {
      setBusy(false);
      toast.error("Upload failed — check your connection and try again");
    };
    xhr.send(file);
  };

  const remove = async (id: string) => {
    await fetchJson(`/api/qa/${id}`, { method: "DELETE" }).catch((e: Error) =>
      toast.error(e.message)
    );
    setRuns((r) => r.filter((x) => x.id !== id));
    if (active?.id === id) setActive(null);
  };

  const working = active && (active.status === "running" || active.status === "queued");

  return (
    <div className="space-y-6">
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <Card>
          <CardContent className="space-y-4">
            <div
              role="button"
              tabIndex={0}
              onClick={() => inputRef.current?.click()}
              onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && inputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                pick(e.dataTransfer.files[0]);
              }}
              className={cn(
                "grid cursor-pointer place-items-center gap-2 rounded-xl border border-dashed px-4 py-10 text-center transition-colors",
                dragging ? "border-foreground/60 bg-muted/50" : "hover:bg-muted/30"
              )}
            >
              <UploadIcon className="size-6 text-muted-foreground" />
              {file ? (
                <p className="text-sm">
                  <span className="font-medium">{file.name}</span>{" "}
                  <span className="text-muted-foreground">· {mb(file.size)}</span>
                </p>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Drop the rendered export here, or click to choose (mp4/mov, up to {MAX_MB} MB, 10
                  min)
                </p>
              )}
              <input
                ref={inputRef}
                type="file"
                accept="video/*"
                className="hidden"
                onChange={(e) => pick(e.target.files?.[0])}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="qaBrief">Brief (optional)</Label>
              <Textarea
                id="qaBrief"
                value={brief}
                onChange={(e) => setBrief(e.target.value)}
                maxLength={4000}
                placeholder="Paste the script or the editing instructions. Gemini checks the cut against them (e.g. missing lines, wrong product, CTA missing)."
                className="min-h-[96px]"
              />
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button onClick={start} disabled={!file || busy}>
                {busy && <Loader2Icon className="animate-spin" />}
                {busy ? `Uploading… ${uploading}%` : "Run QA"}
              </Button>
              <p className="text-xs text-muted-foreground">
                Takes about 1–3 minutes. The video isn&apos;t stored, only the report.
              </p>
            </div>
            {!geminiReady && (
              <p role="alert" className="text-sm text-amber-300">
                No Gemini key is set, so only the technical checks will run. An admin can add it
                under Admin → API keys.
              </p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardContent className="space-y-3 text-xs text-muted-foreground">
            <p className="label-mono">What it checks</p>
            <ul className="space-y-1.5">
              <li>
                <span className="text-foreground">Technical (exact):</span> black, frozen and flash
                frames, decode errors, dead air, loudness vs −14 LUFS, clipping.
              </li>
              <li>
                <span className="text-foreground">Watch + listen (Gemini):</span> clipped or
                repeated words at cuts, sync, caption errors, captions over the face, B-roll that
                doesn&apos;t match the line, music and SFX balance, abrupt start or end.
              </li>
            </ul>
            <p>
              Gemini&apos;s times are ±2s: it tells you where to look. Check the frame before
              changing the edit.
            </p>
          </CardContent>
        </Card>
      </div>

      {working && (
        <Card>
          <CardContent className="flex items-center gap-3 text-sm">
            <Loader2Icon className="size-4 animate-spin" />
            Checking <span className="font-medium">{active.fileName}</span>… ffmpeg is measuring the
            file and Gemini is watching it.
          </CardContent>
        </Card>
      )}
      {active?.status === "failed" && (
        <Card>
          <CardContent className="text-sm text-destructive" role="alert">
            {active.fileName}: {active.error ?? "QA failed"}
          </CardContent>
        </Card>
      )}
      {active?.status === "done" && active.report && (
        <section aria-label="QA report" className="space-y-3">
          <h2 className="text-display text-lg">{active.fileName}</h2>
          <ReportView run={active} videoUrl={previews[active.id] ?? null} />
        </section>
      )}

      {runs.length > 0 && (
        <section aria-label="Past checks" className="space-y-2">
          <p className="label-mono">Your checks</p>
          <Card className="py-0">
            <ul className="divide-y divide-border/60">
              {runs.map((r) => (
                <li key={r.id} className="flex items-center gap-3 px-4 py-2.5">
                  <button
                    type="button"
                    onClick={() => void open(r.id).catch((e: Error) => toast.error(e.message))}
                    className={cn(
                      "min-w-0 flex-1 truncate text-left text-sm hover:underline",
                      active?.id === r.id && "font-medium"
                    )}
                  >
                    {r.fileName}
                  </button>
                  <span className="hidden text-xs text-muted-foreground sm:inline">
                    {new Date(r.createdAt).toLocaleString()}
                  </span>
                  {r.status === "done" && r.verdict ? (
                    <Pill className={VERDICT[r.verdict].tone}>{VERDICT[r.verdict].label}</Pill>
                  ) : r.status === "failed" ? (
                    <Badge variant="destructive">Failed</Badge>
                  ) : (
                    <Badge variant="outline">Checking…</Badge>
                  )}
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-7"
                    aria-label={`Delete ${r.fileName}`}
                    onClick={() => void remove(r.id)}
                  >
                    <Trash2Icon className="size-3.5" />
                  </Button>
                </li>
              ))}
            </ul>
          </Card>
        </section>
      )}
    </div>
  );
}
