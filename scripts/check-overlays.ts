// Overlay Studio self-check (pure logic, no DB, no network):
//   npx tsx scripts/check-overlays.ts
import assert from "node:assert/strict";
import { EVIDENCE, OVERLAY_SHOTS, overlayPrompt, renderPrompt, toShots } from "../src/lib/overlays";

// Only library sources survive; anything the model invents is dropped.
const [chart, card, diagram, ...rest] = toShots([
  { type: "chart", source: "gerards2015" },
  { type: "chart", source: "mollace2011" }, // no chart data → card
  { type: "card", source: "", visual: "artery cross-section" }, // sourceless card → diagram
  { type: "card", source: "invented2024" }, // invented, nothing to draw → dropped
  { type: "chart", source: "__proto__" }, // not a library key → dropped
]);
assert.equal(rest.length, 0);
assert.deepEqual([chart.type, card.type, diagram.type], ["chart", "card", "diagram"]);
assert.equal(diagram.source, "");

// Chart and card text comes from EVIDENCE, never from the model.
assert.match(chart.prompt, /"Red yeast rice" with value label "−39 mg\/dL"/);
assert.match(chart.prompt, /"Placebo" drawn as a flat line on the zero baseline/);
assert.ok(card.prompt.includes(EVIDENCE.mollace2011.cite));
assert.equal(toShots(Array(9).fill({ type: "card", source: "qu2018" })).length, OVERLAY_SHOTS);

// Every render carries its type's style block; labels are trimmed to text.
assert.match(renderPrompt("x".repeat(3000), "chart"), /^x{2000}\n\nSTYLE: a data figure/);
assert.match(overlayPrompt("diagram", { visual: "v", labels: ["A", 7, ""] }), /"A", "7"\./);

console.log("overlays OK");
