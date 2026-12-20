// Run from the clean consumer, never resolve through this script's checkout.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const require = createRequire(resolve("package.json"));
const entry = require.resolve("breaklint");
assert.ok(entry.startsWith(resolve("node_modules/breaklint/")), "public API must resolve from this consumer");
const api = await import(pathToFileURL(entry).href);
for (const name of ["checkProducedDocuments", "checkPage", "compareReports", "createContextPack", "renderReport", "writeReportBundle", "formatReport", "assertCleanPage", "formatScreenFailure"]) assert.equal(typeof api[name], "function", name);
// formatReport and `breaklint render` project a saved report exactly alike, from the installed bin.
const installedCli = resolve("node_modules/breaklint/dist/cli/index.js");
const demo = spawnSync(process.execPath, [installedCli, "--demo", "--format", "json", "--out", resolve("installed-demo.json")], { encoding: "utf8" });
assert.equal(demo.status, 1, `installed --demo: ${demo.stderr}`);
assert.equal(demo.stdout, `breaklint: json report written to ${resolve("installed-demo.json")}\n`, "the confirmation must name the absolute path");
const demoReport = JSON.parse(readFileSync("installed-demo.json", "utf8"));
for (const format of ["sarif", "junit", "markdown"]) {
  const rendered = spawnSync(process.execPath, [installedCli, "render", "installed-demo.json", "--format", format], { encoding: "utf8" });
  assert.equal(rendered.status, 0, `installed render ${format}: ${rendered.stderr}`);
  assert.equal(rendered.stdout, api.formatReport(demoReport, format), `render --format ${format} differs from formatReport`);
}
assert.throws(() => api.formatReport({}, "sarif"), TypeError);
const cjs = require("breaklint");
assert.equal(typeof cjs.checkPage, "function", "Node require(ESM) package entry");
assert.throws(() => require.resolve("breaklint/src/core/engine.ts"), /ERR_PACKAGE_PATH_NOT_EXPORTED|not defined by/);
const { chromium } = require("@playwright/test");
const executablePath = [process.env.BREAKLINT_CHROME, "/usr/bin/google-chrome", "/usr/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((path) => path && existsSync(path));
assert.ok(executablePath, "installed web consumer requires the existing Chrome executable");
const browser = await chromium.launch({ executablePath, headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
  await page.setContent('<!doctype html><html><body style="margin:0"><div id="wide" style="width:900px;height:100px;background:#aaa">Measured overflow</div></body></html>');
  const before = await page.content();
  const result = await api.checkPage(page, { trust: "host-controlled-page", networkPolicy: "host-owned", scenario: "installed-overflow", output: { dir: resolve("api-evidence"), screenshot: "viewport" } });
  assert.ok(result.report.findings.some((finding) => finding.ruleId === "web/unexpected-horizontal-overflow"), "known visible overflow must be observed");
  assert.equal(await page.content(), before, "adapter must not alter the caller DOM");
  assert.equal(page.isClosed(), false);
  const bundle = await api.writeReportBundle(result.report, { outDir: resolve("api-bundle"), evidenceDir: resolve("api-evidence") });
  assert.deepEqual(JSON.parse(readFileSync(bundle.reportPath, "utf8")), result.report);
  assert.ok(bundle.assets.length > 0, "installed screen bundle must copy its hash-bound screenshot");
  const asset = resolve(bundle.outDir, `assets/${result.report.artifact.sha256}.png`);
  assert.equal(createHash("sha256").update(readFileSync(asset)).digest("hex"), result.report.artifact.sha256);
  assert.ok(readFileSync(bundle.htmlPath, "utf8").includes(`<img style="display:block;width:100%" src="assets/${result.report.artifact.sha256}.png"`), "verified image must be visible in the report");
  assert.equal(api.createContextPack(result.report).canonicalReport.profileKind, "screen");
  const failure = api.formatScreenFailure(result);
  assert.ok(failure?.includes("web/unexpected-horizontal-overflow [error] at "), `the screen failure text names no finding:\n${failure}`);
  assert.throws(() => api.assertCleanPage(result), (error) => error instanceof Error && error.message === failure.trimEnd());
  // With the peers and Chrome this consumer now has, doctor must find everything a print run needs.
  const doctor = spawnSync(process.execPath, [installedCli, "doctor", "--json", "--launch"], { encoding: "utf8", env: { ...process.env, BREAKLINT_CHROME: executablePath } });
  assert.equal(doctor.status, 0, `installed doctor: ${doctor.stdout}${doctor.stderr}`);
  assert.equal(JSON.parse(doctor.stdout).checks.find((check) => check.id === "browser-launch").status, "ok");
  writeFileSync("installed-api-result.json", `${JSON.stringify({ version: require("breaklint/package.json").version, profile: result.report.profileKind, findings: result.report.findings.length, artifact: result.report.artifact, bundle }, null, 2)}\n`);
} finally { await browser.close(); }
writeFileSync("public-api-types.mts", `import type { Page } from '@playwright/test';\nimport { assertCleanPage, checkPage, formatReport, formatScreenFailure, writeReportBundle, type Report } from 'breaklint';\ndeclare const page: Page;\ndeclare const saved: Report;\nconst result = await checkPage(page, {trust:'host-controlled-page',networkPolicy:'host-owned',scenario:'types',output:{dir:'out',screenshot:'viewport'}});\nawait writeReportBundle(result.report, {outDir:'out'});\nconst text: string | null = formatScreenFailure(result);\nassertCleanPage(result.report);\nconst sarif: string = formatReport(saved, 'sarif', { colour: false });\nvoid text; void sarif;\n`);
execFileSync(process.execPath, [require.resolve("typescript/bin/tsc"), "--noEmit", "--strict", "--skipLibCheck", "--target", "ES2022", "--module", "NodeNext", "--moduleResolution", "NodeNext", "public-api-types.mts"], { stdio: "inherit" });
// The shipped Playwright example, run as the README tells a user to: copied out of the installed
// package, with this consumer's @playwright/test, against the same existing Chrome. Nothing else
// ran it, so it could break and still ship. It runs twice: in an ES-module project and in the
// CommonJS project `npm init -y` creates (no "type"), where an example that reads import.meta
// finds no test at all (acceptance of 0.11.1).
for (const [name, type] of [["playwright-example-esm", "module"], ["playwright-example-cjs", undefined]]) {
  const example = resolve(name);
  mkdirSync(example, { recursive: true });
  cpSync(resolve("node_modules/breaklint/examples/playwright"), resolve(example, "examples/playwright"), { recursive: true });
  writeFileSync(resolve(example, "package.json"), `${JSON.stringify({ name: `breaklint-${name}`, version: "1.0.0", private: true, ...(type ? { type } : {}) })}\n`);
  writeFileSync(resolve(example, "playwright.config.mjs"), `export default { testDir: "examples/playwright", use: { launchOptions: { executablePath: ${JSON.stringify(executablePath)} } } };\n`);
  execFileSync(process.execPath, [require.resolve("@playwright/test/cli"), "test", "--config", resolve(example, "playwright.config.mjs"), "--reporter=line"], { cwd: example, stdio: "inherit" });
}
console.log("installed public API contract passed (ESM, require, TypeScript, real Playwright page, canonical bundle, shipped example in an ES-module and a CommonJS project)");
