import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/authz";
import { prisma } from "@/lib/db";
import { MainNav } from "@/components/app/main-nav";
import { ThemeToggle } from "@/components/app/theme-toggle";
import { LevelBar } from "@/components/rewards/level-bar";
import { userProgress } from "@/lib/rewards";
import { trackerCaps } from "@/lib/creatives";
import { SignOutItem } from "@/components/app/sign-out-item";
import { Wordmark } from "@/components/brand/wordmark";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Toaster } from "@/components/ui/sonner";

function initials(nameOrEmail: string): string {
  const name = nameOrEmail.split("@")[0];
  const parts = name.split(/[.\s_-]+/).filter(Boolean);
  return (parts[0]?.[0] ?? "?").concat(parts[1]?.[0] ?? "").toUpperCase();
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // Read fresh from the DB, not the JWT — an admin may have just changed status.
  const me = await getSessionUser();
  if (!me) redirect("/login");
  if (me.status !== "APPROVED") redirect("/pending");

  const isAdmin = me.role === "ADMIN";
  const [pendingCount, progress] = await Promise.all([
    isAdmin ? prisma.user.count({ where: { status: "PENDING" } }) : 0,
    // The level bar must never take the app down with it.
    userProgress(me.id).catch((error) => {
      console.error("[rewards] level bar:", error instanceof Error ? error.message : error);
      return null;
    }),
  ]);
  const displayName = me.name ?? me.email;

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-40 border-b border-border/70 bg-background/80 backdrop-blur-xl">
        <div className="mx-auto flex h-16 w-full max-w-7xl items-center gap-4 px-4">
          <div className="shrink-0">
            <Wordmark />
          </div>
          <div className="ml-2 min-w-0 flex-1">
            <MainNav isAdmin={isAdmin} showTracker={trackerCaps(me).tier !== "editor"} pendingCount={pendingCount} />
          </div>
          <div className="flex shrink-0 items-center gap-3">
            <ThemeToggle />
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <button className="flex items-center gap-2 rounded-full border bg-card/60 py-1 pr-3 pl-1 text-sm transition-colors hover:bg-accent">
                    <span className="flex h-7 w-7 items-center justify-center rounded-full bg-secondary text-xs font-medium">
                      {initials(displayName)}
                    </span>
                    <span className="max-w-32 truncate">{displayName}</span>
                  </button>
                }
              />
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuGroup>
                  <DropdownMenuLabel className="flex flex-col gap-0.5">
                    <span className="font-medium">
                      {me.name}
                      {isAdmin ? (
                        <span className="ml-1.5 text-xs text-muted-foreground">Admin</span>
                      ) : null}
                    </span>
                    {me.jobTitle ? (
                      <span className="text-xs font-normal text-muted-foreground">
                        {me.jobTitle}
                      </span>
                    ) : null}
                    <span className="font-mono text-xs font-normal text-muted-foreground">
                      {me.email}
                    </span>
                  </DropdownMenuLabel>
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuItem render={<Link href="/account" />}>API tokens</DropdownMenuItem>
                <SignOutItem />
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </header>
      {progress && <LevelBar progress={progress} href="/store" />}
      <main className={`mx-auto w-full max-w-6xl flex-1 px-4 ${progress ? "pt-4 pb-10" : "py-10"}`}>{children}</main>
      <Toaster />
    </div>
  );
}
