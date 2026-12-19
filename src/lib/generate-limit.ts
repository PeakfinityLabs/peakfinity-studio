import "server-only";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";

/**
 * Generations one user may have in flight at once (queued + running), shared by
 * every model. Omni handles 50 concurrent generations, so the cap is 50 per
 * user account — the Ad Factory runs its batches under one account.
 */
export const GENERATE_CONCURRENCY = 50;

/** 429 when the user already has GENERATE_CONCURRENCY generations queued or running. */
export async function generationLimitResponse(userId: string): Promise<NextResponse | null> {
  const open = await prisma.job.count({
    where: { userId, status: { in: ["IN_QUEUE", "IN_PROGRESS"] } },
  });
  if (open < GENERATE_CONCURRENCY) return null;
  return NextResponse.json(
    {
      error: `You have ${open} generations in flight — the limit is ${GENERATE_CONCURRENCY} at a time. Wait for one to finish.`,
    },
    { status: 429 }
  );
}
