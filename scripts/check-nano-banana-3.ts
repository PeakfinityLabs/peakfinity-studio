// Self-check for Nano Banana 3 on Revana: request body, cost estimate, and the
// settle path that downloads every image. Fake Revana + fake fal + stub DB.
//   REVANA_API_KEY=x DATABASE_URL=postgres://x:x@127.0.0.1:1/x npx tsx --conditions=react-server scripts/check-nano-banana-3.ts
import assert from "node:assert/strict";
import type { PrismaClient } from "../src/generated/prisma/client";
import type * as Registry from "../src/lib/models/registry";
import type * as Server3 from "../src/lib/server3";

// lib/db reuses globalThis.prisma outside production, so this stub stands in for
// the database: it grants the settle claim and records what completeJob writes.
type Written = { url: string; contentType: string; width?: number };
const writes: { assets: Written[]; cost?: number; usage?: unknown } = { assets: [] };
const job = {
  id: "job1",
  userId: "u1",
  model: "NANO_BANANA_3",
  type: "IMAGE",
  estimatedCostCents: 7,
  input: {},
};
const stub = {
  $executeRaw: async () => 1,
  job: {
    updateMany: async (a: { data: { estimatedCostCents?: number } }) => {
      if (a.data.estimatedCostCents !== undefined) writes.cost = a.data.estimatedCostCents;
      return { count: 1 };
    },
    findUniqueOrThrow: async () => job,
    findUnique: async () => job,
    update: async () => job,
  },
  asset: { createMany: (a: { data: Written[] }) => ((writes.assets = a.data), a) },
  usageEvent: { create: (a: { data: unknown }) => ((writes.usage = a.data), a) },
  $transaction: async (ops: unknown[]) => ops,
};
(globalThis as unknown as { prisma: unknown }).prisma = stub as unknown as PrismaClient;

async function main() {
  let sent: { model: string; input: Record<string, unknown> } | null = null;
  const downloads: string[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url === "https://api.revana.si/v1/generations") {
      sent = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ id: "gen_nb3", status: "queued" }), { status: 202 });
    }
    if (url.endsWith("/generations/gen_nb3")) {
      return Response.json({
        id: "gen_nb3",
        status: "succeeded",
        cost_usd: 0.07,
        output: { urls: ["https://x/1", "https://x/2"], width: 1536, height: 2752 },
        error: null,
      });
    }
    const m = url.match(/\/generations\/gen_nb3\/content(\/\d+)?$/);
    if (m) {
      assert.equal(
        new Headers(init?.headers).get("authorization"),
        `Bearer ${process.env.REVANA_API_KEY}`
      );
      return new Response(null, {
        status: 302,
        headers: { location: `https://r2.example/img${m[1] ?? "/1"}.png` },
      });
    }
    if (url.startsWith("https://r2.example/")) {
      assert.equal(
        new Headers(init?.headers).get("authorization"),
        null,
        "no auth header on the signed URL"
      );
      downloads.push(url);
      return new Response(new Uint8Array([137, 80, 78, 71]), {
        headers: { "content-type": "image/png" },
      });
    }
    if (url.includes("rest.fal.ai/storage/upload/initiate")) {
      const n = downloads.length;
      return Response.json({
        upload_url: `https://fal-upload.example/${n}`,
        file_url: `https://v3.fal.media/nb3-${n}.png`,
      });
    }
    if (url.startsWith("https://fal-upload.example/")) return new Response(null, { status: 200 });
    throw new Error(`unexpected fetch ${url}`);
  }) as typeof fetch;

  // Imported after the stubs: lib/db reads globalThis.prisma and the fal client
  // captures fetch when they first load.
  const { MODELS }: typeof Registry = await import("../src/lib/models/registry");
  const { refreshRevanaJob, REVANA_MODELS, submitRevana }: typeof Server3 =
    await import("../src/lib/server3");

  const def = MODELS["nano-banana-3"];
  assert.equal(def.provider, "revana");
  assert.equal(def.resolveEndpoint({}), "revana/nano-banana-3");

  // Revana list price, rounded up to a whole cent per job.
  const cost = (p: Record<string, unknown>) =>
    def.estimateCostCents(def.schema.parse({ prompt: "p", ...p }) as Record<string, unknown>);
  assert.equal(cost({}), 3);
  assert.equal(cost({ resolution: "2K" }), 4);
  assert.equal(cost({ resolution: "2K", num_images: 2 }), 7);
  assert.equal(cost({ resolution: "4K", num_images: 4 }), 17);

  // Only Revana's fields reach the request (unknown fields are refused there).
  const params = def.toFalInput(
    def.schema.parse({ prompt: "a cup", resolution: "2K", aspect_ratio: "9:16" }) as Record<
      string,
      unknown
    >
  );
  assert.deepEqual(params, {
    prompt: "a cup",
    num_images: 1,
    aspect_ratio: "9:16",
    resolution: "2K",
  });
  assert.throws(() => def.schema.parse({ prompt: "p", resolution: "0.5K" }));
  assert.throws(() => def.schema.parse({ prompt: "p", aspect_ratio: "auto" }));

  assert.equal(await submitRevana(REVANA_MODELS["nano-banana-3"], params), "gen_nb3");
  assert.deepEqual(sent, { model: "nano-banana-3", input: params });

  // Settle: both images are downloaded (/content and /content/2) and saved as image assets.
  await refreshRevanaJob({
    id: "job1",
    status: "IN_PROGRESS",
    falRequestId: "gen_nb3",
    input: { endpoint: "revana/nano-banana-3", params },
  });
  assert.deepEqual(downloads, ["https://r2.example/img/1.png", "https://r2.example/img/2.png"]);
  assert.equal(writes.cost, 7, "Revana's real cost replaces the estimate");
  assert.deepEqual(
    writes.assets.map((a) => [a.url, a.contentType, a.width]),
    [
      ["https://v3.fal.media/nb3-1.png", "image/png", 1536],
      ["https://v3.fal.media/nb3-2.png", "image/png", 1536],
    ]
  );
  assert.ok(writes.usage, "a usage event is recorded");

  console.log("check-nano-banana-3: ok");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
