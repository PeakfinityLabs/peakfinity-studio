import { NextResponse } from "next/server";
import { apiGuard } from "@/lib/authz";
import { prisma } from "@/lib/db";

export const runtime = "nodejs";

// A run still "running" this long after it started lost its server (redeploy/restart).
const STALE_MS = 20 * 60_000;

/** One of the caller's QA runs, with the full report once done. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await apiGuard();
  if (me instanceof NextResponse) return me;
  const { id } = await params;
  let run = await prisma.qaRun.findFirst({ where: { id, userId: me.id } });
  if (!run) return NextResponse.json({ error: "QA run not found" }, { status: 404 });
  if (run.status === "running" && Date.now() - run.createdAt.getTime() > STALE_MS) {
    run = await prisma.qaRun.update({
      where: { id },
      data: {
        status: "failed",
        error: "The check was interrupted (server restarted) — run it again",
        finishedAt: new Date(),
      },
    });
  }
  return NextResponse.json({ run });
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await apiGuard();
  if (me instanceof NextResponse) return me;
  const { id } = await params;
  const { count } = await prisma.qaRun.deleteMany({ where: { id, userId: me.id } });
  if (!count) return NextResponse.json({ error: "QA run not found" }, { status: 404 });
  return NextResponse.json({ deleted: true });
}
