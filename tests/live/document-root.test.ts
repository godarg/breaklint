/**
 * Which files a live run reads for an input path and writes for an output folder, observed in the
 * report and on the disk.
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
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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
interface LiveReport { documents: { path: string; pages: number; inputIdentity: { resources: Resource[] } | null; sourceBinding: { input: { rawBytesSha256: string } }; infrastructure: { detail: string }[] }[] }

describe("the file and the folder of an input path, live", { skip: optional && missing.length > 0 && `missing: ${missing.join(", ")}` }, () => {
  let root = "";

  before(() => {
    if (missing.length > 0) {
      assert.fail(`the input-path check requires ${missing.join(", ")}`);
    }
    root = realpathSync(mkdtempSync(join(tmpdir(), "breaklint-input-path-")));
  });

  after(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  /** A folder with a link into the folder beside it, which holds other files of the same names. */
  function twoFolders(name: string): { cwd: string; other: string } {
    const cwd = join(root, name, "current");
    const other = join(root, name, "other");
    mkdirSync(cwd, { recursive: true });
    mkdirSync(join(other, "deep"), { recursive: true });
    symlinkSync(join(other, "deep"), join(cwd, "link"));
    symlinkSync(join(REPO, "node_modules"), join(cwd, "node_modules"));
    writeFileSync(join(cwd, "x.html"), page("current"));
    writeFileSync(join(cwd, "style.css"), "p { color: maroon }");
    writeFileSync(join(other, "x.html"), page("other"));
    writeFileSync(join(other, "style.css"), "p { color: navy }");
    return { cwd, other };
  }

  function check(cwd: string, ...args: string[]): { status: number | null; shown: string; documents: LiveReport["documents"] } {
    const run = spawnSync(process.execPath, ["--experimental-strip-types", CLI, "--no-evidence-binding", "--format", "json", ...args], {
      cwd, encoding: "utf8", timeout: 300_000,
    });
    const shown = `${run.stdout}${run.stderr}`;
    return { status: run.status, shown, documents: run.stdout.startsWith("{") ? (JSON.parse(run.stdout) as LiveReport).documents : [] };
  }

  it("link/../x.html measures the file that cat shows, with the files of its folder", () => {
    const { cwd, other } = twoFolders("dots");
    const input = "link/../x.html";
    const shown = execFileSync("cat", [input], { cwd });
    assert.match(shown.toString("utf8"), /in the other folder/u, "the fixture does not separate the two readings");

    const run = check(cwd, input, "x.html");
    assert.equal(run.status, 0, run.shown);
    const document = run.documents[0]!;
    assert.equal(document.path, input, "the report must keep the spelling of the user");
    assert.ok(document.pages > 0);
    assert.equal(document.sourceBinding.input.rawBytesSha256, sha256(shown));
    const resources = document.inputIdentity!.resources;
    assert.equal(resources.find(({ outcome }) => outcome === "loaded")?.sha256, sha256("p { color: navy }"));
    assert.equal(resources.find(({ resolvedUri }) => resolvedUri.endsWith("missing.png"))?.resolvedUri, pathToFileURL(join(other, "missing.png")).href);
    const hashes = readdirSync(join(cwd, "breaklint-report")).flatMap((name) => /-x-([0-9a-f]+)-checked\.pdf$/u.exec(name)?.[1] ?? []);
    assert.equal(new Set(hashes).size, 2, `the evidence of two files carries the hash of one: ${hashes.join(", ")}`);
  });

  it("measures a document in a folder that is a symlink, and refuses one that is a symlink itself", () => {
    const { cwd, other } = twoFolders("folder");
    writeFileSync(join(other, "deep/x.html"), page("deep"));
    writeFileSync(join(other, "deep/style.css"), "p { color: olive }");
    symlinkSync("x.html", join(cwd, "alias.html"));
    const run = check(cwd, "link/x.html");
    assert.equal(run.status, 0, run.shown);
    assert.equal(run.documents[0]!.sourceBinding.input.rawBytesSha256, sha256(page("deep")));
    assert.equal(run.documents[0]!.inputIdentity!.resources.find(({ outcome }) => outcome === "loaded")?.sha256, sha256("p { color: olive }"));
    const refused = check(cwd, "alias.html");
    assert.equal(refused.status, 3, refused.shown);
    assert.match(refused.documents[0]!.infrastructure[0]!.detail, /input symlink is not accepted/u);
  });

  it("loads files whose names are written percent-encoded", () => {
    const { cwd } = twoFolders("encoded");
    writeFileSync(join(cwd, "mein stil.css"), "p { color: teal }");
    writeFileSync(join(cwd, "50%.css"), "p { margin: 0 }");
    writeFileSync(join(cwd, "encoded.html"), page("encoded").replace("style.css", "mein%20stil.css").replace("</head>", '<link rel="stylesheet" href="50%.css"></head>'));
    const run = check(cwd, "encoded.html");
    assert.equal(run.status, 0, run.shown);
    assert.deepEqual(run.documents[0]!.inputIdentity!.resources.filter(({ outcome }) => outcome === "loaded").map((resource) => resource.sha256).sort(),
      [sha256("p { color: teal }"), sha256("p { margin: 0 }")].sort());
  });

  it("loads a stylesheet whose name begins with two dots", () => {
    const { cwd } = twoFolders("dotted");
    writeFileSync(join(cwd, "..stil.css"), "p { color: teal }");
    writeFileSync(join(cwd, "dotted.html"), page("dotted").replace("style.css", "..stil.css"));
    const run = check(cwd, "dotted.html");
    assert.equal(run.status, 0, run.shown);
    assert.equal(run.documents[0]!.inputIdentity!.resources.find(({ outcome }) => outcome === "loaded")?.sha256, sha256("p { color: teal }"));
  });

  it("--out-dir link/../proof fills the folder that the system means", () => {
    const { cwd, other } = twoFolders("proof");
    mkdirSync(join(cwd, "proof"));
    const run = check(cwd, "--out-dir", "link/../proof", "x.html");
    assert.equal(run.status, 0, run.shown);
    assert.ok(readdirSync(join(other, "proof")).some((name) => name.endsWith("-checked.pdf")));
    assert.deepEqual(readdirSync(join(cwd, "proof")), [], "evidence went to the folder that a shortened path names");
    assert.equal(existsSync(join(cwd, "breaklint-report")), false);
  });
});
