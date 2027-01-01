/**
 * The one migration test of Report 7 and Snapshot 9. A later change to either format adds its case
 * here; the stamps move once for the whole version.
 */
import { strict as assert } from "node:assert";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { coverageFloorMap, resolveConfig } from "../../src/config/resolve.ts";
import { runDocument } from "../../src/core/engine.ts";
import {
  ENV_IDS, INFRA_EVENT_KINDS, OUTPUT_FORMATS, READABLE_REPORT_SCHEMA_VERSIONS, READABLE_SNAPSHOT_SCHEMA_VERSIONS, REPORT_SCHEMA_VERSION, SNAPSHOT_SCHEMA_VERSION,
} from "../../src/core/enums.ts";
import type { Report, Snapshot } from "../../src/core/types.ts";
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

/** The inventories a stamp did not have yet: figures came with Snapshot 6, tables with Snapshot 7. */
function withInventoriesOf(stamp: number, snapshot: Snapshot): Snapshot {
  const copy = structuredClone(snapshot);
  if (stamp < 6) delete copy.figureIndex;
  if (stamp < 7) delete copy.tableIndex;
  return copy;
}

/** The shape every earlier version wrote: the paginator in `meta.pagedjsVersion`, no Snapshot 9 field. */
function asStoredSnapshot(stamp: number, snapshot: Snapshot): Snapshot {
  const old = withInventoriesOf(stamp, snapshot);
  const { layoutSource, ...meta } = old.meta;
  return { ...old, schemaVersion: stamp, meta: { ...meta, pagedjsVersion: layoutSource.version } } as unknown as Snapshot;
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
      const pack = JSON.parse(readFileSync(join(dir, "context.json"), "utf8")) as { schemaVersion: number; canonicalReport: { schemaVersion: number }; findings: unknown[] };
      assert.deepEqual([pack.schemaVersion, pack.canonicalReport.schemaVersion], [3, 6], "the pack has its own stamp, whatever report it projects");
      assert.ok(pack.findings.length > 0, "the stored report is projected, not marked as unreadable");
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

  for (const stamp of [5, 6, 7, 8]) {
    it(`a Snapshot ${stamp} is judged like the Snapshot 9 it corresponds to`, () => {
      const corpus = loadCorpus();
      assert.ok(corpus.length > 20, "premise: the corpus was read");
      for (const { name, snapshot } of corpus) {
        const now = judge(withInventoriesOf(stamp, snapshot));
        assert.deepEqual(judge(asStoredSnapshot(stamp, snapshot)), now, name);
        assert.equal(now.infrastructure.length, 0, name);
      }
    });

    it(`a damaged Snapshot ${stamp} is refused: no meta, or a layoutSource that names nothing`, () => {
      const stored = asStoredSnapshot(stamp, corpusSnapshot("spaced-hyphen-clean-formula")) as any;
      assert.equal(judge(stored).verdict, "clean", "premise: the complete snapshot is clean");
      const broken: [field: string, meta: unknown][] = [["Snapshot.meta", undefined], ["Snapshot.meta", null], ["Snapshot.meta", []],
        ["SnapshotMeta.layoutSource", { ...stored.meta, layoutSource: { engine: "prince", version: "16" } }]];
      for (const [field, meta] of broken) {
        const report = judge({ ...stored, meta });
        assert.equal(report.verdict, "infrastructure", JSON.stringify(meta));
        assert.ok(report.infrastructure.some((event) => event.kind === "checker-crashed" && event.detail.includes(field)), JSON.stringify(report.infrastructure));
      }
    });
  }

  it("optional fields that are present and malformed are refused, not judged", () => {
    const base = corpusSnapshot("too-tall-trigger");
    const withSvg = structuredClone(loadCorpus().find((item) => item.snapshot.svg.some((svg) => svg.texts.length > 0))!.snapshot);
    const withTable = structuredClone(loadCorpus().find((item) => (item.snapshot.tableIndex?.tables ?? []).some((table) => table.rows.length > 0))!.snapshot);
    const box = { x: 0, y: 0, width: 10, height: 10 };
    assert.equal(base.pages[0]!.fill.net, 0.66, "premise: the bounds of PageFill.occupied below");
    type Case = [field: string, from: Snapshot, set: (snapshot: any, value: unknown) => void, good: unknown[], bad: unknown[]];
    const cases: Case[] = [
      ["SvgRecord.clipScreen", withSvg, (s, v) => { s.svg[0].clipScreen = v; }, [null, box, { ...box, width: 0 }], [false, {}, { ...box, height: -1 }]],
      ["SvgTextTarget.inkScreen", withSvg, (s, v) => { s.svg.find((svg: any) => svg.texts.length > 0).texts[0].inkScreen = v; }, [box], [null, { ...box, x: "0" }]],
      ["PageFill.occupied", base, (s, v) => { s.pages[0].fill.occupied = v; },
        // `net` with some gaps closed: never below it, never more than the page. One step of rounding is allowed.
        [0.65, 0.66, 0.9, 1, 1.01], [0.4, 0.64, 1.02, 2, -0.1, "0.7", null]],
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

/** A released format keeps what it holds, so nothing may enter these two that no part of this build writes. */
it("every optional field of Report 7 and Snapshot 9, every decline id and every event kind has a writer", () => {
  const root = fileURLToPath(new URL("../../src", import.meta.url));
  const sources = (readdirSync(root, { recursive: true }) as string[]).filter((name) => name.endsWith(".ts"))
    .map((name) => ({ name: name.replaceAll("\\", "/"), text: readFileSync(join(root, name), "utf8") }));
  const written = (pattern: RegExp, except: string[]) => sources.some(({ name, text }) => !except.includes(name) && pattern.test(text));

  // The formats mark such a field in its comment: "(Snapshot 9, optional" or "(Report 7, optional".
  const marked = /\((?:Snapshot 9|Report 7),[\s*]+optional(?:(?!\*\/)[^])*\*\/\s*(\w+)\?:/gu;
  const fields = sources.flatMap(({ text }) => [...text.matchAll(marked)].map((match) => match[1]!));
  assert.ok(fields.includes("targetPainted") && fields.includes("occupied"), "premise: the marks were found in both formats");
  // Written by package D. Delete this list when it is merged.
  const awaited = ["occupied", "inkScreen", "clipScreen", "unsupportedSpans"];
  assert.deepEqual(fields.filter((field) => !awaited.includes(field) && !written(new RegExp(`(?<![.?\\w])${field}: `, "u"), ["core/types.ts", "core/enums.ts"])), []);

  // The second list is in published versions already.
  const readers = ["core/enums.ts", "core/types.ts", "core/exit-reasons.ts", "report/exit.ts"];
  assert.deepEqual([...ENV_IDS, ...INFRA_EVENT_KINDS].filter((id) => !written(new RegExp(`"${id}"`, "u"), readers)),
    ["env/forced-break-inert", "renderer-missing", "pagedjs-version-unsupported", "source-producer-record-mismatch"]);
});
