// Self-check for Video QA: the real ffmpeg pass on generated clips with known
// defects, plus Gemini-result mapping and the verdict rule. No network, no spend.
//   DATABASE_URL=postgres://x:x@127.0.0.1:1/x npx tsx --conditions=react-server scripts/check-video-qa.ts
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import ffmpegPath from "ffmpeg-static";
import { aggregate, buildPrompt, parseProbe, runVideoQa, semanticFromReview } from "../src/lib/video-qa";

const dir = mkdtempSync(path.join(tmpdir(), "qa-check-"));
const ff = (args: string[]) => execFileSync(ffmpegPath!, ["-hide_banner", "-loglevel", "error", "-y", ...args]);

// 8s 720x1280 clip: moving test pattern + steady tone at about -14 LUFS (lavfi sine is ≈ -21 LUFS raw).
function clean(out: string) {
  ff([
    "-f", "lavfi", "-i", "testsrc2=size=720x1280:rate=30:duration=8",
    "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=8",
    "-af", "volume=7.5dB", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", out,
  ]);
}

async function main() {
  process.env.GEMINI_API_KEY = ""; // L3 must skip cleanly with no key
  const ok = path.join(dir, "clean.mp4");
  clean(ok);

  // Defects: black 3.0–3.8s, frozen 5.0–7.0s, silence 2.0–3.5s, audio +22 dB (clips).
  const bad = path.join(dir, "bad.mp4");
  ff([
    "-f", "lavfi", "-i", "testsrc2=size=720x1280:rate=30:duration=9",
    "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=9",
    "-filter_complex",
    "[0:v]drawbox=enable='between(t,3,3.8)':color=black:t=fill,trim=0:5,setpts=PTS-STARTPTS[a];" +
      "[0:v]trim=5:5.0334,setpts=PTS-STARTPTS,loop=60:1:0,setpts=N/30/TB[f];" +
      "[0:v]trim=7:9,setpts=PTS-STARTPTS[c];[a][f][c]concat=n=3:v=1[v];" +
      "[1:a]volume=enable='between(t,2,3.5)':volume=0,volume=22dB[x]",
    "-map", "[v]", "-map", "[x]", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", bad,
  ]);

  const silent = path.join(dir, "noaudio.mp4");
  ff(["-f", "lavfi", "-i", "testsrc2=size=720x1280:rate=30:duration=4", "-c:v", "libx264", "-pix_fmt", "yuv420p", silent]);

  // 1. clean clip: technical pass, Gemini skipped → PASS_WITH_WARNINGS (partial coverage), no issues.
  const r1 = await runVideoQa(ok, path.join(dir, "p1.mp4"), null);
  assert.equal(r1.layers.technical.status, "pass", JSON.stringify(r1.layers.technical.issues));
  assert.equal(r1.layers.semantic.status, "skipped");
  assert.equal(r1.verdict, "PASS_WITH_WARNINGS");
  assert.deepEqual(r1.coverage.unavailable, ["semantic"]);
  assert.equal(r1.width, 720);
  assert.equal(r1.height, 1280);
  assert.ok(Math.abs(r1.duration - 8) < 0.2, `duration ${r1.duration}`);
  assert.ok(r1.integratedLufs! > -16 && r1.integratedLufs! < -12, `LUFS ${r1.integratedLufs}`);

  // 2. defective clip: each planted defect found at the right time, verdict FAIL.
  const r2 = await runVideoQa(bad, path.join(dir, "p2.mp4"), null);
  const find = (cat: string) => r2.issues.find((i) => i.category === cat);
  const black = find("black_frames");
  assert.ok(black, `black frames missing: ${r2.issues.map((i) => i.category)}`);
  assert.ok(Math.abs(black.start - 3) < 0.1 && Math.abs(black.end - 3.8) < 0.1, `black ${black.start}-${black.end}`);
  assert.equal(black.severity, "CRITICAL");
  const frozen = find("frozen_frames");
  assert.ok(frozen && Math.abs(frozen.start - 5) < 0.2 && frozen.end > 6.4, `frozen ${frozen?.start}-${frozen?.end}`);
  const air = find("dead_air");
  assert.ok(air && Math.abs(air.start - 2) < 0.1 && Math.abs(air.end - 3.5) < 0.1, `dead air ${air?.start}-${air?.end}`);
  assert.equal(air.severity, "HIGH"); // 1.5s ≥ 1.2s
  assert.ok(find("loudness_off_target") || find("clipping_risk"), "hot audio not flagged");
  assert.equal(r2.verdict, "FAIL");

  // 3. no audio stream is CRITICAL.
  const r3 = await runVideoQa(silent, path.join(dir, "p3.mp4"), null);
  assert.equal(r3.issues[0].category, "missing_audio_stream");
  assert.equal(r3.verdict, "FAIL");

  // 4. not a video at all → a clear error.
  await assert.rejects(runVideoQa(path.join(dir, "missing.mp4"), path.join(dir, "p4.mp4"), null), /playable video/);

  // 5. Gemini mapping: clamp into the clip, severities, objective default, never above HIGH.
  const sem = semanticFromReview(
    {
      issues: [
        { startSec: -3, endSec: 2, severity: "high", category: "clipped_dialogue", objective: true, description: "word cut" },
        { startSec: 7.5, endSec: 99, severity: "low", category: "pacing", objective: false, description: "slow" },
      ],
      overallNotes: "fine otherwise",
    },
    8
  );
  assert.deepEqual(sem.issues.map((i) => [i.start, i.end, i.severity]), [[0, 2, "HIGH"], [7.5, 8, "LOW"]]);
  assert.equal(sem.status, "fail");

  // 6. corroboration + verdict: Gemini's visual_glitch overlapping ffmpeg's black frames.
  const tech = { status: "warn" as const, issues: [{ id: "a", source: "technical" as const, severity: "MEDIUM" as const, category: "black_frames", start: 3, end: 3.4, message: "", objective: true }] };
  const gem = { status: "warn" as const, issues: [{ id: "b", source: "semantic" as const, severity: "LOW" as const, category: "visual_glitch", start: 4, end: 4.2, message: "", objective: true }] };
  const agg = aggregate(tech, gem);
  assert.ok(agg.issues.every((i) => i.corroborated));
  assert.equal(agg.verdict, "PASS_WITH_WARNINGS");
  assert.equal(aggregate({ status: "pass", issues: [] }, { status: "pass", issues: [] }).verdict, "PASS");
  assert.equal(aggregate({ status: "degraded", issues: [] }, { status: "pass", issues: [] }).verdict, "FAIL");

  // 7. prompt carries the pack's calibration lines and the brief.
  const prompt = buildPrompt(31.2, "CTA: tap the link");
  assert.ok(prompt.includes("Zero issues is a valid and expected outcome"));
  assert.ok(prompt.includes("Expected duration: 31.2s"));
  assert.ok(prompt.includes("CTA: tap the link"));

  // 8. stream-info parser.
  const p = parseProbe("  Duration: 00:01:02.50, start\n  Stream #0:0[0x1](und): Video: h264 (High), yuv420p, 1080x1920 [SAR 1:1 DAR 9:16], 30 fps, 30 tbr\n  Stream #0:1: Audio: aac");
  assert.deepEqual(p, { duration: 62.5, hasVideo: true, hasAudio: true, width: 1080, height: 1920, fps: 30 });

  console.log(`check-video-qa: ok (planted defects found: ${r2.issues.map((i) => `${i.category}@${i.start.toFixed(1)}`).join(", ")})`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => rmSync(dir, { recursive: true, force: true }));
