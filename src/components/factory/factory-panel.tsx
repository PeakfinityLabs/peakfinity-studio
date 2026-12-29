"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckIcon,
  DownloadIcon,
  Loader2Icon,
  PencilIcon,
  PlusIcon,
  RefreshCwIcon,
  Trash2Icon,
  UploadCloudIcon,
  UploadIcon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { fetchJson } from "@/lib/http";
import { cn } from "@/lib/utils";

/**
 * Ad Factory workspace, native to Studio (it used to embed the factory's own page
 * in an iframe). Talks to the factory through the /api/factory proxy; videos and
 * posters load straight from the factory URL. Every panel is a Studio Card.
 */

const API = "/api/factory";

type Api = {
  get: <T>(path: string) => Promise<T>;
  post: <T>(path: string, body?: unknown) => Promise<T>;
};

const api: Api = {
  get: <T,>(p: string) => fetchJson<T>(`${API}/${p}`),
  post: <T,>(p: string, body: unknown = {}) =>
    fetchJson<T>(`${API}/${p}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
};

/** Ad lifecycle: editing → in_review (here.now link) → revising → ready. */
const STATUS_LABEL: Record<string, string> = {
  editing: "Editing",
  in_review: "Needs review",
  revising: "Revising",
  ready: "Ready",
};
const errText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");

const PRODUCTS = ["HealthyBlood — Enhanced Support (liver)", "HealthyBlood — Cholesterol Support"];

/** Video generators an ad can be made with (sent as videoModel to the factory). */
const VIDEO_MODELS = [
  { id: "omni-1.2", label: "Omni 1.2", sub: "Google · Server 1", note: "The default — talking heads, B-roll." },
  { id: "seedance-2", label: "Seedance 2.0", sub: "ByteDance · fal", note: "Reference-to-video, 480p / 720p, up to 15s." },
  { id: "wan-4", label: "Wan 4.0", sub: "Alibaba · fal", note: "480p only, up to 45s, $0.05/s." },
] as const;
type VideoModel = (typeof VIDEO_MODELS)[number]["id"];
const MODEL_LABEL: Record<string, string> = {
  "omni-1.2": "Omni 1.2",
  "seedance-2": "Seedance 2.0",
  "wan-4": "Wan 4.0",
};

type AdRow = {
  id: string;
  title: string;
  video: string | null;
  kind: string;
  segs: number;
  broll: number;
  links: { v: string; url: string }[];
  running: string[];
  editor?: string;
  status?: string;
  frameUrl?: string | null;
  videoModel?: string | null;
  pendingHooks?: string[];
  hooks?: {
    label: string;
    done: boolean;
    video?: string | null;
    status?: string;
    note?: string | null;
    link?: { url: string; v?: string } | null;
  }[];
};

type TrackerHit = { row?: string; created?: boolean; title?: string; error?: string };
type NoteRow = {
  id: string;
  version: string;
  t: number;
  status: string;
  author: string;
  text: string;
};
type JobRow = {
  id: string;
  batch: string;
  ad: string;
  action: string;
  status: string;
  tail: string;
};
type StyleRow = { id: string; name: string; file: string; url: string; created: string };
type Line = { section?: string; speaker: string; who: string; line: string };
type AvatarRow = { path: string; name: string; fileName: string };
const MAX_AVATARS = 10;
type QueueItem = {
  id: string;
  type?: string;
  created?: string;
  editor?: string;
  status?: string;
  started?: string;
  finished?: string;
  result?: string;
  name?: string;
  product?: string;
  style_url?: string;
  style_file?: string;
  lines?: Line[];
  files?: string[];
};
type NamesResp = { parts: { hooks: string[]; body: string; cta: string }; files?: string[] };
type Preview = { path: string; kind: "video" | "image"; name: string };

const TABS = [
  { id: "board", label: "Board" },
  { id: "new", label: "New ad" },
] as const;

const TONES = {
  ring: "bg-muted text-muted-foreground ring-border",
  live: "bg-emerald-400/15 text-emerald-300 ring-emerald-400/30",
  warn: "bg-amber-400/15 text-amber-300 ring-amber-400/30",
  bad: "bg-red-400/15 text-red-300 ring-red-400/30",
} as const;

function Pill({ tone, children }: { tone: keyof typeof TONES; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ring-1",
        TONES[tone]
      )}
    >
      {children}
    </span>
  );
}

const jobTone = (status: string): keyof typeof TONES =>
  status === "running" ? "warn" : status === "done" ? "live" : "bad";

const isVideoFile = (name: string) => /\.(mp4|mov|webm|m4v)$/i.test(name);

function copyText(text: string, what: string) {
  void navigator.clipboard
    .writeText(text)
    .then(() => toast.success(`${what} copied`))
    .catch(() => toast.error("Copy failed"));
}

/* ─── Board ──────────────────────────────────────────────────────────────── */

function AdCard({
  ad,
  batch,
  factoryUrl,
  canApprove,
  onRun,
  onChanged,
}: {
  ad: AdRow;
  batch: string;
  factoryUrl: string;
  canApprove: boolean;
  onRun: (batch: string, ad: string, action: string) => Promise<void>;
  onChanged: () => Promise<void> | void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const [notes, setNotes] = useState<NoteRow[] | null>(null);
  const [notesBusy, setNotesBusy] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [revising, setRevising] = useState(false);
  const last = ad.links[ad.links.length - 1];
  const status = ad.status ?? (last ? "in_review" : "editing");

  /** POST a lifecycle action (revisions/frame/complete/hooks) and report what happened. */
  const lifecycle = async (
    action: string,
    done: (r: Record<string, unknown>) => string,
    extra?: Record<string, unknown>
  ) => {
    setBusy(action);
    try {
      // Completed must name the exact reviewed cut (the VPS checks it against Frame.io).
      const r = await api.post<Record<string, unknown>>(action, {
        batch,
        ad: ad.id,
        ...(action === "complete" ? { version: last?.v } : {}),
        ...extra,
      });
      const t = r.tracker as TrackerHit | undefined;
      toast.success(
        done(r) + (t?.error ? ` (tracker: ${t.error})` : t ? " · tracker updated" : "")
      );
      await onChanged();
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy(null);
    }
  };

  const uploadToFrame = async () => {
    // Frame.io: Needs Review → <editor> → <ad folder>; Jonah's own AI ads (JonahAI) go
    // straight to Ready To Launch in their own folder (1A + all hooks).
    await lifecycle("frame", (r) =>
      r.to === "ready"
        ? `Uploaded to Frame.io → Ready To Launch (${String(r.files ?? 0)} file(s))`
        : `Uploaded to Frame.io → Needs Review (${String(r.files ?? 0)} file(s))`
    );
  };

  const finalDownload = () => {
    window.location.href = `${API}/download?batch=${encodeURIComponent(batch)}&ad=${encodeURIComponent(ad.id)}`;
  };

  const openRevise = async () => {
    setRevising(true);
    if (!notes) await toggleNotes();
    cardRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  const deleteAd = async () => {
    if (
      !window.confirm(
        `Delete “${ad.title}” from the Ad Factory?\n\nThis wipes its video, B-roll and every file in the ad's VPS folder. The Frame.io copy is NOT touched.`
      )
    )
      return;
    setBusy("delete");
    try {
      await api.post("delete", { batch, ad: ad.id });
      toast.success("Deleted from the VPS — Frame.io left untouched");
      await onChanged();
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy(null);
    }
  };

  const act = async (action: string) => {
    setBusy(action);
    try {
      await onRun(batch, ad.id, action);
    } finally {
      setBusy(null);
    }
  };

  const toggleNotes = async () => {
    if (!last) return;
    if (notes) {
      setNotes(null);
      return;
    }
    setNotesBusy(true);
    try {
      setNotes(await api.get<NoteRow[]>(`notes?url=${encodeURIComponent(last.url)}`));
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setNotesBusy(false);
    }
  };

  const hooks = ad.hooks ?? [];
  const hooksDone = hooks.length > 0 && hooks.every((h) => h.done);
  const hooksBlocked = hooks.filter((h) => !h.done && h.status === "blocked");
  // blocked hooks aren't running — don't freeze Final Download / Upload on them.
  const hooksRunning = hooks.some((h) => !h.done && h.status !== "blocked");

  const seek = (t: number) => {
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = t;
    void v.play().catch(() => {});
  };

  return (
    <Card ref={cardRef} className="gap-0 overflow-hidden py-0">
      <div className="flex">
        {/* 9:16 preview in a fixed narrow column — never stretches the card tall. */}
        <div className="w-24 shrink-0 bg-black sm:w-[132px] lg:w-[152px]">
          {ad.video ? (
            <video
              ref={videoRef}
              src={`${factoryUrl}/media/${encodeURI(ad.video)}`}
              poster={`${factoryUrl}/api/poster?v=${encodeURIComponent(ad.video)}`}
              controls
              preload="metadata"
              playsInline
              className="aspect-[9/16] w-full bg-black object-contain"
            />
          ) : (
            <div className="grid aspect-[9/16] w-full place-items-center bg-muted/40 p-1 text-center text-[11px] text-muted-foreground">
              No render yet
            </div>
          )}
        </div>
        <CardContent className="min-w-0 flex-1 space-y-3 py-3.5">
        <p className="text-sm leading-snug font-medium">{ad.title}</p>
        <div className="flex flex-wrap gap-1.5">
          <Pill tone={status === "ready" ? "live" : status === "revising" ? "warn" : "ring"}>
            {STATUS_LABEL[status] ?? status}
          </Pill>
          {ad.editor && <Pill tone="ring">{ad.editor}</Pill>}
          {ad.videoModel && <Pill tone="ring">{MODEL_LABEL[ad.videoModel] ?? ad.videoModel}</Pill>}
          <Pill tone="ring">{ad.kind}</Pill>
          <Pill tone="ring">
            {ad.segs} {ad.kind === "3d" ? "lines" : "TH lines"}
          </Pill>
          {ad.kind !== "3d" && <Pill tone="ring">{ad.broll} B-roll</Pill>}
          {ad.running.map((r) => (
            <Pill key={r} tone="warn">
              {r}…
            </Pill>
          ))}
        </div>
        {hooks.length > 0 && (
          <div className="grid gap-2">
            {hooks.map((h) => (
              <div key={h.label} className="flex items-center gap-2.5 rounded-lg border p-1.5">
                {h.video ? (
                  <video
                    key={h.video}
                    src={`${factoryUrl}/media/${encodeURI(h.video)}`}
                    poster={`${factoryUrl}/api/poster?v=${encodeURIComponent(h.video)}`}
                    controls
                    preload="metadata"
                    playsInline
                    className="aspect-[9/16] w-12 shrink-0 rounded-md bg-black object-contain sm:w-14"
                  />
                ) : (
                  <div className="grid aspect-[9/16] w-12 shrink-0 place-items-center rounded-md bg-muted/40 text-[9px] text-muted-foreground sm:w-14">
                    —
                  </div>
                )}
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Pill tone={h.done ? "live" : h.status === "blocked" ? "bad" : "warn"}>
                      Hook {h.label} {h.done ? "✓ done" : h.status === "blocked" ? "blocked" : "… making"}
                    </Pill>
                    {!h.done && (h.status === "queued" || h.status === "working") && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 px-2 text-xs"
                        disabled={!!busy}
                        onClick={() =>
                          void lifecycle("cancel", () => `Cancelled hook ${h.label}`, {
                            label: h.label,
                          })
                        }
                      >
                        Cancel
                      </Button>
                    )}
                    {h.link?.url && (
                      <a
                        href={h.link.url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground"
                      >
                        Review {h.link.v ?? ""}
                      </a>
                    )}
                  </div>
                  <Button
                    variant="outline"
                    className="h-8 w-full justify-start text-xs"
                    disabled={!!busy || hooksRunning}
                    onClick={() =>
                      void lifecycle(
                        "hooks",
                        (r) =>
                          `Revising hook ${h.label} (${String((r.files as string[]).length)} file)`,
                        { labels: [h.label] }
                      )
                    }
                  >
                    Revise hook {h.label}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
        {hooks.length > 0 && (
          <p
            className={cn("text-xs font-medium", hooksDone ? "text-emerald-300" : "text-amber-300")}
          >
            {hooksDone
              ? `All hooks done — ${1 + hooks.length} files ready (1A + ${hooks
                  .map((h) => h.label)
                  .join(
                    " + "
                  )}). Review each hook above, then Final Download uploads them together.`
              : hooksBlocked.length > 0
                ? `Hooks blocked (${hooksBlocked.map((h) => h.label).join(", ")}) — nothing was generated${
                    hooksBlocked[0].note ? `: ${hooksBlocked[0].note}` : ""
                  }. Retry hooks, or upload/download 1A now.`
                : `Hooks in progress (${hooks
                    .map((h) => `${h.label} ${h.done ? "✓" : "…"}`)
                    .join(", ")}) — Final Download waits for all of them.`}
          </p>
        )}
        {/* Actions: big, full-width tap targets, grouped together. */}
        <div className="grid gap-2 border-t pt-3 sm:grid-cols-2 lg:grid-cols-3">
          {last && status !== "ready" && (
            <Button
              className="h-11 w-full justify-start gap-2 text-sm"
              disabled={!!busy}
              onClick={() => void openRevise()}
            >
              <PencilIcon />
              Revise
            </Button>
          )}
          {last && (
            <Button
              variant="outline"
              className="h-11 w-full justify-start gap-2 text-sm"
              disabled={!!busy}
              title={
                hooksRunning
                  ? "Uploads 1A + the hooks that exist now — click again when the hooks finish to add them"
                  : "Upload the current 1A + hooks to Frame.io"
              }
              onClick={() => void uploadToFrame()}
            >
              {busy === "frame" ? <Loader2Icon className="animate-spin" /> : <UploadCloudIcon />}
              Upload to Frame
            </Button>
          )}
          {last && (
            <Button
              variant="outline"
              className="h-11 w-full justify-start gap-2 text-sm"
              disabled={!!busy}
              onClick={() => finalDownload()}
            >
              <DownloadIcon />
              Final Download
            </Button>
          )}
          {canApprove && last && status !== "ready" && (
            <Button
              variant="outline"
              className="h-11 w-full justify-start gap-2 text-sm"
              disabled={!!busy || !ad.frameUrl}
              title={ad.frameUrl ? undefined : "Upload to Frame first"}
              onClick={() =>
                void lifecycle("complete", () => `Completed ${last.v} — moved to Ready To Launch`)
              }
            >
              {busy === "complete" ? <Loader2Icon className="animate-spin" /> : <CheckIcon />}
              Completed
            </Button>
          )}
          {(ad.pendingHooks?.length ?? 0) > 0 && (
            <Button
              variant="outline"
              className="h-11 w-full justify-start gap-2 text-sm"
              disabled={!!busy}
              onClick={() =>
                void lifecycle(
                  "hooks",
                  (r) => `Queued ${(r.files as string[]).length} hook variation(s)`
                )
              }
            >
              <PlusIcon />
              Make {ad.pendingHooks!.length} hook variation{ad.pendingHooks!.length === 1 ? "" : "s"}
            </Button>
          )}
          {hooksBlocked.length > 0 && (
            <Button
              variant="outline"
              className="h-11 w-full justify-start gap-2 text-sm"
              disabled={!!busy}
              onClick={() =>
                void lifecycle(
                  "hooks",
                  (r) => `Queued ${(r.files as string[]).length} hook variation(s)`,
                  { labels: hooksBlocked.map((h) => h.label) }
                )
              }
            >
              {busy === "hooks" ? <Loader2Icon className="animate-spin" /> : <RefreshCwIcon />}
              Retry hooks ({hooksBlocked.map((h) => h.label).join(", ")})
            </Button>
          )}
          {!last && (
            <Button
              variant="outline"
              className="h-11 w-full justify-start gap-2 text-sm"
              disabled={!!busy}
              onClick={() => void act("publish")}
            >
              {busy === "publish" ? <Loader2Icon className="animate-spin" /> : <UploadCloudIcon />}
              Publish v1
            </Button>
          )}
          <Button
            variant="ghost"
            className="h-11 w-full justify-start gap-2 text-sm text-destructive hover:bg-destructive/10 hover:text-destructive sm:col-span-2 lg:col-span-3"
            disabled={!!busy}
            title="Removes the video + B-roll from the VPS. Frame.io is not touched."
            onClick={() => void deleteAd()}
          >
            {busy === "delete" ? <Loader2Icon className="animate-spin" /> : <Trash2Icon />}
            Delete ad (VPS only)
          </Button>
        </div>
        {ad.frameUrl && (
          <a
            href={ad.frameUrl}
            target="_blank"
            rel="noreferrer"
            className="block text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground"
          >
            Frame.io folder
          </a>
        )}
        {revising && last && (
          <div className="space-y-2 rounded-lg border bg-muted/30 p-2.5 text-xs">
            <p className="text-muted-foreground">
              1. Open the review, pin your notes on {last.v}. 2. Push them to the AI.
            </p>
            <div className="flex flex-wrap gap-1.5">
              <Button
                size="sm"
                variant="outline"
                render={<a href={last.url} target="_blank" rel="noreferrer" />}
              >
                Open here.now ({last.v})
              </Button>
              <Button
                size="sm"
                disabled={!!busy}
                onClick={() =>
                  void lifecycle(
                    "revisions",
                    (r) => `Pushed ${String(r.notes ?? 0)} note(s) to the AI`
                  )
                }
              >
                {busy === "revisions" && <Loader2Icon className="animate-spin" />}
                Push Revisions
              </Button>
            </div>
          </div>
        )}
        {ad.links.length > 0 && (
          <div className="flex flex-wrap gap-2 text-xs">
            {ad.links.map((l) => (
              <a
                key={l.url}
                href={l.url}
                target="_blank"
                rel="noreferrer"
                className="text-muted-foreground underline underline-offset-4 hover:text-foreground"
              >
                {l.v}
              </a>
            ))}
          </div>
        )}
        {last && (
          <Button variant="ghost" className="h-9 w-full justify-start gap-2 text-sm sm:w-auto" disabled={notesBusy} onClick={() => void toggleNotes()}>
            {notesBusy && <Loader2Icon className="animate-spin" />}
            {notes ? `Hide notes on ${last.v}` : `Notes on ${last.v}`}
          </Button>
        )}
        {notes && (
          <div className="space-y-1 border-t pt-2.5 text-xs">
            {notes.length === 0 ? (
              <p className="text-muted-foreground">No notes.</p>
            ) : (
              notes.map((n) => (
                <p key={n.id} className="text-muted-foreground">
                  <button
                    type="button"
                    onClick={() => seek(n.t)}
                    className="mr-1.5 font-mono text-foreground tabular-nums underline-offset-2 hover:underline"
                  >
                    {n.t.toFixed(1)}s
                  </button>
                  {n.text}
                </p>
              ))
            )}
          </div>
        )}
        </CardContent>
      </div>
    </Card>
  );
}

/* ─── New ad ─────────────────────────────────────────────────────────────── */

function NewAdTab({
  factoryUrl,
  api,
  queue,
  styles,
  reload,
}: {
  factoryUrl: string;
  api: Api;
  queue: QueueItem[];
  styles: StyleRow[];
  reload: () => Promise<void>;
}) {
  const [filesText, setFilesText] = useState("");
  const [product, setProduct] = useState<string>(PRODUCTS[0]);
  const [styleUrl, setStyleUrl] = useState("");
  const [styleFile, setStyleFile] = useState("");
  const [styleName, setStyleName] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [brief, setBrief] = useState("");
  const [avatars, setAvatars] = useState<AvatarRow[]>([]);
  const [avatarUploading, setAvatarUploading] = useState(false);
  const avatarRef = useRef<HTMLInputElement>(null);
  const [script, setScript] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [names, setNames] = useState<NamesResp | null>(null);
  const [message, setMessage] = useState("");
  const [uploading, setUploading] = useState(false);
  const [splitting, setSplitting] = useState(false);
  const [queueing, setQueueing] = useState(false);
  const [submittedId, setSubmittedId] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [videoModel, setVideoModel] = useState<VideoModel>("omni-1.2");
  const modelPicked = useRef(false); // manual choice wins over the comparison default
  const fileRef = useRef<HTMLInputElement>(null);

  const files = useMemo(
    () =>
      filesText
        .split("\n")
        .map((l) => l.trim().replace(/\.(mp4|mov)$/i, ""))
        .filter(Boolean),
    [filesText]
  );

  // "This ad will produce" follows the script as it is typed (same 300 ms debounce as the board).
  useEffect(() => {
    if (!script.trim()) {
      setNames(null);
      return;
    }
    const t = setTimeout(() => {
      void api
        .post<NamesResp>("names", { script })
        .then(setNames)
        .catch(() => {});
    }, 300);
    return () => clearTimeout(t);
  }, [script, api]);

  const editLine = (i: number, key: keyof Line, value: string) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, [key]: value } : l)));

  const split = async () => {
    setSplitting(true);
    try {
      setLines(await api.post<Line[]>("split", { script }));
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setSplitting(false);
    }
  };

  const upload = async (file: File) => {
    setUploading(true);
    try {
      const r = await fetchJson<{ path: string; size: number }>(
        `${API}/upload?name=${encodeURIComponent(file.name)}`,
        {
          method: "POST",
          headers: { "content-type": file.type || "application/octet-stream" },
          body: file,
        }
      );
      setStyleFile(r.path);
      setPreview({
        path: r.path,
        kind: file.type.startsWith("video") || isVideoFile(file.name) ? "video" : "image",
        name: file.name,
      });
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setUploading(false);
    }
  };

  const uploadAvatar = async (fs: File[]) => {
    const room = MAX_AVATARS - avatars.length;
    const picked = fs.filter((f) => f.type.startsWith("image/") || !isVideoFile(f.name)).slice(0, Math.max(0, room));
    if (!picked.length) {
      if (room <= 0) toast.error(`At most ${MAX_AVATARS} avatars.`);
      return;
    }
    setAvatarUploading(true);
    try {
      for (const file of picked) {
        const r = await fetchJson<{ path: string }>(
          `${API}/upload?name=${encodeURIComponent(file.name)}`,
          { method: "POST", headers: { "content-type": file.type || "application/octet-stream" }, body: file }
        );
        setAvatars((a) =>
          a.length >= MAX_AVATARS ? a : [...a, { path: r.path, name: "", fileName: file.name }]
        );
      }
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setAvatarUploading(false);
    }
  };

  const applyStyle = (s: StyleRow) => {
    if (s.file) {
      setStyleFile(s.file);
      setStyleUrl("");
      setPreview({ path: s.file, kind: isVideoFile(s.file) ? "video" : "image", name: s.name });
    } else {
      setStyleFile("");
      setStyleUrl(s.url);
      setPreview(null);
    }
  };

  const saveStyle = async () => {
    const name = styleName.trim();
    if (!name) {
      setMessage("Name the style first.");
      return;
    }
    try {
      const r = await api.post<{ name: string }>("styles", {
        name,
        file: styleFile,
        url: styleFile ? "" : styleUrl.trim(),
      });
      setStyleName("");
      setMessage(`Saved style: ${r.name}`);
      await reload();
    } catch (e) {
      setMessage(errText(e));
    }
  };

  const removeStyle = async (s: StyleRow) => {
    if (!window.confirm(`Remove “${s.name}” from saved styles? The reference file stays.`)) return;
    try {
      await api.post("styles/delete", { id: s.id });
      await reload();
    } catch (e) {
      toast.error(errText(e));
    }
  };

  const addToQueue = async () => {
    setMessage("");
    if (!files.length) {
      setMessage("Paste the file names first.");
      return;
    }
    setQueueing(true);
    try {
      let ls = lines;
      if (!ls.length) {
        ls = await api.post<Line[]>("split", { script });
        setLines(ls);
      }
      const name = files[0].replace(/_\d+[A-Z]_\d+x\d+_.+$/, "");
      // The editor is the last token of the file name (…_9x16_Wardan_Cassie → "Cassie"):
      // the same name as their Frame.io folder under Needs Review.
      const editor = (files[0].match(/_\d+x\d+_(.+)$/)?.[1] ?? "Cassie").split("_").pop()!;
      const r = await api.post<{ id: string; pendingHooks?: string[] }>("submit", {
        name,
        files,
        product,
        style_url: styleUrl,
        style_file: styleFile,
        brief,
        notes,
        editor,
        script,
        lines: ls,
        videoModel,
        avatars: avatars.map((a) => ({ path: a.path, name: a.name.trim() })),
      });
      setSubmittedId(r.id);
      setMessage(
        `Submitted to the AI: ${r.id}` +
          (r.pendingHooks?.length
            ? ` · hook variations (${r.pendingHooks.join(", ")}) come after approval`
            : "")
      );
      await reload();
    } catch (e) {
      setMessage(errText(e));
    } finally {
      setQueueing(false);
    }
  };

  const clear = () => {
    setSubmittedId(null);
    setFilesText("");
    setStyleUrl("");
    setBrief("");
    setScript("");
    setStyleName("");
    setMessage("");
    setProduct(PRODUCTS[0]);
    setVideoModel("omni-1.2");
    modelPicked.current = false;
    setStyleFile("");
    setPreview(null);
    setAvatars([]);
    setLines([]);
    if (fileRef.current) fileRef.current.value = "";
  };

  // What happened to the job we just submitted (the queue is polled by FactoryPanel).
  const job = submittedId ? queue.find((q) => q.id === submittedId) : undefined;
  const jobState = job?.status ?? (submittedId ? "queued" : undefined);
  const running = jobState === "queued" || jobState === "working";
  const hooks = names?.parts.hooks ?? [];
  const badFiles = files.filter((f) => !/_\d+[A-Z]_\d+x\d+_.+$/.test(f));
  const warnings: string[] = [];
  if (badFiles.length) warnings.push(`Not in the …_1A_9x16_Editor format: ${badFiles.join(" | ")}`);
  if (hooks.length && files.length && hooks.length !== files.length) {
    warnings.push(`${files.length} file names but ${hooks.length} hooks in the script`);
  }
  const fileLabels = files.length
    ? files
    : hooks.map((_, i) => `(paste file name for hook ${i + 1})`);
  const voices = new Set(lines.map((l) => l.speaker)).size;

  return (
    <div className="space-y-4">
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,380px)]">
        <Card>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="factory-files">File names — one per hook</Label>
              <Textarea
                id="factory-files"
                value={filesText}
                onChange={(e) => {
                  const v = e.target.value;
                  setFilesText(v);
                  // comparison ads default to Wan 4.0 (much better label/text consistency)
                  if (!modelPicked.current) setVideoModel(/comparison/i.test(v) ? "wan-4" : "omni-1.2");
                }}
                placeholder={
                  "Video_J1210_Tincture_1A_9x16_Jonah_JonahAI\nVideo_J1210_Tincture_2A_9x16_Jonah_JonahAI\nVideo_J1210_Tincture_3A_9x16_Jonah_JonahAI"
                }
                className="min-h-[96px] font-mono text-xs leading-relaxed"
              />
              <p className="text-xs text-muted-foreground">
                The naming format is …_1A_9x16_Editor; the editor name is read from it.
              </p>
            </div>

            <div className="space-y-1.5">
              <Label>Product</Label>
              <Select value={product} onValueChange={(v) => setProduct(v ?? PRODUCTS[0])}>
                <SelectTrigger className="w-full">
                  <SelectValue>{product}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {PRODUCTS.map((p) => (
                    <SelectItem key={p} value={p}>
                      {p}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label>Video model</Label>
              <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Video model">
                {VIDEO_MODELS.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    role="radio"
                    aria-checked={videoModel === m.id}
                    onClick={() => { modelPicked.current = true; setVideoModel(m.id); }}
                    className={cn(
                      "rounded-xl border px-3 py-2.5 text-left transition-colors",
                      videoModel === m.id
                        ? "border-primary bg-primary/10 text-foreground"
                        : "border-border text-muted-foreground hover:bg-muted/40"
                    )}
                  >
                    <span className="block text-sm font-semibold">{m.label}</span>
                    <span className="block text-xs">{m.sub}</span>
                    <span className="mt-0.5 block text-[11px] leading-snug">{m.note}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="factory-ref">Style reference</Label>
              <div
                role="button"
                tabIndex={0}
                onClick={() => fileRef.current?.click()}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    fileRef.current?.click();
                  }
                }}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const f = e.dataTransfer.files[0];
                  if (f) void upload(f);
                }}
                className="grid cursor-pointer place-items-center gap-1.5 rounded-xl border border-dashed px-4 py-5 text-center transition-colors hover:bg-muted/30"
              >
                {uploading ? (
                  <Loader2Icon className="size-5 animate-spin text-muted-foreground" />
                ) : (
                  <UploadIcon className="size-5 text-muted-foreground" />
                )}
                <p className="text-sm text-muted-foreground">
                  {uploading ? "Uploading…" : "Click or drop the reference ad here"}
                </p>
                <p className="text-xs text-muted-foreground">.mp4 / .mov / .webm / image</p>
                <input
                  ref={fileRef}
                  id="factory-ref"
                  type="file"
                  accept="video/*,image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void upload(f);
                  }}
                />
              </div>
              {preview && (
                <div className="flex items-center gap-3">
                  {preview.kind === "video" ? (
                    <video
                      src={`${factoryUrl}/media/${encodeURI(preview.path)}`}
                      controls
                      className="h-28 rounded-lg border bg-black"
                    />
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={`${factoryUrl}/media/${encodeURI(preview.path)}`}
                      alt=""
                      className="h-28 rounded-lg border object-cover"
                    />
                  )}
                  <p className="min-w-0 truncate text-xs text-muted-foreground">✓ {preview.name}</p>
                </div>
              )}
              <Input
                value={styleUrl}
                onChange={(e) => setStyleUrl(e.target.value)}
                placeholder="…or paste a link: https://www.facebook.com/ads/library/?id=…"
                aria-label="Style reference link"
              />
              <p className="text-xs text-muted-foreground">
                With a reference attached the AI always breaks the reference video down first and
                edits to its structure (per the editing skills), then follows your script.
              </p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="factory-avatars">Avatars — optional</Label>
              <p className="text-xs text-muted-foreground">
                The reference video above gives the frames / edit; these avatars are the people on
                screen. Up to {MAX_AVATARS}. Leave empty to let the AI cast as usual.
              </p>
              <div
                role="button"
                tabIndex={0}
                onClick={() => avatarRef.current?.click()}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    avatarRef.current?.click();
                  }
                }}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  void uploadAvatar(Array.from(e.dataTransfer.files || []));
                }}
                className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed px-4 py-3 text-center transition-colors hover:bg-muted/30"
              >
                {avatarUploading ? (
                  <Loader2Icon className="size-4 animate-spin text-muted-foreground" />
                ) : (
                  <UploadIcon className="size-4 text-muted-foreground" />
                )}
                <span className="text-sm text-muted-foreground">
                  {avatarUploading
                    ? "Uploading…"
                    : avatars.length >= MAX_AVATARS
                      ? `${MAX_AVATARS} avatars added`
                      : "Click or drop avatar images"}
                </span>
                <input
                  ref={avatarRef}
                  id="factory-avatars"
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    void uploadAvatar(Array.from(e.target.files || []));
                    e.target.value = "";
                  }}
                />
              </div>
              {avatars.length > 0 && (
                <div className="grid gap-2">
                  {avatars.map((a, i) => (
                    <div key={a.path} className="flex items-center gap-2.5 rounded-lg border p-1.5">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={`${factoryUrl}/media/${encodeURI(a.path)}`}
                        alt={a.name || `Avatar ${i + 1}`}
                        className="size-11 shrink-0 rounded-md border object-cover"
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        <p className="truncate text-[11px] text-muted-foreground">{a.fileName}</p>
                        <Input
                          value={a.name}
                          onChange={(e) =>
                            setAvatars((ls) =>
                              ls.map((x, j) => (j === i ? { ...x, name: e.target.value } : x))
                            )
                          }
                          placeholder={`Name / speaker (e.g. Sarah, Speaker ${i + 1})`}
                          aria-label={`Avatar ${i + 1} name or speaker`}
                          className="h-8 text-xs"
                        />
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        aria-label={`Remove avatar ${i + 1}`}
                        onClick={() => setAvatars((ls) => ls.filter((_, j) => j !== i))}
                      >
                        <XIcon className="size-4" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <p className="label-mono">Saved styles</p>
              {styles.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  None saved yet — upload or link a reference, name it, then Save style.
                </p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {styles.map((s) => (
                    <span
                      key={s.id}
                      className="inline-flex items-center gap-1 rounded-full border bg-card/60 py-0.5 pr-1 pl-2.5 text-xs"
                    >
                      <button
                        type="button"
                        onClick={() => applyStyle(s)}
                        title={s.file || s.url}
                        className="max-w-44 truncate hover:underline"
                      >
                        {s.file ? "🎬" : "🔗"} {s.name}
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove ${s.name}`}
                        onClick={() => void removeStyle(s)}
                        className="grid size-4 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
                      >
                        <XIcon className="size-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
              <div className="flex gap-2">
                <Input
                  value={styleName}
                  onChange={(e) => setStyleName(e.target.value)}
                  placeholder="Name this reference (e.g. statin-garage)"
                  aria-label="Style name"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="shrink-0"
                  onClick={() => void saveStyle()}
                >
                  Save style
                </Button>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="factory-brief">Brief (optional)</Label>
              <Textarea
                id="factory-brief"
                value={brief}
                onChange={(e) => setBrief(e.target.value)}
                placeholder="Angle, avatar, offer, must-say lines…"
                className="min-h-[80px]"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="factory-script">Script — paste it, or drop a .txt</Label>
              <Textarea
                id="factory-script"
                value={script}
                onChange={(e) => setScript(e.target.value)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const f = e.dataTransfer.files[0];
                  if (f) void f.text().then(setScript);
                }}
                placeholder={
                  "P1 (woman 50s, kitchen): do not buy …\nP2 (man 60s, garage): …\n\n…or plain prose (one speaker)"
                }
                className="min-h-[180px] leading-relaxed"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="factory-notes">Additional notes (optional)</Label>
              <Textarea
                id="factory-notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Anything the AI should know before it starts…"
                className="min-h-[72px] resize-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={splitting || !script.trim()}
                onClick={() => void split()}
              >
                {splitting && <Loader2Icon className="animate-spin" />}
                Smart split into speakers
              </Button>
              <Button
                type="button"
                disabled={queueing || !!submittedId}
                onClick={() => void addToQueue()}
              >
                {(queueing || running) && <Loader2Icon className="animate-spin" />}
                {submittedId ? "Submitted" : "Submit"}
              </Button>
              <Button type="button" variant="ghost" onClick={clear}>
                Clear
              </Button>
              {message && <span className="text-xs text-muted-foreground">{message}</span>}
            </div>

            {submittedId && (
              <div role="status" aria-live="polite" className="space-y-1.5">
                {running && (
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div className="h-full w-1/3 animate-pulse rounded-full bg-primary" />
                  </div>
                )}
                <p className="text-xs text-muted-foreground">
                  {jobState === "working"
                    ? "Job launched — the AI worker is on it."
                    : jobState === "queued"
                      ? "Job launched — queued for the AI worker."
                      : jobState === "done"
                        ? "Job finished — the cut appears on the Board once published."
                        : jobState === "blocked"
                          ? `Blocked: ${job?.result ?? "see the worker log"}`
                          : jobState === "error"
                            ? `Worker error: ${job?.result ?? "see the worker log"}`
                            : "Job finished."}
                </p>
              </div>
            )}
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-display text-lg">This ad will produce</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {warnings.map((w) => (
                <p key={w} role="alert" className="text-xs text-destructive">
                  ⚠ {w}
                </p>
              ))}
              {fileLabels.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Paste the script and the file names to see the hooks.
                </p>
              ) : (
                <ul className="space-y-2.5">
                  {fileLabels.map((f, i) => (
                    <li key={i}>
                      <p className="text-sm font-medium">
                        <span className="text-muted-foreground">Hook {i + 1}</span> →{" "}
                        <span className="font-mono text-xs break-all">{f}.mp4</span>
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {hooks[i] || `(no hook found — label it 'Hook ${i + 1}:')`}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
              {names && (
                <p className="border-t pt-3 text-xs text-muted-foreground">
                  Body: {names.parts.body.split(/\s+/).filter(Boolean).length} words · CTA:{" "}
                  {names.parts.cta || "—"}
                </p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-display text-lg">Queue</CardTitle>
            </CardHeader>
            <CardContent>
              {queue.length === 0 ? (
                <p className="text-sm text-muted-foreground">Queue is empty.</p>
              ) : (
                <ul className="max-h-[360px] space-y-3 overflow-y-auto">
                  {queue.map((q) => (
                    <li key={q.id}>
                      <div className="flex items-center gap-2">
                        <span className="min-w-0 flex-1 truncate text-sm font-medium">
                          {q.name || q.id}
                        </span>
                        <Pill
                          tone={
                            q.status === "working"
                              ? "live"
                              : q.status === "blocked" || q.status === "error"
                                ? "bad"
                                : q.status === "done"
                                  ? "ring"
                                  : "warn"
                          }
                        >
                          {q.status ?? "queued"}
                        </Pill>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {q.product} · {(q.lines ?? []).length} lines ·{" "}
                        {q.style_file ? "🎬 ref uploaded" : q.style_url ? "🔗 ref link" : "no ref"}{" "}
                        · {new Set((q.lines ?? []).map((l) => l.speaker)).size} voices
                      </p>
                      {(q.files ?? []).map((f) => (
                        <p key={f} className="truncate font-mono text-[11px] text-muted-foreground">
                          ↳ {f}
                        </p>
                      ))}
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {lines.length > 0 && (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center gap-3">
            <CardTitle className="text-display text-lg">Speakers</CardTitle>
            <p className="text-xs text-muted-foreground">
              {voices} voice{voices === 1 ? "" : "s"} · {lines.length} lines
            </p>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-sm">
                <thead>
                  <tr className="border-b text-left text-xs text-muted-foreground">
                    <th className="w-8 pr-2 pb-2 font-medium">#</th>
                    <th className="w-20 pr-2 pb-2 font-medium">Part</th>
                    <th className="w-36 pr-2 pb-2 font-medium">Speaker</th>
                    <th className="w-44 pr-2 pb-2 font-medium">Who / where</th>
                    <th className="pb-2 font-medium">Line</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l, i) => (
                    <tr key={i} className="border-b last:border-0">
                      <td className="py-1.5 pr-2 text-xs text-muted-foreground tabular-nums">
                        {i + 1}
                      </td>
                      <td className="py-1.5 pr-2 text-xs text-muted-foreground">
                        {l.section ?? ""}
                      </td>
                      <td className="py-1 pr-2">
                        <Input
                          aria-label={`Speaker, line ${i + 1}`}
                          value={l.speaker}
                          onChange={(e) => editLine(i, "speaker", e.target.value)}
                          className="h-7 px-1.5 text-xs md:text-xs"
                        />
                      </td>
                      <td className="py-1 pr-2">
                        <Input
                          aria-label={`Who or where, line ${i + 1}`}
                          value={l.who}
                          onChange={(e) => editLine(i, "who", e.target.value)}
                          className="h-7 px-1.5 text-xs md:text-xs"
                        />
                      </td>
                      <td className="py-1">
                        <Textarea
                          aria-label={`Line ${i + 1}`}
                          value={l.line}
                          onChange={(e) => editLine(i, "line", e.target.value)}
                          rows={1}
                          className="min-h-0 resize-none px-1.5 py-1 text-xs leading-snug md:text-xs"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

/* ─── API card ───────────────────────────────────────────────────────────── */

function apiDocs(baseUrl: string) {
  const api = `${baseUrl}/api/factory`;
  return `Base: ${api}
Header: Authorization: Bearer ***

GET  /queue                 submitted ads waiting for the AI: [{ id, type, name, status, lines, files, notes }]
GET  /jobs                  running factory jobs + log tail
GET  /board                 rendered videos with here.now links + status (editing|in_review|revising|ready)
GET  /ad?batch=&ad=         one ad: files, notes, status, editor, frameUrl, pendingHooks
GET  /notes?url=<here.now>  review notes on a cut
GET  /styles                saved style references: [{ id, name, file, url, created }]
GET  /download?batch=&ad=   the ad's finished mp4(s) as a .zip

POST /split                 { "script": "**Host:** line\\n**Contestant:** line" }
                            → [{ section, speaker, who, line }]
POST /submit                { "name", "files": [..file names..], "product", "brief", "notes",
                              "script", "lines" (optional), "editor",
                              "style_url" | "style_file" }
                            → the queued item. Sends ONE video first (hook 1A); the other
                              hooks are queued later with POST /hooks once it is approved.
POST /revisions             { "batch", "ad" } → push the here.now notes on the latest cut to the AI
POST /frame                 { "batch", "ad" } → upload the finished files to Frame.io
                              (HealthyBlood → Needs Review → <editor> → <ad folder>)
POST /complete              { "batch", "ad" } → passed review: move that folder to Ready To Launch
POST /hooks                 { "batch", "ad" } → after approval: queue the remaining hook variations
POST /names                 { "script", "name", "editor" } → hooks / body / cta + file names
POST /styles                { "name", "file" | "url" }
POST /styles/delete         { "id" }
POST /run                   { "batch", "ad", "action": "generate" | "render" | "publish" }`;
}

/* ─── Workspace ──────────────────────────────────────────────────────────── */

export function FactoryPanel({
  factoryUrl,
  baseUrl,
  canApprove = false,
}: {
  /** the central VPS factory's https URL (media is served from it) */
  factoryUrl: string;
  baseUrl: string;
  /** admins + strategists: can mark an ad Completed (moves it to Ready To Launch) */
  canApprove?: boolean;
}) {
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("board");
  const [online, setOnline] = useState<boolean | null>(null);
  const [board, setBoard] = useState<Record<string, AdRow[]>>({});
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [styles, setStyles] = useState<StyleRow[]>([]);
  const [jobs, setJobs] = useState<JobRow[]>([]);
  const [jobsOpen, setJobsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [view, setView] = useState<"open" | "done" | "all">("open");

  const reload = useCallback(async () => {
    try {
      const [b, q] = await Promise.all([
        api.get<Record<string, AdRow[]>>("board"),
        api.get<QueueItem[]>("queue"),
      ]);
      setBoard(b);
      setQueue(q);
      setOnline(true);
    } catch {
      setOnline(false);
      return;
    }
    // Styles live on the computer's disk; an older server.py (no /api/styles) still shows online.
    try {
      setStyles(await api.get<StyleRow[]>("styles"));
    } catch {
      setStyles([]);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    const tick = () => {
      void api
        .get<JobRow[]>("jobs")
        .then(setJobs)
        .catch(() => {});
      // queue + board carry the worker states (queued → working → done / blocked)
      void reload();
    };
    tick();
    const t = setInterval(tick, 5000);
    return () => clearInterval(t);
  }, [reload]);

  const running = jobs.filter((j) => j.status === "running").length;
  // Submitted jobs that don't have a board card yet: shown on the Board as "In production".
  // cancelled jobs are finished-with — never shown as "in production"
  const activeQueue = queue.filter((q) => q.status !== "done" && q.status !== "cancelled");
  const [busyId, setBusyId] = useState<string | null>(null);
  const dismissJob = async (id: string) => {
    if (!window.confirm("Remove this stopped job from the board? The ad itself is not touched.")) return;
    setBusyId(id);
    try {
      await api.post("dismiss", { id });
      await reload();
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusyId(null);
    }
  };

  // Completed ads live in their own section; Open = everything still to review.
  const allAds = useMemo(() => Object.values(board).flat(), [board]);
  const openCount = allAds.filter((a) => a.status !== "ready").length;
  const doneCount = allAds.filter((a) => a.status === "ready").length;
  const shownBatches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return Object.entries(board)
      .map(([batch, ads]) => {
        const keep = ads.filter(
          (a) =>
            !needle ||
            a.title.toLowerCase().includes(needle) ||
            batch.toLowerCase().includes(needle) ||
            a.id.toLowerCase().includes(needle)
        );
        return {
          batch,
          open: keep.filter((a) => a.status !== "ready"),
          done: keep.filter((a) => a.status === "ready"),
        };
      })
      .filter((b) =>
        view === "open"
          ? b.open.length > 0
          : view === "done"
            ? b.done.length > 0
            : b.open.length + b.done.length > 0
      );
  }, [board, query, view]);

  const run = async (batch: string, ad: string, action: string) => {
    try {
      await api.post("run", { batch, ad, action });
      setJobsOpen(true);
      void reload();
    } catch (e) {
      toast.error(errText(e));
    }
  };

  const docs = apiDocs(baseUrl);

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="sticky top-0 z-20 -mx-1 flex flex-wrap items-center gap-2 bg-background/95 px-1 py-2 backdrop-blur sm:static sm:gap-3 sm:bg-transparent sm:p-0 sm:backdrop-blur-none">
        <div
          role="tablist"
          aria-label="Ad Factory view"
          className="grid w-full grid-cols-2 gap-1 rounded-lg bg-muted p-1 sm:inline-grid sm:w-auto"
        >
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={cn(
                "rounded-md px-3.5 py-2 text-sm font-medium transition-colors sm:py-1.5",
                tab === t.id
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-2">
          <Pill tone={online === true ? "live" : online === false ? "bad" : "ring"}>
            <span aria-hidden className="size-1.5 rounded-full bg-current" />
            {online === null ? "checking…" : online ? "online" : "offline"}
          </Pill>
          <Button size="sm" variant="outline" onClick={() => setJobsOpen(true)}>
            Jobs{running > 0 ? ` (${running})` : ""}
          </Button>
        </div>
      </div>

      {online === false && (
        <Card>
          <CardContent className="py-8 text-center text-sm text-muted-foreground">
            The Ad Factory on the VPS is not answering. It runs as the{" "}
            <code className="font-mono text-xs">adfactory</code> service at{" "}
            <code className="font-mono text-xs">{factoryUrl || baseUrl}</code>.
          </CardContent>
        </Card>
      )}

      {online !== false && tab === "board" && (
        <div className="space-y-8">
          {activeQueue.length > 0 && (
            <section className="space-y-3">
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="text-display text-lg">In production</h2>
                <span className="text-xs text-muted-foreground">
                  {activeQueue.length} submitted {activeQueue.length === 1 ? "job" : "jobs"}
                </span>
              </div>
              <div className="grid gap-4">
                {activeQueue.map((q) => {
                  const st = q.status ?? "queued";
                  const running = st === "queued" || st === "working";
                  const kind =
                    q.type === "revision"
                      ? "Revision"
                      : q.type === "hooks"
                        ? "Hook variations"
                        : "First video (1A)";
                  return (
                    <Card key={q.id} className="gap-0 overflow-hidden py-0">
                      <div className="flex">
                        <div className="grid w-24 shrink-0 place-items-center bg-muted/40 p-1 text-center sm:w-[132px] lg:w-[152px]">
                          {running ? (
                            <Loader2Icon className="size-6 animate-spin text-muted-foreground" />
                          ) : (
                            <p className="text-[11px] text-destructive">No video</p>
                          )}
                        </div>
                        <CardContent className="min-w-0 flex-1 space-y-2 py-3.5">
                        <p className="text-sm leading-snug font-medium">{q.name || q.id}</p>
                        <div className="flex flex-wrap gap-1.5">
                          <Pill
                            tone={
                              st === "working"
                                ? "live"
                                : st === "blocked" || st === "error"
                                  ? "bad"
                                  : "warn"
                            }
                          >
                            {st}
                          </Pill>
                          <Pill tone="ring">{kind}</Pill>
                          {q.editor && <Pill tone="ring">{q.editor}</Pill>}
                        </div>
                        {running && (
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                            <div className="h-full w-1/3 animate-pulse rounded-full bg-primary" />
                          </div>
                        )}
                        <p className="text-xs text-muted-foreground">
                          {st === "working"
                            ? "Job launched — the AI worker is on it."
                            : st === "queued"
                              ? "Job launched — queued for the AI worker."
                              : `Stopped: ${q.result || "see the worker log"}`}
                          {q.created ? ` · submitted ${q.created}` : ""}
                        </p>
                        {(q.files ?? []).map((f) => (
                          <p
                            key={f}
                            className="truncate font-mono text-[11px] text-muted-foreground"
                          >
                            ↳ {f}
                          </p>
                        ))}
                        {!running && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-8 justify-start gap-2 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
                            disabled={!!busyId}
                            onClick={() => void dismissJob(q.id)}
                          >
                            <XIcon />
                            Dismiss
                          </Button>
                        )}
                        </CardContent>
                      </div>
                    </Card>
                  );
                })}
              </div>
            </section>
          )}
          {allAds.length > 0 && (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div
                role="tablist"
                aria-label="Filter ads"
                className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1 text-sm"
              >
                {(
                  [
                    ["open", `Open (${openCount})`],
                    ["done", `Completed (${doneCount})`],
                    ["all", "All"],
                  ] as [typeof view, string][]
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={view === id}
                    onClick={() => setView(id)}
                    className={cn(
                      "rounded-md px-3 py-2 font-medium whitespace-nowrap transition-colors sm:py-1.5",
                      view === id
                        ? "bg-background text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search ads…"
                className="h-10 sm:ml-auto sm:h-9 sm:w-64"
              />
            </div>
          )}
          {Object.entries(board).length === 0 ? (
            <Card>
              <CardContent className="flex flex-col items-center gap-3 py-8 text-center">
                <p className="text-sm text-muted-foreground">
                  {online === null
                    ? "Connecting to the Ad Factory…"
                    : activeQueue.length > 0
                      ? "No rendered cuts yet — this appears on the board once the job publishes a review link."
                      : "No ad batches yet. Queue one and its rendered cuts show up here."}
                </p>
                {online !== null && activeQueue.length === 0 && (
                  <Button size="sm" onClick={() => setTab("new")}>
                    New ad
                  </Button>
                )}
              </CardContent>
            </Card>
          ) : shownBatches.length === 0 ? (
            <Card>
              <CardContent className="py-8 text-center text-sm text-muted-foreground">
                {view === "open"
                  ? "Nothing waiting for review."
                  : view === "done"
                    ? "No completed ads yet."
                    : "Nothing matches that search."}
              </CardContent>
            </Card>
          ) : (
            shownBatches.map(({ batch, open, done }) => (
              <section key={batch} id={`batch-${batch}`} className="scroll-mt-24 space-y-3">
                <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                  <h2 className="text-display text-lg">{batch}</h2>
                  <span className="text-xs text-muted-foreground">
                    {open.length} open · {done.length} completed
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    className="ml-auto"
                    onClick={() => void run(batch, "*", "generate")}
                  >
                    Generate missing
                  </Button>
                </div>
                {open.length > 0 && view !== "done" && (
                  <div className="grid gap-4">
                    {open.map((ad) => (
                      <AdCard
                        key={ad.id}
                        ad={ad}
                        batch={batch}
                        factoryUrl={factoryUrl}
                        canApprove={canApprove}
                        onRun={run}
                        onChanged={reload}
                      />
                    ))}
                  </div>
                )}
                {done.length > 0 && view !== "open" && (
                  <div className="rounded-xl border border-dashed bg-muted/20 p-2 sm:p-3">
                    <p className="mb-2 px-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                      Completed — ready to launch
                    </p>
                    <div className="grid gap-4">
                      {done.map((ad) => (
                        <AdCard
                          key={ad.id}
                          ad={ad}
                          batch={batch}
                          factoryUrl={factoryUrl}
                          canApprove={canApprove}
                          onRun={run}
                          onChanged={reload}
                        />
                      ))}
                    </div>
                  </div>
                )}
              </section>
            ))
          )}
        </div>
      )}

{online !== false && tab === "new" && (
        <NewAdTab factoryUrl={factoryUrl} api={api} queue={queue} styles={styles} reload={reload} />
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-display text-lg">API for your AI</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-muted-foreground">
            Paste this reference into Claude Code, Codex or any tool that can make HTTP calls.
            Create a personal token on the Account page and send it as{" "}
            <code className="font-mono text-xs">Authorization: Bearer pst_…</code>
          </p>
          <pre className="overflow-x-auto rounded-lg bg-muted p-3 font-mono text-[11px] leading-relaxed">
            {docs}
          </pre>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => copyText(docs, "API reference")}>
              Copy API reference
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => copyText(`${baseUrl}/api/factory`, "API base URL")}
            >
              Copy API base URL
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Tokens are managed on the{" "}
            <a className="underline" href="/account">
              Account
            </a>{" "}
            page.
          </p>
        </CardContent>
      </Card>

      <Dialog open={jobsOpen} onOpenChange={setJobsOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="text-display text-lg">Jobs</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            {jobs.length === 0 ? (
              <p className="text-sm text-muted-foreground">No jobs yet.</p>
            ) : (
              jobs.map((j) => (
                <div key={j.id}>
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-medium">
                      {j.batch} · {j.ad} · {j.action}
                    </span>
                    <Pill tone={jobTone(j.status)}>{j.status}</Pill>
                  </div>
                  <pre className="mt-1.5 max-h-[220px] overflow-auto rounded-lg border bg-muted/40 p-2 font-mono text-[11px] whitespace-pre-wrap text-muted-foreground">
                    {j.tail}
                  </pre>
                </div>
              ))
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
