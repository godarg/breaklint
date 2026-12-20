/**
 * Locale `auto`, observed through the CLI on real rendered documents.
 *
 * Until 0.12.0 the locale defaulted to `de-DE`, and every text run whose `lang` differed was not a
 * candidate for `type/straight-quotes` or `type/spaced-hyphen`. An English document was therefore
 * not checked for straight quotes at all: with only English text both rules had no candidate, and
 * the run said nothing about the quotes it contained. `auto` resolves each document from its root
 * `<html lang>`, and keeps `de-DE` (reported as a fallback) where there is none.
 *
 * Complications, one per document:
 *   - en.html declares `en-GB`, so the resolution must reduce a region-qualified tag to `en`, and
 *     it contains a `<span lang="de">` quotation that must stay excluded: auto replaces the locale,
 *     it does not switch the per-run language exclusion off.
 *   - plain.html declares no language at all: the fallback has to be taken AND reported.
 * The `--locale de-DE` run of en.html is the pre-0.12.0 default spelled out: it must still exclude
 * the English text, which is the measurement this change adds.
 */

import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { resolveBrowser, resolvePackageRoot } from "../../src/acquire/browser.ts";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const CLI = join(REPO, "src/cli/index.ts");
const RULE = "type/straight-quotes";
const optional = process.env.BREAKLINT_LIVE_OPTIONAL === "1";
const missing = [
  resolveBrowser().path ? null : "a browser",
  resolvePackageRoot("pagedjs", REPO) ? null : "pagedjs",
  resolvePackageRoot("pdfjs-dist", REPO) ? null : "pdfjs-dist",
  resolvePackageRoot("puppeteer-core", REPO) ? null : "puppeteer-core",
].filter((value): value is string => value !== null);

const EN = '<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><title>locale auto</title></head><body>' +
  '<h1>Quotes</h1><p id="en-quote">She said "yes" and left the room.</p>' +
  '<p id="mixed">The German reply was <span lang="de">"Ja, gern."</span> and nothing more.</p></body></html>';
const HE = '<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><title>he</title></head><body>' +
  '<h1>גרשיים</h1><p id="he-quote">הוא שירת בצה"ל שלוש שנים.</p></body></html>';
const PLAIN = '<!doctype html><html><head><meta charset="utf-8"><title>no lang</title></head><body>' +
  '<h1>Zitat</h1><p id="de-quote">Er sagte "ja" und ging.</p></body></html>';

interface LocaleRecord {
  setting: string;
  htmlLang: string | null;
  resolved: string;
  resolvedFrom: string;
  typeConvention: boolean;
  textLanguages: { language: string; runs: number; matchesLocale: boolean }[];
  note: string | null;
}
interface LiveReport {
  exitCode: number;
  environment: { locale: string };
  config: { effective: { locale: string }; sources: Record<string, string> };
  findings: { ruleId: string; message: string }[];
  documents: { locale?: LocaleRecord; coverage: Record<string, { candidates: number; measured: number }> }[];
}

let root = "";

function liveRun(file: string, extra: readonly string[] = []): { status: number | null; report: LiveReport; stderr: string } {
  const out = `${file}-${extra.join("_") || "auto"}.json`;
  const run = spawnSync(process.execPath, [
    "--experimental-strip-types", CLI, "--only", RULE, "--fail-on", "warn", "--no-evidence-binding",
    "--format", "json", "--out", out, ...extra, file,
  ], { cwd: root, encoding: "utf8", timeout: 300_000 });
  assert.ok([0, 1, 4].includes(run.status ?? -1), `the live run ended ${run.status}, not a measured verdict:\n${run.stdout}${run.stderr}`);
  return { status: run.status, report: JSON.parse(readFileSync(join(root, out), "utf8")) as LiveReport, stderr: run.stderr };
}

describe("locale auto on rendered documents, live", () => {
  before((t) => {
    if (missing.length > 0) {
      if (optional) return (t as { skip(message: string): void }).skip(`missing: ${missing.join(", ")}`);
      assert.fail(`the locale check requires ${missing.join(", ")}`);
    }
    root = mkdtempSync(join(tmpdir(), "breaklint-locale-auto-"));
    symlinkSync(join(REPO, "node_modules"), join(root, "node_modules"));
    writeFileSync(join(root, "en.html"), EN);
    writeFileSync(join(root, "plain.html"), PLAIN);
    writeFileSync(join(root, "he.html"), HE);
  });

  after(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  it("measures straight quotes in English text under the default and skips the nested German span", () => {
    const { status, report } = liveRun("en.html");
    assert.equal(report.config.effective.locale, "auto");
    assert.equal(report.config.sources["/locale"], "default");
    assert.equal(report.environment.locale, "auto");
    const locale = report.documents[0]!.locale;
    assert.deepEqual(locale && { ...locale, textLanguages: undefined }, {
      setting: "auto", htmlLang: "en-GB", resolved: "en", resolvedFrom: "html-lang", typeConvention: true, textLanguages: undefined, note: null,
    });
    assert.deepEqual(locale!.textLanguages.map((entry) => [entry.language, entry.matchesLocale]), [["de", false], ["en", true]]);
    const quoteFindings = report.findings.filter((finding) => finding.ruleId === RULE);
    assert.equal(quoteFindings.length, 1, `expected exactly the English paragraph: ${JSON.stringify(quoteFindings)}`);
    assert.match(quoteFindings[0]!.message, /She said "yes"/u);
    assert.doesNotMatch(quoteFindings[0]!.message, /Ja, gern/u, "the German span must not be judged as English");
    assert.equal(status, 1);
    assert.equal(report.exitCode, 1);
  });

  it("an explicit --locale de-DE (the pre-0.12.0 default) excludes the English text and judges only the German span", () => {
    const auto = liveRun("en.html");
    const { status, report } = liveRun("en.html", ["--locale", "de-DE"]);
    assert.equal(report.config.effective.locale, "de-DE");
    assert.equal(report.config.sources["/locale"], "cli");
    assert.equal(report.documents[0]!.locale?.resolvedFrom, "setting");
    assert.equal(report.documents[0]!.locale?.resolved, "de-DE");
    const quoteFindings = report.findings.filter((finding) => finding.ruleId === RULE);
    assert.equal(quoteFindings.length, 1);
    assert.match(quoteFindings[0]!.message, /Ja, gern/u);
    assert.doesNotMatch(quoteFindings[0]!.message, /She said/u, "English text was a candidate under de-DE");
    // One German run is a candidate under de-DE; under auto the English runs are, and that one is not.
    assert.equal(report.documents[0]!.coverage[RULE]?.candidates, 1);
    assert.ok((auto.report.documents[0]!.coverage[RULE]?.candidates ?? 0) > 1);
    assert.equal(status, 1);
  });

  it("a Hebrew document is not judged under auto (no documented convention) but is under an explicit --locale", () => {
    const auto = liveRun("he.html");
    const locale = auto.report.documents[0]!.locale;
    assert.deepEqual([locale?.resolved, locale?.resolvedFrom, locale?.typeConvention], ["he", "html-lang", false]);
    assert.match(locale?.note ?? "", /"he", a language without a documented type\/ convention/u);
    assert.equal(auto.report.findings.filter((finding) => finding.ruleId === RULE).length, 0, "gershayim must not be a straight-quote finding under auto");
    assert.equal(auto.report.documents[0]!.coverage[RULE]?.candidates, 0);
    const pinned = liveRun("he.html", ["--locale", "he-IL"]);
    assert.equal(pinned.report.documents[0]!.locale?.typeConvention, true);
    assert.equal(pinned.report.findings.filter((finding) => finding.ruleId === RULE).length, 1, "an explicit locale keeps the 0.11 behaviour");
  });

  it("a document without <html lang> keeps de-DE and says that it was a fallback", () => {
    const { status, report } = liveRun("plain.html");
    const locale = report.documents[0]!.locale;
    assert.equal(locale?.setting, "auto");
    assert.equal(locale?.htmlLang, null);
    assert.equal(locale?.resolved, "de-DE");
    assert.equal(locale?.resolvedFrom, "fallback");
    assert.match(locale?.note ?? "", /de-DE applies \(fallback\); the type\/ rules checked \d+ of \d+ text runs as de-DE/u);
    assert.equal(report.findings.filter((finding) => finding.ruleId === RULE).length, 1);
    assert.equal(status, 1);
  });
});
