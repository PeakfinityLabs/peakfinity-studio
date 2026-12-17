"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { fetchJson } from "@/lib/http";

type QueueItem = {
  id: string;
  name: string;
  status: string;
  created: string;
  lines?: unknown[];
  files?: string[];
};

/** Ad Factory workspace tab: embedded board (local) + queue + the API an editor's AI can call. */
export function FactoryPanel({ factoryUrl, baseUrl }: { factoryUrl: string; baseUrl: string }) {
  const [queue, setQueue] = useState<QueueItem[] | null>(null);
  const [online, setOnline] = useState<boolean | null>(null);
  const [frameOk, setFrameOk] = useState<boolean | null>(null);

  const load = useCallback(async () => {
    try {
      const q = await fetchJson<QueueItem[]>("/api/factory/queue");
      setQueue(q);
      setOnline(true);
    } catch {
      setQueue([]);
      setOnline(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 10_000);
    return () => clearInterval(t);
  }, [load]);

  const copy = (text: string) => {
    void navigator.clipboard.writeText(text);
    toast.success("Copied");
  };

  const api = `${baseUrl}/api/factory`;
  const docs = `Base: ${api}
Header: Authorization: Bearer pst_…   (create a token on the Account page; the same token works for Omni Zone)

GET  ${api}/queue              → queued ads: [{ id, name, status, created, lines, files }]
GET  ${api}/jobs               → running factory jobs + log tail
GET  ${api}/board              → rendered videos with here.now links
GET  ${api}/notes?url=<here.now url> → review notes on a cut

POST ${api}/split              JSON: { "script": "**Host:** line\\n**Contestant:** line" }
                               → [{ section, speaker, who, line }]
POST ${api}/intake             JSON: { "name", "files": [..3 file names..], "product", "brief",
                                       "script", "lines" (optional — from /split), "editor",
                                       "style_url" | "style_file" }
                               → the queued item
POST ${api}/names              JSON: { "script", "name", "editor" } → hooks/body/cta + file names
POST ${api}/run                JSON: { "batch", "ad", "action": "generate"|"render"|"publish" }`;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,420px)]">
      <div className="space-y-6">
        <Card>
          <CardHeader className="flex flex-row items-center gap-3">
            <CardTitle className="text-display text-lg">Ad Factory</CardTitle>
            <span
              className={`ml-auto rounded-full border px-2 py-0.5 text-xs ${
                online ? "border-primary/50 text-primary" : "border-destructive/50 text-destructive"
              }`}
            >
              {online === null ? "checking…" : online ? "online" : "offline"}
            </span>
          </CardHeader>
          <CardContent className="space-y-4">
            <iframe
              src={factoryUrl}
              title="Ad Factory"
              onLoad={() => setFrameOk(true)}
              className="h-[78vh] w-full rounded-lg border bg-background"
            />
            <p className="text-xs text-muted-foreground">
              {frameOk === false || online === false
                ? "Blank panel? Start the Ad Factory on the studio machine: py -3.13 tools/factory/server.py (port 8790)."
                : `Runs from ${factoryUrl} on the studio machine.`}
            </p>
          </CardContent>
        </Card>
      </div>

      <div className="space-y-6">
        <Card>
          <CardHeader className="flex flex-row items-center gap-3">
            <CardTitle className="text-display text-lg">Queue</CardTitle>
            <Button size="sm" variant="outline" className="ml-auto" onClick={() => void load()}>
              Refresh
            </Button>
          </CardHeader>
          <CardContent>
            {queue === null ? (
              <p className="text-sm text-muted-foreground">Loading…</p>
            ) : queue.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {online
                  ? "Queue is empty."
                  : "Factory offline — start tools/factory/server.py on the studio machine."}
              </p>
            ) : (
              <ul className="divide-y rounded-lg border">
                {queue.slice(0, 12).map((q) => (
                  <li key={q.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                    <span className="min-w-0 truncate">{q.name || q.id}</span>
                    <span className="ml-auto shrink-0 rounded-full border px-2 py-0.5 text-xs text-muted-foreground">
                      {q.status}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <Button size="sm" variant="outline" className="mt-3" onClick={() => copy(api)}>
              Copy API base URL
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-display text-lg">API for your AI</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Paste this reference into Claude Code, Codex or any tool that can make HTTP calls.
              Create a personal token on the Account page and send it as{" "}
              <code className="font-mono text-xs">Authorization: Bearer pst_…</code>.
            </p>
            <pre className="overflow-x-auto rounded-lg bg-muted p-3 font-mono text-[11px] leading-relaxed">
              {docs}
            </pre>
            <Button size="sm" variant="outline" onClick={() => copy(docs)}>
              Copy API reference
            </Button>
            <p className="text-xs text-muted-foreground">
              Tokens are managed on the{" "}
              <a className="underline" href="/account">
                Account
              </a>{" "}
              page.
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
