/**
 * `artifact/local-uri` on references as the source model reads them (`buildSourceModel`), not on
 * hand-written ones: which references are local, and that the fingerprint of a finding does not name
 * the folder of the checkout. A path on a network share is a relative file name on macOS and Linux, and
 * resolved as one it held that folder, so no baseline from one checkout matched a run in another.
 */

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";

import { runDocument } from "../../src/core/engine.ts";
import { buildSourceModel } from "../../src/measure/snapshot.ts";
import { localUri } from "../../src/rules/artifact/local-uri.ts";
import { loadCorpus } from "../fixtures/corpus.ts";

const root = mkdtempSync(join(tmpdir(), "breaklint-uri-"));
after(() => rmSync(root, { recursive: true, force: true }));

function findings(html: string, folder = "one") {
  mkdirSync(join(root, folder), { recursive: true });
  const snapshot = structuredClone(loadCorpus().find((entry) => entry.about === "artifact/local-uri")!.snapshot);
  snapshot.uriRefs = buildSourceModel(html, join(root, folder, "doc.html")).uriRefs.map((ref, i) => ({ ...ref, nodeKey: `u${i}`, requested: false }));
  return runDocument({ path: "doc.html", snapshot, infrastructure: [] },
    { activeRules: [localUri], optionsByRule: {}, coverageFloors: {}, failOn: "never" }).report.findings;
}
/** What each finding names, in order: the attribute and its value. */
const named = (html: string) => findings(html).map((finding) => /[\w-]+="[^"]*"/u.exec(finding.message)![0]);
const link = (href: string) => `<p><a href="${href}">x</a></p>`;

describe("artifact/local-uri on parsed documents", () => {
  it("gives a finding the same fingerprint in every folder", () => {
    for (const href of [String.raw`\\fileserver\share\report.pdf`, "file://fileserver/share/report.pdf", "file:///build/report.pdf", String.raw`C:\build\report.pdf`]) {
      const [one, two] = ["one", "two"].map((folder) => findings(link(href), folder));
      assert.equal(one!.length, 1, href);
      assert.equal(one![0]!.fingerprint, two![0]!.fingerprint, href);
    }
    // One file on one share, however it is written.
    assert.equal(findings(link(String.raw`\\fileserver\share\my report.pdf`))[0]!.fingerprint, findings(link("file://fileserver/share/my%20report.pdf"))[0]!.fingerprint);
    assert.notEqual(findings(link(String.raw`\\fileserver\share\a.pdf`))[0]!.fingerprint, findings(link(String.raw`\\fileserver\share\b.pdf`))[0]!.fingerprint);
  });

  it("reports a file: URI with a host, and says that it names a network share", () => {
    for (const href of ["file://fileserver/share/r.pdf", String.raw`file:\\fileserver\share\r.pdf`, "FILE://fileserver/share/r.pdf", "file://file server/share/r.pdf", String.raw`\\fileserver\share\r.pdf`]) {
      assert.match(findings(link(href))[0]?.message ?? "no finding", /resolves only on the network that has this share/u, href);
    }
    for (const href of ["file:///ok/r.pdf", "file://localhost/ok/r.pdf", "file:///C:/ok/r.pdf", String.raw`D:\ok\r.pdf`]) {
      assert.match(findings(link(href))[0]?.message ?? "no finding", /resolves only on the machine that produced this document/u, href);
    }
    for (const href of ["//example.org/r.pdf", "/r.pdf", String.raw`\r.pdf`, String.raw`\images\r.pdf`, "r.pdf", "https://example.org/file://x/y", "files/r.pdf"]) {
      assert.deepEqual(findings(link(href)), [], href);
    }
  });

  it("reads a CSS string as CSS does, and a Windows path written without escapes as it was meant", () => {
    const css = (url: string) => `<style>.a { background: url(${url}) }</style><p>x</p>`;
    assert.deepEqual(named(css(String.raw`"\\images/foo.png"`)), [], "one backslash, not two");
    assert.deepEqual(named(css(String.raw`"\\images\\foo.png"`)), []);
    assert.deepEqual(named(css(String.raw`"\\\\server\\share\\x.png"`)), [String.raw`style-sheet="\\server\share\x.png"`]);
    assert.deepEqual(named(css(String.raw`\\\\server\\share\\x.png`)), [String.raw`style-sheet="\\server\share\x.png"`], "unquoted");
    assert.deepEqual(named(css(String.raw`"C:\\build\\x.png"`)), [String.raw`style-sheet="C:\build\x.png"`]);
    assert.deepEqual(named(css(String.raw`"\66 ile:///build/x.png"`)), [`style-sheet="file:///build/x.png"`]);
    // CSS reads these as escapes and the image is missing; the path in the source is what to look for.
    assert.deepEqual(named(css(String.raw`"C:\build\x.png"`)), [String.raw`style-sheet="C:\build\x.png"`]);
    assert.deepEqual(named(css(String.raw`"\\server\share\x.png"`)), [String.raw`style-sheet="\\server\share\x.png"`]);
    // In a style attribute the same, and in an href nothing is an escape.
    assert.deepEqual(named(String.raw`<p style="background: url('\\\\server\\share\\x.png')">x</p>`), [String.raw`style="\\server\share\x.png"`]);
    assert.deepEqual(named(link(String.raw`\\\\server\share`)), []);
  });

  it("resolves an escaped name to the file it names", () => {
    const [ref] = buildSourceModel(String.raw`<style>.a { background: url("a\20 b\.png") }</style>`, join(root, "doc.html")).uriRefs;
    assert.match(ref!.resolvedUri, /\/a%20b\.png$/u);
  });
});
