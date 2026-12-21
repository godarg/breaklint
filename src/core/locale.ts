/**
 * Which language the type/ rules check a document's text in.
 *
 * The configuration value `locale` is either an explicit language tag or `auto` (the default since
 * 0.12.0). Under `auto` each document is resolved on its own, from the `lang` attribute of its
 * root `<html>` element, reduced to the primary language subtag (`en-GB` -> `en`): the rules
 * compare languages, never regions or scripts. A document without a usable root `lang` keeps the
 * pre-0.12.0 default, `de-DE`, and its report says that this was a fallback.
 *
 * Inside a document nothing changes: every text run carries the `lang` of its nearest ancestor
 * (the root included), and a run whose language differs from the document's resolved language is
 * not a candidate, exactly as a run in another language was never a candidate under an explicit
 * locale. So `<html lang="en">` with a `<span lang="de">` quotation checks the English and skips
 * the German; the German is not checked in German either (docs/known-limits.md).
 *
 * `auto` only checks languages for which the type/ rules document a convention: German and
 * English (`TYPE_CONVENTION_LANGUAGES`). A root `lang` naming any other language resolves to that
 * language, but the rules judge none of the document's text, and the report says so in `note`
 * (Hebrew, for instance, types gershayim as `"`). An explicit locale is taken at its word.
 *
 * An underscore is read as a hyphen before the root `lang` is validated (`en_US` -> `en`): it is
 * the common POSIX spelling of a tag, and rejecting it would silently skip every run that
 * inherits it.
 *
 * This module has no imports on purpose: the contract, the engine and the rules all read it.
 */

export const LOCALE_AUTO = "auto";
/** The pre-0.12.0 default, kept for documents that declare no language. */
export const LOCALE_FALLBACK = "de-DE";

export const LOCALE_PATTERN_SOURCE =
  "^[A-Za-z]{2,3}(?:-[A-Za-z]{4})?(?:-(?:[A-Za-z]{2}|[0-9]{3}))?(?:-(?:[A-Za-z0-9]{5,8}|[0-9][A-Za-z0-9]{3}))*$";
const LOCALE_PATTERN = new RegExp(LOCALE_PATTERN_SOURCE, "u");

export function isLanguageTag(value: string): boolean {
  return LOCALE_PATTERN.test(value);
}

/** Languages whose typographic convention the type/ rules document (primary subtags). */
export const TYPE_CONVENTION_LANGUAGES: readonly string[] = ["de", "en"];

/** `en_US` -> `en-US`: the POSIX underscore spelling read as the BCP 47 hyphen. */
export function normaliseLanguageTag(tag: string): string {
  return tag.trim().replace(/_/gu, "-");
}

/** The primary language subtag, lower-cased: `en-GB` -> `en`, `en_US` -> `en`. */
export function primaryLanguage(tag: string): string {
  return (normaliseLanguageTag(tag).split("-")[0] ?? "").toLowerCase();
}

/**
 * Whether a run's language (its nearest-ancestor `lang`, or "" when there is none) is the
 * language the rules check. A run without any `lang` is taken to be in the locale. The comparison
 * is on the first two letters, as it has been since 0.1.0.
 */
export function runMatchesLocale(runLang: string, locale: string): boolean {
  const language = (runLang || locale).toLowerCase();
  return language.startsWith(locale.slice(0, 2).toLowerCase());
}

/** The locale a rule should compare against when it is handed `auto` without a document. */
export function concreteLocale(value: unknown): string {
  const text = typeof value === "string" ? value : "";
  return text === "" || text === LOCALE_AUTO ? LOCALE_FALLBACK : text;
}

export type DocumentLocaleSource = "setting" | "html-lang" | "fallback";

export interface DocumentLocale {
  /** The effective configuration value: `auto` or the explicit language tag. */
  setting: string;
  /** The root `<html lang>` as authored (trimmed), or null when absent or not observed. */
  htmlLang: string | null;
  /** The locale the type/ rules compared this document's text against. */
  resolved: string;
  /** `setting` for an explicit locale; under `auto`, `html-lang` or `fallback`. */
  resolvedFrom: DocumentLocaleSource;
  /**
   * Whether the type/ rules judged text in `resolved`. False only under `auto` for a root `lang`
   * outside `TYPE_CONVENTION_LANGUAGES`: then no run is a candidate and `note` says why.
   */
  typeConvention: boolean;
  /** Languages of the document's text runs (nearest-ancestor `lang`), and whether each was in the locale. */
  textLanguages: { language: string; runs: number; matchesLocale: boolean }[];
  /** Why a fallback was taken or nothing was judged; null otherwise. */
  note: string | null;
}

/** What the type/ rules did with the document's text, worded from the counted runs. */
function outcomeOf(resolved: string, total: number, checked: number): string {
  if (total === 0) return "the document has no text for the type/ rules to judge";
  if (checked === 0) return `no text run is in ${resolved}, so the type/ rules judged no text`;
  return `the type/ rules checked ${checked} of ${total} text runs as ${resolved}`;
}

export function resolveDocumentLocale(input: {
  setting: string;
  htmlLang: string | null | undefined;
  runLanguages: readonly string[];
}): DocumentLocale {
  const htmlLang = typeof input.htmlLang === "string" && input.htmlLang.trim() !== "" ? input.htmlLang.trim() : null;
  let resolved: string;
  let resolvedFrom: DocumentLocaleSource;
  let typeConvention = true;
  if (input.setting !== LOCALE_AUTO) {
    resolved = input.setting;
    resolvedFrom = "setting";
  } else if (htmlLang !== null && isLanguageTag(normaliseLanguageTag(htmlLang))) {
    resolved = primaryLanguage(htmlLang);
    resolvedFrom = "html-lang";
    typeConvention = TYPE_CONVENTION_LANGUAGES.includes(resolved);
  } else {
    resolved = LOCALE_FALLBACK;
    resolvedFrom = "fallback";
  }
  const counts = new Map<string, { runs: number; matchesLocale: boolean }>();
  for (const runLang of input.runLanguages) {
    const language = primaryLanguage(runLang || resolved);
    const entry = counts.get(language) ?? { runs: 0, matchesLocale: runMatchesLocale(runLang, resolved) };
    entry.runs += 1;
    counts.set(language, entry);
  }
  const textLanguages = [...counts.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([language, entry]) => ({ language, runs: entry.runs, matchesLocale: entry.matchesLocale }));
  const total = input.runLanguages.length;
  const checked = textLanguages.filter((entry) => entry.matchesLocale).reduce((sum, entry) => sum + entry.runs, 0);
  let note: string | null = null;
  if (resolvedFrom === "fallback") {
    const why = htmlLang === null
      ? "no lang on the root <html> element was observed"
      : `the root <html> lang ${JSON.stringify(htmlLang)} is not a language tag`;
    note = `locale auto: ${why}, so ${LOCALE_FALLBACK} applies (fallback); ${outcomeOf(resolved, total, checked)}. ${htmlLang === null ? "Set" : "Fix"} <html lang> or pass --locale.`;
  } else if (!typeConvention) {
    note = `locale auto: the root <html> lang ${JSON.stringify(htmlLang)} names ${JSON.stringify(resolved)}, a language without a documented type/ convention (${TYPE_CONVENTION_LANGUAGES.join(", ")} only), so the type/ rules judged none of this document's text. Pass --locale to check it anyway.`;
  }
  return { setting: input.setting, htmlLang, resolved, resolvedFrom, typeConvention, textLanguages, note };
}
