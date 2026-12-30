/**
 * The one migration test of Report 7 and Snapshot 9. A later change to either format adds its case
 * here; the stamps move once for the whole version.
 */
import { strict as assert } from "node:assert";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { coverageFloorMap, resolveConfig } from "../../src/config/resolve.ts";
import { runDocument } from "../../src/core/engine.ts";
import {
  OUTPUT_FORMATS, READABLE_REPORT_SCHEMA_VERSIONS, READABLE_SNAPSHOT_SCHEMA_VERSIONS, REPORT_SCHEMA_VERSION, SNAPSHOT_SCHEMA_VERSION,
} from "../../src/core/enums.ts";
import type { Report, Snapshot, TextComparison } from "../../src/core/types.ts";
import { loadCorpus } from "../fixtures/corpus.ts";
import { cli } from "../fixtures/exit-reason-reports.ts";

/** Written by breaklint 0.12.1, `breaklint --demo --format json`. */
const REPORT_6 = fileURLToPath(new URL("../fixtures/reports/report6-v0.12.1-demo.json", import.meta.url));

function inTemp(body: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "breaklint-report7-"));
  try { body(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}

function judge(snapshot: Snapshot, notMeasured: Parameters<typeof runDocument>[0]["notMeasured"] = []) {
  const config = resolveConfig({ file: {}, cli: {} });
  return runDocument({ path: "doc.html", snapshot, infrastructure: [], notMeasured },
    { failOn: config.failOn, activeRules: config.activeRules, optionsByRule: config.optionsByRule, coverageFloors: coverageFloorMap(config) }).report;
}

const corpusSnapshot = (name: string): Snapshot => structuredClone(loadCorpus().find((item) => item.name === name)!.snapshot);

/** The shape 0.12.x wrote: the paginator in `meta.pagedjsVersion`, no Snapshot 9 field. */
function asStoredSnapshot8(snapshot: Snapshot): Snapshot {
  const old = structuredClone(snapshot);
  const { layoutSource, ...meta } = old.meta;
  return { ...old, schemaVersion: 8, meta: { ...meta, pagedjsVersion: layoutSource.version } } as unknown as Snapshot;
}

describe("Report 7", () => {
  it("moves once, and every earlier readable report stays readable", () => {
    assert.equal(REPORT_SCHEMA_VERSION, 7);
    assert.deepEqual([...READABLE_REPORT_SCHEMA_VERSIONS], [4, 5, 6, 7]);
  });

  it("a stored Report 6 renders in every format and is accepted by context, bundle and compare", () => {
    const stored = JSON.parse(readFileSync(REPORT_6, "utf8")) as { schemaVersion: number; tool: { version: string }; environment: Record<string, unknown> };
    assert.deepEqual([stored.schemaVersion, stored.tool.version, stored.environment.pagedjsVersion, "layoutSource" in stored.environment], [6, "0.12.1", "0.4.3", false]);
    inTemp((dir) => {
      for (const format of OUTPUT_FORMATS) {
        const run = cli(["render", REPORT_6, "--format", format]);
        assert.equal(run.code, 0, format);
        assert.ok(run.stdout.length > 0, format);
      }
      assert.match(cli(["render", REPORT_6, "--format", "console"]).stdout, /breaklint 0\.12\.1 · no browser · layout: Paged\.js 0\.4\.3\n/u);
      assert.equal(cli(["context", REPORT_6, "--out", join(dir, "context.json")]).code, 0);
      assert.equal(cli(["bundle", REPORT_6, "--out-dir", join(dir, "bundle")]).code, 0);
      const current = join(dir, "current.json");
      writeFileSync(current, cli(["--demo", "--format", "json"]).stdout);
      for (const after of [REPORT_6, current]) {
        // Exit 4: the demo's findings carry no identity, so nothing can be confirmed. Not 2: it was read.
        assert.equal(cli(["compare", REPORT_6, after, "--out", join(dir, "compare.json")]).code, 4);
        assert.ok(existsSync(join(dir, "compare.json")));
        rmSync(join(dir, "compare.json"));
      }
    });
  });

  it("a report of a later schema is refused", () => {
    inTemp((dir) => {
      const later = join(dir, "later.json");
      writeFileSync(later, JSON.stringify({ ...JSON.parse(cli(["--demo", "--format", "json"]).stdout) as Report, schemaVersion: 8 }));
      for (const args of [["render", later, "--format", "console"], ["context", later], ["compare", later, later], ["bundle", later, "--out-dir", join(dir, "bundle")]]) {
        assert.equal(cli(args).code, 2, args[0]);
      }
    });
  });
});

describe("Snapshot 9", () => {
  it("moves once, and every earlier readable snapshot stays readable", () => {
    assert.equal(SNAPSHOT_SCHEMA_VERSION, 9);
    assert.deepEqual([...READABLE_SNAPSHOT_SCHEMA_VERSIONS], [5, 6, 7, 8, 9]);
  });

  it("a Snapshot 8 is judged like the Snapshot 9 it corresponds to", () => {
    const corpus = loadCorpus();
    assert.ok(corpus.length > 20, "premise: the corpus was read");
    for (const { name, snapshot } of corpus) {
      const now = judge(structuredClone(snapshot));
      const then = judge(asStoredSnapshot8(snapshot));
      assert.deepEqual(then, now, name);
      assert.equal(now.infrastructure.length, 0, name);
    }
  });

  it("optional fields that are present and malformed are refused, not judged", () => {
    const base = corpusSnapshot("too-tall-trigger");
    const withSvg = structuredClone(loadCorpus().find((item) => item.snapshot.svg.some((svg) => svg.texts.length > 0))!.snapshot);
    const withTable = structuredClone(loadCorpus().find((item) => (item.snapshot.tableIndex?.tables ?? []).some((table) => table.rows.length > 0))!.snapshot);
    const box = { x: 0, y: 0, width: 10, height: 10 };
    const comparison: TextComparison = {
      method: "reference-print-v1", status: "partial", reason: null, detail: null,
      characters: { visible: 100, flow: 90, matched: 90, lost: 6, missing: 0, unclear: 4, unread: 0 },
      excluded: [{ reason: "generated", characters: 3 }],
      lost: [{ sid: "s1", text: "withd", characters: 6, before: "Elizabeth ", pageBefore: 14, pageAfter: 15 }], lostTotal: 1,
      unclear: [{ sid: null, text: "12:04", characters: 4, before: null, pageBefore: null, pageAfter: null }], unclearTotal: 1,
      boxed: [], positioned: [], reference: { pages: 1, fontScale: 1 },
    };
    const none = { visible: 0, flow: 0, matched: 0, lost: 0, missing: 0, unclear: 0, unread: 0 };
    const unavailable: TextComparison = { ...comparison, status: "unavailable", reason: "no-pdf-reader", detail: "pdfjs-dist is not installed",
      characters: none, excluded: [], lost: [], lostTotal: 0, unclear: [], unclearTotal: 0, reference: null };
    type Case = [field: string, from: Snapshot, set: (snapshot: any, value: unknown) => void, good: unknown[], bad: unknown[]];
    const cases: Case[] = [
      ["Snapshot.textComparison", base, (s, v) => { s.textComparison = v; },
        [comparison, unavailable, { ...comparison, status: "complete", characters: { ...none, visible: 5, flow: 5, matched: 5 }, lost: [], lostTotal: 0, unclear: [], unclearTotal: 0 }],
        [null, {}, { ...comparison, status: "complete" }, { ...comparison, characters: { ...comparison.characters, matched: 91 } }, { ...comparison, lostTotal: 2 },
          { ...comparison, lost: [], lostTotal: 0 }, { ...comparison, reason: "text-changed" }, { ...unavailable, reason: null }, { ...unavailable, reason: "tired" },
          { ...comparison, status: "unavailable", reason: "no-pdf-reader" }, { ...comparison, excluded: [{ reason: "bored", characters: 1 }] },
          { ...comparison, positioned: [{}] }]],
      ["SvgRecord.clipScreen", withSvg, (s, v) => { s.svg[0].clipScreen = v; }, [null, box, { ...box, width: 0 }], [false, {}, { ...box, height: -1 }]],
      ["SvgTextTarget.inkScreen", withSvg, (s, v) => { s.svg.find((svg: any) => svg.texts.length > 0).texts[0].inkScreen = v; }, [box], [null, { ...box, x: "0" }]],
      ["PageFill.occupied", base, (s, v) => { s.pages[0].fill.occupied = v; }, [0, 0.4], [-0.1, "0.4", null]],
      ["BreakCause.originRendered", base, (s, v) => { s.pages[0].incomingBreakCause.originRendered = v; }, [false], [true, null, 0]],
    ];
    for (const [field, from, set, good, bad] of cases) {
      const refused = (value: unknown): boolean => {
        const snapshot = structuredClone(from);
        set(snapshot, structuredClone(value));
        const report = judge(snapshot);
        const named = report.infrastructure.some((event) => event.kind === "checker-crashed" && event.detail.includes(field));
        assert.equal(report.verdict === "infrastructure", named, `${field}: ${JSON.stringify(value)}: ${JSON.stringify(report.infrastructure)}`);
        return named;
      };
      for (const value of good) assert.equal(refused(value), false, `${field}: a valid value was refused: ${JSON.stringify(value)}`);
      for (const value of bad) assert.equal(refused(value), true, `${field}: a malformed value was judged: ${JSON.stringify(value)}`);
    }
    // The mark says that the table has no usable rows; rows beside it would be judged all the same.
    const table = withTable.tableIndex!.tables.findIndex((item) => item.rows.length > 0);
    const marked = (rows: boolean, mark: unknown): string => {
      const snapshot = structuredClone(withTable) as any;
      Object.assign(snapshot.tableIndex.tables[table], { unsupportedSpans: mark }, rows ? {} : { rows: [], fragments: [], headerRowSids: [] });
      return judge(snapshot).infrastructure.map((event) => event.detail).join();
    };
    assert.equal(marked(false, true), "");
    assert.match(marked(true, true), /TableIndex\.unsupportedSpans/u);
    assert.match(marked(false, false), /TableIndex\.unsupportedSpans/u);
  });
});
