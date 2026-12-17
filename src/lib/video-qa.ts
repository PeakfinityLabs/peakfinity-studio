import "server-only";
import { execFile, spawn } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import { promisify } from "node:util";
import ffmpegPath from "ffmpeg-static";
import { getSecret } from "@/lib/secrets";

/**
 * Video QA: a port of the video-editor pack's `tools/video-qa` engine for a
 * single uploaded export (its "generic lane": no EDL or transcript).
 *
 *   L1  ffmpeg technical: black / frozen / flash frames, decode errors, dead air,
 *       loudness (LUFS) and clipping. Exact timestamps.
 *   L3  Gemini watches AND listens to a 480p proxy (audio intact, 5 fps
 *       sampling) and returns schema-enforced JSON. ±2 s timestamps: it says
 *       where to look.
 *
 * Thresholds, prompt, schema, severities and the verdict rule are copied from
 * the pack (L1 DEFAULT_THRESHOLDS, layer3-semantic.ts, report.ts). Keep them in
 * step: the pack's QA_PROMPT_VERSION is mirrored in QA_RUBRIC_VERSION.
 */

export const QA_RUBRIC_VERSION = "2";
export const QA_MAX_BYTES = 200 * 1024 * 1024;
export const QA_MAX_SECONDS = 10 * 60;

export type Severity = "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
export type Verdict = "PASS" | "PASS_WITH_WARNINGS" | "FAIL";
export type LayerStatus = "pass" | "warn" | "fail" | "skipped" | "degraded";

export type QaIssue = {
  id: string;
  source: "technical" | "semantic";
  severity: Severity;
  category: string;
  start: number;
  end: number;
  message: string;
  objective: boolean;
  confidence?: number;
  corroborated?: boolean;
};

export type LayerResult = {
  status: LayerStatus;
  reason?: string;
  issues: QaIssue[];
  stats?: Record<string, unknown>;
};

export type QaReport = {
  verdict: Verdict;
  rubric: string;
  model: string | null;
  duration: number;
  width: number | null;
  height: number | null;
  fps: number | null;
  integratedLufs: number | null;
  truePeakDb: number | null;
  layers: { technical: LayerResult; semantic: LayerResult };
  issues: QaIssue[];
  summary: Record<Severity, number>;
  coverage: { complete: boolean; unavailable: string[] };
  overallNotes: string | null;
};

// ─── ffmpeg ──────────────────────────────────────────────────────────────────

const run = promisify(execFile);

function ffmpeg(): string {
  if (!ffmpegPath) throw new Error("ffmpeg is not available on this server");
  return ffmpegPath;
}

/** Runs ffmpeg keeping full stderr (filter logs live there). Never rejects on exit code. */
function capture(args: string[]): Promise<{ code: number; stderr: string }> {
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpeg(), args, { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    // ponytail: 8 MB stderr cap; showinfo prints one line per scene spike, far under this for ≤10 min
    proc.stderr.on("data", (d: Buffer) => {
      if (err.length < 8 * 1024 * 1024) err += d.toString();
    });
    proc.on("error", reject);
    proc.on("close", (code) => resolve({ code: code ?? -1, stderr: err }));
  });
}

type Probe = {
  duration: number;
  hasVideo: boolean;
  hasAudio: boolean;
  width: number | null;
  height: number | null;
  fps: number | null;
};

/** ffmpeg-static ships no ffprobe; `ffmpeg -i` prints the same stream info to stderr. */
export async function probeVideo(file: string): Promise<Probe> {
  const { stderr } = await capture(["-hide_banner", "-i", file]);
  return parseProbe(stderr);
}

export function parseProbe(stderr: string): Probe {
  const d = stderr.match(/Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/);
  const video = stderr.match(/Stream #\d+:\d+.*: Video: .*/)?.[0] ?? "";
  const size = video.match(/, (\d{2,5})x(\d{2,5})[ ,]/);
  const fps = video.match(/, (\d+(?:\.\d+)?) fps/);
  return {
    duration: d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : 0,
    hasVideo: Boolean(video),
    hasAudio: /Stream #\d+:\d+.*: Audio:/.test(stderr),
    width: size ? Number(size[1]) : null,
    height: size ? Number(size[2]) : null,
    fps: fps ? Number(fps[1]) : null,
  };
}

// ─── L1: technical (pack: layer1-technical.ts, generic lane) ─────────────────

export const THRESHOLDS = {
  blackMinSec: 0.1,
  blackPixTh: 0.1,
  blackCriticalSec: 0.5,
  freezeNoiseDb: -60,
  freezeMinSec: 1.5,
  sceneSpike: 0.45,
  flashPairMs: 100,
  silenceNoiseDb: -40,
  silenceMinSec: 0.6,
  silenceHighSec: 1.2,
  headTailGraceSec: 1.0,
  lufsTarget: -14,
  lufsTolerance: 2,
  truePeakMaxDb: -1.0,
};

function pairs(
  log: string,
  startRe: RegExp,
  endRe: RegExp,
  duration: number
): Array<[number, number]> {
  const starts = [...log.matchAll(startRe)].map((m) => parseFloat(m[1]));
  const ends = [...log.matchAll(endRe)].map((m) => parseFloat(m[1]));
  return starts.map((s, i) => [s, ends[i] ?? duration]);
}

/** Pure parser for the two filter passes, so it can be checked without ffmpeg. */
export function technicalFromLogs(
  probe: Probe,
  videoLog: { code: number; stderr: string },
  audioLog: { code: number; stderr: string } | null
): LayerResult {
  const th = THRESHOLDS;
  const { duration } = probe;
  const issues: QaIssue[] = [];
  let seq = 0;
  const add = (category: string, severity: Severity, start: number, end: number, message: string) =>
    issues.push({
      id: `L1-${category}-${String(++seq).padStart(3, "0")}`,
      source: "technical",
      severity,
      category,
      start,
      end,
      message,
      objective: true,
    });

  if (!probe.hasVideo) {
    add("missing_video_stream", "CRITICAL", 0, 0, "No video stream in the file.");
    return { status: "fail", issues };
  }
  if (!probe.hasAudio)
    add(
      "missing_audio_stream",
      "CRITICAL",
      0,
      duration,
      "No audio stream, but audio was expected."
    );

  if (videoLog.code !== 0) {
    add(
      "decode_error",
      "CRITICAL",
      0,
      duration,
      `Video decode pass failed: ${videoLog.stderr.slice(-300)}`
    );
  }
  const decodeErrors = videoLog.stderr
    .split("\n")
    .filter((l) => /error|corrupt|invalid data/i.test(l) && !/Parsed_/.test(l));
  if (decodeErrors.length > 0 && videoLog.code === 0) {
    add(
      "decode_warnings",
      "HIGH",
      0,
      duration,
      `Decoder reported problems: ${decodeErrors[0].trim()}`
    );
  }

  for (const [s, e] of pairs(
    videoLog.stderr,
    /black_start:\s*([\d.]+)/g,
    /black_end:\s*([\d.]+)/g,
    duration
  )) {
    const len = e - s;
    add(
      "black_frames",
      len >= th.blackCriticalSec ? "CRITICAL" : "HIGH",
      s,
      e,
      `Unexpected black frames ${s.toFixed(2)}–${e.toFixed(2)}s (${len.toFixed(2)}s).`
    );
  }
  for (const [s, e] of pairs(
    videoLog.stderr,
    /freeze_start:\s*([\d.]+)/g,
    /freeze_end:\s*([\d.]+)/g,
    duration
  )) {
    add(
      "frozen_frames",
      "HIGH",
      s,
      e,
      `Frozen/static video ${s.toFixed(2)}–${e.toFixed(2)}s (${(e - s).toFixed(2)}s): un-synced B-roll or a dead card. Give still cards some motion.`
    );
  }
  const spikes = [...videoLog.stderr.matchAll(/pts_time:([\d.]+)/g)].map((m) => parseFloat(m[1]));
  for (let i = 1; i < spikes.length; i++) {
    const gap = spikes[i] - spikes[i - 1];
    if (gap > 0 && gap <= th.flashPairMs / 1000) {
      add(
        "flash_frame",
        "MEDIUM",
        spikes[i - 1],
        spikes[i],
        `Two hard visual jumps ${(gap * 1000).toFixed(0)}ms apart at ${spikes[i - 1].toFixed(2)}s: a stray frame or single-frame glitch.`
      );
    }
  }

  const stats: Record<string, unknown> = {
    duration,
    width: probe.width,
    height: probe.height,
    fps: probe.fps,
    sceneSpikes: spikes.length,
  };

  if (audioLog) {
    if (audioLog.code !== 0) {
      add(
        "audio_decode_error",
        "CRITICAL",
        0,
        duration,
        `Audio pass failed: ${audioLog.stderr.slice(-300)}`
      );
    }
    for (const [s, e] of pairs(
      audioLog.stderr,
      /silence_start:\s*([-\d.]+)/g,
      /silence_end:\s*([-\d.]+)/g,
      duration
    )) {
      const len = e - s;
      if (len < th.silenceMinSec) continue;
      if (e <= th.headTailGraceSec || s >= duration - th.headTailGraceSec) continue;
      add(
        "dead_air",
        len >= th.silenceHighSec ? "HIGH" : "MEDIUM",
        s,
        e,
        `Silence ${s.toFixed(2)}–${e.toFixed(2)}s (${len.toFixed(2)}s).`
      );
    }
    const lufs = audioLog.stderr.match(/Integrated loudness:[\s\S]*?I:\s*(-?[\d.]+)\s*LUFS/);
    const peak = audioLog.stderr.match(/True peak:[\s\S]*?Peak:\s*(-?[\d.]+)\s*dBFS/);
    const integrated = lufs ? parseFloat(lufs[1]) : null;
    const truePeak = peak ? parseFloat(peak[1]) : null;
    stats.integratedLufs = integrated;
    stats.truePeakDb = truePeak;
    if (
      integrated != null &&
      Number.isFinite(integrated) &&
      Math.abs(integrated - th.lufsTarget) > th.lufsTolerance
    ) {
      add(
        "loudness_off_target",
        "MEDIUM",
        0,
        duration,
        `Integrated loudness ${integrated.toFixed(1)} LUFS vs target ${th.lufsTarget} ±${th.lufsTolerance}.`
      );
    }
    if (truePeak != null && truePeak > th.truePeakMaxDb) {
      // Social masters often peak between -1 and -0.2 dBTP; only truly hot audio blocks.
      const sev: Severity = truePeak >= 0 ? "CRITICAL" : truePeak >= -0.1 ? "HIGH" : "LOW";
      add(
        "clipping_risk",
        sev,
        0,
        duration,
        `True peak ${truePeak.toFixed(1)} dBTP (limit ${th.truePeakMaxDb} dBTP)${truePeak >= 0 ? ": hard clipping" : sev === "LOW" ? ": hot master, informational" : ""}.`
      );
    }
    const flat = audioLog.stderr.match(/Flat factor:\s*([\d.]+)/g);
    if (flat) {
      const last = parseFloat(flat[flat.length - 1].split(":")[1]);
      stats.flatFactor = last;
      if (last > 10)
        add(
          "waveform_flatline",
          "HIGH",
          0,
          duration,
          `astats flat factor ${last.toFixed(1)}: sustained clipped/flat samples.`
        );
    }
  }

  const status: LayerStatus = issues.some((i) => i.severity === "CRITICAL" || i.severity === "HIGH")
    ? "fail"
    : issues.length
      ? "warn"
      : "pass";
  return { status, issues, stats };
}

async function runTechnical(file: string, probe: Probe): Promise<LayerResult> {
  const th = THRESHOLDS;
  const vf =
    `blackdetect=d=${th.blackMinSec}:pix_th=${th.blackPixTh},` +
    `freezedetect=n=${th.freezeNoiseDb}dB:d=${th.freezeMinSec},` +
    `select='gt(scene,${th.sceneSpike})',showinfo`;
  const videoLog = await capture([
    "-nostdin",
    "-hide_banner",
    "-i",
    file,
    "-vf",
    vf,
    "-an",
    "-f",
    "null",
    "-",
  ]);
  const audioLog = probe.hasAudio
    ? await capture([
        "-nostdin",
        "-hide_banner",
        "-i",
        file,
        "-af",
        `silencedetect=noise=${th.silenceNoiseDb}dB:d=${th.silenceMinSec},astats=metadata=0,ebur128=peak=true`,
        "-vn",
        "-f",
        "null",
        "-",
      ])
    : null;
  return technicalFromLogs(probe, videoLog, audioLog);
}

// ─── L3: Gemini watch + listen (pack: gemini.ts + layer3-semantic.ts) ────────

const GEMINI = "https://generativelanguage.googleapis.com";
export const GEMINI_QA_MODEL = "gemini-flash-latest";

const RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    issues: {
      type: "array",
      items: {
        type: "object",
        properties: {
          startSec: { type: "number" },
          endSec: { type: "number" },
          severity: { type: "string", enum: ["high", "medium", "low"] },
          category: {
            type: "string",
            enum: [
              "abrupt_cut",
              "clipped_dialogue",
              "audio_glitch",
              "music_balance",
              "sync_issue",
              "dead_air",
              "caption_error",
              "visual_glitch",
              "duplicate_footage",
              "framing_crop",
              "graphic_timing",
              "pacing",
              "content_error",
              "other",
            ],
          },
          objective: { type: "boolean" },
          confidence: { type: "number" },
          description: { type: "string" },
        },
        required: ["startSec", "endSec", "severity", "category", "objective", "description"],
      },
    },
    overallNotes: { type: "string" },
  },
  required: ["issues"],
};

export function buildPrompt(duration: number, brief?: string | null): string {
  return [
    "You are a professional short-form video editor doing final QA on an export before it ships.",
    "The file has BOTH video and audio. Review them TOGETHER — listen while you watch. Roughly half of real editing mistakes are audible, not visible (clipped words at cuts, duplicate phrases, abrupt music, dead air, clicks at splices, SFX drowning the voice).",
    "",
    "Report across both modalities:",
    "- VISUAL: glitches, stray/duplicate frames, wrong or repeated footage, jarring transitions, bad crop or framing, subject cut off, graphics appearing/disappearing at wrong times, captions covering the speaker's face, caption timing/text problems, unintended blank space, abrupt start or ending, b-roll that doesn't match what is being said.",
    "- AUDIO & AUDIO-VISUAL: words cut off mid-syllable, dialogue repeated across a cut, audio/video desync, dead air, unintentional silence, music starting/stopping abruptly, music/dialogue balance, sound effects mistimed or masking speech, pacing problems.",
    "",
    "Calibration — follow exactly:",
    "- Zero issues is a valid and expected outcome for a clean video. Do not invent problems.",
    "- Report mistakes, unintended behavior, deviations from instructions, and obvious quality problems. Do not fail the video because you would make a different creative choice.",
    "- Separate objective errors (objective=true) from subjective suggestions (objective=false) and label each.",
    "- Fast jump cuts, karaoke captions, and bold graphic cards are the INTENTIONAL style of these edits — only flag a cut if something is audibly or visibly broken at it.",
    "- Your timestamps may be off by ±2 seconds; report your best estimate without agonizing over precision.",
    "",
    "Edit intent (from the editing system — treat as ground truth for what is deliberate):",
    `Lane: generic. Expected duration: ${duration.toFixed(1)}s.`,
    brief ? `\nOriginal editing request/instructions:\n${brief}` : "",
    "",
    "Return JSON only, matching the response schema.",
  ].join("\n");
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function geminiUpload(key: string, file: string): Promise<{ name: string; uri: string }> {
  const size = (await stat(file)).size;
  const start = await fetch(`${GEMINI}/upload/v1beta/files`, {
    method: "POST",
    headers: {
      "X-goog-api-key": key,
      "X-Goog-Upload-Protocol": "resumable",
      "X-Goog-Upload-Command": "start",
      "X-Goog-Upload-Header-Content-Length": String(size),
      "X-Goog-Upload-Header-Content-Type": "video/mp4",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ file: { display_name: "qa-proxy.mp4" } }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!start.ok)
    throw new Error(
      `Gemini upload start failed: ${start.status} ${(await start.text()).slice(0, 200)}`
    );
  const uploadUrl = start.headers.get("x-goog-upload-url");
  if (!uploadUrl) throw new Error("Gemini upload start returned no upload URL");
  const up = await fetch(uploadUrl, {
    method: "POST",
    headers: { "X-Goog-Upload-Command": "upload, finalize", "X-Goog-Upload-Offset": "0" },
    body: new Uint8Array(await readFile(file)),
    signal: AbortSignal.timeout(300_000),
  });
  if (!up.ok)
    throw new Error(`Gemini upload failed: ${up.status} ${(await up.text()).slice(0, 200)}`);
  let f = ((await up.json()) as { file: { name: string; uri: string; state: string } }).file;
  // Videos need server-side processing before they can be used.
  const deadline = Date.now() + 5 * 60_000;
  while (f.state === "PROCESSING" && Date.now() < deadline) {
    await sleep(4000);
    const poll = await fetch(`${GEMINI}/v1beta/${f.name}`, {
      headers: { "X-goog-api-key": key },
      signal: AbortSignal.timeout(30_000),
    });
    if (!poll.ok) throw new Error(`Gemini file poll failed: ${poll.status}`);
    f = (await poll.json()) as typeof f;
  }
  if (f.state !== "ACTIVE") throw new Error(`Gemini file never became ready (state ${f.state})`);
  return f;
}

type GeminiIssue = {
  startSec: number;
  endSec: number;
  severity: "high" | "medium" | "low";
  category: string;
  objective: boolean;
  confidence?: number;
  description: string;
};

/** Maps Gemini's JSON onto issues: clamp into the clip, Gemini alone never exceeds HIGH. */
export function semanticFromReview(
  review: { issues?: GeminiIssue[]; overallNotes?: string },
  duration: number
): LayerResult {
  const sev: Record<string, Severity> = { high: "HIGH", medium: "MEDIUM", low: "LOW" };
  const issues: QaIssue[] = (review.issues ?? []).map((g, i) => {
    const start = Math.max(0, Math.min(Number(g.startSec) || 0, duration));
    const end = Math.max(start, Math.min(Number(g.endSec) || start, duration));
    return {
      id: `L3-${g.category}-${String(i + 1).padStart(3, "0")}`,
      source: "semantic",
      severity: sev[g.severity] ?? "LOW",
      category: g.category,
      start,
      end,
      message: g.description,
      objective: g.objective !== false,
      confidence: g.confidence,
    };
  });
  return {
    status: issues.some((i) => i.severity === "HIGH") ? "fail" : issues.length ? "warn" : "pass",
    issues,
    stats: { model: GEMINI_QA_MODEL, overallNotes: review.overallNotes ?? null },
  };
}

async function runSemantic(
  file: string,
  proxy: string,
  duration: number,
  brief: string | null
): Promise<LayerResult> {
  const key = await getSecret("GEMINI_API_KEY");
  if (!key)
    return { status: "skipped", reason: "No Gemini key set (Admin → API keys)", issues: [] };
  try {
    // 480p proxy with the audio intact at 128k: half of real mistakes are audible.
    await run(
      ffmpeg(),
      [
        "-nostdin",
        "-y",
        "-i",
        file,
        "-vf",
        "scale=-2:480,fps=15",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "30",
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        "-movflags",
        "+faststart",
        proxy,
      ],
      { maxBuffer: 16 * 1024 * 1024 }
    );
    const uploaded = await geminiUpload(key, proxy);
    const fps = duration < 180 ? 5 : 1;
    const body = JSON.stringify({
      contents: [
        {
          parts: [
            {
              file_data: { file_uri: uploaded.uri, mime_type: "video/mp4" },
              video_metadata: { fps },
            },
            { text: buildPrompt(duration, brief) },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: "application/json",
        responseSchema: RESPONSE_SCHEMA,
      },
    });
    let res: Response | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      res = await fetch(`${GEMINI}/v1beta/models/${GEMINI_QA_MODEL}:generateContent`, {
        method: "POST",
        headers: { "X-goog-api-key": key, "Content-Type": "application/json" },
        body,
        signal: AbortSignal.timeout(300_000),
      });
      // 503 = transient overload, 429 = rate limited: back off and retry before giving up.
      if (res.status !== 503 && res.status !== 429) break;
      await sleep(15_000 * (attempt + 1));
    }
    // The upload is only needed for this one call; don't leave it on the key's storage.
    void fetch(`${GEMINI}/v1beta/${uploaded.name}`, {
      method: "DELETE",
      headers: { "X-goog-api-key": key },
    }).catch(() => {});
    if (!res || !res.ok) {
      return {
        status: "skipped",
        reason: `Gemini call failed: ${res?.status} ${(await res?.text())?.slice(0, 200) ?? ""}`,
        issues: [],
      };
    }
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
    if (!text)
      return { status: "skipped", reason: "Gemini returned an empty response", issues: [] };
    const result = semanticFromReview(JSON.parse(text), duration);
    result.stats = { ...result.stats, fps };
    return result;
  } catch (error) {
    return {
      status: "skipped",
      reason: `Gemini pass unavailable: ${error instanceof Error ? error.message.slice(0, 200) : "unknown error"}`,
      issues: [],
    };
  }
}

// ─── Aggregate (pack: report.ts) ─────────────────────────────────────────────

const SEV_ORDER: Severity[] = ["CRITICAL", "HIGH", "MEDIUM", "LOW"];
const RELATED: Record<string, string[]> = {
  audio_glitch: ["clipping_risk", "waveform_flatline", "audio_decode_error"],
  dead_air: ["dead_air"],
  visual_glitch: [
    "black_frames",
    "frozen_frames",
    "flash_frame",
    "decode_error",
    "decode_warnings",
  ],
};

export function aggregate(
  technical: LayerResult,
  semantic: LayerResult
): Pick<QaReport, "verdict" | "issues" | "summary" | "coverage"> {
  // A Gemini finding that matches an ffmpeg finding (same/related category, within 1 s) is corroborated.
  for (const s of semantic.issues) {
    for (const d of technical.issues) {
      const related = s.category === d.category || RELATED[s.category]?.includes(d.category);
      if (related && s.start - 1 < d.end && d.start - 1 < s.end)
        s.corroborated = d.corroborated = true;
    }
  }
  const issues = [...technical.issues, ...semantic.issues].sort(
    (a, b) => SEV_ORDER.indexOf(a.severity) - SEV_ORDER.indexOf(b.severity) || a.start - b.start
  );
  const summary: Record<Severity, number> = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 };
  for (const i of issues) summary[i.severity] += 1;
  const unavailable = (["technical", "semantic"] as const).filter((n) =>
    ["skipped", "degraded"].includes({ technical, semantic }[n].status)
  );
  // Technical is required; a missing Gemini pass downgrades PASS to PASS_WITH_WARNINGS.
  let verdict: Verdict = "PASS";
  if (summary.CRITICAL || summary.HIGH || unavailable.includes("technical")) verdict = "FAIL";
  else if (summary.MEDIUM || unavailable.length) verdict = "PASS_WITH_WARNINGS";
  return {
    verdict,
    issues,
    summary,
    coverage: { complete: unavailable.length === 0, unavailable: [...unavailable] },
  };
}

/** Full QA on a local file. `proxy` is a scratch path for the Gemini upload. */
export async function runVideoQa(
  file: string,
  proxy: string,
  brief: string | null
): Promise<QaReport> {
  const probe = await probeVideo(file);
  if (!probe.hasVideo) throw new Error("That file isn't a playable video");
  if (probe.duration > QA_MAX_SECONDS) {
    throw new Error(
      `Videos up to ${QA_MAX_SECONDS / 60} minutes can be checked (this one is ${Math.round(probe.duration)}s)`
    );
  }
  const [technical, semantic] = await Promise.all([
    runTechnical(file, probe).catch((e): LayerResult => ({
      status: "degraded",
      reason: `ffmpeg pass failed: ${e instanceof Error ? e.message.slice(0, 200) : e}`,
      issues: [],
    })),
    runSemantic(file, proxy, probe.duration, brief),
  ]);
  const stats = technical.stats ?? {};
  return {
    ...aggregate(technical, semantic),
    rubric: QA_RUBRIC_VERSION,
    model: semantic.status === "skipped" ? null : GEMINI_QA_MODEL,
    duration: probe.duration,
    width: probe.width,
    height: probe.height,
    fps: probe.fps,
    integratedLufs: (stats.integratedLufs as number | null) ?? null,
    truePeakDb: (stats.truePeakDb as number | null) ?? null,
    layers: { technical, semantic },
    overallNotes: (semantic.stats?.overallNotes as string | null) ?? null,
  };
}
