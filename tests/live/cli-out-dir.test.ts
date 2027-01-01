/**
 * Where a live CLI run writes its evidence, observed on disk.
 *
 * `--out-dir` was parsed, validated and passed to the renderer, and it decides where every page
 * PNG and the checked PDF land — by default `./breaklint-report` in the working directory, which
 * every live run therefore creates. Neither the option nor that side effect was documented, and no
 * test named either; AGENTS.md says an option that is not validated, applied, reported and tested
 * is not an option.
 *
 * The document is authored here and has one complication: none. It is one short page, because the
 * property under test is not a measurement but where the measurement's evidence goes. The run uses
 * `--no-evidence-binding`: binding decides whether a finding may point at the evidence, not whether
 * the evidence is written, and this test must not depend on the binding.
 */

import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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

const DOCUMENT = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>evidence directory</title></head>' +
  "<body><h1>Evidence directory</h1><p>One short paragraph on one page.</p></body></html>";

function liveRun(cwd: string, extra: readonly string[]): { code: number | null; report: { documents: { evidence: { path: string }[] }[] }; stderr: string } {
  const run = spawnSync(process.execPath, ["--experimental-strip-types", CLI, "--no-evidence-binding", "--format", "json", "--out", "report.json", ...extra, "doc.html"], {
    cwd, encoding: "utf8", timeout: 300_000,
  });
  assert.ok(run.status === 0 || run.status === 1, `the live run ended ${run.status}, not a measured 0 or 1:\n${run.stdout}${run.stderr}`);
  return { code: run.status, report: JSON.parse(readFileSync(join(cwd, "report.json"), "utf8")), stderr: run.stderr };
}

function assertEvidenceIn(dir: string, report: { documents: { evidence: { path: string }[] }[] }): void {
  const files = readdirSync(dir);
  assert.ok(files.some((name) => name.endsWith("-checked.pdf")), `no checked PDF in ${dir}: ${files.join(", ")}`);
  const evidence = report.documents[0]!.evidence;
  assert.ok(evidence.length > 0, "the report names no evidence");
  for (const entry of evidence) {
    assert.ok(!entry.path.startsWith("/") && !entry.path.includes(".."), `evidence path is not relative to the evidence directory: ${entry.path}`);
    assert.ok(existsSync(join(dir, entry.path)), `evidence ${entry.path} is not in ${dir}`);
  }
}

describe("the CLI evidence directory, live", { skip: optional && missing.length > 0 && `missing: ${missing.join(", ")}` }, () => {
  let root = "";

  before(() => {
    if (missing.length > 0) {
      assert.fail(`the evidence-directory check requires ${missing.join(", ")}`);
    }
    root = mkdtempSync(join(tmpdir(), "breaklint-out-dir-"));
  });

  after(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  it("--out-dir receives every evidence file, and the default directory is used otherwise", () => {
    // A working directory of its own, resolving the renderer peers the way a consumer project does.
    const explicit = join(root, "explicit");
    const implicit = join(root, "implicit");
    for (const cwd of [explicit, implicit]) {
      mkdirSync(cwd);
      symlinkSync(join(REPO, "node_modules"), join(cwd, "node_modules"));
      writeFileSync(join(cwd, "doc.html"), DOCUMENT);
    }

    const chosen = join(root, "chosen-evidence");
    const first = liveRun(explicit, ["--out-dir", chosen]);
    assertEvidenceIn(chosen, first.report);
    assert.equal(existsSync(join(explicit, "breaklint-report")), false, "with --out-dir the default directory was created anyway");

    const second = liveRun(implicit, []);
    assertEvidenceIn(join(implicit, "breaklint-report"), second.report);
  });

  it("--out never replaces a stylesheet, image or script the document uses", () => {
    // Which local files a document uses is known only once it was read, so this refusal comes
    // after rendering: exit 2, the file intact, no report. The document exits 0 or 1 otherwise.
    const cwd = join(root, "resources");
    mkdirSync(cwd);
    symlinkSync(join(REPO, "node_modules"), join(cwd, "node_modules"));
    const files: Record<string, string> = {
      "base.css": "p { color: #222; }\n",
      "style.css": '@import "base.css";\nh1 { color: navy; }\n',
      "print.js": "document.title = document.title.trim();\n",
      "logo.svg": '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="navy"/></svg>\n',
      // Named by the document, never requested by the browser: read all the same.
      "logo-2x.svg": '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="navy"/></svg>\n',
      "my logo.svg": '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"/>\n',
      // Read through an @import without a blank; and blocked while rendering, known from the request.
      "tight.css": "h2 { color: navy; }\n",
      "data.json": '{"chapters":3}\n',
      "unrelated.css": "body { color: red; }\n",
    };
    for (const [name, text] of Object.entries(files)) writeFileSync(join(cwd, name), text);
    linkSync(join(cwd, "style.css"), join(cwd, "hard.json"));
    writeFileSync(join(cwd, "doc.html"), DOCUMENT
      .replace("</head>", '<link rel="stylesheet" href="style.css"><script src="print.js"></script></head>')
      .replace("</body>", '<img src="logo.svg" srcset="logo.svg 1x, logo-2x.svg 9x" width="40" height="40" alt=""></body>'));
    // A stylesheet that is missing or outside the folder of the document ends the run (exit 3), and
    // the report is written all the same. Files the run then did not read are the user's too.
    const broken = (name: string, hrefs: string[]) => writeFileSync(join(cwd, name), DOCUMENT.replace("</head>", `${hrefs.map((href) => `<link rel="stylesheet" href="${href}">`).join("")}</head>`));
    mkdirSync(join(cwd, "sub"));
    broken("broken.html", ["missing.css", "style.css"]);
    broken("sub/outside.html", ["../style.css"]);
    broken("file-url.html", ["missing.css", pathToFileURL(join(cwd, "style.css")).href]);
    writeFileSync(join(cwd, "encoded.html"), DOCUMENT.replace("</body>", '<img src="my%20logo.svg" width="40" height="40" alt=""></body>'));
    writeFileSync(join(cwd, "tight.html"), DOCUMENT.replace("</head>", '<style>@import"tight.css";</style></head>'));
    writeFileSync(join(cwd, "script.html"), DOCUMENT.replace("</head>", '<script>fetch("data" + ".json").catch(() => {});</script></head>'));
    // UTF-16 is refused before anything is measured, and its stylesheet is the user's all the same.
    writeFileSync(join(cwd, "utf16.html"), Buffer.from(`\ufeff${DOCUMENT.replace("</head>", '<link rel="stylesheet" href="style.css"></head>')}`, "utf16le"));
    const check = (out: string, doc = "doc.html") => spawnSync(process.execPath, ["--experimental-strip-types", CLI, "--no-evidence-binding", "--format", "json", "--out", out, doc], {
      cwd, encoding: "utf8", timeout: 300_000,
    });
    for (const [out, doc] of [
      ["style.css"], ["base.css"], ["print.js"], ["logo.svg"], ["logo-2x.svg"], ["hard.json"], ["new/../style.css"],
      ["style.css", "broken.html"], ["style.css", "sub/outside.html"], ["style.css", "file-url.html"], ["my logo.svg", "encoded.html"],
      ["tight.css", "tight.html"], ["data.json", "script.html"], ["style.css", "utf16.html"],
    ] as const) {
      const run = check(out, doc);
      const file = out === "hard.json" || out === "new/../style.css" ? "style.css" : out;
      assert.equal(readFileSync(join(cwd, file), "utf8"), files[file], `--out ${out} replaced a file the document uses`);
      assert.equal(run.status, 2, `--out ${out}: ${run.stdout}${run.stderr}`);
      assert.match(run.stderr, /--out would overwrite an input \(a file the document uses, /u);
      assert.equal(run.stdout, "");
    }
    // Refused before anything ran, so the names have to be read from the bytes: in the encoding the document
    // says, and not at all where only a script, which nobody ran, knows them.
    writeFileSync(join(cwd, "стиль.css"), "p { color: #222; }\n");
    writeFileSync(join(cwd, "cp1251.html"), Buffer.concat([Buffer.from('<!doctype html><meta charset="windows-1251"><link rel="stylesheet" href="'),
      Buffer.from([0xf1, 0xf2, 0xe8, 0xeb, 0xfc]), Buffer.from('.css"><p>x</p>')]));
    writeFileSync(join(cwd, "utf16-script.html"), Buffer.from(`\ufeff<p>x</p><script>fetch("data.json")</script>`, "utf16le"));
    mkdirSync(join(cwd, "assets"));
    writeFileSync(join(cwd, "assets/x.js"), "1;\n");
    writeFileSync(join(cwd, "utf16-base.html"), Buffer.from(`\ufeff<base href="../assets/"><link rel="preload" href="x.js"><p>x</p>`, "utf16le"));
    for (const [out, doc, message, ...more] of [
      ["стиль.css", "cp1251.html", /a file the document uses/u],
      ["data.json", "utf16-script.html", /could not find out which files utf16-script\.html uses/u],
      // The browser stops `..` at the root.
      ["assets/x.js", "utf16-base.html", /a file the document uses/u, "--root", "."],
    ] as [string, string, RegExp, ...string[]][]) {
      const before = readFileSync(join(cwd, out), "utf8");
      const run = spawnSync(process.execPath, ["--experimental-strip-types", CLI, ...more, "--format", "json", "--out", out, doc], { cwd, encoding: "utf8", timeout: 300_000 });
      assert.equal(readFileSync(join(cwd, out), "utf8"), before, `--out ${out} replaced a file of ${doc}`);
      assert.equal(run.status, 2, `${doc}: ${run.stdout}${run.stderr}`);
      assert.match(run.stderr, message);
    }
    // A file the document does not use is an ordinary target, as it always was.
    const control = check("unrelated.css");
    assert.ok(control.status === 0 || control.status === 1, `${control.stdout}${control.stderr}`);
    assert.match(readFileSync(join(cwd, "unrelated.css"), "utf8"), /"schemaVersion"/u);
  });

  it("a document that names 200 000 files still gets its report", () => {
    // More than one function call takes as arguments: collecting them ended the run with a stack
    // trace instead of the report. The missing stylesheet ends the document before any of them loads.
    const cwd = join(root, "many");
    mkdirSync(cwd);
    symlinkSync(join(REPO, "node_modules"), join(cwd, "node_modules"));
    const images = Array.from({ length: 200_000 }, (_, index) => `<img src="${index}.png">`).join("");
    writeFileSync(join(cwd, "doc.html"), DOCUMENT.replace("</head>", '<link rel="stylesheet" href="missing.css"></head>').replace("</body>", `${images}</body>`));
    for (const out of [[], ["--out", "report.json"]]) {
      const run = spawnSync(process.execPath, ["--experimental-strip-types", CLI, "--format", "json", ...out, "doc.html"], {
        cwd, encoding: "utf8", timeout: 300_000,
      });
      assert.equal(run.status, 3, run.stderr.slice(0, 500));
      assert.doesNotMatch(run.stderr, /Maximum call stack/u);
      const report = JSON.parse(out.length === 0 ? run.stdout : readFileSync(join(cwd, "report.json"), "utf8")) as { runVerdict: string };
      assert.equal(report.runVerdict, "infrastructure");
    }
  });
});
