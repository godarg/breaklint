/** Rows 9 to 14 of the false-clean table (see false-clean.test.ts): images that did not load. */

import { strict as assert } from "node:assert";
import { it } from "node:test";

import { falseCleanSuite, script, SVG, type Case } from "../fixtures/false-clean.ts";

const IMAGE = "coverage/image-not-loaded";
const background = (url: string): string => `<style>.b { width: 80px; height: 40px; background: url("${url}") }</style>`;
const box = '<div class="b"></div>';

const CASES: Case[] = [
  { row: "9: a CSS background", head: background("bild.svg"), body: box,
    exit: 4, code: IMAGE, names: [/^\/bild\.svg \(403\)$/u], repair: { files: { "bild.svg": SVG } } },
  { row: "9b: a background whose name holds a space, an umlaut and a per cent sign", head: background("Bild größe 50%25.svg"), body: box,
    exit: 4, code: IMAGE, names: [/^\/Bild größe 50%\.svg \(403\)$/u], repair: { files: { "Bild größe 50%.svg": SVG } } },
  { row: "10: a background in a linked stylesheet", head: '<link rel="stylesheet" href="css/site.css">', body: box,
    always: { "css/site.css": '.b { width: 80px; height: 40px; background: url("../bilder/bild.svg") }' },
    exit: 4, code: IMAGE, names: [/^\/bilder\/bild\.svg \(403\)$/u], repair: { files: { "bilder/bild.svg": SVG } } },
  { row: "11: a mask image", head: '<style>.b { width: 80px; height: 40px; background: #246; mask-image: url("maske.svg") }</style>', body: box,
    exit: 4, code: IMAGE, names: [/^\/maske\.svg \(403\)$/u], repair: { files: { "maske.svg": SVG } } },
  { row: "12: content: url()", head: '<style>h1::before { content: url("logo.svg") }</style>',
    exit: 4, code: IMAGE, names: [/^\/logo\.svg \(403\)$/u], repair: { files: { "logo.svg": SVG } } },
  { row: "13: an SVG <image>", body: '<svg width="80" height="40"><image href="bild.svg" width="80" height="40"/></svg>',
    exit: 4, code: IMAGE, names: [/^\/bild\.svg \(403\)$/u], repair: { files: { "bild.svg": SVG } } },
  { row: "14: the same file as a sized <img> and as a background", head: background("bild.svg"), body: `${box}<img src="bild.svg" alt="" width="80" height="40">`,
    exit: 4, code: IMAGE, names: [/^\/bild\.svg \(403\)$/u], repair: { doc: { body: '<img src="bild.svg" alt="" width="80" height="40">' } } },
  { row: "14b: the same above the document's folder", head: background("../bild.svg"), body: `${box}<img src="../bild.svg" alt="" width="80" height="40">`, always: { "../bild.svg": SVG },
    exit: 4, code: IMAGE, names: [/^\/bild\.svg \(403\)$/u], repair: { root: true } },
  { row: "14c: a background that only a script names, although the file exists", body: `${box}${script('const b = document.querySelector(".b"); b.style.cssText = "width:80px;height:40px;background:url(bild.svg)";')}`, always: { "bild.svg": SVG },
    exit: 4, code: IMAGE, names: [/^\/bild\.svg \(403, the file exists but is not served\)$/u], repair: { doc: { head: background("bild.svg"), body: box } } },
  { row: "14d: a sized <img>, and a background with the same file that a script sets", body: `${box}<img src="fehlt.svg" alt="" width="80" height="40">${script('const b = document.querySelector(".b"); b.style.cssText = "width:80px;height:40px;background-image:url(fehlt.svg)";')}`,
    exit: 4, code: IMAGE, names: [/^\/fehlt\.svg \(403\)$/u], repair: { doc: { body: '<img src="fehlt.svg" alt="" width="80" height="40">' } } },
  { row: "14e: the same as generated content", body: `<img src="fehlt.svg" alt="" width="80" height="40">${script('const s = document.createElement("style"); s.textContent = "h1::after { content: url(" + "fehlt.svg) }"; document.head.append(s);')}`,
    exit: 4, code: IMAGE, names: [/^\/fehlt\.svg \(403\)$/u], repair: { doc: { body: '<img src="fehlt.svg" alt="" width="80" height="40">' } } },
  { row: "10b: names with a bracket and with two slashes, and two attributes", head: `<style>.b { height: 40px; background-image: image-set("blatt(2).svg" 1x) } h2 { background: url("/img//ok.svg") }</style><link rel="preload" as="image" imagesrcset="vor.svg 1x">`,
    body: `${box}<h2>Teil</h2><table background="tisch.svg"><tr><td>Zelle</td></tr></table>`,
    exit: 4, code: IMAGE, names: [/^\/blatt\(2\)\.svg \(403\), \/img\/ok\.svg \(403\), \/tisch\.svg \(403\), \/vor\.svg \(403\)$/u], repair: { files: { "blatt(2).svg": SVG, "img/ok.svg": SVG, "vor.svg": SVG, "tisch.svg": SVG } } },
  // Paged.js 0.4.3 reads the backslash as a slash when it writes the stylesheet anew, so this file is not on paper although it exists.
  { row: "10d: a name written with a CSS escape", head: "<style>.b { width: 80px; height: 40px; background: url(mein\\ bild.svg) }</style>", body: box, always: { "mein bild.svg": SVG },
    exit: 4, code: IMAGE, names: [/^\/mein\/ bild\.svg \(403\)$/u], repair: { doc: { head: background("mein bild.svg"), body: box } } },
  { row: "10c: a name with a number sign", head: background("img/chart%231.svg"), body: box,
    exit: 4, code: IMAGE, names: [/^\/img\/chart#1\.svg \(403\)$/u], repair: { files: { "img/chart#1.svg": SVG } } },
  { row: "13b: an image that a filter draws, and one in image-set()", head: '<style>.b { height: 40px; background-image: image-set("bild.svg" 1x) }</style>',
    body: `${box}<svg width="80" height="40"><filter id="f"><feImage href="filter.svg"/></filter><rect width="80" height="40" filter="url(#f)"/></svg>`,
    exit: 4, code: IMAGE, names: [/^\/bild\.svg \(403\), \/filter\.svg \(403\)$/u], repair: { files: { "bild.svg": SVG, "filter.svg": SVG } } },
];

falseCleanSuite("an image that did not load is no clean run, live", CASES, ({ run }) => {
  it("states an <img> of a fixed size as an event without its address, and keeps exit 0", () => {
    const { status, shown, report } = run({ body: '<img src="/assets/geheim.png" alt="" width="80" height="40">' }, {}, false);
    assert.equal(status, 0, shown);
    assert.equal(report.config.documentRoot, "document-folder");
    const event = report.documents[0]!.infrastructure.find(({ kind }) => kind === "image-content-unavailable");
    assert.deepEqual(event?.measured, { images: [{ resourceIndex: 1, widthPx: 80, heightPx: 40, declaredWidthPx: 80, declaredHeightPx: 40 }] });
    assert.doesNotMatch(JSON.stringify(event), /file:|\/assets\/|geheim/u);
  });

  it("does not count an image that is only named in a comment or stands in a <noscript>", () => {
    const { status, shown, report } = run({ head: "<style>/* vorher: url(fehlt.svg) */</style>",
      body: '<img src="fehlt.svg" alt="" width="80" height="40"><noscript><img src="/pixel.gif"></noscript>' }, {}, false);
    assert.equal(status, 0, shown);
    assert.deepEqual(report.documents[0]!.infrastructure.map(({ kind }) => kind), ["image-content-unavailable", "geometry-cross-check-passed"]);
    // The same address as a background is drawn.
    const both = run({ head: background("/pixel.gif"), body: `${box}<noscript><img src="/pixel.gif"></noscript>` }, {}, false);
    assert.equal(both.status, 4, both.shown);
    assert.equal(both.report.summary.exitReasons[0]!.detail, "/pixel.gif (403)");
  });

  it("keeps the missing image beside a failure that comes later", () => {
    const later = {
      "after the measurement": 'const wait = setInterval(() => { if (!document.querySelector(".pagedjs_page")) return; clearInterval(wait); setTimeout(() => document.querySelector(".pagedjs_page_content").append("spät"), 600); }, 10);',
      "in the print": 'addEventListener("beforeprint", () => document.querySelector(".pagedjs_page_content")?.append(document.createElement("span"), "Druck"));',
    };
    for (const [when, code] of Object.entries(later)) {
      const { status, shown, report } = run({ head: background("bild.svg"), body: box + script(code) }, {}, false);
      assert.equal(status, 3, `${when}: ${shown}`);
      assert.deepEqual(report.summary.exitReasons.filter(({ code }) => code === IMAGE).map(({ detail }) => detail), ["/bild.svg (403)"], `${when}: ${shown}`);
    }
  });
});
