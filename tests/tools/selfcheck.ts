/**
 * Static self-application guards.
 *
 * A tool that judges layout quality is measured by the quality of its own output. A widow in
 * the report of a widow checker is a public self-refutation that a stranger finds in seconds.
 *
 * This checks the generated HTML source and project prose. It deliberately makes no layout claim:
 * `selfcheck:live` separately sends that HTML through the real browser, paginator, evidence and
 * rule path. Keeping the two names honest prevents a static string scan from impersonating a
 * successful self-application.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

import { render } from "../../src/report/index.ts";
import { buildReport } from "../../src/core/build-report.ts";
import { runDocument } from "../../src/core/engine.ts";
import { ALL_RULES } from "../../src/rules/index.ts";
import { resolveConfig, toReportConfig } from "../../src/config/resolve.ts";
import type { Snapshot } from "../../src/core/types.ts";
import { shippedCodeFiles, shippedDocuments, sourceCommentIssues } from "./docs-truth.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const problems: string[] = [];
const PACKAGE = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { version: string };

// 1. The generated HTML report must be self-contained and must not reach the network.
const parsed = JSON.parse(readFileSync(join(ROOT, "examples/demo-snapshot.json"), "utf8")) as { snapshot: Snapshot };
const outcome = runDocument(
  { path: "examples/demo.html", snapshot: parsed.snapshot, infrastructure: [] },
  { failOn: "error", activeRules: [...ALL_RULES], optionsByRule: {}, coverageFloors: {} },
);
const report = buildReport({
  outcomes: [outcome],
  mode: "demo",
  source: "handwritten snapshot fixture",
  toolVersion: PACKAGE.version,
  commit: null,
  startedAt: new Date(0).toISOString(),
  durationMs: 0,
  rulesRun: ALL_RULES.length,
  failOn: "error",
  environment: {
    browserVersion: "",
    platform: "selfcheck",
    rendererPath: null,
    rendererPresent: false,
    layoutSource: { engine: "pagedjs", version: "0.4.3" },
    rasterizer: null,
    rasterizerVersion: null,
    textPositionExtractor: null,
    fontFamiliesResolved: [],
    locale: "de-DE",
  },
  config: toReportConfig(resolveConfig({ file: undefined, cli: {} }), {
    interventions: [], networkBlocked: 0,
  }),
});
const html = render(report, "html");
for (const [pattern, why] of [
  [/<script/iu, "the report must contain no script"],
  [/(src|href)\s*=\s*["']https?:/iu, "the report must make no external request"],
  [/@import/iu, "the report must not import a stylesheet"],
] as const) {
  if (pattern.test(html)) problems.push(`html report: ${why}`);
}

// 2. The project's own prose must pass the typography rules it applies to others. The straight
//    apostrophe is the one a typography tool cannot afford in its own README.
// docs/agent-contract.md once shipped with three false contract claims, linked from no file and
// read by no gate. The list is therefore not written by hand: it is every page npm ships (README,
// SECURITY.md, docs/**), from the same function docs-truth uses, so a new page is read on arrival.
const prose = shippedDocuments(ROOT);
if (prose.length < 20) problems.push(`only ${prose.length} shipped documents found; the prose guard has lost its subject`);
for (const file of prose) {
  const text = readFileSync(file, "utf8");
  // Only outside code spans and fenced blocks: a straight quote in a code sample is correct.
  const withoutCode = text.replace(/```[\s\S]*?```/gu, "").replace(/`[^`\n]*`/gu, "");
  const emoji = withoutCode.match(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu);
  if (emoji) problems.push(`${file}: ${emoji.length} emoji`);
  const weWords = withoutCode.match(/(^|[^\w])(we|we're|we've|our|ours)([^\w]|$)/giu);
  if (weWords) problems.push(`${file}: first person plural — one person works here (${weWords.length}x)`);
  for (const banned of ["enterprise-ready", "production-grade", "battle-tested", "blazing fast", "world-class", "seamless"]) {
    if (withoutCode.toLowerCase().includes(banned)) problems.push(`${file}: "${banned}"`);
  }
  // A uniqueness claim is a FORM, not a word. The first version banned the strings "the only"
  // and "the first" outright and fired on "the first build" and "the first version" — a false
  // alarm in the checker that hunts false alarms. What is banned is the claim about this tool.
  const uniqueness =
    /\bno other (tool|linter|checker|library)\b|\bthe (only|first) (tool|linter|checker|library|package|project)\b|\bunique(ly)? (in|among|because)\b/giu;
  const claims = withoutCode.match(uniqueness);
  if (claims) problems.push(`${file}: uniqueness claim — ${claims.join(", ")}`);
}

// 3. No absolute build-machine path anywhere in the published tree: the shipped pages and the
//    changelog, which npm ships too.
for (const file of [...shippedDocuments(ROOT), join(ROOT, "CHANGELOG.md")]) {
  const text = readFileSync(file, "utf8");
  if (/\/(Users|home)\/[a-z][a-z0-9_-]+\//u.test(text)) problems.push(`${file}: absolute build-machine path`);
}

// 4. Code comments ship in dist/ (tsc keeps them). They name no AI model, register id or internal
//    role; docs-truth applies the same check to the installed package's dist/.
const code = shippedCodeFiles(ROOT).filter((file) => file.startsWith(join(ROOT, "src")));
if (code.length < 60) problems.push(`only ${code.length} source files found; the comment guard has lost its subject`);
for (const file of code) problems.push(...sourceCommentIssues(file.slice(ROOT.length), readFileSync(file, "utf8")));

for (const p of problems) console.log(p);
console.log(problems.length === 0 ? "static self-application guards: clean" : `${problems.length} problem(s)`);
process.exit(problems.length === 0 ? 0 : 1);
