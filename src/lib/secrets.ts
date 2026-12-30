import "server-only";
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { prisma } from "@/lib/db";

/**
 * Admin-manageable secrets. Each resolves DB-override → env fallback, so
 * existing env-based keys keep working and admins can swap values from the
 * dashboard without a redeploy. Values are encrypted at rest with a key
 * derived from AUTH_SECRET (env-only), so a DB-only leak can't expose them.
 */

export type SecretName =
  | "FAL_KEY"
  | "ANTHROPIC_API_KEY"
  | "ELEVENLABS_API_KEY"
  | "RESEND_API_KEY"
  | "VEO_API_KEY"
  | "OMNI_FLASH_API_KEY"
  | "OMNI_FLASH_1_2_API_KEY"
  | "MWAPI_API_KEY"
  | "REVANA_API_KEY"
  | "GEMINI_API_KEY"
  | "KLING_API_KEY";

export const SECRET_CATALOG: { name: SecretName; label: string; help: string }[] = [
  { name: "FAL_KEY", label: "fal.ai", help: "Image & video generation (GPT Image, Kling, Seedance)" },
  { name: "ANTHROPIC_API_KEY", label: "Anthropic (Claude)", help: "Prompt optimizer" },
  { name: "ELEVENLABS_API_KEY", label: "ElevenLabs", help: "Voice cloning, import & swap" },
  { name: "RESEND_API_KEY", label: "Resend", help: "Password-reset emails (optional)" },
  { name: "VEO_API_KEY", label: "Veo 3.1 Lite (omnirouter)", help: "Veo studio model — api.webinhour.com" },
  { name: "OMNI_FLASH_API_KEY", label: "Omni Flash 1.1 (omnirouter)", help: "Omni Zone generations — api.webinhour.com" },
  { name: "OMNI_FLASH_1_2_API_KEY", label: "Omni Flash 1.2 + 1.2 VP (omnirouter)", help: "Omni Zone models 1.2 and 1.2 VP — one key covers both" },
  { name: "REVANA_API_KEY", label: "Revana (Server 3)", help: "Server 3 — Nano Banana 3, Omni 1.1 / 1.2 and Veo 3.1 Lite via api.revana.si" },
  { name: "MWAPI_API_KEY", label: "MWAPI (Claude)", help: "Overlay Studio planner — Claude Sonnet via api.mwapi.dev" },
  { name: "GEMINI_API_KEY", label: "Gemini (Video QA)", help: "Video QA watch + listen pass — Gemini 4 Neon via omnirouter.li" },
  { name: "KLING_API_KEY", label: "Kling 4.5 (omnirouter)", help: "Kling 4.5 studio model — api.webinhour.com" },
];

const CATALOG_NAMES = new Set(SECRET_CATALOG.map((s) => s.name));
export function isSecretName(name: string): name is SecretName {
  return CATALOG_NAMES.has(name as SecretName);
}

// ─── Encryption (AES-256-GCM, key derived from AUTH_SECRET) ──────────────────
function encryptionKey(): Buffer {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is required to encrypt/decrypt app secrets");
  // Fixed salt is fine: AUTH_SECRET is the entropy source and never leaves env.
  return scryptSync(secret, "peakfinity-app-secrets-v1", 32);
}

function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString("base64");
}

function decrypt(encoded: string): string {
  const raw = Buffer.from(encoded, "base64");
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(12, 28);
  const data = raw.subarray(28);
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

// ─── Resolution with a short in-memory cache ─────────────────────────────────
// Keyed per secret name; caches the resolved value (or null) so a swap in the
// dashboard takes effect within TTL without re-querying on every call.
type CacheEntry = { value: string | null; expires: number };
const cache = new Map<SecretName, CacheEntry>();
const TTL_MS = 20_000;

export function bustSecretCache(name?: SecretName): void {
  if (name) cache.delete(name);
  else cache.clear();
}

/** DB-override → env fallback. Returns undefined when neither is set. */
export async function getSecret(name: SecretName): Promise<string | undefined> {
  const cached = cache.get(name);
  if (cached && cached.expires > Date.now()) {
    return cached.value ?? process.env[name] ?? undefined;
  }
  let dbValue: string | null = null;
  try {
    // An active titled key (Admin → API keys → extra keys) beats the default.
    const slot = await prisma.apiKeySlot.findFirst({ where: { secret: name, active: true } });
    const row = slot ? null : await prisma.appSecret.findUnique({ where: { name } });
    if (slot) dbValue = decrypt(slot.valueEncrypted);
    else if (row) dbValue = decrypt(row.valueEncrypted);
  } catch {
    // DB unavailable or decrypt failed — fall back to env rather than break.
  }
  cache.set(name, { value: dbValue, expires: Date.now() + TTL_MS });
  return dbValue ?? process.env[name] ?? undefined;
}

// ─── Extra titled keys per secret ────────────────────────────────────────────

export async function addKeySlot(secret: SecretName, title: string, value: string, byEmail: string) {
  const slot = await prisma.apiKeySlot.create({
    data: { secret, title, valueEncrypted: encrypt(value), createdByEmail: byEmail },
    select: { id: true },
  });
  return slot.id;
}

/** Makes one extra key the live one for its secret; null = back to the default key. */
export async function activateKeySlot(secret: SecretName, slotId: string | null) {
  await prisma.$transaction([
    prisma.apiKeySlot.updateMany({ where: { secret }, data: { active: false } }),
    ...(slotId ? [prisma.apiKeySlot.updateMany({ where: { id: slotId, secret }, data: { active: true } })] : []),
  ]);
  bustSecretCache(secret);
}

export async function deleteKeySlot(slotId: string) {
  const slot = await prisma.apiKeySlot.delete({ where: { id: slotId } });
  if (isSecretName(slot.secret)) bustSecretCache(slot.secret);
}

export async function setSecret(name: SecretName, value: string, byEmail: string): Promise<void> {
  const valueEncrypted = encrypt(value);
  await prisma.appSecret.upsert({
    where: { name },
    create: { name, valueEncrypted, updatedByEmail: byEmail },
    update: { valueEncrypted, updatedByEmail: byEmail },
  });
  bustSecretCache(name);
}

/** Removes the DB override, reverting to the env value. */
export async function clearSecret(name: SecretName): Promise<void> {
  await prisma.appSecret.deleteMany({ where: { name } });
  bustSecretCache(name);
}

export type KeySlotStatus = { id: string; title: string; hint: string; active: boolean; createdAt: string };

export type SecretStatus = {
  slots: KeySlotStatus[];
  name: SecretName;
  label: string;
  help: string;
  source: "database" | "environment" | "unset";
  hint: string | null; // masked last-4, never the full value
  updatedByEmail: string | null;
  updatedAt: string | null;
};

/** Masked status for every catalog secret — never returns raw values. */
export async function getSecretStatuses(): Promise<SecretStatus[]> {
  const [rows, slots] = await Promise.all([
    prisma.appSecret.findMany(),
    prisma.apiKeySlot.findMany({ orderBy: { createdAt: "asc" } }),
  ]);
  const byName = new Map(rows.map((r) => [r.name, r]));
  const hintOf = (enc: string) => {
    try {
      return `…${decrypt(enc).slice(-4)}`;
    } catch {
      return "unreadable";
    }
  };
  return SECRET_CATALOG.map(({ name, label, help }) => {
    const row = byName.get(name);
    let source: SecretStatus["source"] = "unset";
    let value: string | undefined;
    if (row) {
      source = "database";
      try {
        value = decrypt(row.valueEncrypted);
      } catch {
        value = undefined;
      }
    } else if (process.env[name]) {
      source = "environment";
      value = process.env[name];
    }
    return {
      slots: slots
        .filter((s) => s.secret === name)
        .map((s) => ({ id: s.id, title: s.title, hint: hintOf(s.valueEncrypted), active: s.active, createdAt: s.createdAt.toISOString() })),
      name,
      label,
      help,
      source,
      hint: value ? `…${value.slice(-4)}` : null,
      updatedByEmail: row?.updatedByEmail ?? null,
      updatedAt: row?.updatedAt.toISOString() ?? null,
    };
  });
}
