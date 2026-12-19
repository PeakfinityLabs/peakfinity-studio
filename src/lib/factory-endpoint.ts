import { prisma } from "@/lib/db";

export const DEFAULT_FACTORY_URL = "http://127.0.0.1:8790";

/**
 * The Ad Factory runs on one central VPS (tools/factory/server.py), reached at
 * the https URL it announces (POST /api/factory/nodes) — never on an editor's
 * PC. Falls back to ADFACTORY_URL, then localhost for local development.
 */
export const FACTORY_NODE_ID = "vps";

export async function factoryUrl(): Promise<string> {
  const row = await prisma.factoryNode
    .findUnique({ where: { id: FACTORY_NODE_ID } })
    .catch(() => null);
  return (row?.url ?? process.env.ADFACTORY_URL ?? DEFAULT_FACTORY_URL).replace(/\/+$/, "");
}

/** The shared key the VPS accepts as x-factory-key on mutating calls (null = none set). */
export async function factoryKey(): Promise<string | null> {
  const row = await prisma.factoryNode
    .findUnique({ where: { id: FACTORY_NODE_ID }, select: { secret: true } })
    .catch(() => null);
  return row?.secret ?? process.env.FACTORY_KEY ?? null;
}

/** Announce the VPS URL + its shared key (the VPS calls this with an admin token). */
export async function announceFactory(url: string, name = "Ad Factory", secret?: string) {
  return prisma.factoryNode.upsert({
    where: { id: FACTORY_NODE_ID },
    create: { id: FACTORY_NODE_ID, name, url, secret },
    update: secret ? { name, url, secret } : { name, url },
  });
}
