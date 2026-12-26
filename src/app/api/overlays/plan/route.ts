import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import { apiGuard } from "@/lib/authz";
import { planPrompt, renderPrompt, toShots, type Shot } from "@/lib/overlays";
import { checkRateLimit } from "@/lib/rate-limit";
import { getSecret } from "@/lib/secrets";

export const runtime = "nodejs";

// Claude goes through MWAPI only: the same key and model as the Reclaime hub's
// Overlay Studio planner.
const MWAPI_BASE_URL = "https://api.mwapi.dev";

/** Overlay Studio, "From a script": Claude picks up to five proof overlays. */
export async function POST(req: Request) {
  const me = await apiGuard();
  if (me instanceof NextResponse) return me;

  const limit = checkRateLimit(`overlay-plan:${me.id}`, 10, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: `Rate limit reached — try again in ${limit.retryAfterSeconds}s` },
      { status: 429, headers: { "retry-after": String(limit.retryAfterSeconds) } }
    );
  }

  const body: unknown = await req.json().catch(() => null);
  const script = String((body as { script?: unknown } | null)?.script ?? "").slice(0, 12000);
  if (script.trim().length < 80) {
    return NextResponse.json({ error: "Paste a script with a body first." }, { status: 422 });
  }

  const apiKey = await getSecret("MWAPI_API_KEY");
  if (!apiKey) {
    return NextResponse.json(
      { error: "Claude isn't connected yet. An admin can add the MWAPI key in Admin → API keys." },
      { status: 503 }
    );
  }

  let text: string;
  try {
    // The SDK retries 429 / 5xx with backoff, like the hub's MWAPI retry loop.
    const client = new Anthropic({ apiKey, baseURL: MWAPI_BASE_URL, maxRetries: 3 });
    const res = await client.messages.create({
      model: "claude-sonnet-4-6",
      max_tokens: 3000,
      messages: [{ role: "user", content: planPrompt(script) }],
    });
    text = res.content.map((b) => (b.type === "text" ? b.text : "")).join("");
  } catch (error) {
    console.error("[overlays] plan failed:", error instanceof Error ? error.message : error);
    const rejected = error instanceof Anthropic.AuthenticationError;
    return NextResponse.json(
      {
        error: rejected
          ? "MWAPI rejected the key. An admin can update it in Admin → API keys."
          : "AI is busy. Try again in 30 seconds.",
      },
      { status: 503 }
    );
  }

  let shots: Shot[] = [];
  try {
    shots = toShots(JSON.parse(text.replace(/^```(?:json)?|```$/g, "").trim()).shots);
  } catch {
    // unparseable reply: reported below
  }
  if (!shots.length) {
    return NextResponse.json({ error: "Could not plan the overlays. Try again." }, { status: 502 });
  }
  // renderPrompt = the exact GPT Image 2 prompt the Overlay Studio renders (shot + type style block +
  // shared rules). Scripts / the Ad Factory AI post it straight to /api/generate/gpt-image-2.
  return NextResponse.json({
    shots: shots.map((s) => ({ ...s, renderPrompt: renderPrompt(s.prompt, s.type) })),
  });
}
