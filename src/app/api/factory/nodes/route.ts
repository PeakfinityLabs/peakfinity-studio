import { NextResponse } from "next/server";
import { z } from "zod";
import { apiGuard } from "@/lib/authz";
import { prisma } from "@/lib/db";
import { announceNode, factoryNode, factoryNodes, nodeIdOf } from "@/lib/factory-endpoint";

export const runtime = "nodejs";

/** GET → every Ad Factory computer registered with Studio (any approved user). `mine` = yours. */
export async function GET() {
  const me = await apiGuard();
  if (me instanceof NextResponse) return me;
  const nodes = await factoryNodes();
  return NextResponse.json({
    nodes: nodes.map(({ id, name, url, ownerId, ownerName, updatedAt }) => ({
      id,
      name,
      url,
      ownerName,
      updatedAt,
      mine: ownerId === me.id,
    })),
  });
}

const schema = z.object({
  name: z.string().trim().min(1).max(60),
  id: z.string().trim().max(40).optional(),
  url: z.string().trim().min(1).max(300),
});

/**
 * POST → an editor's computer running the Ad Factory announces its tunnel URL:
 * { name: "Alex-PC", url }. Signed with that editor's own Studio token (any
 * approved user). The node belongs to them; only they or an admin can re-point
 * it. Called by tools/factory/start.sh / go.py on the computer.
 */
export async function POST(req: Request) {
  const me = await apiGuard();
  if (me instanceof NextResponse) return me;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Send { name, url }" }, { status: 400 });
  let url: string;
  try {
    const u = new URL(parsed.data.url);
    if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("scheme");
    url = u.origin;
  } catch {
    return NextResponse.json({ error: "url must be http:// or https://" }, { status: 400 });
  }
  const id = nodeIdOf(parsed.data.id?.trim() || parsed.data.name);
  const existing = await factoryNode(id);
  if (existing?.ownerId && existing.ownerId !== me.id && me.role !== "ADMIN") {
    return NextResponse.json(
      { error: `“${existing.name}” is another editor's computer — use your own name` },
      { status: 403 }
    );
  }
  const node = await announceNode({
    id,
    name: existing && !parsed.data.id ? existing.name : parsed.data.name,
    url,
    owner: { id: me.id, name: me.name },
  });
  return NextResponse.json({
    ok: true,
    node: { id: node.id, name: node.name, url: node.url, ownerName: node.ownerName },
  });
}

/** DELETE ?id=<node> → forget a computer (its owner, or an admin). */
export async function DELETE(req: Request) {
  const me = await apiGuard();
  if (me instanceof NextResponse) return me;
  const id = new URL(req.url).searchParams.get("id") ?? "";
  const existing = await factoryNode(id);
  if (!existing) return NextResponse.json({ error: "No such computer" }, { status: 404 });
  if (existing.ownerId !== me.id && me.role !== "ADMIN") {
    return NextResponse.json({ error: "Not your computer" }, { status: 403 });
  }
  await prisma.factoryNode.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
