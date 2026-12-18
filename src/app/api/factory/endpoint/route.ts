import { NextResponse } from "next/server";
import { z } from "zod";
import { apiGuard } from "@/lib/authz";
import { announceNode, factoryUrl } from "@/lib/factory-endpoint";

export const runtime = "nodejs";

/** GET → the Ad Factory URL a call without ?node= would use (any approved user). */
export async function GET() {
  const me = await apiGuard();
  if (me instanceof NextResponse) return me;
  return NextResponse.json({ url: await factoryUrl() });
}

const schema = z.object({
  id: z.string().trim().max(40).optional(),
  name: z.string().trim().max(60).optional(),
  url: z.string().trim().min(1).max(300),
});

/**
 * POST → legacy announce for the studio Mac's start.sh: { url } (id "mac",
 * name "Studio Mac" unless given). Other PCs announce through /api/factory/nodes.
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
  const node = await announceNode({
    id: parsed.data.id || "mac",
    name: parsed.data.name || "Studio Mac",
    url,
  });
  return NextResponse.json({ ok: true, url, node: { id: node.id, name: node.name } });
}
