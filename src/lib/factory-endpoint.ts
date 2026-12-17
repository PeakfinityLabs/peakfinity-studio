import { prisma } from "@/lib/db";

export const DEFAULT_FACTORY_URL = "http://127.0.0.1:8790";

/**
 * Where the Ad Factory is: the URL its start script last advertised (a public
 * tunnel to the operator's computer — the only way Render and an https page
 * like Studio can reach it), else ADFACTORY_URL, else localhost.
 */
export async function factoryUrl(): Promise<string> {
  const row = await prisma.factoryEndpoint
    .findUnique({ where: { id: "current" } })
    .catch(() => null);
  return (row?.url ?? process.env.ADFACTORY_URL ?? DEFAULT_FACTORY_URL).replace(/\/+$/, "");
}
