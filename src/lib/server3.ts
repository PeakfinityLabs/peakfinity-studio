import "server-only";
import { prisma } from "@/lib/db";
import { fal } from "@/lib/fal/client";
import { completeJob, failJob } from "@/lib/jobs/complete";
import { parseJobInput } from "@/lib/jobs/types";
import { getSecret } from "@/lib/secrets";

/**
 * Server 3 = Revana (https://revana.si/docs), one key for every model:
 *   POST /v1/generations {model, input:{prompt, image_url?, end_image_url?, image_urls?, video_url?,
 *     duration (int), aspect_ratio "9:16"|"16:9", resolution "720p"}} → {id: gen_…, status: queued}
 *   GET  /v1/generations/:id → status queued|running|succeeded|failed, output.urls[], cost_usd, error{message}
 *   GET  /v1/generations/:id/content (bearer) → 302 to the file. Unknown input fields are refused (422).
 * No webhooks we can use here: open jobs are polled from the job / project views (refreshRevanaJob).
 * Media inputs must be public https URLs.
 */

const BASE_URL = "https://api.revana.si/v1";
export const REVANA_PREFIX = "revana/";

/** Studio model → Revana model id. */
export const REVANA_MODELS = {
  "omni-1.1": "gemini-omni-1.1-flash",
  "omni-1.2": "gemini-omni-1.2-flash",
  "veo-3.1-lite": "veo-3.1-lite",
  "nano-banana-3": "nano-banana-3",
} as const;
export type RevanaModel = (typeof REVANA_MODELS)[keyof typeof REVANA_MODELS];

/**
 * Pre-submit estimate from Revana's published 720p price table; the real
 * cost_usd replaces it when the job settles. 1.1 = 3.5¢/s + 18¢ per clip,
 * 1.2 = 7.2¢/s, Veo 3.1 Lite = 5¢/s. Image models are priced in the registry.
 */
export function revanaCostCents(model: Exclude<RevanaModel, "nano-banana-3">, seconds: number): number {
  if (model === "gemini-omni-1.1-flash") return Math.round(seconds * 3.5 + 18);
  if (model === "gemini-omni-1.2-flash") return Math.round(seconds * 7.2);
  return seconds * 5;
}

export function isRevanaEndpoint(endpoint: string): boolean {
  return endpoint.startsWith(REVANA_PREFIX);
}

type RevanaGeneration = {
  id: string;
  status: string;
  output: { urls?: string[]; duration_s?: number; width?: number; height?: number } | null;
  cost_usd: number | null;
  error: { code?: string; message?: string } | null;
};

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const key = await getSecret("REVANA_API_KEY");
  if (!key) throw new Error("Revana API key isn't set — add it in Admin → API keys.");
  const res = await fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json", ...(init?.headers ?? {}) },
    signal: AbortSignal.timeout(30_000),
  });
  const data = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
  if (!res.ok) {
    const e = new Error(data?.error?.message ?? `Revana request failed (${res.status})`) as Error & { status?: number };
    e.status = res.status;
    throw e;
  }
  return data as T;
}

export async function submitRevana(model: RevanaModel, input: Record<string, unknown>): Promise<string> {
  // Drop empty optionals: Revana refuses unknown or null fields by name.
  const clean = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined && v !== null));
  return (await call<RevanaGeneration>("/generations", { method: "POST", body: JSON.stringify({ model, input: clean }) })).id;
}

/** Revana needs public https media; avatar images live in our DB, so host them on fal storage first. */
export async function hostDataUri(uri: string): Promise<string> {
  if (!uri.startsWith("data:")) return uri;
  const [head, b64] = uri.split(",", 2);
  const type = head.slice(5).split(";")[0] || "image/png";
  return fal.storage.upload(new Blob([Buffer.from(b64, "base64")], { type }));
}

/** Downloads one result file: /content (first file) or /content/N, following the redirect without auth. */
async function download(genId: string, n: number): Promise<{ bytes: ArrayBuffer; type: string | null }> {
  const key = await getSecret("REVANA_API_KEY");
  const path = `/generations/${encodeURIComponent(genId)}/content${n > 1 ? `/${n}` : ""}`;
  // /content 302s to a signed R2 URL that rejects our Authorization header (400), and some Node
  // versions forward it across the redirect — so follow the redirect by hand, without the header.
  const link = await fetch(`${BASE_URL}${path}`, {
    headers: { authorization: `Bearer ${key}` },
    redirect: "manual",
    signal: AbortSignal.timeout(30_000),
  });
  const location = link.headers.get("location");
  const res = location ? await fetch(location, { signal: AbortSignal.timeout(120_000) }) : link;
  if (!res.ok) throw new Error(`download ${res.status}`);
  return { bytes: await res.arrayBuffer(), type: res.headers.get("content-type") };
}

/** Polls one open Revana job and settles it (re-hosts the output on fal storage, like omnirouter jobs). */
export async function refreshRevanaJob(job: {
  id: string;
  status: string;
  falRequestId: string | null;
  input: unknown;
}): Promise<void> {
  if (job.status !== "IN_QUEUE" && job.status !== "IN_PROGRESS") return;
  if (!job.falRequestId || !isRevanaEndpoint(parseJobInput(job.input).endpoint)) return;

  let remote: RevanaGeneration;
  try {
    remote = await call<RevanaGeneration>(`/generations/${encodeURIComponent(job.falRequestId)}`);
  } catch (error) {
    if ((error as { status?: number }).status === 404) await failJob(job.id, "Revana no longer reports this job");
    return; // anything else is transient
  }

  if (remote.status === "failed") {
    await failJob(job.id, remote.error?.message ?? "Generation failed", remote);
    return;
  }
  if (remote.status !== "succeeded") {
    const mapped = remote.status === "running" ? "IN_PROGRESS" : "IN_QUEUE";
    if (mapped !== job.status) {
      await prisma.job.updateMany({
        where: { id: job.id, status: { in: ["IN_QUEUE", "IN_PROGRESS"] } },
        data: { status: mapped },
      });
    }
    return;
  }

  // Same one-poller claim as omnirouter jobs, so concurrent views don't re-host twice.
  const claim = await prisma.$executeRaw`
    UPDATE "Job" SET input = input || ${JSON.stringify({ settlingAt: Date.now() })}::jsonb
    WHERE id = ${job.id} AND status IN ('IN_QUEUE','IN_PROGRESS')
      AND (input->>'settlingAt' IS NULL OR (input->>'settlingAt')::bigint < ${Date.now() - 5 * 60_000})`;
  if (claim === 0) return;
  if (typeof remote.cost_usd === "number") {
    await prisma.job.updateMany({
      where: { id: job.id, status: { in: ["IN_QUEUE", "IN_PROGRESS"] } },
      data: { estimatedCostCents: Math.round(remote.cost_usd * 100) },
    });
  }
  try {
    // The content link needs our key and its files expire, so keep a copy on fal storage.
    if (parseJobInput(job.input).endpoint === `${REVANA_PREFIX}nano-banana-3`) {
      // Picture models can return several files: /content, /content/2, /content/3…
      const images = [];
      for (let n = 1; n <= Math.max(1, remote.output?.urls?.length ?? 1); n++) {
        const file = await download(job.falRequestId, n);
        const type = file.type?.startsWith("image/") ? file.type : "image/png";
        const url = await fal.storage.upload(new Blob([file.bytes], { type }));
        images.push({ url, content_type: type, width: remote.output?.width, height: remote.output?.height });
      }
      await completeJob(job.id, { ...remote, images });
    } else {
      const file = await download(job.falRequestId, 1);
      const url = await fal.storage.upload(new Blob([file.bytes], { type: "video/mp4" }));
      await completeJob(job.id, { ...remote, video: { url, content_type: "video/mp4" } });
    }
  } catch (error) {
    // Release the claim so the next view retries the download.
    await prisma.$executeRaw`UPDATE "Job" SET input = input - 'settlingAt' WHERE id = ${job.id}`;
    throw error;
  }
}
