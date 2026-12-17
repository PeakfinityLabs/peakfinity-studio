import { z } from "zod";

// Muse Zone — Omni Zone's workspace (projects, timeline, trim/cut, stitch) with
// Meta's Muse Video 2 on fal as the generator. Client-safe: shared by the
// workspace UI and the API routes. 720p only (Muse Video 2's single tier).

export const MUSE_FAL = "meta/muse-video-2";

/** fal: $0.08 per second generated; edit and continue also bill each input second at $0.08. */
export const MUSE_CENTS_PER_SECOND = 8;

/** Muse takes any whole second from 4 to 30; these are the steps offered. */
export const MUSE_DURATIONS = ["4", "6", "8", "10", "15", "20", "30"] as const;
export const MUSE_MIN_SECONDS = 4;
export const MUSE_MAX_SECONDS = 30;
/** Avatars + ingredient images together (fal: reference_image_urls ≤ 20). */
export const MUSE_MAX_REFERENCE_IMAGES = 20;
/** Voice or music clips named @Audio1… (fal: reference_audio_urls ≤ 5). */
export const MUSE_MAX_AUDIO = 5;

export const MUSE_MODE_INFO = {
  create: {
    label: "Create",
    help: "Generate a clip from a prompt. Add avatars, up to 20 images and a voice to keep consistent.",
  },
  animate: {
    label: "Animate",
    help: "Bring a photo to life — it becomes the first frame. Describe the motion and what's said.",
  },
  edit: {
    label: "Edit",
    help: "Change an uploaded MP4 in plain language (4–30s). Whole-clip changes work best.",
  },
  extend: {
    label: "Extend",
    help: "Continue a timeline clip — the new clip picks up from its last frame.",
  },
} as const;

/** Pre-submit estimate; edit/extend add the source clip's seconds (unknown in the browser). */
export function museCostCents(outputSeconds: number, inputSeconds = 0): number {
  return (outputSeconds + inputSeconds) * MUSE_CENTS_PER_SECOND;
}

const url = z.url();

export const museGenerateSchema = z
  .object({
    mode: z.enum(["create", "animate", "edit", "extend"]).default("create"),
    prompt: z.string().trim().min(1, "Prompt is required").max(5000),
    duration: z.coerce.number().int().min(MUSE_MIN_SECONDS).max(MUSE_MAX_SECONDS).default(8),
    avatar_ids: z.array(z.string().min(1)).max(3).default([]),
    image_urls: z.array(url).max(MUSE_MAX_REFERENCE_IMAGES).default([]),
    audio_urls: z.array(url).max(MUSE_MAX_AUDIO).default([]),
    /** Animate: the photo used as the first frame. */
    image_url: url.optional(),
    /** Edit: the uploaded video to change. */
    video_url: url.optional(),
    /** Extend: the timeline clip to continue. */
    source_clip_id: z.string().min(1).optional(),
  })
  .superRefine((p, ctx) => {
    const issue = (message: string) => ctx.addIssue({ code: "custom", message });
    if (p.mode === "animate" && !p.image_url) issue("Animate needs a photo");
    if (p.mode === "edit" && !p.video_url) issue("Edit needs a video");
    if (p.mode === "extend" && !p.source_clip_id) issue("Pick the clip to extend");
    if (p.image_urls.length + p.avatar_ids.length > MUSE_MAX_REFERENCE_IMAGES) {
      issue(`Avatars + images can total at most ${MUSE_MAX_REFERENCE_IMAGES}`);
    }
  });

export type MuseGenerateInput = z.infer<typeof museGenerateSchema>;

/**
 * Muse names its inputs @Image1, @Audio1, @Video1 in send order. Editors write
 * names ("Linda walks in"), so a short legend tying each name to its tag is
 * appended to the prompt sent to fal. The editor's own prompt is stored as-is.
 */
export function museReferenceLegend(r: {
  avatarNames: string[];
  imageCount: number;
  audioCount: number;
  video?: "edit" | "extend";
}): string {
  const lines: string[] = [];
  r.avatarNames.forEach((name, i) =>
    lines.push(`@Image${i + 1} is ${name}; keep this person's face and look.`)
  );
  for (let i = 0; i < r.imageCount; i++) {
    lines.push(
      `@Image${r.avatarNames.length + i + 1} is a reference image (product, logo or location).`
    );
  }
  if (r.audioCount === 1) lines.push("Speak in the voice from @Audio1.");
  else if (r.audioCount > 1)
    lines.push(`@Audio1–@Audio${r.audioCount} are voice or music references.`);
  if (r.video === "edit") lines.push("@Video1 is the clip to edit; keep everything not mentioned.");
  return lines.length ? `\n\nReferences:\n${lines.join("\n")}` : "";
}
