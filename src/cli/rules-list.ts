/**
 * `breaklint rules`: which rules exist, which run by default, what each is based on, and what a
 * blind model panel said about their findings.
 *
 * Until 0.12.0 the answer was spread over the README table, `docs/rules/` and the config schema.
 * An agent choosing `--only` or a person deciding whether to trust a warning needs it in one call,
 * from the registry itself, so it cannot drift from what the checker will do.
 *
 * Read-only: it renders nothing and reads only the package manifest, for the rule-page links.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";

import { PROFILES } from "../config/contract.ts";
import { basisFor, type RuleBasis } from "../rules/evidence-basis.ts";
import { ALL_RULES } from "../rules/index.ts";
import { MODEL_PANEL, panelEntryFor, panelSummary, panelVerdict, type PanelVerdict } from "../rules/model-panel.ts";
import { UsageError } from "../config/resolve.ts";
import { ruleHelpUri } from "../report/sarif.ts";
import { out } from "./out.ts";

export interface RuleListing {
  id: string;
  severity: string;
  /** Run by `profile: "default"` when nothing in config or CLI says otherwise. */
  defaultOn: boolean;
  experimental: boolean;
  /** Named proof source; only rules with one can carry `error`. */
  proofSource: string | null;
  summary: string;
  /** The rule page of this release; null where the version names no release tag. */
  docs: string | null;
  /** What the rule rests on, and the sources. Not a calibration. */
  basis: RuleBasis | null;
  panel: { verdict: PanelVerdict; summary: string; medianImpact: number | null; missedOnProbes: number } | null;
}

export interface RulesResult {
  tool: { name: "breaklint" };
  /** Not a calibration; see docs/model-panel.md. */
  modelPanel: { release: string; date: string; judges: string[]; calibrated: false };
  rules: RuleListing[];
}

export function listRules(version: string): RulesResult {
  return {
    tool: { name: "breaklint" },
    modelPanel: {
      release: MODEL_PANEL.release,
      date: MODEL_PANEL.date,
      judges: MODEL_PANEL.judges.map((judge) => `${judge.vendor} ${judge.model}`),
      calibrated: false,
    },
    rules: ALL_RULES.map((rule) => {
      const entry = panelEntryFor(rule.id);
      return {
        id: rule.id,
        severity: rule.severity,
        defaultOn: PROFILES.default.enabledByDefault(rule),
        experimental: rule.experimental,
        proofSource: rule.proofSource,
        summary: rule.summary,
        docs: ruleHelpUri(rule.id, version) ?? null,
        basis: basisFor(rule.id) ?? null,
        panel: entry === undefined
          ? null
          : { verdict: panelVerdict(entry), summary: panelSummary(entry), medianImpact: entry.medianImpact, missedOnProbes: entry.missedOnProbes },
      };
    }),
  };
}

export function formatRules(result: RulesResult): string {
  const width = Math.max(...result.rules.map((rule) => rule.id.length));
  const lines = result.rules.map((rule) => {
    const state = rule.defaultOn ? "on " : "off";
    const tag = rule.experimental ? " experimental" : "";
    const panel = rule.panel === null ? "not judged" : `${rule.panel.verdict}: ${rule.panel.summary}`;
    const basis = (rule.basis?.basis ?? "unknown").padEnd(10);
    return `  ${rule.id.padEnd(width)}  ${rule.severity.padEnd(5)}  ${state}  ${basis}${tag}`.trimEnd() + `\n  ${" ".repeat(width)}  ${panel}`;
  });
  const onCount = result.rules.filter((rule) => rule.defaultOn).length;
  return [
    `${result.rules.length} rules, ${onCount} on by default (profile default; strict runs all).`,
    `Model panel ${result.modelPanel.date} on ${result.modelPanel.release}: ${result.modelPanel.judges.join(", ")}.`,
    "A blind second reading of each rule's findings, not a calibration: docs/model-panel.md.",
    "Experiment, norm or convention: what a rule is based on, not where its limit comes from. Reasons and",
    "sources: each rule's page, or --json.",
    "",
    ...lines,
    "",
    "Turn a rule on or off: \"rules\": { \"<id>\": true } in breaklint.config.json, or --only / --disable.",
    "",
  ].join("\n");
}

export function rulesHelp(exitCodes: string): string {
  return `usage: breaklint rules [--json]

Lists every rule with its severity, whether profile default runs it, what it is based on
(experiment, norm or convention), and what a blind panel of three language models said about its
findings on the maintainers' print corpus.

  --json            Print the list as JSON.

${exitCodes}`;
}

function installedVersion(): string {
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    return (JSON.parse(readFileSync(resolvePath(here, "../../package.json"), "utf8")) as { version?: string }).version ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
}

export function runRules(argv: readonly string[]): number {
  let json = false;
  for (const arg of argv) {
    if (arg === "--json") json = true;
    else throw new UsageError(`unknown option ${arg} for rules. Try breaklint rules --help.`);
  }
  const result = listRules(installedVersion());
  out(json ? `${JSON.stringify(result, null, 2)}\n` : formatRules(result));
  return 0;
}
