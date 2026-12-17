import { NextResponse } from "next/server";
import { z } from "zod";
import { apiGuard } from "@/lib/authz";
import { prisma } from "@/lib/db";
import { factoryUrl } from "@/lib/factory-endpoint";

export const runtime = "nodejs";

/** GET → the Ad Factory URL Studio is using (any approved user). */
export async function GET() {
  const me = await apiGuard();
  if (me instanceof NextResponse) return me;
  return NextResponse.json({ url: await factoryUrl() });
}

const schema = z.object({ url: z.string().trim().min(1).max(300) });

/**
 * POST → the computer running the Ad Factory announces where it is reachable
 * (its tunnel URL). Called by tools/factory/start.sh on that computer, signed
 * with an admin's personal token. Admin only: it decides what /api/factory/*
 * forwards to and what the Ad Factory page embeds.
 */
export async function POST(req: Request) {
  const me = await apiGuard({ requireAdmin: true });
  if (me instanceof NextResponse) return me;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Send { url }" }, { status: 400 });
  let url: string;
  try {
    const u = new URL(parsed.data.url);
    if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("scheme");
    url = u.origin;
  } catch {
    return NextResponse.json({ error: "url must be http:// or https://" }, { status: 400 });
  }
  await prisma.factoryEndpoint.upsert({
    where: { id: "current" },
    create: { id: "current", url },
    update: { url },
  });
  return NextResponse.json({ ok: true, url });
}
