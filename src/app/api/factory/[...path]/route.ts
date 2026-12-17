import { NextResponse } from "next/server";
import { apiGuard } from "@/lib/authz";
import { factoryUrl } from "@/lib/factory-endpoint";

export const runtime = "nodejs";

/**
 * Proxy to the Ad Factory HTTP API (the Python service on the studio Mac/PC,
 * on the operator's computer, reached at the URL its start script advertises —
 * see lib/factory-endpoint). Lets an editor's AI tool call the factory with a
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
  const qs = new URL(req.url).search;
  const base = await factoryUrl();
  const isUpload = p === "upload";
  try {
    const r = await fetch(`${base}/api/${p}${qs}`, {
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
