/**
 * Configuration Contract v1.
 *
 * The rule registry is the only source for rule ids, default option names/types and proof source.
 * Runtime validation and the published JSON Schema both derive from it. A field copied into a
 * second table would eventually be accepted by one path and ignored by the other — the defect this
 * module exists to make structurally difficult.
 */

import { COVERAGE_FLOOR_BY_SEVERITY, FAIL_ON_VALUES } from "../core/enums.ts";
import type { FailOn } from "../core/enums.ts";
import { sha256 } from "../core/fingerprint.ts";
import type { Rule, RuleOptions } from "../core/rule.ts";
import { ALL_RULES, RULES_BY_ID } from "../rules/index.ts";
import { DOCUMENT_TIMEOUT_MAX_MS, DOCUMENT_TIMEOUT_MIN_MS, DOCUMENT_TIMEOUT_MS } from "../measure/freeze.ts";
import { LOCALE_AUTO, LOCALE_PATTERN_SOURCE as LOCALE_PATTERN_TEXT, isLanguageTag } from "../core/locale.ts";

export const CONFIG_CONTRACT_VERSION = 1 as const;
export const CONFIG_SOURCES = ["default", "profile", "config", "cli"] as const;
export type ConfigSource = (typeof CONFIG_SOURCES)[number];

export const PROFILE_NAMES = ["default", "strict"] as const;
export type ProfileName = (typeof PROFILE_NAMES)[number];

export { LOCALE_AUTO, LOCALE_FALLBACK, LOCALE_PATTERN_SOURCE } from "../core/locale.ts";

export type ConfigFile = {
  /** Editor annotation only (for example "./breaklint.schema.json"). Validated as a string, never applied. */
  $schema?: string;
  profile?: string;
  failOn?: string;
  rules?: Record<string, boolean | Record<string, unknown>>;
  coverageFloors?: Record<string, number>;
  locale?: string;
  documentTimeoutMs?: number;
};

export interface EffectiveRuleConfig {
  enabled: boolean;
  options: RuleOptions;
  coverageFloor: number;
  /** The user asked for this rule by name; hashed, because it changes the verdict (Report 7, optional). */
  requested?: true;
}

export interface EffectiveConfig {
  failOn: FailOn;
  locale: string;
  documentTimeoutMs: number;
  evidenceBinding: boolean;
  sourceMapInjection: boolean;
  network: { mode: "offline" | "allowlist"; allowed: string[] };
  rules: Record<string, EffectiveRuleConfig>;
}

export interface ProfileDefinition {
  failOn: FailOn;
  coverageFloor(rule: Rule): number;
  /** Whether this profile runs the rule when nothing in config or CLI says otherwise. */
  enabledByDefault(rule: Rule): boolean;
}

/**
 * Rules the default profile does not run.
 *
 * Being registered and being on by default are different claims, and until 0.6.0 this project
 * only had the first. `layout/half-empty-page` is the case that forced the distinction: measured
 * on a 40-document corpus built for the purpose, it fired on 37 of them. Its quantity saturates —
 * `netFill` sums glyph-box heights, not line boxes, and so never counts leading or block margins;
 * full prose pages at line-height 1.5 read 0.58–0.72 against a threshold of 0.60 — so most of
 * those 37 are pages a reader calls full. A warning that appears on nine documents out of ten
 * teaches its reader to skip warnings, and that cost is paid by every other rule in the run.
 *
 * It is not retired and not renamed: `layout/half-empty-page` has been a public rule id since
 * 0.5.0 and lives in configurations, `--disable` invocations, stored reports and fingerprints.
 * It stays measurable, and three unchanged paths turn it back on — `profile: "strict"`,
 * `rules: { "layout/half-empty-page": true }`, or `--only layout/half-empty-page`.
 *
 * The threshold was NOT lowered instead. 0.60 is uncalibrated; replacing it with a second
 * uncalibrated number would move the noise rather than account for it.
 *
 * The two figure rules are off because they never fired on the model panel's corpus, so nothing
 * says how their findings read. `layout/empty-box-fragment` (0.12.0) was built from a defect that
 * panel saw and no rule reported; its own 20 findings there were then judged blind, all confirmed,
 * so it runs by default from its first release.
 *
 * `layout/table-header-not-repeated` and `layout/table-column-drift` were off until 0.12.0 for
 * want of evidence, not for evidence against them. The model panel of 0.12.0 (docs/model-panel.md,
 * src/rules/model-panel.ts) confirmed nearly all of their findings on ten printed guides, so they
 * run by default from 0.12.0 on. That is a reading of precision on one corpus, not a calibration.
 */
export const OFF_BY_DEFAULT_RULE_IDS: ReadonlySet<string> = new Set(["layout/half-empty-page", "figure/caption-separated", "figure/dangling-reference"]);

/**
 * Default-profile coverage floors that differ from the severity's floor.
 *
 * The table rules measure only tables of a structure they can follow: simple `colspan` rows, no
 * `rowspan`, a header that exists. A document whose tables are all of another kind would decline
 * every candidate and, at the warning floor of 0.5, end with exit 4 — a run that found nothing
 * wrong stopped because a rule that was not asked for by name could not look. Turned on by
 * default in 0.12.0, they therefore start at floor 0 there: every decline stays listed in
 * `notMeasured` and in the report's declined candidates, it just does not decide the exit code.
 * `profile: "strict"` (floor 1) and an explicit `coverageFloor` in the config are unchanged.
 *
 * `layout/empty-box-fragment` is new in 0.12.0 and on by default for the same reason, and it
 * declines on its own grounds: a split box in multicolumn flow (`env/multicolumn`) or with an
 * unusable measurement (`env/invalid-measurement`). At the warning floor those declines would end
 * exit 4 on a document 0.11.1 passed, for a rule the user never asked for; floor 0 lists them
 * without letting them decide the exit code.
 */
export const DEFAULT_PROFILE_COVERAGE_FLOORS: Readonly<Record<string, number>> = Object.freeze({
  "layout/table-header-not-repeated": 0,
  "layout/table-column-drift": 0,
  "layout/empty-box-fragment": 0,
});

export const PROFILES: Readonly<Record<ProfileName, ProfileDefinition>> = Object.freeze({
  default: Object.freeze({
    failOn: "error" as const,
    coverageFloor: (rule: Rule) => defaultCoverageFloor(rule),
    enabledByDefault: (rule: Rule) => !OFF_BY_DEFAULT_RULE_IDS.has(rule.id),
  }),
  strict: Object.freeze({
    failOn: "warn" as const,
    coverageFloor: (_rule: Rule) => 1,
    // `strict` asks for everything the tool can measure, experimental quantities included.
    enabledByDefault: (_rule: Rule) => true,
  }),
});

export function defaultCoverageFloor(rule: Pick<Rule, "id" | "severity">): number {
  return DEFAULT_PROFILE_COVERAGE_FLOORS[rule.id] ?? COVERAGE_FLOOR_BY_SEVERITY[rule.severity];
}

export function configPointer(...segments: string[]): string {
  return `/${segments.map((segment) => segment.replace(/~/gu, "~0").replace(/\//gu, "~1")).join("/")}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function unknownKeys(value: Record<string, unknown>, allowed: readonly string[]): string[] {
  const allow = new Set(allowed);
  return Object.keys(value).filter((key) => !allow.has(key)).sort();
}

/**
 * `auto` (the default since 0.12.0: each document's root `<html lang>`, else de-DE) or one
 * explicit language tag. `auto` is matched exactly; `Auto` is a typo, not a request.
 */
function assertLocale(value: unknown, path: string): asserts value is string {
  if (typeof value !== "string" || (value !== LOCALE_AUTO && !isLanguageTag(value))) {
    throw new Error(`${path} must be "auto" or a supported language tag such as de-DE or en-US.`);
  }
}

export function canonicalLocale(value: string): string {
  assertLocale(value, "locale");
  if (value === LOCALE_AUTO) return value;
  return value
    .split("-")
    .map((part, index) => {
      if (index === 0) return part.toLowerCase();
      if (/^[A-Za-z]{4}$/u.test(part)) return `${part[0]!.toUpperCase()}${part.slice(1).toLowerCase()}`;
      if (/^[A-Za-z]{2}$/u.test(part)) return part.toUpperCase();
      return part.toLowerCase();
    })
    .join("-");
}

function assertOptionValue(rule: Rule, key: string, value: unknown): void {
  const expected = rule.defaultOptions[key];
  const path = `config: rules."${rule.id}".${key}`;
  if (typeof expected === "number") {
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
      throw new Error(`${path} must be a finite number greater than or equal to 0.`);
    }
    const bounds = rule.optionBounds?.[key];
    if (bounds && (!Number.isSafeInteger(value) || value > bounds.maximum)) {
      throw new Error(`${path} must be a safe integer between 0 and ${bounds.maximum}.`);
    }
    return;
  }
  if (typeof expected === "string") {
    if (typeof value !== "string" || value.length === 0) {
      throw new Error(`${path} must be a non-empty string.`);
    }
    return;
  }
  if (typeof expected === "boolean") {
    if (typeof value !== "boolean") throw new Error(`${path} must be a boolean.`);
    return;
  }
  if (Array.isArray(expected)) {
    if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string" || entry.length === 0)) {
      throw new Error(`${path} must be an array of non-empty strings.`);
    }
    if (key === "excludeTags" && value.some((entry) => !/^[A-Za-z][A-Za-z0-9-]*$/u.test(entry))) {
      throw new Error(`${path} accepts HTML tag names, not CSS selectors.`);
    }
    return;
  }
  throw new Error(`${path} has no runtime option contract.`);
}

function validateRuleValue(rule: Rule, value: unknown): void {
  if (typeof value === "boolean") return;
  if (!isRecord(value)) {
    throw new Error(`config: rules."${rule.id}" must be true, false, or an options object.`);
  }
  const keys = Object.keys(value).sort();
  if (rule.proofSource === "A" && keys.length > 0) {
    throw new Error(
      `config: rules."${rule.id}" has a proof-source-A threshold; its options are fixed in ` +
        `Configuration Contract v1 and cannot be overridden.`,
    );
  }
  const allowed = Object.keys(rule.defaultOptions).filter((key) => key !== "locale");
  const unknown = unknownKeys(value, allowed);
  if (unknown.length > 0) {
    if (unknown[0] === "excludeSelectors" && Object.hasOwn(rule.defaultOptions, "excludeTags")) {
      throw new Error(
        `config: rules."${rule.id}" option "excludeSelectors" was renamed to "excludeTags" in ` +
          `Configuration Contract v1; provide HTML tag names, not CSS selectors.`,
      );
    }
    throw new Error(`config: rules."${rule.id}" has unknown option "${unknown[0]}".`);
  }
  for (const key of keys) assertOptionValue(rule, key, value[key]);
}

/** Validate a parsed JSON value before resolution. Unknown input never becomes an ignored field. */
export function validateConfigFile(raw: unknown): ConfigFile {
  if (!isRecord(raw)) throw new Error("config must be a JSON object.");
  const unknown = unknownKeys(raw, ["$schema", "profile", "failOn", "rules", "coverageFloors", "locale", "documentTimeoutMs"]);
  if (unknown.length > 0) throw new Error(`config: unknown top-level field "${unknown[0]}".`);
  // `$schema` lets an editor associate breaklint.schema.json with the file. It is accepted so the
  // file can carry it, and it must still be a string so a typo'd structure is not waved through;
  // its value never reaches resolution, the effective config or the fingerprint.
  if (raw.$schema !== undefined && typeof raw.$schema !== "string") {
    throw new Error("config: $schema must be a string; it is an editor annotation and breaklint ignores its value.");
  }

  if (raw.profile !== undefined) {
    if (typeof raw.profile !== "string" || !(PROFILE_NAMES as readonly string[]).includes(raw.profile)) {
      throw new Error(`config: profile must be one of ${PROFILE_NAMES.join(", ")}.`);
    }
  }
  if (raw.failOn !== undefined) {
    if (typeof raw.failOn !== "string" || !(FAIL_ON_VALUES as readonly string[]).includes(raw.failOn)) {
      throw new Error(`config: failOn must be one of ${FAIL_ON_VALUES.join(", ")}.`);
    }
  }
  if (raw.locale !== undefined) assertLocale(raw.locale, "config: locale");
  if (raw.documentTimeoutMs !== undefined &&
    (!Number.isSafeInteger(raw.documentTimeoutMs) ||
      (raw.documentTimeoutMs as number) < DOCUMENT_TIMEOUT_MIN_MS ||
      (raw.documentTimeoutMs as number) > DOCUMENT_TIMEOUT_MAX_MS)) {
    throw new Error(`config: documentTimeoutMs must be an integer from ${DOCUMENT_TIMEOUT_MIN_MS} to ${DOCUMENT_TIMEOUT_MAX_MS}.`);
  }

  if (raw.rules !== undefined) {
    if (!isRecord(raw.rules)) throw new Error("config: rules must be an object.");
    for (const [id, value] of Object.entries(raw.rules)) {
      const rule = RULES_BY_ID.get(id);
      if (!rule) throw new Error(`config: rules."${id}" is not a known rule.`);
      validateRuleValue(rule, value);
    }
  }

  if (raw.coverageFloors !== undefined) {
    if (!isRecord(raw.coverageFloors)) throw new Error("config: coverageFloors must be an object.");
    for (const [id, value] of Object.entries(raw.coverageFloors)) {
      if (!RULES_BY_ID.has(id)) throw new Error(`config: coverageFloors."${id}" is not a known rule.`);
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1) {
        throw new Error(`config: coverageFloors."${id}" must be a finite number between 0 and 1.`);
      }
    }
  }

  return raw as ConfigFile;
}

function optionSchema(key: string, defaultValue: RuleOptions[string], bounds?: { integer: true; maximum: number }): Record<string, unknown> {
  if (typeof defaultValue === "number") return { type: bounds ? "integer" : "number", minimum: 0, ...(bounds ? { maximum: bounds.maximum } : {}), default: defaultValue };
  if (typeof defaultValue === "string") return { type: "string", minLength: 1, default: defaultValue };
  if (typeof defaultValue === "boolean") return { type: "boolean", default: defaultValue };
  return {
    type: "array",
    items: {
      type: "string",
      minLength: 1,
      ...(key === "excludeTags" ? { pattern: "^[A-Za-z][A-Za-z0-9-]*$" } : {}),
    },
    default: [...defaultValue],
  };
}

/** JSON Schema is generated from the same runtime registry used by validateConfigFile(). */
export function configSchema(): Record<string, unknown> {
  const ruleProperties = Object.fromEntries(
    ALL_RULES.map((rule) => {
      const properties = Object.fromEntries(
        Object.entries(rule.defaultOptions)
          .filter(([key]) => key !== "locale" && rule.proofSource !== "A")
          .map(([key, value]) => [key, optionSchema(key, value, rule.optionBounds?.[key])]),
      );
      return [
        rule.id,
        {
          oneOf: [
            { type: "boolean" },
            { type: "object", additionalProperties: false, properties },
          ],
          description:
            rule.proofSource === "A"
              ? "Rule enablement only. Proof-source-A options are fixed by Configuration Contract v1."
              : rule.summary,
        },
      ];
    }),
  );
  const floorProperties = Object.fromEntries(
    ALL_RULES.map((rule) => [
      rule.id,
      {
        type: "number",
        minimum: defaultCoverageFloor(rule),
        maximum: 1,
        description: "May raise the active profile floor; runtime rejects lowering a stricter profile.",
      },
    ]),
  );
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: "https://dargel-solutions.de/schemas/breaklint/config-v1.json",
    title: "breaklint Configuration Contract v1",
    description: "JSON-only, fail-closed configuration for breaklint 0.2.x.",
    type: "object",
    additionalProperties: false,
    properties: {
      $schema: { type: "string", description: "Editor annotation that associates this schema; breaklint ignores its value." },
      profile: { type: "string", enum: [...PROFILE_NAMES], default: "default" },
      failOn: { type: "string", enum: [...FAIL_ON_VALUES] },
      locale: {
        type: "string",
        oneOf: [{ const: LOCALE_AUTO }, { pattern: LOCALE_PATTERN_TEXT }],
        default: LOCALE_AUTO,
        description: "auto: each document's root <html lang> (primary language subtag), else de-DE. A language tag pins every document to it.",
      },
      documentTimeoutMs: { type: "integer", minimum: DOCUMENT_TIMEOUT_MIN_MS, maximum: DOCUMENT_TIMEOUT_MAX_MS, default: DOCUMENT_TIMEOUT_MS },
      rules: { type: "object", additionalProperties: false, properties: ruleProperties },
      coverageFloors: { type: "object", additionalProperties: false, properties: floorProperties },
    },
    allOf: [
      {
        if: { properties: { profile: { const: "strict" } }, required: ["profile"] },
        then: {
          properties: {
            coverageFloors: {
              type: "object",
              additionalProperties: false,
              properties: Object.fromEntries(
                ALL_RULES.map((rule) => [rule.id, { type: "number", minimum: 1, maximum: 1 }]),
              ),
            },
          },
        },
      },
    ],
  };
}

/** Deterministic JSON for fingerprints and generated artifacts; arrays retain semantic order. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((entry) => canonicalJson(entry)).join(",")}]`;
  if (isRecord(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

export function effectiveConfigFingerprint(config: EffectiveConfig): string {
  return sha256(`breaklint-effective-config-v1\0${canonicalJson(config)}`);
}
