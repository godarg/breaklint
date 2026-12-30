/**
 * Which file and which folder a live run reads for an input path, observed in the report.
 *
 * `link/../x.html` names two files: the one the operating system opens, beside the folder that
 * `link` points to, and the one a lexical `..` leaves, in the working directory. breaklint used to
 * judge the second one without a word. The complication is that both exist here, each with a
 * stylesheet of the same name and with a missing image, so that neither the text nor the folder
 * can be right by chance.
 */

import { strict as assert } from "node:assert";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { resolveBrowser, resolvePackageRoot } from "../../src/acquire/browser.ts";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const CLI = join(REPO, "src/cli/index.ts");
const optional = process.env.BREAKLINT_LIVE_OPTIONAL === "1";
const missing = [
  resolveBrowser().path ? null : "a browser",
  resolvePackageRoot("pagedjs", REPO) ? null : "pagedjs",
  resolvePackageRoot("pdfjs-dist", REPO) ? null : "pdfjs-dist",
  resolvePackageRoot("puppeteer-core", REPO) ? null : "puppeteer-core",
].filter((value): value is string => value !== null);

const sha256 = (bytes: string | Buffer): string => createHash("sha256").update(bytes).digest("hex");
const page = (where: string): string => '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>input path</title>' +
  '<link rel="stylesheet" href="style.css"></head>' +
  `<body><h1>Input path</h1><p>This document lies in the ${where} folder.</p><img src="missing.png" alt="" width="40" height="40"></body></html>`;

interface Resource { requestedUri: string; resolvedUri: string; sha256: string | null; outcome: string }
interface LiveReport { documents: { path: string; pages: number; inputIdentity: { resources: Resource[] } | null; sourceBinding: { input: { rawBytesSha256: string } } }[] }

describe("the file and the folder of an input path, live", () => {
  let root = "";

  before((t) => {
    if (missing.length > 0) {
      if (optional) return (t as { skip(message: string): void }).skip(`missing: ${missing.join(", ")}`);
      assert.fail(`the input-path check requires ${missing.join(", ")}`);
    }
    root = realpathSync(mkdtempSync(join(tmpdir(), "breaklint-input-path-")));
  });

  after(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  it("link/../x.html measures the file that cat shows, with the files of its folder", () => {
    const cwd = join(root, "current");
    const other = join(root, "other");
    mkdirSync(cwd);
    mkdirSync(join(other, "deep"), { recursive: true });
    symlinkSync(join(other, "deep"), join(cwd, "link"));
    symlinkSync(join(REPO, "node_modules"), join(cwd, "node_modules"));
    writeFileSync(join(cwd, "x.html"), page("current"));
    writeFileSync(join(cwd, "style.css"), "p { color: maroon }");
    writeFileSync(join(other, "x.html"), page("other"));
    writeFileSync(join(other, "style.css"), "p { color: navy }");
    const input = "link/../x.html";
    const shown = execFileSync("cat", [input], { cwd });
    assert.match(shown.toString("utf8"), /in the other folder/u, "the fixture does not separate the two readings");

    const run = spawnSync(process.execPath, ["--experimental-strip-types", CLI, "--no-evidence-binding", "--format", "json", input], {
      cwd, encoding: "utf8", timeout: 300_000,
    });
    assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
    const document = (JSON.parse(run.stdout) as LiveReport).documents[0]!;
    assert.equal(document.path, input, "the report must keep the spelling of the user");
    assert.ok(document.pages > 0);
    assert.equal(document.sourceBinding.input.rawBytesSha256, sha256(shown));
    const resources = document.inputIdentity!.resources;
    assert.equal(resources.find(({ outcome }) => outcome === "loaded")?.sha256, sha256("p { color: navy }"));
    assert.equal(resources.find(({ resolvedUri }) => resolvedUri.endsWith("missing.png"))?.resolvedUri, pathToFileURL(join(other, "missing.png")).href);
  });
});
