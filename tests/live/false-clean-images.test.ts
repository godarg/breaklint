/** Rows 9 to 14 of the false-clean table (see false-clean.test.ts): images that did not load. */

import { strict as assert } from "node:assert";
import { it } from "node:test";

import { falseCleanSuite, paperOf, script, SVG, SVG_COLOUR, type Case } from "../fixtures/false-clean.ts";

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
  // Paged.js 0.4.3 writes `url()` back without quotes, and the browser drops what is then no valid CSS.
  { row: "10e: a name with brackets in url()", head: background("foto (1).svg"), body: box, always: { "foto (1).svg": SVG }, printed: true,
    exit: 4, code: IMAGE, names: [/^\/foto \(1\)\.svg \(Paged\.js drops a url\(\) with brackets in the name; write %28 and %29\)$/u], repair: { doc: { head: background("foto%20%281%29.svg"), body: box } } },
  { row: "10f: the same in a linked stylesheet, for a list", head: '<link rel="stylesheet" href="css/site.css">', body: "<ul><li>Punkt</li></ul>", printed: true,
    always: { "css/site.css": 'ul { margin-left: 40mm; list-style-image: url("../plan(2).svg") }', "plan(2).svg": SVG, "css/gut.css": 'ul { margin-left: 40mm; list-style-image: url("../plan%282%29.svg") }' },
    exit: 4, code: IMAGE, names: [/^\/plan\(2\)\.svg \(Paged\.js drops/u], repair: { doc: { head: '<link rel="stylesheet" href="css/gut.css">', body: "<ul><li>Punkt</li></ul>" } } },
  { row: "10g: a url() in a <style> beside <base href>", head: `<base href="medien/">${background("bild.svg")}`, body: box, always: { "medien/bild.svg": SVG }, printed: true,
    exit: 4, code: IMAGE, names: [/^\/bild\.svg \(403, Paged\.js ignores <base href> in a <style>\)$/u], repair: { doc: { head: `<base href="medien/">${background("/medien/bild.svg")}`, body: box } } },
  { row: "14f: an <img> of a fixed size that only a script names, although the file exists", always: { "bild.svg": SVG }, printed: true,
    body: `<img data-src="bild.svg" alt="" width="80" height="40">${script('const i = document.querySelector("img"); i.src = i.dataset.src;')}`,
    exit: 4, code: IMAGE, names: [/^\/bild\.svg \(403, the file exists but is not served\)$/u], repair: { doc: { body: '<img src="bild.svg" alt="" width="80" height="40">' } } },
  { row: "10c: a name with a number sign", head: background("img/chart%231.svg"), body: box,
    exit: 4, code: IMAGE, names: [/^\/img\/chart#1\.svg \(403\)$/u], repair: { files: { "img/chart#1.svg": SVG } } },
  { row: "13b: an image that a filter draws, and one in image-set()", head: '<style>.b { height: 40px; background-image: image-set("bild.svg" 1x) }</style>',
    body: `${box}<svg width="80" height="40"><filter id="f"><feImage href="filter.svg"/></filter><rect width="80" height="40" filter="url(#f)"/></svg>`,
    exit: 4, code: IMAGE, names: [/^\/bild\.svg \(403\), \/filter\.svg \(403\)$/u], repair: { files: { "bild.svg": SVG, "filter.svg": SVG } } },
];

falseCleanSuite("an image that did not load is no clean run, live", CASES, ({ root, run }) => {
  it("states an <img> of a fixed size as an event without its address, and keeps exit 0", () => {
    const { status, shown, report } = run({ body: '<img src="/assets/geheim.png" alt="" width="80" height="40">' }, {}, false);
    assert.equal(status, 0, shown);
    assert.equal(report.config.documentRoot, "document-folder");
    const event = report.documents[0]!.infrastructure.find(({ kind }) => kind === "image-content-unavailable");
    assert.deepEqual(event?.measured, { images: [{ resourceIndex: 1, widthPx: 80, heightPx: 40, declaredWidthPx: 80, declaredHeightPx: 40 }] });
    assert.doesNotMatch(JSON.stringify(event), /file:|\/assets\/|geheim/u);
  });

  it("finds every way in which a script draws the file of a sized <img> besides", () => {
    const names = ["poster", "maske", "liste", "rahmen", "form"];
    const { status, shown, report } = run({ body: `${names.map((name) => `<img src="${name}.svg" alt="" width="80" height="40">`).join("")}<video width="80" height="40"></video><p class="b">x</p>${
      script('const s = document.querySelector(".b").style; document.querySelector("video").poster = "poster.svg"; s.maskImage = "url(maske.svg)"; s.display = "list-item"; s.listStyleImage = "url(liste.svg)"; s.borderImageSource = "url(rahmen.svg)"; s.float = "left"; s.shapeOutside = "url(form.svg)";')}` }, {}, false);
    assert.equal(status, 4, shown);
    assert.deepEqual(report.summary.exitReasons.map(({ code, count }) => [code, count]), [[IMAGE, 5]], shown);
  });

  it("does not count an image that is only named in a comment, by a rule no element uses, or in a <noscript>", () => {
    const { status, shown, report } = run({ head: "<style>/* vorher: url(fehlt.svg) */ .unbenutzt { background: url(fehlt.svg) }</style>",
      body: '<img src="fehlt.svg" alt="" width="80" height="40"><noscript><img src="/pixel.gif"></noscript>' }, {}, false);
    assert.equal(status, 0, shown);
    assert.deepEqual(report.documents[0]!.infrastructure.map(({ kind }) => kind), ["image-content-unavailable", "geometry-cross-check-passed"]);
    // The same address as a background is drawn.
    const both = run({ head: background("/pixel.gif"), body: `${box}<noscript><img src="/pixel.gif"></noscript>` }, {}, false);
    assert.equal(both.status, 4, both.shown);
    assert.equal(both.report.summary.exitReasons[0]!.detail, "/pixel.gif (403)");
  });

  it("accepts a name with brackets where Paged.js leaves it alone: in a custom property, a style attribute and image-set()", async () => {
    const box2 = (style: string): string => `<div style='width:80px;height:40px;${style}'></div>`;
    const { status, shown, report } = run({ head: `<style>:root { --b: url("a (1).svg") } .v { width: 80px; height: 40px; background: var(--b) } .s { width: 80px; height: 40px; background-image: image-set("b (1).svg" 1x) }</style>`,
      body: `<div class="v"></div><div class="s"></div>${box2('background:url("c (1).svg")')}` },
      { "a (1).svg": SVG.replaceAll("#246", "#135"), "b (1).svg": SVG.replaceAll("#246", "#357"), "c (1).svg": SVG }, false);
    assert.equal(status, 0, shown);
    const { colours } = await paperOf(report, root());
    assert.deepEqual(["#113355", "#335577", SVG_COLOUR].filter((colour) => !colours.includes(colour)), []);
  });

  it("prints what stands beside a <noscript> as the browser does: nothing in it acts", async () => {
    const { status, shown, report } = run({ body: `<noscript><style>.k, .b { display: none }</style><link rel="stylesheet" href="ohne.css"><iframe src="/zaehler.html"></iframe></noscript>${box}<p class="k">Kennwort</p>`, head: background("bild.svg") },
      { "ohne.css": ".k { display: none }", "bild.svg": SVG }, false);
    assert.equal(status, 0, shown);
    const paper = await paperOf(report, root());
    assert.ok(paper.text.includes("Kennwort") && paper.colours.includes(SVG_COLOUR), shown);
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
