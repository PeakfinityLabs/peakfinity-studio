/**
 * Mirror Ad Factory state into the team's Google tracking sheet (FINAL - Creative
 * Tracking Link, December tab): Video Link (G) + Status (I) on the row whose
 * Title (D) is the ad's filename base.
 *
 * The sheet is written by a small Apps Script web app deployed from the sheet's
 * owner account (doPost: match column D, set G/I). The URL is not a secret but is
 * the only write path — keep it here, not in chat.
 */
const SHEET_HOOK =
  "https://script.google.com/macros/s/AKfycbxOls3jw9XzH9jk20dnl8c0LEqTIt6bHy-9QscZhdRCAMT7kjEWauzC-bFQIq4GCPPf/exec";

/** Titles in the sheet are the deliverable name without the _1A_9x16_… suffix. */
export function sheetBase(name: string): string {
  return name.replace(/_\d+[A-Z]_\d+x\d+_.*$/, "").trim();
}

export async function syncSheet(input: {
  name?: string | null;
  link?: string;
  status?: string;
}): Promise<{ ok: boolean; row?: number; error?: string }> {
  const match = input.name ? sheetBase(input.name) : "";
  if (!match) return { ok: false, error: "no name" };
  try {
    const r = await fetch(SHEET_HOOK, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        match,
        tab: "December",
        ...(input.link ? { link: input.link } : {}),
        ...(input.status ? { status: input.status } : {}),
      }),
      signal: AbortSignal.timeout(20_000),
    });
    return (await r.json()) as { ok: boolean; row?: number; error?: string };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
