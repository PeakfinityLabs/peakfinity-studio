import NextAuth from "next-auth";
import { NextResponse } from "next/server";
import { authConfig } from "@/auth.config";

const { auth } = NextAuth(authConfig);

export default auth((req) => {
  if (req.auth) return NextResponse.next();

  const { nextUrl } = req;
  // Personal API tokens are verified in the route handler (Node runtime, DB access).
  if (nextUrl.pathname.startsWith("/api") && /^Bearer pst_/.test(req.headers.get("authorization") ?? "")) {
    return NextResponse.next();
  }
  if (nextUrl.pathname.startsWith("/api")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const loginUrl = new URL("/login", nextUrl);
  loginUrl.searchParams.set("callbackUrl", nextUrl.pathname + nextUrl.search);
  return NextResponse.redirect(loginUrl);
});

// Everything matched here requires a session (login only — approval and admin
// role are enforced in the Node runtime by the app shell and route handlers,
// since middleware runs on the edge and can't reach Prisma). /api/fal/webhook,
// /api/auth/* and /api/health are intentionally NOT matched (fal calls the
// webhook unauthenticated; its requests are verified by signature instead).
// /api/qa/* is also left out: middleware buffers request bodies (64MB cap) and
// QA uploads stream up to 200MB. Its handlers authenticate with apiGuard().
export const config = {
  matcher: [
    "/studio/:path*",
    "/library/:path*",
    "/usage/:path*",
    "/jobs/:path*",
    "/admin/:path*",
    "/tracker",
    "/voices",
    "/omni/:path*",
    "/muse/:path*",
    "/rewards",
    "/leaderboard",
    "/store",
    "/account",
    "/pending",
    "/api/generate/:path*",
    "/api/jobs/:path*",
    "/api/optimize/:path*",
    "/api/upload/:path*",
    "/api/usage/:path*",
    "/api/media/:path*",
    "/api/admin/:path*",
    "/api/voices/:path*",
    "/api/creatives/:path*",
    "/api/omni/:path*",
    "/api/muse/:path*",
    "/api/avatars/:path*",
    "/api/tokens/:path*",
  ],
};
