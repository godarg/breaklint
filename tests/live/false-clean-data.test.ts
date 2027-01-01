/** Rows 15 and 16 of the false-clean table (see false-clean.test.ts): local data that breaklint does not serve. */

import { strict as assert } from "node:assert";
import { it } from "node:test";

import { falseCleanSuite, script, SVG, type Case } from "../fixtures/false-clean.ts";

const REFUSED = "infrastructure/source-acquisition-failed";
const IMAGE = "coverage/image-not-loaded";
const DATA = "coverage/local-data-blocked";

const CASES: Case[] = [
  { row: "15: fetch() of a file that exists", body: `<p id="d">leer</p>${script('fetch("daten.json").then((r) => r.ok ? r.text() : "blockiert").then((t) => { d.textContent = t; });')}`, always: { "daten.json": '"Umsatz 12"' },
    exit: 4, code: DATA, names: [/^\/daten\.json \(403, the file exists but is not served\)$/u], repair: { doc: { body: `<p id="d">leer</p>${script('d.textContent = "Umsatz 12";')}` } } },
  { row: "15b: fetch() with an escaped name, and an EventSource", body: script('fetch("daten%20q4.json").catch(() => {}); new EventSource("/strom");'),
    exit: 4, code: DATA, names: [/^\/daten q4\.json \(403\), \/strom \(403\)$/u], repair: { doc: { body: script("1;") } } },
  { row: "15e: a request under a name that differs in each run", body: script('fetch("/z" + Math.random()).catch(() => {});'),
    exit: 4, code: DATA, names: [/^\/z0\.\d+ \(403\)$/u], repair: { doc: { body: script("1;") } } },
  { row: "15c: the page of an <iframe>", body: '<iframe src="teil.html" width="200" height="60"></iframe>',
    exit: 4, code: DATA, names: [/^\/teil\.html \(403\)$/u], repair: { files: { "teil.html": "<!doctype html><title>Teil</title><p>Teil" } } },
  { row: "15d: data that a preload asked for", head: '<link rel="preload" as="fetch" crossorigin href="daten.json">', body: script('fetch("daten.json").catch(() => {});'),
    exit: 4, code: DATA, names: [/^\/daten\.json \(403\)$/u], repair: { files: { "daten.json": "[]" } } },
  { row: "16: XMLHttpRequest, and the way out for a request that nothing depends on", body: script('const r = new XMLHttpRequest(); r.open("GET", "zaehler.json"); r.send();'),
    exit: 4, code: DATA, names: [/^\/zaehler\.json \(403\)$/u], repair: { doc: { body: script('if (!navigator.webdriver) { const r = new XMLHttpRequest(); r.open("GET", "zaehler.json"); r.send(); }') } } },
  { row: "16b: a request whose role the browser does not tell", body: script('new WebSocket("ws://" + location.host + "/live");'),
    exit: 3, code: REFUSED, names: [/\/live \(403\)$/u], repair: { doc: { body: script("1;") } } },
  { row: "15f: data that a script preloads", body: `<p id="d">leer</p>${script('const l = document.createElement("link"); l.rel = "preload"; l.as = "fetch"; l.crossOrigin = "anonymous"; l.href = "daten.json"; document.head.append(l); fetch("daten.json").then((r) => r.ok ? r.text() : "blockiert").then((t) => { d.textContent = t; });')}`, always: { "daten.json": '"Umsatz 12"' },
    exit: 4, code: DATA, names: [/^\/daten\.json \(403, the file exists but is not served\)$/u], repair: { doc: { body: `<p id="d">leer</p>${script('d.textContent = "Umsatz 12";')}` } } },
  { row: "15g: data whose file an <img> of a fixed size names in another spelling", body: script('fetch("/daten.json").then(() => { const i = new Image(80, 40); i.width = 80; i.height = 40; i.src = location.origin + "//daten.json"; document.body.append(i); });'),
    exit: 4, code: DATA, names: [/^\/daten\.json \(403\)$/u], repair: { doc: { body: script("1;") } } },
  { row: "15i: data that is also the icon of the browser tab", head: '<link rel="icon" href="daten.json">', body: script('fetch("daten.json").catch(() => {});'),
    exit: 4, code: DATA, names: [/^\/daten\.json \(403\)$/u], repair: { doc: { head: '<link rel="icon" href="daten.json">', body: script("1;") } } },
  { row: "15j: the file of an <object>", body: '<object data="fehlt.svg" width="80" height="40"></object>',
    exit: 4, code: DATA, names: [/^\/fehlt\.svg \(403\)$/u], repair: { files: { "fehlt.svg": SVG } } },
  { row: "15h: a name that leads out of the folder says nothing about the file there", body: script('fetch("/..%2fgeheim.json").catch(() => {});'), always: { "../geheim.json": "1" },
    exit: 4, code: DATA, names: [/^\/\.\.\/geheim\.json \(403\)$/u], repair: { doc: { body: script("1;") } } },
];

falseCleanSuite("local data that was refused is no clean run, live", CASES, ({ run }) => {
  it("does not count the icon of the browser tab, also one that a script adds, nor a manifest or a page to fetch in advance", () => {
    const { status, shown, report } = run({ head: '<link rel="shortcut icon" href="/img/icon.png"><link rel="manifest" href="/site.webmanifest"><link rel="prefetch" href="weiter.html">',
      body: script('const l = document.createElement("link"); l.rel = "icon"; l.href = "spaet.svg"; document.head.append(l);') }, {}, false);
    assert.equal(status, 0, shown);
    assert.deepEqual(report.summary.exitReasons, []);
  });

  it("names every cause: a missing stylesheet hides neither the images nor the data", () => {
    const { status, shown, report } = run({ head: `<link rel="stylesheet" href="/assets/app.css"><style>${[1, 2, 3, 4, 5].map((n) => `.b${n} { height: 9px; background: url(b${n}.svg) }`).join(" ")}</style>`,
      body: [1, 2, 3, 4, 5].map((n) => `<div class="b${n}"></div>`).join("") + script('fetch("daten.json").catch(() => {});') }, {}, false);
    assert.equal(status, 3, shown);
    assert.deepEqual(report.summary.exitReasons.map(({ code, count }) => [code, count]), [[REFUSED, 1], [IMAGE, 5], [DATA, 1]]);
    assert.match(report.summary.exitReasons[1]!.detail, /^\/b1\.svg \(403\), \/b2\.svg \(403\), \/b3\.svg \(403\), \/b4\.svg \(403\) and 1 more$/u);
    assert.deepEqual(report.documents[0]!.notMeasured.map(({ scope, reason }) => [scope, reason]), [["document", "env/image-not-loaded"], ["document", "env/local-data-blocked"]]);
  });
});
