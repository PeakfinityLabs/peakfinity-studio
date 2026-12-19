import { NextResponse } from "next/server";
import { z } from "zod";
import { apiGuard } from "@/lib/authz";
import { announceFactory, factoryUrl } from "@/lib/factory-endpoint";

export const runtime = "nodejs";

/** GET → the Ad Factory (VPS) URL Studio talks to. */
export async function GET() {
  const me = await apiGuard();
  if (me instanceof NextResponse) return me;
  return NextResponse.json({ url: await factoryUrl() });
}

const schema = z.object({
  url: z.string().trim().min(1).max(300),
  name: z.string().trim().max(60).optional(),
  /** shared key the VPS sends as x-factory-key (FACTORY_KEY in its .env) */
  secret: z.string().trim().min(16).max(200).optional(),
});

/**
 * POST → the VPS announces its public https URL: { url }. Admin only. There is
 * one factory for the whole team; editors never point Studio at their own PC.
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
  const node = await announceFactory(url, parsed.data.name || "Ad Factory", parsed.data.secret);
  return NextResponse.json({ ok: true, url: node.url, name: node.name });
}
