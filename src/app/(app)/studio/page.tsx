import Link from "next/link";
import { getSessionUser } from "@/lib/authz";
import { prisma } from "@/lib/db";
import { userProgress } from "@/lib/rewards";
import { MODEL_ACCENT, ModelGlyph } from "@/components/studio/model-glyph";
import { labelForGenModel, MODELS, type ModelSlug } from "@/lib/models/registry";
import { trackerCaps } from "@/lib/creatives";
import type { Prisma } from "@/generated/prisma/client";
import { CheckCircle2Icon, ClapperboardIcon, ListTodoIcon } from "lucide-react";

export const metadata = { title: "Studio — Peakfinity Studio" };

// Reverse map so a finished job can link back to the model that made it.
const SLUG_BY_GEN_MODEL = {
  // Retired Nano Banana 2 jobs show their successor's mark (not Veo's fallback).
  NANO_BANANA_2: "nano-banana-3",
  ...Object.fromEntries(
    (Object.keys(MODELS) as ModelSlug[]).map((slug) => [MODELS[slug].genModel, slug])
  ),
} as Record<string, ModelSlug | undefined>;

// One line a day, same for everyone, rotating at team midnight. Deliberately
// short — a long quote is a wall between you and the work.
const QUOTES = [
  "The work you ship today is the proof. Everything else is opinion.",
  "Volume beats perfection. Perfection is a story you tell yourself to delay volume.",
  "You are not behind. You are early in a long game — play the long version.",
  "A hook is a promise. Make it in three seconds or don't make it.",
  "Nobody remembers the ad that looked like the other nine.",
  "Done and live teaches you more than perfect and unposted.",
  "Every winner started as a clip somebody was embarrassed to upload.",
  "Small daily reps compound into taste no one can copy.",
  "If it feels safe, it's probably already running.",
  "Cut the first two seconds and the ad gets twice as good.",
  "You don't need more ideas. You need the next one made.",
  "The algorithm rewards clarity. Confused viewers scroll.",
  "Make it for one person. Everyone else is a bonus.",
  "Momentum is a skill. So is starting when the last one flopped.",
  "Show the product twice. Believe the offer once.",
  "The best creative is the one your team can beat next week.",
];

const OPEN_STATUSES = ["SCRIPTING", "EDITING", "NEEDS_REVIEW", "NEEDS_REVISION"] as const;

const STATUS_COPY: Record<string, { label: string; dot: string }> = {
  COMPLETED: { label: "Ready", dot: "bg-emerald-400" },
  IN_PROGRESS: { label: "Generating", dot: "bg-amber-400" },
  IN_QUEUE: { label: "Queued", dot: "bg-amber-400" },
  FAILED: { label: "Failed", dot: "bg-rose-400" },
  CANCELLED: { label: "Cancelled", dot: "bg-muted-foreground" },
};

const WEEK_MS = 7 * 86_400_000;
// Team clock is UTC+8 (Manila) — same convention as rewards and the Omni tracker.
const TEAM_SHIFT_MS = 8 * 3_600_000;

function teamNow() {
  return new Date(Date.now() + TEAM_SHIFT_MS);
}

function greetingFor(hour: number): string {
  if (hour < 5) return "Still up";
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

function quoteFor(day: number): string {
  return QUOTES[day % QUOTES.length];
}

/** Short relative stamp — "just now", "12m ago", "3h ago", "6d ago". */
function ago(date: Date): string {
  const mins = Math.max(0, Math.round((Date.now() - date.getTime()) / 60_000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

/** 2.5 not 2.50; whole numbers stay whole. */
function formatPoints(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

export default async function StudioPage() {
  const me = await getSessionUser();
  // The app shell redirects when there's no session; this keeps types honest.
  if (!me) return null;

  const now = teamNow();
  const dayNumber = Math.floor(now.getTime() / 86_400_000);
  const dateLabel = now.toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });

  // Same own-rows rule as the tracker API: linked to me, created by me, or a
  // legacy name-only row whose editor column matches my name.
  const ownBriefs: Prisma.CreativeWhereInput = {
    archivedAt: null,
    OR: [
      { editorUserId: me.id },
      { createdById: me.id },
      { AND: [{ editorUserId: null }, { editor: { equals: me.name, mode: "insensitive" } }] },
    ],
  };

  const [progress, jobsTotal, weekJobs, briefsOpen, recent, projects] = await Promise.all([
    userProgress(me.id).catch(() => null),
    prisma.job.count({ where: { userId: me.id } }).catch(() => 0),
    prisma.job
      .findMany({
        where: { userId: me.id, createdAt: { gte: new Date(Date.now() - WEEK_MS) } },
        select: { createdAt: true },
      })
      .catch(() => []),
    me.name
      ? prisma.creative
          .count({ where: { ...ownBriefs, status: { in: [...OPEN_STATUSES] } } })
          .catch(() => 0)
      : Promise.resolve(0),
    prisma.job
      .findMany({
        where: { userId: me.id },
        orderBy: { createdAt: "desc" },
        take: 3,
        select: { id: true, model: true, prompt: true, status: true, input: true, createdAt: true },
      })
      .catch(() => []),
    prisma.omniProject.findMany({ where: { userId: me.id }, select: { id: true } }).catch(() => []),
  ]);

  // Seven columns ending today, bucketed in team time so a 1am upload lands on
  // the right day.
  const dayKey = (d: Date) => new Date(d.getTime() + TEAM_SHIFT_MS).toISOString().slice(0, 10);
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(Date.now() - (6 - i) * 86_400_000);
    return {
      key: dayKey(d),
      label: new Date(d.getTime() + TEAM_SHIFT_MS).toLocaleDateString("en-GB", {
        weekday: "short",
        timeZone: "UTC",
      }),
      today: i === 6,
    };
  });
  const perDay = new Map(days.map((d) => [d.key, 0]));
  for (const job of weekJobs) {
    const key = dayKey(job.createdAt);
    if (perDay.has(key)) perDay.set(key, (perDay.get(key) ?? 0) + 1);
  }
  const dayCounts = days.map((d) => ({ ...d, count: perDay.get(d.key) ?? 0 }));
  const maxDay = Math.max(1, ...dayCounts.map((d) => d.count));
  const jobsWeek = weekJobs.length;

  const firstName = (me.name ?? me.email).split(/[\s@]/)[0];
  // Editors have no tracker page (it redirects them back here), so their
  // briefs tile is a count, not a link.
  const canOpenTracker = trackerCaps(me).tier !== "editor";
  const hour = now.getUTCHours();
  const level = progress?.level ?? 1;
  const pct = progress?.pct ?? 0;
  const ring = 2 * Math.PI * 42;

  // A generation row points at its Omni project, or at the model that made it.
  const slugFor = (model: string): ModelSlug | "omni-zone" | "muse-zone" =>
    model === "OMNI_FLASH"
      ? "omni-zone"
      : model === "MUSE_VIDEO_2"
        ? "muse-zone"
        : (SLUG_BY_GEN_MODEL[model] ?? "veo-3");
  const accentFor = (model: string) =>
    model === "OMNI_FLASH" || model === "MUSE_VIDEO_2"
      ? MODEL_ACCENT.WORKSPACE
      : MODEL_ACCENT[MODELS[SLUG_BY_GEN_MODEL[model] ?? "veo-3"].type];
  const modelLabel = (model: string) =>
    model === "OMNI_FLASH"
      ? "Omni Zone"
      : model === "MUSE_VIDEO_2"
        ? "Muse Zone"
        : labelForGenModel(model);
  // A row opens the generation itself; an Omni clip opens its project instead,
  // unless that project was deleted (clips outlive it in the Library).
  const projectIds = new Set(projects.map((p) => p.id));
  const hrefFor = (job: { id: string; model: string; input: unknown }) => {
    const projectId = (job.input as { projectId?: unknown } | null)?.projectId;
    return typeof projectId === "string" && projectIds.has(projectId)
      ? `/${job.model === "MUSE_VIDEO_2" ? "muse" : "omni"}/${projectId}`
      : `/jobs/${job.id}`;
  };

  return (
    <div className="space-y-5">
      <header className="studio-hero">
        <p className="label-mono mb-2">{dateLabel} · Manila</p>
        <h1 className="text-display text-4xl leading-[1.05] sm:text-5xl">
          {greetingFor(hour)}, {firstName}.
        </h1>
        <p className="mt-3 max-w-xl text-muted-foreground">
          {briefsOpen > 0
            ? `${briefsOpen} brief${briefsOpen === 1 ? "" : "s"} still in flight. Pick a model on the left and keep it moving.`
            : jobsWeek > 0
              ? "Nothing waiting on you. Pick a model on the left and start the next one."
              : "A clean slate. Pick a model on the left, or open Omni Zone to build a clip from a prompt."}
        </p>
      </header>

      {/* ─── Stats ─── */}
      <div className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        <section
          className="dash-tile glass-accent relative overflow-hidden rounded-2xl border bg-card p-4"
          style={{ "--tint": MODEL_ACCENT.WORKSPACE, "--i": 0 } as React.CSSProperties}
        >
          <p className="label-mono">Level</p>
          <div className="mt-2 flex items-center gap-3.5">
            <span className="dash-ring relative grid size-[70px] shrink-0 place-items-center">
              <svg viewBox="0 0 96 96" className="absolute inset-0 size-full -rotate-90">
                <circle
                  cx="48"
                  cy="48"
                  r="42"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="6"
                  className="opacity-15"
                />
                <circle
                  cx="48"
                  cy="48"
                  r="42"
                  fill="none"
                  stroke="rgb(var(--tint))"
                  strokeWidth="6"
                  strokeLinecap="round"
                  strokeDasharray={ring}
                  style={{ "--full": ring, "--off": ring * (1 - pct / 100) } as React.CSSProperties}
                />
              </svg>
              <span className="text-display text-xl leading-none">{level}</span>
            </span>
            <div className="min-w-0">
              <p className="whitespace-nowrap text-sm font-medium">
                {progress?.tier ?? "Bronze"}
                {progress?.prestige ? ` · P${progress.prestige}` : ""}
              </p>
              <p className="mt-0.5 whitespace-nowrap font-mono text-xs text-muted-foreground">
                {progress?.canPrestige
                  ? "Max — ready to prestige"
                  : `${progress?.into ?? 0}/${progress?.needed ?? 5} XP`}
              </p>
              <p className="mt-1 whitespace-nowrap font-mono text-xs text-muted-foreground">
                {formatPoints(progress?.points ?? 0)} pts
              </p>
            </div>
          </div>
        </section>

        <StatTile
          i={1}
          icon={<ClapperboardIcon className="size-4" />}
          accent={MODEL_ACCENT.VIDEO}
          label="Generations"
          value={jobsTotal}
          sub={jobsWeek ? `${jobsWeek} in the last 7 days` : "none in the last 7 days"}
        />
        <StatTile
          i={2}
          icon={<CheckCircle2Icon className="size-4" />}
          accent={MODEL_ACCENT.IMAGE}
          label="Approved"
          value={progress?.approvals ?? 0}
          sub="counted toward your level"
        />
        <StatTile
          i={3}
          icon={<ListTodoIcon className="size-4" />}
          accent="255 158 176"
          label="Briefs in flight"
          value={briefsOpen}
          sub={
            briefsOpen
              ? canOpenTracker
                ? "open in your tracker"
                : "assigned to you"
              : "all clear right now"
          }
          href={canOpenTracker ? "/tracker" : undefined}
        />
      </div>

      {/* ─── Recent work + the daily line ─── */}
      <div className="grid gap-3.5 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <section className="rounded-2xl border bg-card">
          <div className="flex items-center justify-between gap-2 px-4 pt-3.5">
            <p className="label-mono">Recent work</p>
            <Link
              href="/library"
              className="rounded-full px-2 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              All generations
            </Link>
          </div>
          {recent.length === 0 ? (
            <div className="px-4 py-8 text-center">
              <p className="text-sm text-muted-foreground">
                Nothing generated yet — your first clip shows up here.
              </p>
              <Link
                href="/omni"
                className="mt-3 inline-flex items-center rounded-full border bg-background/40 px-3.5 py-1.5 text-sm font-medium transition-colors hover:bg-accent"
              >
                Open Omni Zone
              </Link>
            </div>
          ) : (
            <ul className="mt-2 divide-y divide-border/60">
              {recent.map((job) => {
                const status = STATUS_COPY[job.status] ?? {
                  label: job.status,
                  dot: "bg-muted-foreground",
                };
                return (
                  <li key={job.id}>
                    <Link
                      href={hrefFor(job)}
                      className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-accent/40"
                      style={{ "--tint": accentFor(job.model) } as React.CSSProperties}
                    >
                      <ModelGlyph
                        slug={slugFor(job.model)}
                        className="glass-glyph size-9 shrink-0"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm">{job.prompt}</span>
                        <span className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                          {modelLabel(job.model)} · {ago(job.createdAt)}
                          <span className={`inline-block size-1.5 rounded-full ${status.dot}`} />
                          {status.label}
                        </span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="dash-quote glass-accent relative flex flex-col justify-between overflow-hidden rounded-2xl border bg-card p-5">
          <div>
            <p className="label-mono">Today&apos;s note</p>
            <blockquote className="text-display mt-2.5 text-lg leading-snug">
              “{quoteFor(dayNumber)}”
            </blockquote>
          </div>
          <p className="mt-4 text-xs text-muted-foreground/80">A new line every morning.</p>
        </section>
      </div>

      {/* ─── The week, at a glance ─── */}
      <section className="dash-week rounded-2xl border bg-card p-4">
        <div className="flex items-baseline justify-between gap-2">
          <p className="label-mono">Generations · last 7 days</p>
          <p className="font-mono text-xs text-muted-foreground">{jobsWeek} total</p>
        </div>
        {jobsWeek === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">
            No clips this week yet — the first one today starts the streak.
          </p>
        ) : (
          <div
            className="mt-3 flex items-end gap-1.5"
            role="img"
            aria-label={`${jobsWeek} generations in the last 7 days`}
          >
            {dayCounts.map((d, i) => (
              <div key={d.key} className="flex min-w-0 flex-1 flex-col items-center gap-1.5">
                <span className="font-mono text-[10px] leading-none text-muted-foreground">
                  {d.count || ""}
                </span>
                <span
                  className="dash-bar w-full rounded-md"
                  style={
                    {
                      "--h": `${Math.max(6, Math.round((d.count / maxDay) * 100))}%`,
                      "--i": i,
                    } as React.CSSProperties
                  }
                />
                <span
                  className={`text-[10px] leading-none ${d.today ? "font-medium text-foreground" : "text-muted-foreground"}`}
                >
                  {d.today ? "Today" : d.label}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

/** One number, one label, one line of context. */
function StatTile({
  i,
  icon,
  accent,
  label,
  value,
  sub,
  href,
}: {
  i: number;
  icon: React.ReactNode;
  accent: string;
  label: string;
  value: number;
  sub: string;
  href?: string;
}) {
  const body = (
    <>
      <div className="flex items-center justify-between gap-2">
        <p className="label-mono">{label}</p>
        <span className="glass-glyph grid size-7 shrink-0 place-items-center rounded-lg border">
          {icon}
        </span>
      </div>
      <p className="text-display mt-1 text-3xl leading-none tabular-nums">{value}</p>
      <p className="mt-1.5 truncate text-xs text-muted-foreground">{sub}</p>
    </>
  );
  const style = { "--tint": accent, "--i": i } as React.CSSProperties;
  return href ? (
    <Link
      href={href}
      className="dash-tile glass-accent lift relative overflow-hidden rounded-2xl border bg-card p-4"
      style={style}
    >
      {body}
    </Link>
  ) : (
    <section
      className="dash-tile glass-accent relative overflow-hidden rounded-2xl border bg-card p-4"
      style={style}
    >
      {body}
    </section>
  );
}
