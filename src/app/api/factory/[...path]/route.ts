import { NextResponse } from "next/server";
import { apiGuard, type SessionUser } from "@/lib/authz";
import { factoryKey, factoryUrl } from "@/lib/factory-endpoint";
import { syncCreative } from "@/lib/factory-tracker";
import { syncSheet } from "@/lib/sheet-tracker";

export const runtime = "nodejs";

/**
 * Proxy to the Ad Factory on the central VPS (tools/factory/server.py, reached
 * at the https URL it announced — see lib/factory-endpoint). One factory for the
 * whole team; the caller's name is forwarded (x-studio-user) so the VPS records
 * who submitted / pushed / completed.
 *
 * Each editor has their own workspace: board, queue and ad detail only show
 * ads whose editor is them. Admins and strategists see every ad.
 */
const ALLOWED = new Set([
  "queue",
  "split",
  "names",
  "intake",
  "submit",
  "board",
  "ad",
  "jobs",
  "notes",
  "run",
  "upload",
  "styles",
  "styles/delete",
  "revisions",
  "frame",
  "complete",
  "hooks",
  "download",
  "cancel",
  "delete",
  "dismiss",
  "hook_link",
]);

/** Factory action \u2192 Creative tracker status. */
const TRACKER_STATUS: Record<string, "NEEDS_REVIEW" | "READY" | "NEEDS_REVISION" | "EDITING"> = {
  submit: "EDITING",
  frame: "NEEDS_REVIEW",
  complete: "READY",
  revisions: "NEEDS_REVISION",
};

const seesAll = (me: SessionUser) =>
  me.role === "ADMIN" || (me.jobTitle ?? "").toLowerCase() === "strategist";

const first = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .split(/[\s_]+/)[0] ?? "";

/** An ad belongs to this user when its editor (from the file name or the submitter) is them. */
function isMine(me: SessionUser, editor: unknown, by?: unknown) {
  const mine = [me.name, me.email.split("@")[0]].filter(Boolean).map(first);
  return [editor, by].some((v) => typeof v === "string" && v && mine.includes(first(v)));
}

async function readJson(r: Response): Promise<unknown> {
  const text = await r.text();
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function proxy(req: Request, path: string[]) {
  const me = await apiGuard();
  if (me instanceof NextResponse) return me;
  const p = path.join("/");
  if (!ALLOWED.has(p)) {
    return NextResponse.json({ error: "Unknown Ad Factory endpoint" }, { status: 404 });
  }
  const url = new URL(req.url);
  const query = url.searchParams.toString();
  const base = await factoryUrl();
  const key = await factoryKey();
  const role = seesAll(me) ? (me.role === "ADMIN" ? "admin" : "strategist") : "editor";
  const isUpload = p === "upload";
  const isDownload = p === "download";
  const body =
    req.method === "POST" ? (isUpload ? await req.arrayBuffer() : await req.text()) : undefined;

  // Editors can only act on their own ads: ask the VPS who owns the ad first.
  if (!seesAll(me) && ["revisions", "frame", "complete", "hooks", "download", "run", "cancel"].includes(p)) {
    const ref =
      p === "download"
        ? Object.fromEntries(url.searchParams)
        : (JSON.parse(typeof body === "string" && body ? body : "{}") as Record<string, string>);
    if (ref.batch && ref.ad) {
      const owner = await fetch(
        `${base}/api/ad?batch=${encodeURIComponent(ref.batch)}&ad=${encodeURIComponent(ref.ad)}`,
        { cache: "no-store", signal: AbortSignal.timeout(60_000) }
      )
        .then((r) => r.json() as Promise<{ editor?: string }>)
        .catch(() => null);
      if (!owner || !isMine(me, owner.editor)) {
        return NextResponse.json({ error: "Not your ad" }, { status: 403 });
      }
    }
  }

  try {
    const r = await fetch(`${base}/api/${p}${query ? `?${query}` : ""}`, {
      method: req.method,
      headers: {
        ...(req.method === "POST"
          ? {
              "content-type": isUpload
                ? (req.headers.get("content-type") ?? "application/octet-stream")
                : "application/json",
            }
          : {}),
        "x-studio-user": me.name || me.email,
        "x-studio-role": role,
        ...(key ? { "x-factory-key": key } : {}),
      },
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(isUpload ? 600_000 : isDownload ? 600_000 : 180_000),
    });
    const ctype = r.headers.get("content-type") ?? "application/json";

    if (isDownload && r.ok) {
      return new NextResponse(r.body, {
        status: 200,
        headers: {
          "content-type": ctype,
          "content-disposition": r.headers.get("content-disposition") ?? "attachment",
          ...(r.headers.get("content-length")
            ? { "content-length": r.headers.get("content-length")! }
            : {}),
        },
      });
    }

    const data = await readJson(r);

    if (r.ok && !seesAll(me) && data && typeof data === "object") {
      if (p === "board") {
        const mine: Record<string, unknown[]> = {};
        for (const [batch, ads] of Object.entries(data as Record<string, { editor?: string }[]>)) {
          const keep = ads.filter((a) => isMine(me, a.editor));
          if (keep.length) mine[batch] = keep;
        }
        return NextResponse.json(mine);
      }
      if (p === "queue") {
        return NextResponse.json(
          (data as { editor?: string; by?: string }[]).filter((it) => isMine(me, it.editor, it.by))
        );
      }
      if (p === "ad" && !isMine(me, (data as { editor?: string }).editor)) {
        return NextResponse.json({ error: "Not your ad" }, { status: 403 });
      }
    }

    // Keep the Creative tracker in step: submitted \u2192 Editing, Frame upload \u2192 Needs Review
    // (project link + editor), Completed \u2192 Ready, revisions pushed \u2192 Needs Revision.
    if (r.ok && p in TRACKER_STATUS && data && typeof data === "object") {
      const d = data as { name?: string; editor?: string; url?: string; files?: string[]; to?: string };
      const title = d.name ?? d.files?.[0]?.replace(/_\d+[A-Z]_\d+x\d+_.*$/, "");
      if (title) {
        const tracker = await syncCreative({
          title,
          editor: d.editor,
          status: p === "frame" && d.to === "ready" ? "READY" : TRACKER_STATUS[p],
          videoLink: p === "frame" ? d.url : undefined,
          by: me,
        }).catch((e: unknown) => ({ error: e instanceof Error ? e.message : String(e) }));
        (data as Record<string, unknown>).tracker = tracker;
      }
      // the team's Google tracking sheet too: Video Link (G) + Status (I) on the Title row
      const sheetStatus =
        p === "frame"
          ? d.to === "ready"
            ? "Ready "
            : "Needs Review"
          : p === "complete"
            ? "Ready "
            : "Needs Revision";
      const sheet = await syncSheet({
        name: d.name ?? d.files?.[0],
        link: p === "frame" ? d.url : undefined,
        status: sheetStatus,
      }).catch((e: unknown) => ({ ok: false, error: e instanceof Error ? e.message : String(e) }));
      (data as Record<string, unknown>).sheet = sheet;
    }

    return new NextResponse(typeof data === "string" ? data : JSON.stringify(data), {
      status: r.status,
      headers: { "content-type": ctype },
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
