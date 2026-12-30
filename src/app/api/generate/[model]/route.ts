import { NextResponse } from "next/server";
import { apiGuard } from "@/lib/authz";
import { prisma } from "@/lib/db";
import { fal, falWebhookUrl } from "@/lib/fal/client";
import { modelFromEndpoint, submitJob, toAspect } from "@/lib/omnirouter";
import { FAL_VEO_CENTS_PER_SECOND, falVeo, isServer2 } from "@/lib/server2";
import { REVANA_MODELS, REVANA_PREFIX, revanaCostCents, submitRevana } from "@/lib/server3";
import { isModelSlug, MODELS } from "@/lib/models/registry";
import { generationLimitResponse } from "@/lib/generate-limit";
import { engineAvailable } from "@/lib/voice/providers";
import { MAX_LIPSYNC_SOURCE_SECONDS } from "@/lib/voice/revoice";
import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";

// Optional one-step voicing (Kling only): generate the video, then auto-chain
// TTS + lip-sync with a library voice once it completes.
const voicePlanSchema = z.object({
  voiceId: z.string().min(1),
  voiceScript: z
    .string()
    .trim()
    .min(4, "Write the line the avatar should say")
    .max(900, "Keep the script under 900 characters (~60s of speech)"),
});

export const runtime = "nodejs";

function collectInputUrls(params: Record<string, unknown>): string[] {
  const urls: string[] = [];
  for (const key of ["image_urls", "video_urls", "audio_urls"]) {
    const value = params[key];
    if (Array.isArray(value)) urls.push(...value.filter((v): v is string => typeof v === "string"));
  }
  for (const key of ["image_url", "end_image_url", "mask_url"]) {
    const value = params[key];
    if (typeof value === "string") urls.push(value);
  }
  return urls;
}

export async function POST(req: Request, { params }: { params: Promise<{ model: string }> }) {
  const me = await apiGuard();
  if (me instanceof NextResponse) return me;

  const limited = await generationLimitResponse(me.id);
  if (limited) return limited;

  const { model: slug } = await params;
  if (!isModelSlug(slug)) {
    return NextResponse.json({ error: `Unknown model: ${slug}` }, { status: 404 });
  }
  const def = MODELS[slug];

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = def.schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid input", issues: parsed.error.issues },
      { status: 400 }
    );
  }

  const modelParams = parsed.data;

  // Voice plan (one-step voiced generation) — Kling only.
  let voicePlan: { voiceId: string; voiceName: string; provider: string; script: string } | null =
    null;
  const rawBody = body as Record<string, unknown>;
  if (rawBody.voiceId) {
    if (def.genModel !== "KLING_O3") {
      return NextResponse.json(
        { error: "Voiced generation is only available on Kling." },
        { status: 400 }
      );
    }
    const parsedVoice = voicePlanSchema.safeParse(rawBody);
    if (!parsedVoice.success) {
      return NextResponse.json(
        { error: parsedVoice.error.issues[0]?.message ?? "Invalid voice input" },
        { status: 400 }
      );
    }
    const seconds = Number(modelParams.duration);
    if (Number.isFinite(seconds) && seconds > MAX_LIPSYNC_SOURCE_SECONDS) {
      return NextResponse.json(
        {
          error: `Voiced videos are capped at ${MAX_LIPSYNC_SOURCE_SECONDS}s (Kling lip-sync limit) — pick a shorter duration.`,
        },
        { status: 400 }
      );
    }
    const voice = await prisma.voice.findUnique({ where: { id: parsedVoice.data.voiceId } });
    if (!voice || voice.archivedAt) {
      return NextResponse.json({ error: "Voice not found" }, { status: 404 });
    }
    if (!(await engineAvailable(voice.provider))) {
      return NextResponse.json(
        {
          error: `${voice.provider === "ELEVENLABS" ? "ElevenLabs" : "MiniMax"} is not configured.`,
        },
        { status: 503 }
      );
    }
    voicePlan = {
      voiceId: voice.id,
      voiceName: voice.name,
      provider: voice.provider,
      script: parsedVoice.data.voiceScript,
    };
    // The TTS audio replaces the soundtrack — Kling's own audio (+33% cost)
    // would be discarded by the lip-sync step anyway.
    modelParams.generate_audio = false;
  }

  let endpoint = def.resolveEndpoint(modelParams);
  let falInput = def.toFalInput(modelParams);
  // The lip-sync fee is NOT added here — the chained KLING_LIPSYNC job carries
  // it, and both jobs record UsageEvents (adding it twice would double-count).
  // The studio form still shows the combined figure pre-submit.
  let estimatedCostCents = def.estimateCostCents(modelParams);
  // Veo "Server 2" = the same Veo 3.1 Lite on fal; it then runs as a normal fal job.
  const viaServer2 = def.provider === "omnirouter" && isServer2(modelParams);
  if (viaServer2) {
    ({ endpoint, input: falInput } = falVeo(modelParams));
    estimatedCostCents = 8 * FAL_VEO_CENTS_PER_SECOND;
  }

  // Veo 3.1 goes to omnirouter with its own key; everything else to fal.
  // (falRequestId holds whichever provider's job id.)
  let falRequestId: string | null = null;
  const viaServer3 = def.provider === "omnirouter" && modelParams.server === "3";
  if (viaServer3) {
    // Veo 3.1 Lite on Revana: polled like omnirouter jobs (refreshRevanaJob).
    const model = REVANA_MODELS["veo-3.1-lite"];
    endpoint = `${REVANA_PREFIX}${model}`;
    estimatedCostCents = revanaCostCents(model, 8);
    falInput = { ...modelParams };
    try {
      falRequestId = await submitRevana(model, {
        prompt: String(modelParams.prompt),
        aspect_ratio: modelParams.aspect_ratio === "16:9" ? "16:9" : "9:16",
        duration: 8,
        resolution: "720p",
        image_url: typeof modelParams.image_url === "string" ? modelParams.image_url : undefined,
        end_image_url:
          typeof modelParams.end_image_url === "string" ? modelParams.end_image_url : undefined,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "submission failed";
      return NextResponse.json(
        { error: `${def.label} (Server 3) rejected the request: ${message}` },
        { status: 502 }
      );
    }
  } else if (def.provider === "revana") {
    // Nano Banana 3 runs on Revana only; same polling path as Server 3 video jobs.
    try {
      falRequestId = await submitRevana(REVANA_MODELS["nano-banana-3"], falInput);
    } catch (error) {
      const message = error instanceof Error ? error.message : "submission failed";
      return NextResponse.json(
        { error: `${def.label} rejected the request: ${message}` },
        { status: 502 }
      );
    }
  } else if (def.provider === "omnirouter" && !viaServer2) {
    try {
      const submitted = await submitJob(modelFromEndpoint(endpoint), {
        prompt: String(modelParams.prompt),
        ...(typeof modelParams.aspect_ratio === "string"
          ? { aspect_ratio: toAspect(modelParams.aspect_ratio) }
          : {}),
        ...(typeof modelParams.resolution === "string"
          ? { resolution: modelParams.resolution }
          : {}),
        duration_sec: Number(modelParams.duration),
        ...(typeof modelParams.image_url === "string"
          ? { start_image_url: modelParams.image_url }
          : {}),
        ...(typeof modelParams.end_image_url === "string"
          ? { end_image_url: modelParams.end_image_url }
          : {}),
      });
      falRequestId = submitted.id;
    } catch (error) {
      const message = error instanceof Error ? error.message : "submission failed";
      return NextResponse.json(
        { error: `${def.label} rejected the request: ${message}` },
        { status: 502 }
      );
    }
  } else {
    try {
      const submitted = await fal.queue.submit(endpoint, {
        input: falInput,
        webhookUrl: falWebhookUrl(),
      });
      falRequestId = submitted.request_id;
    } catch (error) {
      const message = error instanceof Error ? error.message : "fal submission failed";
      return NextResponse.json(
        { error: `fal rejected the submission: ${message}` },
        { status: 502 }
      );
    }
  }

  const prompt = typeof modelParams.prompt === "string" ? modelParams.prompt : "";
  const optimizedPrompt =
    typeof (body as Record<string, unknown>)?.["_originalPrompt"] === "string" ? prompt : null;
  const originalPrompt =
    typeof (body as Record<string, unknown>)?.["_originalPrompt"] === "string"
      ? ((body as Record<string, unknown>)["_originalPrompt"] as string)
      : prompt;

  const job = await prisma.job.create({
    data: {
      userId: me.id,
      model: def.genModel,
      type: def.type,
      status: "IN_QUEUE",
      falRequestId,
      input: {
        endpoint,
        params: falInput,
        ...(voicePlan ? { voice: voicePlan } : {}),
      } as Prisma.InputJsonValue,
      prompt: originalPrompt,
      optimizedPrompt,
      estimatedCostCents,
      assets: {
        create: collectInputUrls(modelParams).map((url) => ({
          kind: "INPUT" as const,
          url,
          contentType: "application/octet-stream",
        })),
      },
    },
  });

  return NextResponse.json({ jobId: job.id }, { status: 201 });
}
