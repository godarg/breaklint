import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { DEFAULT_PROFILE_COVERAGE_FLOORS, PROFILES } from "../../src/config/contract.ts";
import { ALL_RULES, RULES_BY_ID } from "../../src/rules/index.ts";
import {
  MODEL_PANEL,
  PANEL_MIN_DECIDED,
  panelSummary,
  panelVerdict,
  wilson95,
} from "../../src/rules/model-panel.ts";
import { formatRules, listRules } from "../../src/cli/rules-list.ts";
import { PANEL_BEGIN, PANEL_END, pageNameFor, panelBlock } from "../../tools/rule-docs.ts";

describe("model panel record", () => {
  it("is never presented as a calibration", () => {
    assert.equal(MODEL_PANEL.calibrated, false);
    for (const rule of ALL_RULES) assert.equal(rule.calibrated, false, rule.id);
  });

  it("has one entry per registered rule and none for a rule that does not exist", () => {
    assert.deepEqual(Object.keys(MODEL_PANEL.rules).sort(), ALL_RULES.map((rule) => rule.id).sort());
    for (const id of Object.keys(MODEL_PANEL.rules)) assert.ok(RULES_BY_ID.has(id), id);
  });

  it("states counts that add up, and impacts on the 1–3 scale", () => {
    for (const [id, entry] of Object.entries(MODEL_PANEL.rules)) {
      assert.equal(entry.confirmed + entry.rejected + entry.undecided, entry.judged, id);
      for (const n of [entry.judged, entry.confirmed, entry.rejected, entry.undecided, entry.missedOnProbes]) {
        assert.ok(Number.isInteger(n) && n >= 0, `${id}: ${n}`);
      }
      if (entry.medianImpact !== null) assert.ok(entry.medianImpact >= 1 && entry.medianImpact <= 3, id);
      if (entry.confirmed === 0) assert.equal(entry.medianImpact, null, `${id}: impact without a confirmed finding`);
      assert.ok(!/calibrat/iu.test(entry.note), `${id}: a note may not call the panel a calibration`);
    }
  });

  it("names judges from three vendors and gold items it scored", () => {
    assert.equal(new Set(MODEL_PANEL.judges.map((judge) => judge.vendor)).size, 3);
    assert.ok(MODEL_PANEL.gold.items > 0 && MODEL_PANEL.gold.panelMajorityCorrect <= MODEL_PANEL.gold.items);
    assert.equal(MODEL_PANEL.decoys.falseYesPerJudge.length, MODEL_PANEL.judges.length);
  });
});

describe("panel verdicts follow from the counts alone", () => {
  it("computes the Wilson interval", () => {
    assert.deepEqual(wilson95(44, 44), [0.92, 1]);
    assert.deepEqual(wilson95(0, 38), [0, 0.09]);
    assert.equal(wilson95(0, 0), null);
  });

  it("separates supported, mixed, not supported, too few and not observed", () => {
    assert.equal(panelVerdict({ judged: 0, confirmed: 0, rejected: 0 }), "not-observed");
    assert.equal(panelVerdict({ judged: 4, confirmed: 2, rejected: 2 }), "too-few");
    assert.equal(panelVerdict({ judged: PANEL_MIN_DECIDED, confirmed: PANEL_MIN_DECIDED, rejected: 0 }), "supported");
    assert.equal(panelVerdict({ judged: 35, confirmed: 32, rejected: 3 }), "supported");
    assert.equal(panelVerdict({ judged: 28, confirmed: 23, rejected: 5 }), "mixed");
    assert.equal(panelVerdict({ judged: 37, confirmed: 12, rejected: 25 }), "not-supported");
  });

  it("compares the unrounded lower bound with 0.70, so 0.699 is mixed, not supported", () => {
    // 18 of 20: the exact lower bound is 0.6990; printed, it rounds to 0.70.
    assert.deepEqual(wilson95(18, 20), [0.7, 0.97], "premise: the printed bound reads 0.70");
    assert.equal(panelVerdict({ judged: 20, confirmed: 18, rejected: 2 }), "mixed");
    for (const [k, n] of [[29, 34], [32, 38], [55, 68]] as const) {
      assert.equal(panelVerdict({ judged: n, confirmed: k, rejected: n - k }), "mixed", `${k} of ${n}`);
    }
  });

  it("phrases one summary", () => {
    const entry = { judged: 44, confirmed: 44, rejected: 0, undecided: 0, medianImpact: 2, missedOnProbes: 0, note: "" };
    assert.equal(panelSummary(entry), "44 of 44 confirmed (95 % interval 0.92–1.00)");
  });
});

describe("every surface renders the same record", () => {
  it("each rule page carries its generated model-panel line exactly once", () => {
    const dir = new URL("../../docs/rules/", import.meta.url);
    for (const rule of ALL_RULES) {
      const text = readFileSync(new URL(pageNameFor(rule), dir), "utf8");
      assert.equal(text.split(PANEL_BEGIN(rule.id)).length - 1, 1, `${rule.id}: begin marker`);
      assert.equal(text.split(PANEL_END(rule.id)).length - 1, 1, `${rule.id}: end marker`);
      assert.ok(text.includes(panelBlock(rule)), `docs/rules/${pageNameFor(rule)} is stale — run npm run docs:rules:write`);
    }
  });

  it("a rule page calls its rule off by default or optional only when the default profile leaves it off", () => {
    // Red in the 0.12.0 candidate: both table pages still said "Off in the default profile" and
    // "This optional warning" after the table checks were turned on at floor 0.
    const dir = new URL("../../docs/rules/", import.meta.url);
    const OFF = /off in the default profile|off by default|default-off|optional (warning|check)/iu;
    for (const rule of ALL_RULES) {
      const text = readFileSync(new URL(pageNameFor(rule), dir), "utf8").replace(/\s+/gu, " ");
      const on = PROFILES.default.enabledByDefault(rule);
      assert.equal(OFF.test(text), !on, `docs/rules/${pageNameFor(rule)}: ${on ? "says off/optional, but the default profile runs it" : "never says it is off by default"}`);
      if (Object.hasOwn(DEFAULT_PROFILE_COVERAGE_FLOORS, rule.id)) {
        assert.match(text, new RegExp(`coverage floor ${DEFAULT_PROFILE_COVERAGE_FLOORS[rule.id]}\\b`, "u"), `docs/rules/${pageNameFor(rule)}: default floor`);
      }
    }
  });

  it("breaklint rules lists every rule with the default profile's on/off state", () => {
    const result = listRules("0.12.0");
    assert.deepEqual(result.rules.map((rule) => rule.id), ALL_RULES.map((rule) => rule.id));
    for (const listed of result.rules) {
      const rule = RULES_BY_ID.get(listed.id)!;
      assert.equal(listed.defaultOn, PROFILES.default.enabledByDefault(rule), listed.id);
      assert.equal(listed.severity, rule.severity);
      assert.ok(listed.panel !== null, `${listed.id}: no panel entry`);
    }
    assert.equal(result.modelPanel.calibrated, false);
    const text = formatRules(result);
    assert.match(text, /not a calibration/u);
    assert.match(text, new RegExp(`^${ALL_RULES.length} rules, \\d+ on by default`, "u"));
  });
});
