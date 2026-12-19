import { NextResponse } from "next/server";
import { apiGuard } from "@/lib/authz";
import { factoryUrl } from "@/lib/factory-endpoint";

export const runtime = "nodejs";

/** Legacy alias: GET → the Ad Factory URL. Announcements go through /api/factory/nodes. */
export async function GET() {
  const me = await apiGuard();
  if (me instanceof NextResponse) return me;
  return NextResponse.json({ url: await factoryUrl() });
}
