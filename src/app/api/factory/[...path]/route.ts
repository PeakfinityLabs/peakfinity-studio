import { NextResponse } from "next/server";
import { apiGuard } from "@/lib/authz";
import { factoryNode, factoryNodes } from "@/lib/factory-endpoint";

export const runtime = "nodejs";

/**
 * Proxy to the Ad Factory HTTP API (the Python service `tools/factory/server.py`
 * on each PC, reached at the tunnel URL that PC announced — see
 * lib/factory-endpoint). `?node=<id>` picks the PC; without it the most recently
 * announced one answers. Lets an editor's AI tool call the factory with a
 * personal API token: Authorization: Bearer pst_…
 */
const ALLOWED = new Set([
  "queue",
  "split",
  "names",
  "intake",
  "board",
  "jobs",
  "notes",
  "run",
  "upload",
  "styles",
  "styles/delete",
]);

async function proxy(req: Request, path: string[]) {
  const me = await apiGuard();
  if (me instanceof NextResponse) return me;
  const p = path.join("/");
  if (!ALLOWED.has(p)) {
    return NextResponse.json({ error: "Unknown Ad Factory endpoint" }, { status: 404 });
  }
  const url = new URL(req.url);
  let nodeId = url.searchParams.get("node") || null;
  if (!nodeId) {
    // No ?node= → only the caller's own computer. Never silently pick someone else's.
    nodeId = (await factoryNodes()).find((n) => n.ownerId === me.id)?.id ?? null;
    if (!nodeId) {
      return NextResponse.json(
        {
          error:
            "No computer given — pass ?node=<id> (GET /api/factory/nodes). Register your own by running tools/factory/go.py with your Studio token.",
        },
        { status: 400 }
      );
    }
  }
  const node = await factoryNode(nodeId);
  if (!node) {
    return NextResponse.json({ error: `Unknown Ad Factory PC "${nodeId}"` }, { status: 404 });
  }
  url.searchParams.delete("node");
  const query = url.searchParams.toString();
  const base = node.url.replace(/\/+$/, "");
  const isUpload = p === "upload";
  try {
    const r = await fetch(`${base}/api/${p}${query ? `?${query}` : ""}`, {
      method: req.method,
      headers:
        req.method === "POST"
          ? {
              "content-type": isUpload
                ? (req.headers.get("content-type") ?? "application/octet-stream")
                : "application/json",
            }
          : undefined,
      body:
        req.method === "POST" ? (isUpload ? await req.arrayBuffer() : await req.text()) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(isUpload ? 600_000 : 60_000),
    });
    return new NextResponse(await r.text(), {
      status: r.status,
      headers: { "content-type": r.headers.get("content-type") ?? "application/json" },
    });
  } catch (error) {
    return NextResponse.json(
      {
        error: `Ad Factory is offline at ${base}`,
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: 503 }
    );
  }
}

export async function GET(req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  return proxy(req, (await params).path);
}

export async function POST(req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  return proxy(req, (await params).path);
}
