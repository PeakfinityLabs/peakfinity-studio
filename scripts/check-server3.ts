// Self-check for Server 3 (Revana) request shapes and cost estimates. No network, no DB.
//   REVANA_API_KEY=x DATABASE_URL=postgres://x:x@127.0.0.1:1/x npx tsx --conditions=react-server scripts/check-server3.ts
import assert from "node:assert/strict";
import { isRevanaEndpoint, revanaCostCents, submitRevana, REVANA_MODELS } from "../src/lib/server3";

async function main() {
  // Estimates match Revana's published 720p prices (quote endpoint: 1.2 4s $0.29, 1.1 8s $0.46, Veo 8s $0.40).
  assert.equal(revanaCostCents(REVANA_MODELS["omni-1.2"], 4), 29);
  assert.equal(revanaCostCents(REVANA_MODELS["omni-1.1"], 8), 46);
  assert.equal(revanaCostCents(REVANA_MODELS["veo-3.1-lite"], 8), 40);
  assert(isRevanaEndpoint("revana/gemini-omni-1.2-flash"));
  assert(!isRevanaEndpoint("omnirouter/omni-flash"));

  // Body sent to Revana: undefined/null optionals are dropped (Revana refuses unknown or null fields).
  let sent: { url: string; body: unknown; auth: string | null } | null = null;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    sent = { url, body: JSON.parse(String(init.body)), auth: new Headers(init.headers).get("authorization") };
    return new Response(JSON.stringify({ id: "gen_test", status: "queued" }), { status: 202 });
  }) as typeof fetch;
  const id = await submitRevana("veo-3.1-lite", { prompt: "p", duration: 8, image_url: undefined, end_image_url: null });
  assert.equal(id, "gen_test");
  assert.equal(sent!.url, "https://api.revana.si/v1/generations");
  assert.deepEqual(sent!.body, { model: "veo-3.1-lite", input: { prompt: "p", duration: 8 } });
  assert.equal(sent!.auth, `Bearer ${process.env.REVANA_API_KEY}`);

  // Provider errors surface Revana's own message.
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ error: { code: "invalid_input", message: "bad duration" } }), { status: 422 })) as typeof fetch;
  await assert.rejects(submitRevana("gemini-omni-1.2-flash", { prompt: "p" }), /bad duration/);

  console.log("check-server3: ok");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
