// Overlay Studio, ported from the Reclaime hub (public/overlay-studio.html and
// the /api/public/overlays/* routes in server.js). Pure data and prompt
// builders: the plan route uses them on the server, and the studio UI composes
// each render prompt with renderPrompt().

export type OverlayType = "diagram" | "chart" | "card";

/** One planned overlay. `prompt` is the image prompt before the style block. */
export type Shot = {
  /** Present on the /api/overlays/plan response: the full GPT Image 2 prompt (shot + style + rules). */
  renderPrompt?: string;
  type: OverlayType;
  /** EVIDENCE key, or "" for an unsourced diagram. */
  source: string;
  cite: string;
  title: string;
  caption: string;
  voiceover: string;
  prompt: string;
};

type Evidence = {
  cite: string;
  journal: string;
  year: number;
  title: string;
  finding: string;
  topics: string;
  chart?: { title: string; unit: string; bars: [string, number][]; note: string };
};

/** Most overlays one plan returns. */
export const OVERLAY_SHOTS = 5;

// Verified evidence library (abstracts checked on PubMed). Overlays may only
// cite these, so no study, number or citation is ever invented. To add one,
// verify the abstract first, then add cite / finding / optional chart data.
export const EVIDENCE: Record<string, Evidence> = {
  brown1986: {
    cite: "Brown MS, Goldstein JL. Science. 1986;232:34-47",
    journal: "Science",
    year: 1986,
    title: "A receptor-mediated pathway for cholesterol homeostasis",
    finding:
      "LDL receptors on liver cells pull LDL out of the bloodstream. This work won the 1985 Nobel Prize.",
    topics: "LDL receptors, liver clearance, Nobel",
  },
  trapani2012: {
    cite: "Trapani L, et al. World J Hepatol. 2012;4(6):184-90",
    journal: "World Journal of Hepatology",
    year: 2012,
    title:
      'Regulation and deregulation of cholesterol homeostasis: the liver as a metabolic "power station"',
    finding:
      "The liver controls cholesterol through HMG-CoA reductase (production) and LDL receptors (uptake). Atherosclerosis is cholesterol accumulating in the cells of the artery wall.",
    topics: "liver makes cholesterol, HMG-CoA reductase, LDL receptors, plaque in artery wall",
  },
  gerards2015: {
    cite: "Gerards MC, et al. Atherosclerosis. 2015;240(2):415-23",
    journal: "Atherosclerosis",
    year: 2015,
    title:
      "Red yeast rice results in significant LDL reduction: a systematic review and meta-analysis",
    finding:
      "Across 20 randomized studies, red yeast rice lowered LDL by 1.02 mmol/L (about 39 mg/dL) vs placebo, an effect not different from statin therapy.",
    topics: "red yeast rice, monacolin K, LDL reduction",
    chart: {
      title: "LDL change vs placebo, 20 randomized studies",
      unit: "mg/dL",
      bars: [
        ["Placebo", 0],
        ["Red yeast rice", -39],
      ],
      note: "Red yeast rice vs statin therapy: no significant difference",
    },
  },
  mollace2011: {
    cite: "Mollace V, et al. Fitoterapia. 2011;82(3):309-16",
    journal: "Fitoterapia",
    year: 2011,
    title:
      "Hypolipemic and hypoglycaemic activity of bergamot polyphenols: from animal models to human studies",
    finding:
      "In 237 patients, 30 days of bergamot polyphenol extract lowered total cholesterol, LDL cholesterol and triglycerides, and raised HDL.",
    topics: "citrus bergamot, polyphenols, LDL, HDL",
  },
  ried2013: {
    cite: "Ried K, et al. Nutr Rev. 2013;71(5):282-99",
    journal: "Nutrition Reviews",
    year: 2013,
    title: "Effect of garlic on serum lipids: an updated meta-analysis",
    finding:
      "Across 39 trials, garlic used for more than 2 months lowered total cholesterol by 17 mg/dL and LDL by 9 mg/dL in people with total cholesterol above 200.",
    topics: "garlic extract, LDL, total cholesterol",
    chart: {
      title: "Garlic, 39 trials, >2 months use",
      unit: "mg/dL",
      bars: [
        ["Total cholesterol", -17],
        ["LDL cholesterol", -9],
      ],
      note: "Participants with total cholesterol above 200 mg/dL",
    },
  },
  lockyer2017: {
    cite: "Lockyer S, et al. Eur J Nutr. 2017;56(4):1421-32",
    journal: "European Journal of Nutrition",
    year: 2017,
    title:
      "Impact of phenolic-rich olive leaf extract on blood pressure, plasma lipids and inflammatory markers: a randomised controlled trial",
    finding:
      "In a 6-week randomized, double-blind trial, olive leaf extract lowered total cholesterol, LDL cholesterol and triglycerides compared to control.",
    topics: "olive leaf extract, oleuropein, LDL, triglycerides",
    chart: {
      title: "Olive leaf extract vs control, 6 weeks",
      unit: "mmol/L",
      bars: [
        ["Total cholesterol", -0.32],
        ["LDL cholesterol", -0.19],
        ["Triglycerides", -0.18],
      ],
      note: "Randomized, double-blind, crossover trial, 60 adults",
    },
  },
  qu2018: {
    cite: "Qu H, et al. J Am Heart Assoc. 2018;7(19):e009835",
    journal: "Journal of the American Heart Association",
    year: 2018,
    title:
      "Effects of Coenzyme Q10 on statin-induced myopathy: an updated meta-analysis of randomized controlled trials",
    finding:
      "Across 12 randomized trials and 575 patients, CoQ10 reduced statin-associated muscle pain, weakness, cramps and tiredness.",
    topics: "statins, CoQ10, muscle pain",
  },
};

// One style per type, so every overlay in a video matches.
export const OVERLAY_TYPES: Record<OverlayType, string> = {
  diagram:
    "STYLE: a medical textbook figure (for a pathway: a clean flowchart of rounded boxes and arrows, the blocked step marked with a red bar), like a labeled illustration in a peer-reviewed journal or Netter atlas. Clean flat 2D vector illustration with subtle shading, white background, thin dark-gray leader lines connecting each label to the structure it names, small clean sans-serif labels (Helvetica style), a muted clinical palette (artery red, plaque yellow, liver brown, cell membrane blue-gray). Precise and educational, not cinematic, no glow, no dramatic lighting, no 3D render look.",
  chart:
    "STYLE: a data figure from a peer-reviewed journal. White background, one clean bar chart, thin black axes, a zero baseline, value labels printed on each bar, a short bold title above, a small gray source line at the bottom left. Flat colors only: gray for the comparison bar, deep green (#1F5B33) for the highlighted result. No 3D, no gradients, no icons, no decoration.",
  card: "STYLE: a clean research citation card, like a search engine's answer card citing a peer-reviewed source. White rounded rectangle on a light gray background, a small journal name line in gray at the top, the study title in bold dark text, the key finding below in regular text with the most important phrase highlighted in pale blue, a thin divider, and the citation in small gray text at the bottom. Flat, minimal, highly legible. No images, no icons, no logos.",
};

export const OVERLAY_RULES =
  "Render ALL text exactly as written in quotes, spelled correctly, and no other words. Landscape 16:9 frame with generous margins so it can sit under video captions. No watermarks, no logos, no brand packaging, no people, no faces, no hands, nothing biologically inaccurate. Red blood cells appear only inside a blood vessel. LDL particles are plain smooth spheres, never virus-like.";

const own = (obj: object, key: unknown): key is string =>
  typeof key === "string" && Object.hasOwn(obj, key);

/** Image prompt for a planned shot. Chart and card text comes only from EVIDENCE. */
export function overlayPrompt(
  type: OverlayType,
  s: { source?: string; labels?: unknown; visual?: unknown; prompt?: unknown }
): string {
  const key = s.source;
  const ev = own(EVIDENCE, key) ? EVIDENCE[key] : undefined;
  if (type === "chart" && ev?.chart) {
    const ch = ev.chart;
    return [
      `A bar chart titled "${ch.title}".`,
      ...ch.bars.map(([l, v]) =>
        v === 0
          ? `Bar "${l}" drawn as a flat line on the zero baseline, value label "0 ${ch.unit}".`
          : `Bar "${l}" with value label "${v > 0 ? "+" : "−"}${Math.abs(v)} ${ch.unit}".`
      ),
      `Vertical axis label "Change (${ch.unit})". Small note under the chart: "${ch.note}".`,
      `Source line at the bottom: "Source: ${ev.cite}".`,
    ].join("\n");
  }
  if (type === "card" && ev) {
    return [
      `A research citation card.`,
      `Top line: "${ev.journal} · ${ev.year}".`,
      `Bold title: "${ev.title}".`,
      `Finding: "${ev.finding}".`,
      `Bottom citation line: "${ev.cite}".`,
    ].join("\n");
  }
  const labels = (Array.isArray(s.labels) ? s.labels : [])
    .map((l) => String(l).slice(0, 40))
    .filter(Boolean)
    .slice(0, 6);
  return [
    String(s.visual || s.prompt || "").slice(0, 1500),
    labels.length
      ? `Labels, each with a leader line to its structure: ${labels.map((l) => `"${l}"`).join(", ")}.`
      : "",
    ev ? `Small reference line at the bottom: "Reference: ${ev.cite}".` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** What GPT Image 2 receives: the shot, then its type's style, then the shared rules. */
export function renderPrompt(prompt: string, type: OverlayType): string {
  return `${prompt.slice(0, 2000).trim()}\n\n${OVERLAY_TYPES[type] ?? OVERLAY_TYPES.diagram}\n${OVERLAY_RULES}`;
}

/** Claude's planning prompt, verbatim from the hub. */
export function planPrompt(script: string): string {
  const library = Object.entries(EVIDENCE)
    .map(
      ([k, e]) =>
        `- ${k}: ${e.cite}. ${e.finding} (topics: ${e.topics}${e.chart ? "; has chart data" : ""})`
    )
    .join("\n");
  return [
    "You are the science editor for direct-response health videos. You plan on-screen proof overlays that make the video look evidence-based, like the overlays winning ads use: labeled textbook diagrams, journal data charts, and research citation cards. They sit in the lower third of a vertical video, under the captions.",
    `Read the script and pick ${OVERLAY_SHOTS} or fewer moments where proof or a mechanism diagram makes a claim more credible. Most important first. Each must match something the script actually says.`,
    "",
    "OVERLAY TYPES:",
    '- "diagram": a labeled medical textbook illustration at the TISSUE or ORGAN level, where anatomy is easy to get right: artery cross-section with plaque inside the wall under the endothelium, a narrowed artery next to a healthy one, the liver releasing and clearing LDL from the bloodstream, LDL receptors on the liver cell surface binding LDL. Give a precise visual description and 2 to 6 short anatomical labels.',
    '- For a biochemical PATHWAY (cholesterol synthesis, how statins or red yeast rice act, CoQ10), make the diagram a simple labeled flow schematic of boxes and arrows, never a drawing of molecules inside a cell. Use the real order: Acetyl-CoA, HMG-CoA, HMG-CoA reductase (the blocked step), Mevalonate, then Cholesterol, with CoQ10 branching off after mevalonate. Step names go inside the boxes only, no repeated label column. Write the enzyme on the arrow from HMG-CoA to Mevalonate, with an inhibition mark labeled "Statins / red yeast rice" there.',
    "- Artery anatomy: the endothelium is the thin layer lining the lumen and it covers the plaque. The plaque sits under it inside the intima, with a lipid core under a fibrous cap. Good labels: Lumen, Endothelium, Fibrous cap, Lipid core, Smooth muscle (media).",
    '- "chart": a bar chart of a study result. Only for a source that "has chart data". The numbers are filled in automatically.',
    '- "card": a citation card summarizing one study. Use when the script states a study-backed claim.',
    "Use at least two different types across the shots. Prefer chart and card whenever the script makes a claim a study below supports.",
    "",
    "EVIDENCE LIBRARY. These are the ONLY sources you may cite. Never invent a study, journal, number or author:",
    library,
    "",
    "SCRIPT:",
    script,
    "",
    "Return JSON only, no markdown fence:",
    '{"shots":[{"type":"diagram|chart|card","title":"internal name, max 5 words","caption":"on-screen caption, max 9 words","voiceover":"the script line it supports, max 20 words","source":"library key, or empty for a diagram with no source","labels":["diagram only: short labels"],"visual":"diagram only: what is drawn, the cross-section or cutaway, what each structure is doing. No text instructions."}]}',
  ].join("\n");
}

/**
 * Cleans Claude's plan: citations outside EVIDENCE are dropped, a chart without
 * chart data becomes a card, a sourceless card becomes a diagram, and a
 * diagram with nothing to draw is skipped.
 */
export function toShots(raw: unknown): Shot[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item): Shot | null => {
      const s = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
      const src = s.source;
      const source = own(EVIDENCE, src) ? src : "";
      const t = s.type;
      let type: OverlayType = own(OVERLAY_TYPES, t) ? (t as OverlayType) : "diagram";
      if (type === "chart" && !(source && EVIDENCE[source].chart))
        type = source ? "card" : "diagram";
      if (type === "card" && !source) type = "diagram";
      if (type === "diagram" && !String(s.visual || "").trim()) return null;
      return {
        type,
        source,
        cite: source ? EVIDENCE[source].cite : "",
        title: String(s.title || "Overlay").slice(0, 60),
        caption: String(s.caption || "").slice(0, 120),
        voiceover: String(s.voiceover || "").slice(0, 200),
        prompt: overlayPrompt(type, { ...s, source }),
      };
    })
    .filter((s): s is Shot => s !== null)
    .slice(0, OVERLAY_SHOTS);
}
