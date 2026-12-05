import { NextResponse } from "next/server";
import { apiGuard } from "@/lib/authz";
import { prisma } from "@/lib/db";
import { fal } from "@/lib/fal/client";
import { falErrorMessage, isFalValidationError } from "@/lib/fal/errors";
import { canViewJob } from "@/lib/job-visibility";
import { completeJob, failJob, maybeRunVoiceChain } from "@/lib/jobs/complete";
import { refreshOmnirouterJob } from "@/lib/jobs/omnirouter-jobs";
import { isOmnirouterEndpoint } from "@/lib/omnirouter";
import { isRevanaEndpoint, refreshRevanaJob } from "@/lib/server3";
import { parseJobInput } from "@/lib/jobs/types";
import { parseVoicePlan } from "@/lib/voice/revoice";
import { deleteFromR2 } from "@/lib/r2";
import type { Prisma } from "@/generated/prisma/client";

export const runtime = "nodejs";

const OPEN_STATUSES = ["IN_QUEUE", "IN_PROGRESS"] as const;

async function loadJob(id: string) {
  return prisma.job.findUnique({
    where: { id },
    include: {
      assets: true,
      // email is needed for the private-library check — it is NOT returned to
      // the client (see the response shape below).
      user: { select: { id: true, name: true, email: true } },
    },
  });
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await apiGuard();
  if (gate instanceof NextResponse) return gate;

  const { id } = await params;
  let job = await loadJob(id);
  if (!job) {
    return NextResponse.json({ error: "Job not found" }, { status: 404 });
  }
  // Non-admins may only view their own jobs, and a private-library account's
  // jobs are invisible to everyone else including other admins (404, not 403,
  // to avoid leaking that a job with this id exists).
  if (!canViewJob(gate, { userId: job.userId, ownerEmail: job.user.email })) {
    return NextResponse.json({ error: "Job not found" }, { status: 404 });
  }

  let queuePosition: number | null = null;
  let liveLogs: unknown = null;

  // Polling fallback: webhooks can't reach localhost, and a missed webhook in
  // prod should not strand a job. Any open job gets a live status check.
  // Veo 3.1 / Omni Flash: omnirouter has no webhooks — poll it here.
  // Server 3 (Revana) is polled the same way; both skip the fal status check below.
  const jobEndpoint = parseJobInput(job.input).endpoint;
  const isOmnirouter = isOmnirouterEndpoint(jobEndpoint) || isRevanaEndpoint(jobEndpoint);
  if (isOmnirouter) {
    await (isRevanaEndpoint(jobEndpoint) ? refreshRevanaJob(job) : refreshOmnirouterJob(job)).catch(() => undefined);
    job = (await loadJob(id))!;
  }

  if (
    !isOmnirouter &&
    (OPEN_STATUSES as readonly string[]).includes(job.status) &&
    job.falRequestId
  ) {
    const { endpoint } = parseJobInput(job.input);
    try {
      const status = await fal.queue.status(endpoint, {
        requestId: job.falRequestId,
        logs: true,
      });

      if (status.status === "COMPLETED") {
        // fal reports COMPLETED even when the generation itself failed — the
        // stored response can be a 422. Surface that as a FAILED job instead
        // of polling forever.
        try {
          const result = await fal.queue.result(endpoint, { requestId: job.falRequestId });
          await completeJob(job.id, result.data);
        } catch (error) {
          if (isFalValidationError(error)) {
            await failJob(job.id, falErrorMessage(error));
          } else {
            throw error;
          }
        }
        job = (await loadJob(id))!;
      } else {
        if ("queue_position" in status && typeof status.queue_position === "number") {
          queuePosition = status.queue_position;
        }
        if ("logs" in status && status.logs) {
          liveLogs = status.logs;
        }
        const mapped = status.status === "IN_PROGRESS" ? "IN_PROGRESS" : "IN_QUEUE";
        if (mapped !== job.status || liveLogs) {
          await prisma.job.update({
            where: { id: job.id },
            data: {
              status: mapped,
              ...(liveLogs ? { logs: liveLogs as Prisma.InputJsonValue } : {}),
            },
          });
          job = (await loadJob(id))!;
        }
      }
    } catch (error) {
      // A 404/410 from the queue means fal no longer knows the request — fail
      // the job so it doesn't poll forever. Transient errors leave it open.
      const message = error instanceof Error ? error.message : String(error);
      if (/\b(404|410)\b/.test(message)) {
        await failJob(job.id, "fal no longer reports this request");
        job = (await loadJob(id))!;
      }
    }
  }

  // Retry leg for the automatic voice step: if the chain was lost to a crash
  // or deploy mid-run (stale "pending" claim, or never started), viewing the
  // job re-attempts it. maybeRunVoiceChain's atomic claim makes this safe to
  // hit from every poll.
  if (job.status === "COMPLETED" && parseVoicePlan(job.input)) {
    const chained = (job.input as { chainedJobId?: unknown }).chainedJobId;
    if (typeof chained !== "string" || chained === "pending") {
      await maybeRunVoiceChain(job.id);
      job = (await loadJob(id))!;
    }
  }

  return NextResponse.json({
    job: {
      id: job.id,
      model: job.model,
      type: job.type,
      status: job.status,
      prompt: job.prompt,
      optimizedPrompt: job.optimizedPrompt,
      estimatedCostCents: job.estimatedCostCents,
      errorMessage: job.errorMessage,
      logs: job.logs,
      actualMetrics: job.actualMetrics,
      input: job.input,
      createdAt: job.createdAt,
      completedAt: job.completedAt,
      // Deliberately id + name only — the owner's email stays server-side.
      user: { id: job.user.id, name: job.user.name },
      queuePosition,
      assets: job.assets.map((a) => ({
        id: a.id,
        kind: a.kind,
        url: a.url,
        contentType: a.contentType,
        width: a.width,
        height: a.height,
        durationSec: a.durationSec,
        fileSize: a.fileSize,
      })),
    },
  });
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await apiGuard();
  if (me instanceof NextResponse) return me;

  const { id } = await params;
  const job = await prisma.job.findUnique({
    where: { id },
    include: {
      assets: { select: { r2Key: true } },
      user: { select: { email: true } },
    },
  });
  if (!job) {
    return NextResponse.json({ error: "Job not found" }, { status: 404 });
  }
  // A job you cannot see, you cannot delete — 404 so a private-library job's
  // existence isn't confirmed by a 403.
  if (!canViewJob(me, { userId: job.userId, ownerEmail: job.user.email })) {
    return NextResponse.json({ error: "Job not found" }, { status: 404 });
  }

  // Best-effort: drop persisted media from R2 (no-op when R2 isn't configured
  // or nothing was persisted). Never block the delete on storage cleanup.
  const r2Keys = job.assets.map((a) => a.r2Key).filter((k): k is string => Boolean(k));
  try {
    await deleteFromR2(r2Keys);
  } catch {
    // orphaned objects are acceptable; the DB record is what users see
  }

  // Deleting the Job cascades its Assets. UsageEvent.jobId is set null (not
  // deleted) so the spend a completed generation already incurred stays counted.
  // Omni Zone timeline clips made from this generation would point at deleted
  // media — remove them in the same transaction.
  await prisma.$transaction([
    prisma.omniClip.deleteMany({ where: { sourceJobId: id } }),
    prisma.job.delete({ where: { id } }),
  ]);

  return NextResponse.json({ deleted: true });
}
