/**
 * Configuration resolution.
 *
 * JSON only, never JavaScript. Precedence, lowest to highest:
 * defaults < profile < config file < command line. Every effective leaf records which layer won.
 */

import { FAIL_ON_VALUES, IS } from "../core/enums.ts";
import type { FailOn, OutputFormat } from "../core/enums.ts";
import type { Rule, RuleOptions } from "../core/rule.ts";
import type { ReportConfig } from "../core/types.ts";
import { ALL_RULES, RULES_BY_ID } from "../rules/index.ts";
import {
  CONFIG_CONTRACT_VERSION,
  LOCALE_AUTO,
  OFF_BY_DEFAULT_RULE_IDS,
  PROFILES,
  PROFILE_NAMES,
  canonicalLocale,
  configPointer,
  defaultCoverageFloor,
  effectiveConfigFingerprint,
  validateConfigFile,
} from "./contract.ts";
import type {
  ConfigFile,
  ConfigSource,
  EffectiveConfig,
  ProfileName,
} from "./contract.ts";
import { DOCUMENT_TIMEOUT_MAX_MS, DOCUMENT_TIMEOUT_MIN_MS, DOCUMENT_TIMEOUT_MS } from "../measure/freeze.ts";
import type { ConfigFileRecord } from "./discover.ts";

/** The evidence directory of a run without `--out-dir`; a command-line option only, never a config field. */
export const DEFAULT_OUT_DIR = "breaklint-report";

export type { ConfigFile, ConfigSource, EffectiveConfig, ProfileName } from "./contract.ts";
export { CONFIG_CONTRACT_VERSION } from "./contract.ts";

export interface ResolvedConfig {
  contractVersion: typeof CONFIG_CONTRACT_VERSION;
  /** The JSON file the values came from, or null when none was named or discovered. */
  file: ConfigFileRecord | null;
  profile: ProfileName;
  profileSource: ConfigSource;
  failOn: FailOn;
  format: OutputFormat;
  outDir: string;
  activeRules: Rule[];
  disabledRuleIds: string[];
  /** Active rules the user asked for by name: they must have measured something wherever they apply. */
  requestedRuleIds: string[];
  optionsByRule: Record<string, RuleOptions>;
  coverageFloorsByRule: Record<string, number>;
  coverageFloors: { ruleId: string; default: number; effective: number; source: ConfigSource }[];
  evidenceBinding: boolean;
  sourceMapInjection: boolean;
  network: { mode: "offline" | "allowlist"; allowed: string[] };
  locale: string;
  documentTimeoutMs: number;
  effective: EffectiveConfig;
  sources: Record<string, ConfigSource>;
  fingerprint: string;
}

export class UsageError extends Error {}

function usage<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    if (error instanceof UsageError) throw error;
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
}

function assertOrigin(origin: string): void {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    throw new UsageError(`--allow-network ${origin}: expected an http(s) origin such as https://example.com.`);
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.origin !== origin || url.pathname !== "/") {
    throw new UsageError(`--allow-network ${origin}: expected an exact http(s) origin without path, query, or hash.`);
  }
}

const COUNT_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve",
  "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"];
/** A count as the messages spell it: a word up to twenty, digits beyond. */
function countWord(n: number): string {
  return COUNT_WORDS[n] ?? String(n);
}

export function resolveConfig(input: {
  file: unknown | undefined;
  /** Where `file` was read from; reported, never part of the effective config or fingerprint. */
  fileRecord?: ConfigFileRecord | null;
  cli: {
    profile?: string | undefined;
    failOn?: string | undefined;
    format?: string | undefined;
    outDir?: string | undefined;
    disable?: string[] | undefined;
    only?: string[] | undefined;
    noEvidenceBinding?: boolean | undefined;
    noSourceMap?: boolean | undefined;
    allowNetwork?: string[] | undefined;
    locale?: string | undefined;
    documentTimeoutMs?: number | undefined;
  };
}): ResolvedConfig {
  return usage(() => resolveValidated(
    input.file === undefined ? {} : validateConfigFile(input.file),
    input.cli,
    input.file === undefined ? null : input.fileRecord ?? null,
  ));
}

function resolveValidated(
  file: ConfigFile,
  cli: Parameters<typeof resolveConfig>[0]["cli"],
  fileRecord: ConfigFileRecord | null,
): ResolvedConfig {
  const sources: Record<string, ConfigSource> = {};
  const source = (path: string, value: ConfigSource): void => {
    sources[path] = value;
  };

  if (file.profile === "strict" && cli.profile === "default") {
    throw new UsageError(
      `--profile default cannot lower coverage established by config profile strict; ` +
        `Configuration Contract v1 permits stricter coverage only.`,
    );
  }
  const profile = (cli.profile ?? file.profile ?? "default") as ProfileName;
  if (!(PROFILE_NAMES as readonly string[]).includes(profile)) {
    throw new UsageError(`config: profile must be one of ${PROFILE_NAMES.join(", ")}.`);
  }
  const profileDefinition = PROFILES[profile];
  const profileSource: ConfigSource =
    cli.profile !== undefined ? "cli" : file.profile === undefined ? "default" : "config";

  const failOnRaw = cli.failOn ?? file.failOn ?? profileDefinition.failOn;
  if (!IS.failOn.has(failOnRaw)) {
    // Counted from the registry, never written down: a literal count went stale once rules were added.
    // Experimental rules are counted apart: their findings never trigger exit 1, whatever --fail-on
    // asks; their declines still count against a coverage floor (exit 4), like any rule's.
    const proven = ALL_RULES.filter((rule) => rule.proofSource !== null).length;
    const experimental = ALL_RULES.filter((rule) => rule.proofSource === null && rule.experimental).length;
    const heuristic = ALL_RULES.length - proven - experimental;
    throw new UsageError(
      `--fail-on ${failOnRaw} is not one of ${FAIL_ON_VALUES.join(", ")}. ` +
        `The default is "error": ${countWord(proven)} ${proven === 1 ? "rule carries" : "rules carry"} a named proof source, ` +
        `and ${countWord(heuristic)} ${heuristic === 1 ? "other rule is a heuristic" : "others are heuristics"} ` +
        `that should not break a build unless you ask ${heuristic === 1 ? "it" : "them"} to` +
        (experimental === 0 ? "." : `; findings of ${countWord(experimental)} experimental ${experimental === 1 ? "rule" : "rules"} never trigger exit 1 (coverage floors still apply).`),
    );
  }
  const failOn = failOnRaw as FailOn;
  source(
    configPointer("failOn"),
    cli.failOn !== undefined ? "cli" : file.failOn !== undefined ? "config" : profile === "default" ? "default" : "profile",
  );

  const formatRaw = cli.format ?? "console";
  if (!IS.outputFormat.has(formatRaw)) throw new UsageError(`--format ${formatRaw} is not a known output format.`);
  const format = formatRaw as OutputFormat;

  const outDir = cli.outDir ?? DEFAULT_OUT_DIR;
  if (outDir.trim().length === 0) throw new UsageError("--out-dir needs a non-empty value.");

  const localeRaw = cli.locale ?? file.locale ?? LOCALE_AUTO;
  let locale: string;
  try {
    locale = canonicalLocale(localeRaw);
  } catch {
    throw new UsageError(`--locale ${localeRaw}: expected "auto" or a valid language tag such as de-DE or en-US.`);
  }
  const localeSource: ConfigSource = cli.locale !== undefined ? "cli" : file.locale !== undefined ? "config" : "default";
  source(configPointer("locale"), localeSource);
  const documentTimeoutMs = cli.documentTimeoutMs ?? file.documentTimeoutMs ?? DOCUMENT_TIMEOUT_MS;
  if (!Number.isSafeInteger(documentTimeoutMs) || documentTimeoutMs < DOCUMENT_TIMEOUT_MIN_MS ||
    documentTimeoutMs > DOCUMENT_TIMEOUT_MAX_MS) {
    throw new UsageError(`documentTimeoutMs must be an integer from ${DOCUMENT_TIMEOUT_MIN_MS} to ${DOCUMENT_TIMEOUT_MAX_MS}.`);
  }
  source(configPointer("documentTimeoutMs"),
    cli.documentTimeoutMs !== undefined ? "cli" : file.documentTimeoutMs !== undefined ? "config" : "default");

  // The profile decides which rules run before config or CLI is consulted. Registration is not
  // activation: see OFF_BY_DEFAULT_RULE_IDS in the contract for why exactly one rule is off here.
  const enabled = new Map(ALL_RULES.map((rule) => [rule.id, profileDefinition.enabledByDefault(rule)]));
  const enabledSources = new Map(ALL_RULES.map((rule): [string, ConfigSource] => [
    rule.id,
    OFF_BY_DEFAULT_RULE_IDS.has(rule.id) && profile !== "default" ? "profile" : "default",
  ]));
  const requested = new Set(cli.only ?? []);
  for (const [id, value] of Object.entries(file.rules ?? {})) {
    // Options for a rule that runs anyway only tune it; an entry that turns a rule on asks for it.
    if (value === true || (value !== false && !enabled.get(id))) requested.add(id);
    enabled.set(id, value !== false);
    enabledSources.set(id, "config");
  }
  if (cli.only && cli.only.length > 0) {
    const only = new Set(cli.only);
    for (const id of only) if (!RULES_BY_ID.has(id)) throw new UsageError(`--only ${id}: no such rule.`);
    for (const rule of ALL_RULES) {
      enabled.set(rule.id, only.has(rule.id));
      enabledSources.set(rule.id, "cli");
    }
  }
  for (const id of cli.disable ?? []) {
    if (!RULES_BY_ID.has(id)) throw new UsageError(`--disable ${id}: no such rule.`);
    enabled.set(id, false);
    enabledSources.set(id, "cli");
  }

  const optionsByRule: Record<string, RuleOptions> = {};
  const coverageFloorsByRule: Record<string, number> = {};
  const coverageFloors: ResolvedConfig["coverageFloors"] = [];
  const effectiveRules: EffectiveConfig["rules"] = {};

  for (const rule of ALL_RULES) {
    const optionValues: Record<string, RuleOptions[string]> = { ...rule.defaultOptions };
    const configured = file.rules?.[rule.id];
    const overrides = configured && typeof configured === "object" ? configured : {};
    for (const key of Object.keys(rule.defaultOptions)) {
      const path = configPointer("rules", rule.id, "options", key);
      if (key === "locale") {
        optionValues[key] = locale;
        source(path, localeSource);
      } else if (Object.hasOwn(overrides, key)) {
        const override = overrides[key] as RuleOptions[string];
        optionValues[key] =
          key === "excludeTags" && Array.isArray(override)
            ? [...new Set(override.map((tag) => tag.toLowerCase()))].sort()
            : override;
        source(path, "config");
      } else {
        source(path, "default");
      }
    }
    optionsByRule[rule.id] = Object.freeze(optionValues);

    const baseFloor = profileDefinition.coverageFloor(rule);
    const configuredFloor = file.coverageFloors?.[rule.id];
    if (configuredFloor !== undefined && configuredFloor < baseFloor) {
      throw new UsageError(
        `config: coverageFloors."${rule.id}" cannot lower the active ${profile} floor ` +
          `from ${baseFloor} to ${configuredFloor}; Configuration Contract v1 permits stricter floors only.`,
      );
    }
    const effectiveFloor = configuredFloor ?? baseFloor;
    const floorSource: ConfigSource =
      configuredFloor !== undefined ? "config" : profile === "strict" ? "profile" : "default";
    coverageFloorsByRule[rule.id] = effectiveFloor;
    coverageFloors.push({
      ruleId: rule.id,
      default: defaultCoverageFloor(rule),
      effective: effectiveFloor,
      source: floorSource,
    });

    const isEnabled = enabled.get(rule.id) ?? false;
    effectiveRules[rule.id] = {
      enabled: isEnabled,
      options: optionsByRule[rule.id]!,
      coverageFloor: effectiveFloor,
      ...(isEnabled && requested.has(rule.id) ? { requested: true as const } : {}),
    };
    const enabledSource = enabledSources.get(rule.id) ?? "default";
    source(configPointer("rules", rule.id, "enabled"), enabledSource);
    if (effectiveRules[rule.id]!.requested) source(configPointer("rules", rule.id, "requested"), enabledSource);
    source(configPointer("rules", rule.id, "coverageFloor"), floorSource);
  }

  const allowed = [...new Set(cli.allowNetwork ?? [])];
  for (const origin of allowed) assertOrigin(origin);
  allowed.sort();
  const network = {
    mode: allowed.length > 0 ? ("allowlist" as const) : ("offline" as const),
    allowed,
  };
  const networkSource: ConfigSource = cli.allowNetwork && cli.allowNetwork.length > 0 ? "cli" : "default";
  source(configPointer("network", "mode"), networkSource);
  source(configPointer("network", "allowed"), networkSource);

  const evidenceBinding = !cli.noEvidenceBinding;
  const sourceMapInjection = !cli.noSourceMap;
  source(configPointer("evidenceBinding"), cli.noEvidenceBinding ? "cli" : "default");
  source(configPointer("sourceMapInjection"), cli.noSourceMap ? "cli" : "default");

  const effective: EffectiveConfig = {
    failOn,
    locale,
    documentTimeoutMs,
    evidenceBinding,
    sourceMapInjection,
    network,
    rules: effectiveRules,
  };

  const activeRules = ALL_RULES.filter((rule) => effectiveRules[rule.id]!.enabled);
  return {
    contractVersion: CONFIG_CONTRACT_VERSION,
    file: fileRecord,
    profile,
    profileSource,
    failOn,
    format,
    outDir,
    activeRules,
    disabledRuleIds: ALL_RULES.filter((rule) => !effectiveRules[rule.id]!.enabled).map((rule) => rule.id),
    requestedRuleIds: activeRules.filter((rule) => effectiveRules[rule.id]!.requested).map((rule) => rule.id),
    optionsByRule,
    coverageFloorsByRule,
    coverageFloors,
    evidenceBinding,
    sourceMapInjection,
    network,
    locale,
    documentTimeoutMs,
    effective,
    sources,
    fingerprint: effectiveConfigFingerprint(effective),
  };
}

export function coverageFloorMap(config: ResolvedConfig): Record<string, number> {
  return { ...config.coverageFloorsByRule };
}

/** The one projection from the resolved contract into the public report model. */
export function toReportConfig(
  config: ResolvedConfig,
  runtime: { interventions: string[]; networkBlocked: number; documentRoot?: NonNullable<ReportConfig["documentRoot"]> },
): ReportConfig {
  return {
    contractVersion: config.contractVersion,
    file: config.file,
    ...(runtime.documentRoot ? { documentRoot: runtime.documentRoot } : {}),
    fingerprint: config.fingerprint,
    profile: config.profile,
    profileSource: config.profileSource,
    failOn: config.failOn,
    activeRules: config.activeRules.map((rule) => rule.id),
    disabledRules: config.disabledRuleIds,
    coverageFloors: config.coverageFloors,
    effective: config.effective,
    sources: config.sources,
    interventions: runtime.interventions,
    sourceMapInjection: config.sourceMapInjection,
    evidenceBinding: config.evidenceBinding,
    network: { ...config.network, blocked: runtime.networkBlocked },
  };
}
