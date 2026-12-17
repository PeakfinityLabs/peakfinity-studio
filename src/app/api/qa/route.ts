import { createWriteStream } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { NextResponse } from "next/server";
import type { Prisma } from "@/generated/prisma/client";
import { apiGuard } from "@/lib/authz";
import { prisma } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";
import { getSecret } from "@/lib/secrets";
import { QA_MAX_BYTES, runVideoQa } from "@/lib/video-qa";

export const runtime = "nodejs";

const LIST_FIELDS = {
  id: true,
  fileName: true,
  fileSize: true,
  status: true,
  verdict: true,
  error: true,
  createdAt: true,
  finishedAt: true,
} as const;

/** The caller's own QA runs, newest first. */
export async function GET() {
  const me = await apiGuard();
  if (me instanceof NextResponse) return me;
  const runs = await prisma.qaRun.findMany({
    where: { userId: me.id },
    orderBy: { createdAt: "desc" },
    take: 30,
    select: LIST_FIELDS,
  });
  return NextResponse.json({ runs, geminiReady: Boolean(await getSecret("GEMINI_API_KEY")) });
}

/**
 * Starts a QA run. Body: the raw video bytes (streamed to disk, never held in
 * memory). Headers: x-file-name, optional x-qa-brief (URI-encoded). Returns
 * 202 { run } at once; poll GET /api/qa/<id> for the report.
 */
export async function POST(req: Request) {
  const me = await apiGuard();
  if (me instanceof NextResponse) return me;

  // ponytail: in-process background run with a per-user cap; move to a worker if QA volume grows
  const limit = checkRateLimit(`qa:${me.id}`, 6, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: `Too many checks at once — try again in ${limit.retryAfterSeconds}s` },
      { status: 429, headers: { "retry-after": String(limit.retryAfterSeconds) } }
    );
  }
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > QA_MAX_BYTES) {
    return NextResponse.json(
      { error: `Videos up to ${QA_MAX_BYTES / 1024 / 1024} MB can be checked` },
      { status: 413 }
    );
  }
  if (!req.body)
    return NextResponse.json({ error: "Send the video as the request body" }, { status: 400 });

  const fileName = (req.headers.get("x-file-name") ?? "video.mp4").slice(0, 200);
  let brief: string | null = null;
  try {
    brief =
      decodeURIComponent(req.headers.get("x-qa-brief") ?? "")
        .trim()
        .slice(0, 4000) || null;
  } catch {
    return NextResponse.json({ error: "Brief couldn't be read" }, { status: 400 });
  }

  const dir = await mkdtemp(path.join(tmpdir(), "qa-"));
  const file = path.join(dir, "input");
  try {
    let received = 0;
    const counted = Readable.fromWeb(req.body as import("node:stream/web").ReadableStream).on(
      "data",
      (c: Buffer) => {
        received += c.length;
        if (received > QA_MAX_BYTES) counted.destroy(new Error("too large"));
      }
    );
    await pipeline(counted, createWriteStream(file));
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    const tooLarge = error instanceof Error && error.message === "too large";
    return NextResponse.json(
      {
        error: tooLarge
          ? `Videos up to ${QA_MAX_BYTES / 1024 / 1024} MB can be checked`
          : "Upload interrupted — try again",
      },
      { status: tooLarge ? 413 : 400 }
    );
  }
  const { size } = await stat(file);
  if (size === 0) {
    await rm(dir, { recursive: true, force: true });
    return NextResponse.json({ error: "The file was empty" }, { status: 400 });
  }

  const run = await prisma.qaRun.create({
    data: { userId: me.id, fileName, fileSize: size, brief, status: "running" },
    select: LIST_FIELDS,
  });

  // Runs after the response; the file is deleted when it finishes either way.
  void runVideoQa(file, path.join(dir, "proxy.mp4"), brief)
    .then((report) =>
      prisma.qaRun.update({
        where: { id: run.id },
        data: {
          status: "done",
          verdict: report.verdict,
          report: report as unknown as Prisma.InputJsonValue,
          finishedAt: new Date(),
        },
      })
    )
    .catch((error) =>
      prisma.qaRun.update({
        where: { id: run.id },
        data: {
          status: "failed",
          error: error instanceof Error ? error.message.slice(0, 500) : "QA failed",
          finishedAt: new Date(),
        },
      })
    )
    .catch((error) => console.error("[qa] could not save run", run.id, error))
    .finally(() => rm(dir, { recursive: true, force: true }));

  return NextResponse.json({ run }, { status: 202 });
}
