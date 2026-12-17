import { NextResponse } from "next/server";
import { apiGuard } from "@/lib/authz";
import { prisma } from "@/lib/db";
import { fal, falWebhookUrl } from "@/lib/fal/client";
import { falErrorMessage } from "@/lib/fal/errors";
import {
  MUSE_FAL,
  MUSE_MAX_SECONDS,
  museCostCents,
  museGenerateSchema,
  museReferenceLegend,
} from "@/lib/muse";
import { findOwnProject, visibleAvatarsWhere } from "@/lib/omni-server";
import { publicVideoWindow } from "@/lib/omni-video";
import { checkRateLimit, GENERATE_LIMIT } from "@/lib/rate-limit";
import { hostDataUri } from "@/lib/server3";
import type { Prisma } from "@/generated/prisma/client";

export const runtime = "nodejs";

/**
 * Muse Video 2 generation on fal (720p). Mode → fal endpoint:
 *   create  → text-to-video, or reference-to-video when there are avatars / images / voices
 *   animate → image-to-video (the photo is the first frame)
 *   edit    → video-to-video (the uploaded clip, ≤30s)
 *   extend  → continue-video (the timeline clip's kept range, last ≤30s)
 * Saved as a MUSE_VIDEO_2 job with the fal endpoint, so fal's webhook, the
 * polling fallback and cancel settle it like any other fal job.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await apiGuard();
  if (me instanceof NextResponse) return me;

  // Same per-user budget as every other generate route.
  const limit = checkRateLimit(`generate:${me.id}`, GENERATE_LIMIT, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: `Rate limit reached — try again in ${limit.retryAfterSeconds}s` },
      { status: 429, headers: { "retry-after": String(limit.retryAfterSeconds) } }
    );
  }

  const { id } = await params;
  const project = await findOwnProject(me, id);
  if (!project || project.kind !== "muse")
    return NextResponse.json({ error: "Project not found" }, { status: 404 });

  const parsed = museGenerateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input" },
      { status: 400 }
    );
  }
  const {
    mode,
    prompt,
    duration,
    avatar_ids,
    image_urls,
    audio_urls,
    image_url,
    video_url,
    source_clip_id,
  } = parsed.data;

  // Only avatars this user can see (shared, or their own private ones), in the order picked.
  const found = avatar_ids.length
    ? await prisma.avatar.findMany({
        where: { id: { in: avatar_ids }, ...visibleAvatarsWhere(me) },
        select: { id: true, name: true, imageData: true, imageType: true },
      })
    : [];
  if (found.length !== new Set(avatar_ids).size) {
    return NextResponse.json(
      { error: "One of the avatars is no longer available" },
      { status: 404 }
    );
  }
  const avatars = avatar_ids.map((a) => found.find((f) => f.id === a)!);

  let sourceClip: { id: string; url: string; trimStart: number; trimEnd: number | null } | null =
    null;
  if (mode === "extend") {
    sourceClip = await prisma.omniClip.findFirst({
      where: { id: source_clip_id, projectId: id },
      select: { id: true, url: true, trimStart: true, trimEnd: true },
    });
    if (!sourceClip)
      return NextResponse.json({ error: "Clip not found in this project" }, { status: 404 });
  }

  const aspect_ratio = project.aspectRatio === "16:9" ? "16:9" : "9:16";
  // Edit re-renders the clip, so its length follows the clip (Muse docs: match it for a same-length edit).
  let outSeconds = duration;
  const base = { aspect_ratio, duration, resolution: "720p" };
  // Seconds of input video fal also bills (edit / extend).
  let inputSeconds = 0;
  let endpoint: string;
  let input: Record<string, unknown>;
  try {
    // Avatar images live in our DB behind auth; fal needs public URLs.
    const avatarUrls = await Promise.all(
      avatars.map((a) =>
        hostDataUri(`data:${a.imageType};base64,${Buffer.from(a.imageData).toString("base64")}`)
      )
    );
    const refs = mode === "animate" ? [] : [...avatarUrls, ...image_urls];
    const legend = museReferenceLegend({
      avatarNames: mode === "animate" ? [] : avatars.map((a) => a.name),
      imageCount: mode === "animate" ? 0 : image_urls.length,
      audioCount: audio_urls.length,
      video: mode === "edit" ? "edit" : undefined,
    });
    const withRefs = {
      ...(refs.length ? { reference_image_urls: refs } : {}),
      ...(audio_urls.length ? { reference_audio_urls: audio_urls } : {}),
    };

    if (mode === "create") {
      const useRefs = refs.length > 0 || audio_urls.length > 0;
      endpoint = `${MUSE_FAL}/${useRefs ? "reference-to-video" : "text-to-video"}`;
      input = { prompt: prompt + legend, ...base, ...withRefs };
    } else if (mode === "animate") {
      endpoint = `${MUSE_FAL}/image-to-video`;
      // image-to-video takes no audio references; the photo itself is the first frame.
      input = { prompt, ...base, image_url };
    } else {
      // Edit and extend send a public MP4 of the clip on the project canvas: the uploaded
      // video as-is for edit, the timeline clip's kept range (last ≤30s) for extend.
      const window = await publicVideoWindow(
        mode === "edit" ? { url: video_url!, trimStart: 0, trimEnd: null } : sourceClip!,
        MUSE_MAX_SECONDS,
        project.aspectRatio
      );
      inputSeconds = Math.ceil(window.trimEnd - window.trimStart);
      if (inputSeconds < 4) {
        return NextResponse.json(
          { error: "Muse needs a source clip at least 4 seconds long" },
          { status: 400 }
        );
      }
      endpoint = `${MUSE_FAL}/${mode === "edit" ? "video-to-video" : "continue-video"}`;
      if (mode === "edit") outSeconds = Math.min(inputSeconds, MUSE_MAX_SECONDS);
      input =
        mode === "edit"
          ? {
              prompt: prompt + legend,
              ...base,
              duration: outSeconds,
              video_urls: [window.url],
              ...withRefs,
            }
          : { prompt: prompt + legend, ...base, video_url: window.url, ...withRefs };
    }
  } catch (error) {
    const detail = error instanceof Error && error.message ? `: ${error.message}` : "";
    return NextResponse.json(
      { error: `Couldn't prepare the inputs for Muse${detail}` },
      { status: 400 }
    );
  }

  let requestId: string;
  try {
    requestId = (await fal.queue.submit(endpoint, { input, webhookUrl: falWebhookUrl() }))
      .request_id;
  } catch (error) {
    return NextResponse.json(
      { error: `Muse Video 2 rejected the request: ${falErrorMessage(error)}` },
      { status: 502 }
    );
  }

  const inputUrls = [
    ...(mode === "create" ? image_urls : []),
    ...audio_urls,
    ...(image_url && mode === "animate" ? [image_url] : []),
    ...(video_url && mode === "edit" ? [video_url] : []),
    ...(sourceClip ? [sourceClip.url] : []),
  ];

  const job = await prisma.job.create({
    data: {
      userId: me.id,
      model: "MUSE_VIDEO_2",
      type: "VIDEO",
      status: "IN_QUEUE",
      falRequestId: requestId,
      input: {
        endpoint,
        params: { ...input, prompt, duration: String(outSeconds) },
        mode,
        projectId: id,
        projectName: project.name,
        avatars: avatars.map((a) => ({ id: a.id, name: a.name })),
        ...(inputSeconds ? { inputSeconds } : {}),
        ...(sourceClip ? { sourceClipId: sourceClip.id } : {}),
      } as Prisma.InputJsonValue,
      prompt,
      estimatedCostCents: museCostCents(outSeconds, inputSeconds),
      assets: {
        create: inputUrls.map((url) => ({
          kind: "INPUT" as const,
          url,
          contentType: "application/octet-stream",
        })),
      },
    },
  });
  await prisma.omniProject.update({ where: { id }, data: { updatedAt: new Date() } });

  return NextResponse.json({ jobId: job.id }, { status: 201 });
}
