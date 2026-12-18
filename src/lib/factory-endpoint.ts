import { prisma } from "@/lib/db";

export const DEFAULT_FACTORY_URL = "http://127.0.0.1:8790";

export type FactoryNodeInfo = {
  id: string;
  name: string;
  url: string;
  ownerId: string | null;
  ownerName: string | null;
  updatedAt: Date;
};

/** Every Ad Factory computer that has announced itself, most recent first. */
export async function factoryNodes(): Promise<FactoryNodeInfo[]> {
  return prisma.factoryNode.findMany({ orderBy: { updatedAt: "desc" } }).catch(() => []);
}

/** A node id from a display name: "Studio PC 2" → "studio-pc-2". */
export function nodeIdOf(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "default"
  );
}

/**
 * The computer an Ad Factory call is for: `nodeId` (`?node=pc-1`) when given,
 * else the most recently announced one. null = nothing has announced yet.
 */
export async function factoryNode(nodeId?: string | null): Promise<FactoryNodeInfo | null> {
  const rows = await factoryNodes();
  if (!rows.length) return null;
  if (nodeId) return rows.find((r) => r.id === nodeId) ?? null;
  return rows[0];
}

/** Where calls go for that computer: the announced tunnel, else ADFACTORY_URL, else localhost. */
export async function factoryUrl(nodeId?: string | null): Promise<string> {
  const n = await factoryNode(nodeId);
  return (n?.url ?? process.env.ADFACTORY_URL ?? DEFAULT_FACTORY_URL).replace(/\/+$/, "");
}

export type NodeOwner = { id: string; name: string };

/** Announce (or update) a computer's tunnel URL. Existing nodes keep their owner. */
export async function announceNode(input: {
  id?: string;
  name?: string;
  url: string;
  owner?: NodeOwner | null;
}) {
  const name = (input.name || "").trim().slice(0, 60) || "Ad Factory";
  const id = nodeIdOf(input.id?.trim() || name);
  const url = input.url.trim();
  const existing = await prisma.factoryNode.findUnique({ where: { id } });
  if (existing) {
    // An unowned node (the legacy /api/factory/endpoint one) is claimed by whoever announces it.
    const claim = existing.ownerId == null && input.owner;
    return prisma.factoryNode.update({
      where: { id },
      data: {
        name,
        url,
        ...(claim ? { ownerId: input.owner!.id, ownerName: input.owner!.name } : {}),
      },
    });
  }
  return prisma.factoryNode.create({
    data: { id, name, url, ownerId: input.owner?.id ?? null, ownerName: input.owner?.name ?? null },
  });
}
