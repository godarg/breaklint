/**
 * Locale `auto`: the per-document resolution and what the type/ rules then measure.
 *
 * The live suite (tests/live/locale-auto.test.ts) proves this on rendered documents through the
 * CLI. These cases pin the same decisions at the engine boundary, where every input shape can be
 * named: a region-qualified root `lang`, a missing one, an unusable one, a stored snapshot that
 * carries no observation at all, and an explicit locale that must win over the document.
 */

import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import { resolveConfig } from "../../src/config/resolve.ts";
import { runDocument } from "../../src/core/engine.ts";
import { LOCALE_FALLBACK, resolveDocumentLocale } from "../../src/core/locale.ts";
import { RULES_BY_ID } from "../../src/rules/index.ts";
import { loadCorpus } from "../fixtures/corpus.ts";

function englishQuoteSnapshot() {
  const fixture = structuredClone(loadCorpus().find((entry) => entry.name === "straight-quotes-trigger")!);
  // The same typewriter quote, now in English text: the root lang reaches the run by inheritance.
  fixture.snapshot.textRuns[0]!.text = 'She said "yes".';
  fixture.snapshot.textRuns[0]!.lang = "en-GB";
  return fixture.snapshot;
}

function check(htmlLang: string | null | undefined, cli: { locale?: string } = {}) {
  const config = resolveConfig({ file: undefined, cli: { ...cli, only: ["type/straight-quotes"] } });
  const outcome = runDocument(
    { path: "doc.html", snapshot: englishQuoteSnapshot(), infrastructure: [], ...(htmlLang === undefined ? {} : { htmlLang }) },
    {
      failOn: "warn",
      activeRules: [RULES_BY_ID.get("type/straight-quotes")!],
      optionsByRule: config.optionsByRule,
      coverageFloors: config.coverageFloorsByRule,
      locale: config.locale,
    },
  );
  return outcome.report;
}

describe("locale auto resolution", () => {
  it("reduces the root lang to its primary language subtag", () => {
    const resolved = resolveDocumentLocale({ setting: "auto", htmlLang: " en-GB ", runLanguages: ["en-GB", "de", ""] });
    assert.deepEqual(resolved, {
      setting: "auto", htmlLang: "en-GB", resolved: "en", resolvedFrom: "html-lang", note: null,
      textLanguages: [
        { language: "de", runs: 1, matchesLocale: false },
        { language: "en", runs: 2, matchesLocale: true },
      ],
    });
  });

  it("falls back to de-DE without a usable root lang and says why", () => {
    for (const [htmlLang, reason] of [[null, /no lang on the root <html> element/u], ["", /no lang on the root <html> element/u], ["english", /"english" is not a language tag/u]] as const) {
      const resolved = resolveDocumentLocale({ setting: "auto", htmlLang, runLanguages: [] });
      assert.equal(resolved.resolved, LOCALE_FALLBACK);
      assert.equal(resolved.resolvedFrom, "fallback");
      assert.match(resolved.note ?? "", reason);
      assert.match(resolved.note ?? "", /checked as de-DE \(fallback\)/u);
    }
  });

  it("lets an explicit locale win over the document's own lang", () => {
    const resolved = resolveDocumentLocale({ setting: "fr-FR", htmlLang: "en", runLanguages: ["en"] });
    assert.deepEqual([resolved.resolved, resolved.resolvedFrom, resolved.note], ["fr-FR", "setting", null]);
    assert.deepEqual(resolved.textLanguages, [{ language: "en", runs: 1, matchesLocale: false }]);
  });
});

describe("type/straight-quotes under locale auto, at the engine boundary", () => {
  it("measures English text when the document declares English", () => {
    const report = check("en-GB");
    assert.equal(report.findings.length, 1);
    assert.equal(report.findings[0]!.ruleId, "type/straight-quotes");
    assert.equal(report.coverage["type/straight-quotes"]!.candidates, 1);
    assert.equal(report.locale?.resolvedFrom, "html-lang");
    assert.equal(report.locale?.resolved, "en");
  });

  it("keeps the pre-0.12.0 result for a document without lang: English text is not German", () => {
    for (const htmlLang of [null, undefined]) {
      const report = check(htmlLang);
      assert.equal(report.findings.length, 0, `htmlLang ${String(htmlLang)}`);
      assert.equal(report.coverage["type/straight-quotes"]!.candidates, 0);
      assert.equal(report.locale?.resolvedFrom, "fallback");
      assert.equal(report.locale?.htmlLang, null);
      assert.deepEqual(report.locale?.textLanguages, [{ language: "en", runs: 1, matchesLocale: false }]);
    }
  });

  it("obeys an explicit --locale over the document", () => {
    const pinnedGerman = check("en-GB", { locale: "de-DE" });
    assert.equal(pinnedGerman.findings.length, 0);
    assert.equal(pinnedGerman.locale?.resolvedFrom, "setting");
    const pinnedEnglish = check(null, { locale: "en-US" });
    assert.equal(pinnedEnglish.findings.length, 1);
  });

  it("omits the document locale record when the caller passes no locale to the engine", () => {
    const config = resolveConfig({ file: undefined, cli: {} });
    const outcome = runDocument(
      { path: "doc.html", snapshot: englishQuoteSnapshot(), infrastructure: [], htmlLang: "en" },
      { failOn: "warn", activeRules: [RULES_BY_ID.get("type/straight-quotes")!], optionsByRule: config.optionsByRule, coverageFloors: config.coverageFloorsByRule },
    );
    assert.equal(Object.hasOwn(outcome.report, "locale"), false);
    // The rule still received the resolved language, not the literal "auto".
    assert.equal(outcome.report.findings.length, 1);
  });
});
