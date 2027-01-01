import { strict as assert } from "node:assert";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { coverageFloorMap, resolveConfig } from "../../src/config/resolve.ts";
import { runDocument } from "../../src/core/engine.ts";
import { layoutSourceLabel, layoutSourceOf } from "../../src/core/layout-source.ts";
import type { Snapshot } from "../../src/core/types.ts";
import { loadCorpus } from "../fixtures/corpus.ts";
import { cli } from "../fixtures/exit-reason-reports.ts";

const SRC = fileURLToPath(new URL("../../src", import.meta.url));

function judge(snapshot: Snapshot) {
  const config = resolveConfig({ file: {}, cli: {} });
  return runDocument({ path: "doc.html", snapshot, infrastructure: [] },
    { failOn: config.failOn, activeRules: config.activeRules, optionsByRule: config.optionsByRule, coverageFloors: coverageFloorMap(config) }).report;
}

describe("layoutSource names what laid a document out", () => {
  it("reads the new field, then the old one, and never lets the old one vouch for a broken new one", () => {
    const paged = { engine: "pagedjs", version: "0.4.3" };
    assert.deepEqual(layoutSourceOf({ layoutSource: paged }), paged);
    assert.deepEqual(layoutSourceOf({ pagedjsVersion: "0.4.3" }), paged);
    for (const holder of [{}, { pagedjsVersion: "" }, { layoutSource: { engine: "prince", version: "16" } }, { layoutSource: { engine: "pagedjs", version: "" } },
      { layoutSource: { engine: "pagedjs", version: " \t" } }, { pagedjsVersion: "  " },
      { layoutSource: null, pagedjsVersion: "0.4.3" }, { layoutSource: "pagedjs", pagedjsVersion: "0.4.3" }]) {
      assert.equal(layoutSourceOf(holder), null, JSON.stringify(holder));
    }
    assert.equal(layoutSourceLabel({ engine: "pagedjs", version: "0.4.3" }), "Paged.js 0.4.3");
  });

  it("the CLI writes the new field, not the old one, and the console names it", () => {
    const environment = (JSON.parse(cli(["--demo", "--format", "json"]).stdout) as { environment: Record<string, unknown> }).environment;
    assert.deepEqual(environment.layoutSource, { engine: "pagedjs", version: "0.4.3" });
    assert.equal("pagedjsVersion" in environment, false);
    assert.match(cli(["--demo", "--format", "console"]).stdout, /· layout: Paged\.js 0\.4\.3\n/u);
  });

  it("a stamp-9 snapshot without layoutSource is refused, whatever else it carries", () => {
    const current = loadCorpus().find((item) => item.name === "too-tall-trigger")!.snapshot;
    assert.notEqual(judge(structuredClone(current)).verdict, "infrastructure", "premise: the complete snapshot is judged");
    const { layoutSource: _, ...rest } = current.meta;
    for (const meta of [rest, { ...rest, pagedjsVersion: "0.4.3" }, { ...rest, layoutSource: { engine: "prince", version: "16" } },
      { ...rest, layoutSource: { engine: "pagedjs", version: "   " } }, undefined]) {
      const report = judge({ ...structuredClone(current), meta } as unknown as Snapshot);
      assert.equal(report.verdict, "infrastructure", JSON.stringify(meta));
      assert.deepEqual(report.findings, []);
      assert.ok(report.infrastructure.some((event) => event.kind === "checker-crashed" && event.detail.includes("SnapshotMeta.layoutSource")), JSON.stringify(meta));
    }
  });

  it("no other source file reads the old field", () => {
    const readers = readdirSync(SRC, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".ts") && /\.pagedjsVersion\b(?!`)|\bpagedjsVersion[?]?:/u.test(readFileSync(join(SRC, file), "utf8")));
    assert.deepEqual(readers, [join("core", "layout-source.ts")]);
  });
});
