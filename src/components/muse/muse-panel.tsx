"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useAvatars } from "@/components/omni/avatar-library";
import { ReferenceUploader } from "@/components/studio/reference-uploader";
import { fetchJson } from "@/lib/http";
import {
  MUSE_CENTS_PER_SECOND,
  MUSE_DURATIONS,
  MUSE_MAX_AUDIO,
  MUSE_MAX_REFERENCE_IMAGES,
  MUSE_MODE_INFO,
  museCostCents,
} from "@/lib/muse";
import { MAX_AVATARS } from "@/lib/omni";
import { cn } from "@/lib/utils";

type Mode = keyof typeof MUSE_MODE_INFO;
const MODES = Object.keys(MUSE_MODE_INFO) as Mode[];

/**
 * Muse Zone's generator panel (the Omni panel's counterpart). Everything goes to
 * Muse Video 2 on fal at 720p; the project's format sets the aspect ratio.
 */
export function MusePanel({
  project,
  clips,
  onGenerated,
}: {
  project: { id: string; aspectRatio: string; avatarIds: string[] };
  clips: Array<{ id: string; label: string }>;
  onGenerated: () => Promise<unknown>;
}) {
  const { avatars } = useAvatars();
  const [mode, setMode] = useState<Mode>("create");
  const [prompt, setPrompt] = useState("");
  const [duration, setDuration] = useState("8");
  const [avatarIds, setAvatarIds] = useState<string[]>(project.avatarIds);
  const [pickerOpen, setPickerOpen] = useState(project.avatarIds.length === 0);
  const [images, setImages] = useState<string[]>([]);
  const [audio, setAudio] = useState<string[]>([]);
  const [photo, setPhoto] = useState<string[]>([]);
  const [video, setVideo] = useState<string[]>([]);
  const [extendClipId, setExtendClipId] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const saved = localStorage.getItem("muse-duration");
    if (saved && (MUSE_DURATIONS as readonly string[]).includes(saved)) setDuration(saved);
  }, []);

  const maxImages = MUSE_MAX_REFERENCE_IMAGES - avatarIds.length;
  const usesRefs = mode === "create" || mode === "edit" || mode === "extend";
  const missing = !prompt.trim()
    ? "Write a prompt"
    : mode === "animate" && !photo[0]
      ? "Add the photo to animate"
      : mode === "edit" && !video[0]
        ? "Add the video to edit"
        : mode === "extend" && !extendClipId
          ? "Pick a timeline clip to continue"
          : null;
  const seconds = Number(duration);
  const price = (museCostCents(seconds) / 100).toFixed(2);

  // Changing the selection also updates the project's default avatars (same as Omni).
  const chooseAvatars = (ids: string[]) => {
    setAvatarIds(ids);
    void fetchJson(`/api/omni/projects/${project.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ avatarIds: ids }),
    }).catch((e: Error) => toast.error(e.message));
  };

  const generate = async () => {
    setSubmitting(true);
    try {
      await fetchJson(`/api/muse/projects/${project.id}/generate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          mode,
          prompt,
          duration: seconds,
          avatar_ids: usesRefs ? avatarIds : [],
          image_urls: usesRefs ? images.slice(0, maxImages) : [],
          audio_urls: mode === "animate" ? [] : audio,
          ...(mode === "animate" ? { image_url: photo[0] } : {}),
          ...(mode === "edit" ? { video_url: video[0] } : {}),
          ...(mode === "extend" ? { source_clip_id: extendClipId } : {}),
        }),
      });
      toast.success("Generating on Muse Video 2 — the clip appears in the list when it's ready.");
      setPrompt("");
      await onGenerated();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not start the generation");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Card
      className="h-fit lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6rem)]"
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !submitting && !missing) {
          e.preventDefault();
          void generate();
        }
      }}
    >
      <CardContent className="space-y-4 overflow-y-auto pt-4">
        <div
          role="tablist"
          aria-label="Generation mode"
          className="grid grid-cols-4 gap-1 rounded-lg bg-muted p-1"
        >
          {MODES.map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={mode === m}
              onClick={() => setMode(m)}
              className={cn(
                "rounded-md py-1.5 text-sm font-medium transition-colors",
                mode === m
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              {MUSE_MODE_INFO[m].label}
            </button>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">{MUSE_MODE_INFO[mode].help}</p>

        {usesRefs && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label>Avatars</Label>
              <button
                type="button"
                aria-expanded={pickerOpen}
                onClick={() => setPickerOpen((v) => !v)}
                className="rounded px-2 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                {pickerOpen
                  ? "Done"
                  : avatarIds.length
                    ? `Change (${avatarIds.length}/${MAX_AVATARS})`
                    : "Choose"}
              </button>
            </div>
            {avatars === null ? (
              <Skeleton className="h-8 w-full" />
            ) : pickerOpen ? (
              <div className="max-h-52 overflow-y-auto rounded-lg border bg-muted/30 p-2">
                <div className="flex flex-wrap gap-2">
                  {avatars.map((a) => {
                    const on = avatarIds.includes(a.id);
                    return (
                      <button
                        key={a.id}
                        type="button"
                        aria-pressed={on}
                        title={a.description ? `${a.name} — ${a.description}` : a.name}
                        disabled={!on && avatarIds.length >= MAX_AVATARS}
                        onClick={() =>
                          chooseAvatars(
                            on ? avatarIds.filter((x) => x !== a.id) : [...avatarIds, a.id]
                          )
                        }
                        className={cn(
                          "relative block w-16 overflow-hidden rounded-lg border transition-colors disabled:opacity-40",
                          on ? "border-foreground ring-2 ring-foreground/30" : "hover:opacity-90"
                        )}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={a.imageUrl}
                          alt=""
                          className="aspect-square w-full rounded object-cover"
                        />
                        <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/80 to-transparent px-1 pt-3 pb-0.5 text-left text-[10px] text-white">
                          {a.name}
                        </span>
                      </button>
                    );
                  })}
                  {avatars.length === 0 && (
                    <p className="text-xs text-muted-foreground">
                      No avatars yet — add one on the Muse Zone home page.
                    </p>
                  )}
                </div>
              </div>
            ) : avatarIds.length === 0 ? (
              <p className="text-xs text-muted-foreground">No avatars selected — optional.</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {avatarIds.map((id) => {
                  const a = avatars.find((x) => x.id === id);
                  if (!a) return null;
                  return (
                    <span
                      key={id}
                      className="flex items-center gap-1.5 rounded-full border bg-card/70 py-0.5 pr-1.5 pl-0.5"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={a.imageUrl} alt="" className="size-6 rounded-full object-cover" />
                      <span className="max-w-24 truncate text-xs">{a.name}</span>
                      <button
                        type="button"
                        aria-label={`Remove ${a.name}`}
                        onClick={() => chooseAvatars(avatarIds.filter((x) => x !== id))}
                        className="grid size-4 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
                      >
                        ×
                      </button>
                    </span>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {mode === "animate" && (
          <ReferenceUploader
            def={{
              name: "image_url",
              label: "Photo (first frame)",
              accept: "image/*",
              max: 1,
              single: true,
              required: true,
            }}
            urls={photo}
            onChange={setPhoto}
          />
        )}
        {mode === "edit" && (
          <ReferenceUploader
            def={{
              name: "video_url",
              label: "Video to edit (MP4, 4–30s)",
              accept: "video/mp4",
              max: 1,
              single: true,
              required: true,
            }}
            urls={video}
            onChange={setVideo}
          />
        )}
        {mode === "extend" && (
          <div className="space-y-1.5">
            <Label>Clip to continue</Label>
            <Select value={extendClipId} onValueChange={(v) => setExtendClipId(v ?? "")}>
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Pick a timeline clip">
                  {(() => {
                    const i = clips.findIndex((c) => c.id === extendClipId);
                    return i === -1 ? "Pick a timeline clip" : `${i + 1}. ${clips[i].label}`;
                  })()}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {clips.map((c, i) => (
                  <SelectItem key={c.id} value={c.id}>
                    {i + 1}. {c.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {clips.length === 0 && (
              <p className="text-xs text-muted-foreground">
                Insert a clip into the timeline first.
              </p>
            )}
          </div>
        )}

        <div className="space-y-1.5">
          <Label htmlFor="musePrompt">Prompt</Label>
          <Textarea
            id="musePrompt"
            rows={6}
            maxLength={5000}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={
              mode === "extend"
                ? "Only what happens next — dialogue in quotes with the speaker…"
                : mode === "edit"
                  ? "What to change: restyle, swap the background, add or remove something…"
                  : 'Who, where, what happens, the camera. Dialogue word for word in quotes: Linda says, "…"'
            }
          />
        </div>

        {usesRefs && (
          <>
            <ReferenceUploader
              def={{
                name: "image_urls",
                label: "Images (optional)",
                accept: "image/*",
                max: maxImages,
                help: "Products, logos, locations — say in the prompt where each appears.",
              }}
              urls={images}
              onChange={setImages}
            />
            <ReferenceUploader
              def={{
                name: "audio_urls",
                label: "Voice or music (optional)",
                accept: "audio/*",
                max: MUSE_MAX_AUDIO,
                help: "A voice sample keeps the speaker consistent across clips (first 30s used).",
              }}
              urls={audio}
              onChange={setAudio}
            />
          </>
        )}

        <div className={cn("space-y-1.5", mode === "edit" && "hidden")}>
          <div className="omni-settings">
            <div className="omni-setting">
              <span id="museDurationLabel" className="omni-setting-label">
                Duration
              </span>
              <div
                role="radiogroup"
                aria-labelledby="museDurationLabel"
                className="omni-seg grid"
                style={{ gridTemplateColumns: `repeat(${MUSE_DURATIONS.length}, minmax(0, 1fr))` }}
              >
                {MUSE_DURATIONS.map((d) => (
                  <button
                    key={d}
                    type="button"
                    role="radio"
                    aria-checked={duration === d}
                    onClick={() => {
                      setDuration(d);
                      try {
                        localStorage.setItem("muse-duration", d);
                      } catch {
                        // private mode — still applies for this session
                      }
                    }}
                    className="omni-seg-btn"
                  >
                    {d}s
                  </button>
                ))}
              </div>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            {project.aspectRatio} · 720p with sound (set by the project) · Muse Video 2 on fal
          </p>
        </div>

        <div className="sticky bottom-0 -mx-4 space-y-2 border-t bg-card px-4 py-3">
          <Button
            size="lg"
            className="w-full"
            disabled={submitting || Boolean(missing)}
            onClick={() => void generate()}
          >
            {submitting ? "Submitting…" : "Generate"}
            {!submitting && (
              <kbd className="ml-1.5 rounded border border-current/25 px-1 font-sans text-[10px] leading-4 opacity-55">
                ⌘↵
              </kbd>
            )}
          </Button>
          <p className="text-center text-xs text-muted-foreground">
            {missing ??
              (mode === "edit"
                ? `Same length as the clip · $${((MUSE_CENTS_PER_SECOND * 2) / 100).toFixed(2)} per second of it`
                : mode === "extend"
                  ? `$${price} for ${duration}s + $${(MUSE_CENTS_PER_SECOND / 100).toFixed(2)}/s of the source clip`
                  : `Muse Video 2 · $${price} for ${duration}s`)}
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
