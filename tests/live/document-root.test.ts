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
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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

interface Resource { requestedUri: string; resolvedUri: string; sha256: string | null; status: number | null; outcome: string }
interface LiveReport { config: { documentRoot?: string }; summary: { exitReasons: { code: string; detail: string }[] }; documents: { path: string; pages: number; inputIdentity: { resources: Resource[] } | null; sourceBinding: { input: { rawBytesSha256: string } }; infrastructure: { detail: string }[] }[] }

describe("the file and the folder of an input path, live", { skip: optional && missing.length > 0 && `missing: ${missing.join(", ")}` }, () => {
  let root = "";

  before(() => {
    if (missing.length > 0) {
      assert.fail(`the input-path check requires ${missing.join(", ")}`);
    }
    root = realpathSync(mkdtempSync(join(tmpdir(), "breaklint-input-path-")));
    symlinkSync(join(REPO, "node_modules"), join(root, "node_modules"));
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
    writeFileSync(join(cwd, "x.html"), page("current"));
    writeFileSync(join(cwd, "style.css"), "p { color: maroon }");
    writeFileSync(join(other, "x.html"), page("other"));
    writeFileSync(join(other, "style.css"), "p { color: navy }");
    return { cwd, other };
  }

  function check(cwd: string, ...args: string[]): { status: number | null; shown: string; documents: LiveReport["documents"]; reasons: LiveReport["summary"]["exitReasons"] } {
    const run = spawnSync(process.execPath, ["--experimental-strip-types", CLI, "--no-evidence-binding", "--format", "json", ...args], {
      cwd, encoding: "utf8", timeout: 300_000,
    });
    const shown = `${run.stdout}${run.stderr}`;
    const report = run.stdout.startsWith("{") ? JSON.parse(run.stdout) as LiveReport : null;
    return { status: run.status, shown, documents: report?.documents ?? [], reasons: report?.summary.exitReasons ?? [] };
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

  it("loads files whose names are written percent-encoded, hold a bare %, or begin with two dots", () => {
    const { cwd } = twoFolders("encoded");
    writeFileSync(join(cwd, "mein stil.css"), "p { color: teal }");
    writeFileSync(join(cwd, "50%.css"), "p { margin: 0 }");
    writeFileSync(join(cwd, "50% größer.css"), "p { padding: 0 }");
    writeFileSync(join(cwd, "..thema.css"), "p { border: 0 }");
    writeFileSync(join(cwd, "encoded.html"), page("encoded").replace("style.css", "mein%20stil.css").replace("</head>", '<link rel="stylesheet" href="50%.css"><link rel="stylesheet" href="50% größer.css"><link rel="stylesheet" href="..thema.css"></head>'));
    const run = check(cwd, "encoded.html");
    assert.equal(run.status, 0, run.shown);
    assert.deepEqual(run.documents[0]!.inputIdentity!.resources.filter(({ outcome }) => outcome === "loaded").map((resource) => resource.sha256).sort(),
      ["p { color: teal }", "p { margin: 0 }", "p { padding: 0 }", "p { border: 0 }"].map(sha256).sort());
  });

  it("--root resolves absolute paths for a document two folders down, and serves no more than the named files", () => {
    const site = join(root, "meine größe site");
    mkdirSync(join(site, "kapitel eins/teil"), { recursive: true });
    mkdirSync(join(site, "assets"));
    mkdirSync(join(root, "outside"));
    // Only the stylesheet makes two pages of it.
    writeFileSync(join(site, "assets/app.css"), '@import "/assets/druck.css"; .b { width: 40px; height: 40px; background: url("bild.svg") }');
    writeFileSync(join(site, "assets/druck.css"), "h2 { break-before: page }");
    writeFileSync(join(site, "assets/bild.svg"), '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40"/></svg>');
    writeFileSync(join(site, "geheim.txt"), "not named by the document");
    writeFileSync(join(root, "outside/fremd.css"), "p { color: red }");
    symlinkSync(join(root, "outside/fremd.css"), join(site, "assets/fremd.css"));
    const html = (extra: string): string => '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>site</title><link rel="stylesheet" href="/assets/app.css">' +
      `</head><body><h1>One</h1><div class="b"></div><p>First page.</p><h2>Two</h2><p>Second page.</p>${extra}</body></html>`;
    const input = join(site, "kapitel eins/teil/seite.html");
    writeFileSync(input, html(""));
    const found = check(root, "--root", "meine größe site", input);
    assert.equal(found.status, 0, found.shown);
    assert.equal(found.documents[0]!.pages, 2, "the stylesheet below the root did not take effect");
    assert.deepEqual(found.documents[0]!.inputIdentity!.resources.map(({ resolvedUri, outcome }) => [resolvedUri, outcome]),
      ["app.css", "bild.svg", "druck.css"].map((name) => [pathToFileURL(join(site, "assets", name)).href, "loaded"]));

    writeFileSync(input, html('<script>fetch("/geheim.txt").catch(() => {});</script>'));
    const unnamed = check(root, "--root", "meine größe site", input);
    assert.equal(unnamed.status, 4, unnamed.shown);
    assert.equal(unnamed.documents[0]!.inputIdentity!.resources.find(({ resolvedUri }) => resolvedUri.endsWith("/geheim.txt"))?.status, 403);

    writeFileSync(input, html('<link rel="stylesheet" href="/assets/fremd.css">'));
    const linked = check(root, "--root", "meine größe site", input);
    assert.equal(linked.status, 3, linked.shown);
    assert.match(linked.reasons[0]!.detail, /required local resource is unsafe: \/assets\/fremd\.css/u);
  });

  it("--out keeps away from a file that is found through --root", () => {
    const site = join(root, "protected");
    mkdirSync(join(site, "docs"), { recursive: true });
    mkdirSync(join(site, "assets"));
    writeFileSync(join(site, "assets/app.css"), "p { color: navy }");
    writeFileSync(join(site, "docs/x.html"), page("site").replace("style.css", "/assets/app.css"));
    const run = check(site, "--root", ".", "--out", "assets/app.css", "docs/x.html");
    assert.equal(run.status, 2, run.shown);
    assert.match(run.shown, /--out would overwrite an input/u);
    assert.equal(readFileSync(join(site, "assets/app.css"), "utf8"), "p { color: navy }");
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
