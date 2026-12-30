import { z } from "zod";
import type { GenModel, JobType } from "@/generated/prisma/enums";

// ─── Shared field/form descriptors (drive the studio forms) ─────────────────

export type SelectField = {
  kind: "select";
  name: string;
  label: string;
  options: readonly string[];
  /** Friendlier display text per option value; the value sent to fal is unchanged. */
  optionLabels?: Record<string, string>;
  help?: string;
};

// Orientation hints for the common ad ratios — value stays the raw ratio.
export const ASPECT_RATIO_LABELS: Record<string, string> = {
  "16:9": "16:9 (Landscape)",
  "9:16": "9:16 (Portrait)",
};
export type NumberField = {
  kind: "number";
  name: string;
  label: string;
  min: number;
  max: number;
  help?: string;
};
export type SwitchField = { kind: "switch"; name: string; label: string; help?: string };
export type TextField = { kind: "text"; name: string; label: string; help?: string };
export type FormField = SelectField | NumberField | SwitchField | TextField;

export type UploaderDef = {
  /** Param name that receives the URL(s). Single uploaders get a string, multi get string[]. */
  name: string;
  label: string;
  accept: string;
  max: number;
  single?: boolean;
  required?: boolean;
  help?: string;
};

export type ModelParams = Record<string, unknown>;

export type ModelDef = {
  slug: ModelSlug;
  genModel: GenModel;
  label: string;
  tagline: string;
  type: JobType;
  /** True when the model accepts a prompt (Kling's is optional but present). */
  promptRequired: boolean;
  promptPlaceholder: string;
  schema: z.ZodType<ModelParams>;
  fields: FormField[];
  uploaders: UploaderDef[];
  defaults: ModelParams;
  resolveEndpoint: (params: ModelParams) => string;
  /** Params exactly as fal expects them (empty optional arrays stripped). */
  toFalInput: (params: ModelParams) => Record<string, unknown>;
  estimateCostCents: (params: ModelParams) => number;
  costNote: string;
  /** Submitted to omnirouter (Veo 3.1 / Omni Flash) or Revana (Server 3) instead of fal. */
  provider?: "omnirouter" | "revana";
};

export type ModelSlug =
  | "nano-banana-3"
  | "gpt-image-2"
  | "kling-o3"
  | "kling-4-5"
  | "seedance-2"
  | "wan-4"
  | "veo-3";

const url = z.url();
const urlArray = z.array(url);

function stripEmpty(params: ModelParams): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(params).filter(([, value]) => {
      if (value === undefined || value === null || value === "") return false;
      if (Array.isArray(value) && value.length === 0) return false;
      return true;
    })
  );
}

// ─── Nano Banana 3 (Google) — via Revana / Server 3 ──────────────────────────
// Revana's input schema (GET /v1/models): prompt, image_urls (≤14), resolution,
// aspect_ratio, num_images (≤4). Unknown fields are refused, so nothing else is sent.

const NB3_ASPECT_RATIOS = [
  "1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "5:4", "4:5", "21:9",
  "1:4", "4:1", "1:8", "8:1",
] as const;

const nanoBanana3Schema = z.object({
  prompt: z.string().trim().min(1, "Prompt is required").max(5000),
  image_urls: urlArray.max(14).default([]),
  num_images: z.coerce.number().int().min(1).max(4).default(1),
  aspect_ratio: z.enum(NB3_ASPECT_RATIOS).default("1:1"),
  resolution: z.enum(["1K", "2K", "4K"]).default("1K"),
});

// Revana's list price per image (charged only when the job succeeds).
const NB3_CENTS_PER_IMAGE: Record<string, number> = { "1K": 3, "2K": 3.5, "4K": 4.2 };

const nanoBanana3: ModelDef = {
  slug: "nano-banana-3",
  genModel: "NANO_BANANA_3",
  label: "Nano Banana 3",
  tagline: "Google's newest image model: generation + editing with up to 14 reference images, up to 4K",
  type: "IMAGE",
  promptRequired: true,
  promptPlaceholder:
    "Describe the image, or the edit to apply to the reference images (e.g. \"replace the background with a beach sunset\")…",
  schema: nanoBanana3Schema,
  fields: [
    { kind: "select", name: "aspect_ratio", label: "Aspect ratio", options: NB3_ASPECT_RATIOS, optionLabels: ASPECT_RATIO_LABELS },
    { kind: "select", name: "resolution", label: "Resolution", options: ["1K", "2K", "4K"] },
    { kind: "number", name: "num_images", label: "Images", min: 1, max: 4 },
  ],
  uploaders: [
    {
      name: "image_urls",
      label: "Reference images (optional — presence switches to edit mode)",
      accept: "image/*",
      max: 14,
    },
  ],
  defaults: { num_images: 1, aspect_ratio: "1:1", resolution: "1K" },
  resolveEndpoint: () => "revana/nano-banana-3",
  toFalInput: stripEmpty,
  estimateCostCents: (params) =>
    // Revana rounds each job up to a whole cent.
    Math.ceil((NB3_CENTS_PER_IMAGE[String(params.resolution ?? "1K")] ?? 3) * Number(params.num_images ?? 1)),
  costNote: "3¢ per image at 1K · 3.5¢ at\u00a02K · 4.2¢ at\u00a04K · via Revana",
  provider: "revana",
};

// ─── GPT Image 2 (OpenAI, fal-managed — no OpenAI key) ──────────────────────

const GPT_IMAGE_SIZES = [
  "auto", "square_hd", "square", "portrait_4_3", "portrait_16_9",
  "landscape_4_3", "landscape_16_9",
] as const;

const gptImage2Schema = z.object({
  prompt: z.string().trim().min(1, "Prompt is required").max(10000),
  image_urls: urlArray.max(10).default([]),
  image_size: z.enum(GPT_IMAGE_SIZES).default("auto"),
  quality: z.enum(["auto", "low", "medium", "high"]).default("high"),
  num_images: z.coerce.number().int().min(1).max(4).default(1),
  output_format: z.enum(["jpeg", "png", "webp"]).default("png"),
  mask_url: url.optional(),
});

// PRICING ESTIMATES — cents per image by quality (tune with real invoices).
const GPT2_CENTS_PER_IMAGE: Record<string, number> = { low: 2, medium: 7, high: 20, auto: 20 };

const gptImage2: ModelDef = {
  slug: "gpt-image-2",
  genModel: "GPT_IMAGE_2",
  label: "GPT Image 2",
  tagline: "OpenAI image generation + masked editing, strong text rendering",
  type: "IMAGE",
  promptRequired: true,
  promptPlaceholder:
    "Describe the image, or the edit to apply to the reference images. Add a mask to constrain the edited region…",
  schema: gptImage2Schema,
  fields: [
    { kind: "select", name: "image_size", label: "Size", options: GPT_IMAGE_SIZES },
    { kind: "select", name: "quality", label: "Quality", options: ["auto", "low", "medium", "high"] },
    { kind: "number", name: "num_images", label: "Images", min: 1, max: 4 },
    { kind: "select", name: "output_format", label: "Format", options: ["jpeg", "png", "webp"] },
  ],
  uploaders: [
    {
      name: "image_urls",
      label: "Reference images (optional — presence switches to edit mode)",
      accept: "image/*",
      max: 10,
    },
    {
      name: "mask_url",
      label: "Mask (optional — white areas get edited)",
      accept: "image/*",
      max: 1,
      single: true,
    },
  ],
  defaults: { image_size: "auto", quality: "high", num_images: 1, output_format: "png" },
  resolveEndpoint: (params) =>
    Array.isArray(params.image_urls) && params.image_urls.length > 0
      ? "openai/gpt-image-2/edit"
      : "openai/gpt-image-2",
  toFalInput: stripEmpty,
  estimateCostCents: (params) => {
    const perImage = GPT2_CENTS_PER_IMAGE[String(params.quality ?? "high")] ?? 20;
    return perImage * Number(params.num_images ?? 1);
  },
  costNote: "≈20¢ per high-quality image",
};

// ─── Kling O3 [Pro] — image-to-video ─────────────────────────────────────────
// fal titles the o3/standard page "[Pro]"; /standard/ is the correct path.
// Do NOT change to /o3/pro/ — that is a separate, slower, pricier tier.

const KLING_DURATIONS = ["3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15"] as const;

const klingO3Schema = z.object({
  image_url: url,
  end_image_url: url.optional(),
  prompt: z.string().trim().max(2500).optional(),
  duration: z.enum(KLING_DURATIONS).default("5"),
  generate_audio: z.boolean().default(false),
});

const KLING_CENTS_PER_SECOND = { audioOff: 8.4, audioOn: 11.2 };

const klingO3: ModelDef = {
  slug: "kling-o3",
  genModel: "KLING_O3",
  label: "Kling O3 [Pro]",
  tagline: "Animate a start frame (optionally toward an end frame) with text-driven motion",
  type: "VIDEO",
  promptRequired: false,
  promptPlaceholder: "Describe the motion, camera movement and mood (optional)…",
  schema: klingO3Schema,
  fields: [
    { kind: "select", name: "duration", label: "Duration (s)", options: KLING_DURATIONS },
    // No generate_audio switch here — the studio form's Audio dropdown drives
    // it (Default = Kling audio / Silent / a library voice).
  ],
  uploaders: [
    { name: "image_url", label: "Start frame", accept: "image/*", max: 1, single: true, required: true },
    { name: "end_image_url", label: "End frame (optional)", accept: "image/*", max: 1, single: true },
  ],
  defaults: { duration: "5", generate_audio: true },
  resolveEndpoint: () => "fal-ai/kling-video/o3/standard/image-to-video",
  toFalInput: stripEmpty,
  estimateCostCents: (params) => {
    const seconds = Number(params.duration ?? 5);
    const rate = params.generate_audio
      ? KLING_CENTS_PER_SECOND.audioOn
      : KLING_CENTS_PER_SECOND.audioOff;
    return Math.round(seconds * rate);
  },
  costNote: "$0.084/s (audio off) · $0.112/s (audio on)",
};

// ─── Kling 4.5 (Kuaishou) — via omnirouter (api.webinhour.com) ───────────────
// Kling 4.5 preview: 480p or 1080p, 4–45 s, text-to-video or a first (and last)
// frame. $0.0725/s at 480p, $0.1952/s at 1080p. Replaces Kling O3 (fal) — keep
// the key in Admin → API keys (KLING_API_KEY).

const KLING45_RESOLUTIONS = ["480p", "1080p"] as const;

const kling45Schema = z.object({
  prompt: z.string().trim().min(1, "Prompt is required").max(2500),
  image_url: url.optional(),
  end_image_url: url.optional(),
  duration: z.coerce.number().int().min(4).max(45).default(5),
  resolution: z.enum(KLING45_RESOLUTIONS).default("1080p"),
});

const KLING45_CENTS_PER_SECOND: Record<string, number> = { "480p": 7.25, "1080p": 19.52 };

const kling45: ModelDef = {
  slug: "kling-4-5",
  genModel: "KLING_4_5",
  label: "Kling 4.5",
  tagline: "Kuaishou's Kling 4.5 — 4–45 s clips at 480p / 1080p, text or first frame",
  type: "VIDEO",
  promptRequired: true,
  promptPlaceholder: "Describe the shot, motion and camera…",
  schema: kling45Schema as z.ZodType<ModelParams>,
  fields: [
    { kind: "select", name: "resolution", label: "Resolution", options: [...KLING45_RESOLUTIONS] },
    { kind: "number", name: "duration", label: "Duration (s)", min: 4, max: 45, help: "4–45 seconds" },
  ],
  uploaders: [
    { name: "image_url", label: "Start frame (optional)", accept: "image/*", max: 1, single: true },
    { name: "end_image_url", label: "End frame (optional — needs a start frame)", accept: "image/*", max: 1, single: true },
  ],
  defaults: { resolution: "1080p", duration: 5 },
  resolveEndpoint: () => "omnirouter/kling-4-5-ph",
  toFalInput: stripEmpty,
  estimateCostCents: (params) =>
    Math.round(Number(params.duration ?? 5) * (KLING45_CENTS_PER_SECOND[String(params.resolution)] ?? 19.52)),
  costNote: "$0.073/s at 480p · $0.195/s at 1080p",
  provider: "omnirouter",
};

// ─── Seedance 2.0 (ByteDance) — reference-to-video ──────────────────────────

const SEEDANCE_DURATIONS = ["auto", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15"] as const;
const SEEDANCE_ASPECT_RATIOS = ["auto", "21:9", "16:9", "4:3", "1:1", "3:4", "9:16"] as const;

const seedance2Schema = z
  .object({
    prompt: z.string().trim().min(1, "Prompt is required").max(5000),
    image_urls: urlArray.max(9).default([]),
    video_urls: urlArray.max(3).default([]),
    audio_urls: urlArray.max(3).default([]),
    resolution: z.enum(["480p", "720p"]).default("720p"),
    duration: z.enum(SEEDANCE_DURATIONS).default("auto"),
    aspect_ratio: z.enum(SEEDANCE_ASPECT_RATIOS).default("auto"),
    generate_audio: z.boolean().default(true),
    seed: z.coerce.number().int().optional(),
  })
  .superRefine((params, ctx) => {
    const total = params.image_urls.length + params.video_urls.length + params.audio_urls.length;
    if (total > 12) {
      ctx.addIssue({ code: "custom", message: "At most 12 reference files in total" });
    }
    if (
      params.audio_urls.length > 0 &&
      params.image_urls.length === 0 &&
      params.video_urls.length === 0
    ) {
      ctx.addIssue({
        code: "custom",
        message: "Audio references require at least one image or video reference",
      });
    }
  });

// $0.3034/s at 720p (token-based, so an estimate); ×0.6 with video inputs;
// 480p scaled by pixel ratio (~0.44).
const SEEDANCE_CENTS_PER_SECOND_720P = 30.34;

const seedance2: ModelDef = {
  slug: "seedance-2",
  genModel: "SEEDANCE_2",
  label: "Seedance 2.0",
  tagline: "Cinematic video from up to 9 images + 3 videos + 3 audio clips, native audio",
  type: "VIDEO",
  promptRequired: true,
  promptPlaceholder:
    "Describe the video. Cite references as @Image1, @Video1, @Audio1 (e.g. \"@Image1 walks through @Image2's set while @Audio1 plays\")…",
  schema: seedance2Schema as z.ZodType<ModelParams>,
  fields: [
    { kind: "select", name: "resolution", label: "Resolution", options: ["480p", "720p"] },
    { kind: "select", name: "duration", label: "Duration (s)", options: SEEDANCE_DURATIONS },
    { kind: "select", name: "aspect_ratio", label: "Aspect ratio", options: SEEDANCE_ASPECT_RATIOS, optionLabels: ASPECT_RATIO_LABELS },
    { kind: "switch", name: "generate_audio", label: "Generate audio" },
    { kind: "number", name: "seed", label: "Seed", min: 0, max: 2147483647, help: "Optional — for reproducibility" },
  ],
  uploaders: [
    { name: "image_urls", label: "Image references (@Image1…)", accept: "image/*", max: 9 },
    { name: "video_urls", label: "Video references (@Video1…, 2–15s combined)", accept: "video/*", max: 3 },
    { name: "audio_urls", label: "Audio references (@Audio1…, ≤15s combined)", accept: "audio/*", max: 3 },
  ],
  defaults: { resolution: "720p", duration: "auto", aspect_ratio: "auto", generate_audio: true },
  resolveEndpoint: () => "bytedance/seedance-2.0/reference-to-video",
  toFalInput: stripEmpty,
  estimateCostCents: (params) => {
    const duration = params.duration === "auto" ? 5 : Number(params.duration ?? 5);
    const resolutionFactor = params.resolution === "480p" ? 0.44 : 1;
    const videoDiscount = Array.isArray(params.video_urls) && params.video_urls.length > 0 ? 0.6 : 1;
    return Math.round(duration * SEEDANCE_CENTS_PER_SECOND_720P * resolutionFactor * videoDiscount);
  },
  costNote: "≈$0.30/s at 720p · ×0.6 with video refs (token-based; estimate)",
};

// ─── Wan 4.0 (Alibaba HappyWan, fal) — reference-to-video, 480p only ─────────
// fal endpoint alibaba/happy-wan/reference-to-video: prompt + up to 50 image,
// 10 video and 10 audio references, 2–45 s clips, native audio. Studio offers
// only the 480p tier ($0.05/s) — 720p/1080p are deliberately not exposed.

const WAN_ASPECT_RATIOS = ["adaptive", "9:16", "16:9", "4:3", "3:4", "1:1", "21:9"] as const;

const wan4Schema = z.object({
  prompt: z.string().trim().min(1, "Prompt is required").max(5000),
  image_urls: urlArray.max(50).default([]),
  video_urls: urlArray.max(10).default([]),
  audio_urls: urlArray.max(10).default([]),
  resolution: z.literal("480p").default("480p"),
  duration: z.coerce.number().int().min(2).max(45).default(5),
  aspect_ratio: z.enum(WAN_ASPECT_RATIOS).default("adaptive"),
  audio: z.boolean().default(true),
});

const WAN_CENTS_PER_SECOND_480P = 5;

const wan4: ModelDef = {
  slug: "wan-4",
  genModel: "WAN_4",
  label: "Wan 4.0",
  tagline: "Alibaba's HappyWan — up to 45s clips with native audio, up to 70 references, 480p",
  type: "VIDEO",
  promptRequired: true,
  promptPlaceholder:
    "Describe the shot. Cite references as @Image1, @Video1, @Audio1 (e.g. \"@Image1 walks through @Video2's set while @Audio1 plays\")…",
  schema: wan4Schema as z.ZodType<ModelParams>,
  fields: [
    { kind: "select", name: "resolution", label: "Resolution", options: ["480p"] },
    { kind: "number", name: "duration", label: "Duration (s)", min: 2, max: 45, help: "2–45 seconds" },
    {
      kind: "select",
      name: "aspect_ratio",
      label: "Aspect ratio",
      options: WAN_ASPECT_RATIOS,
      optionLabels: { adaptive: "adaptive (follows the references)", "16:9": "16:9 (Landscape)", "9:16": "9:16 (Portrait)" },
    },
    { kind: "switch", name: "audio", label: "Generate audio" },
  ],
  uploaders: [
    { name: "image_urls", label: "Image references (@Image1…)", accept: "image/*", max: 50 },
    { name: "video_urls", label: "Video references (@Video1…)", accept: "video/*", max: 10 },
    { name: "audio_urls", label: "Audio references (@Audio1…)", accept: "audio/*", max: 10 },
  ],
  defaults: { resolution: "480p", duration: 5, aspect_ratio: "adaptive", audio: true },
  resolveEndpoint: () => "alibaba/happy-wan/reference-to-video",
  // fal's HappyWan input names its references reference_*_urls (Image 1 = first URL).
  toFalInput: (params) =>
    stripEmpty({
      ...params,
      reference_image_urls: params.image_urls,
      reference_video_urls: params.video_urls,
      reference_audio_urls: params.audio_urls,
      image_urls: undefined,
      video_urls: undefined,
      audio_urls: undefined,
    }),
  estimateCostCents: (params) => Math.round(Number(params.duration ?? 5) * WAN_CENTS_PER_SECOND_480P),
  costNote: "$0.05/s at 480p · reference-video seconds are billed at the same rate",
};

// ─── Veo 3.1 Lite (Google, via omnirouter) — text/image-to-video, 720p ─────
// Not on fal: submitted to omnirouter (lib/omnirouter.ts) with its own key.
// Per the provider docs: always 8s, start/end frame supported, 720p fixed by
// the purchased plan, native audio always on.

const VEO_DURATIONS = ["8"] as const;

const veo3Schema = z
  .object({
    prompt: z.string().trim().min(1, "Prompt is required").max(5000),
    image_url: url.optional(),
    end_image_url: url.optional(),
    aspect_ratio: z.enum(["16:9", "9:16"]).default("9:16"),
    duration: z.enum(VEO_DURATIONS).default("8"),
    /** Server 1 = omnirouter, 2 = the same model on fal (lib/server2.ts), 3 = Revana (lib/server3.ts). */
    server: z.enum(["1", "2", "3"]).default("1"),
  })
  .refine((p) => !p.end_image_url || p.image_url, {
    message: "Add a start frame to use an end frame",
  });

const veo3: ModelDef = {
  slug: "veo-3",
  genModel: "VEO_3",
  label: "Veo 3.1 Lite",
  tagline: "Google video with native audio — dialogue, sound effects and music in one pass (720p)",
  type: "VIDEO",
  promptRequired: true,
  promptPlaceholder:
    "Describe the shot: subject, action, setting, camera, lighting and sound (put dialogue in quotes)…",
  schema: veo3Schema as z.ZodType<ModelParams>,
  fields: [
    { kind: "select", name: "aspect_ratio", label: "Aspect ratio", options: ["9:16", "16:9"], optionLabels: ASPECT_RATIO_LABELS },
    { kind: "select", name: "duration", label: "Duration (s)", options: VEO_DURATIONS, help: "Veo 3.1 clips are always 8s" },
    {
      kind: "select",
      name: "server",
      label: "Server",
      options: ["1", "2", "3"],
      optionLabels: { "1": "Server 1", "2": "Server 2", "3": "Server 3" },
      help: "Getting errors? Switch server. Server 2 = fal ($0.40 per clip), Server 3 = Revana ($0.40 per clip)",
    },
  ],
  uploaders: [
    { name: "image_url", label: "Start frame (optional — animates this image)", accept: "image/*", max: 1, single: true },
    { name: "end_image_url", label: "End frame (optional — needs a start frame)", accept: "image/*", max: 1, single: true },
  ],
  defaults: { aspect_ratio: "9:16", duration: "8", server: "1" },
  resolveEndpoint: () => "omnirouter/veo-3-1",
  toFalInput: stripEmpty,
  // Measured: an 8s 720p job billed $0.03. The provider's actual per-job cost
  // replaces this estimate when the job settles.
  estimateCostCents: (p) => (p.server === "2" || p.server === "3" ? 40 : 3),
  costNote: "Server 1 ≈$0.03 · Server 2 (fal) / Server 3 (Revana) $0.40 per 8s clip · 720p",
  provider: "omnirouter",
};

// ─── Registry ────────────────────────────────────────────────────────────────

export const MODELS: Record<ModelSlug, ModelDef> = {
  "nano-banana-3": nanoBanana3,
  "gpt-image-2": gptImage2,
  "kling-o3": klingO3,
  "kling-4-5": kling45,
  "seedance-2": seedance2,
  "wan-4": wan4,
  "veo-3": veo3,
};

export const MODEL_SLUGS = Object.keys(MODELS) as ModelSlug[];

export function isModelSlug(value: string): value is ModelSlug {
  return value in MODELS;
}

export function formatCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

// ─── Kling lip-sync (change-voice) — not a studio model ──────────────────────
// Created from an existing generation via "Change voice", so it has no studio
// page and lives outside MODELS. Labels/costs still need to render everywhere.

export const KLING_LIPSYNC_LABEL = "Voice change (lip-sync)";
export const VOICE_SWAP_LABEL = "Voice swap";
/** Omni Zone generations — made inside an Omni project, not a studio page. */
export const OMNI_FLASH_LABEL = "Omni Flash 1.1";
/** Muse Zone generations (Meta Muse Video 2 on fal). */
export const MUSE_VIDEO_2_LABEL = "Muse Video 2";
/** Retired studio model (replaced by Nano Banana 3); past jobs keep their name. */
export const NANO_BANANA_2_LABEL = "Nano Banana 2";



/** Display label for any GenModel, including non-studio ones. */
/** 1234.5 → "1,235s" — seconds of generated video. */
export function formatSeconds(seconds: number): string {
  return `${Math.round(seconds).toLocaleString("en-US")}s`;
}

export function labelForGenModel(genModel: string): string {
  if (genModel === "KLING_LIPSYNC") return KLING_LIPSYNC_LABEL;
  if (genModel === "VOICE_SWAP") return VOICE_SWAP_LABEL;
  if (genModel === "OMNI_FLASH") return OMNI_FLASH_LABEL;
  if (genModel === "NANO_BANANA_2") return NANO_BANANA_2_LABEL;
  if (genModel === "MUSE_VIDEO_2") return MUSE_VIDEO_2_LABEL;
  const def = MODEL_SLUGS.map((s) => MODELS[s]).find((m) => m.genModel === genModel);
  return def?.label ?? genModel;
}

/** $0.014 per input-second, billed in 5s increments (fal Kling lipsync). */
export function lipsyncCostCents(videoSeconds: number): number {
  const billedSeconds = Math.max(5, Math.ceil(videoSeconds / 5) * 5);
  return Math.round(billedSeconds * 1.4);
}
