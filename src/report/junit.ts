import { requestedButUnmeasured } from "../core/engine.ts";
import type { Report } from "../core/types.ts";
import { LABELS, mandatoryFacts } from "./mandatory.ts";
import { infraLines, uncoveredLines } from "./infra.ts";

const escape = (s: string) =>
  s.replace(/&/gu, "&amp;").replace(/</gu, "&lt;").replace(/>/gu, "&gt;").replace(/"/gu, "&quot;");

/**
 * JUnit XML for CI systems that read it.
 *
 * The mandatory counters go in as `properties` rather than only into a summary line, because a
 * CI front-end that renders JUnit shows properties and drops free text. A format that carries
 * the honesty layer only where the reader's tool discards it has not carried it.
 */
export function renderJunit(report: Report): string {
  const f = mandatoryFacts(report);
  // A FATAL infrastructure event is a FAILURE for a CI reader, and it was not counted here. Measured
  // before this line existed: an exit-3 run rendered `<testsuites tests="0" failures="0">`, which
  // every CI front-end reads as a green build. A format carries the honesty layer only if it
  // carries it in the field the reader's tool actually looks at — the same argument the header of
  // this file makes about `properties`, applied to the one number CI reads first.
  const infra = infraLines(report);
  const fatalInfra = infra.filter((line) => line.fatal);
  const uncovered = uncoveredLines(report);
  const failures = report.findings.length + fatalInfra.length + uncovered.length;
  const out: string[] = ['<?xml version="1.0" encoding="UTF-8"?>'];
  out.push(
    `<testsuites name="breaklint" tests="${report.rulesRun}" failures="${failures}" ` +
      `time="${(report.durationMs / 1000).toFixed(3)}">`,
  );
  out.push(`  <properties>`);
  for (const [key, label] of Object.entries(LABELS)) {
    out.push(`    <property name="${escape(label)}" value="${escape(String(f[key as keyof typeof f]))}"/>`);
  }
  out.push(`  </properties>`);

  // Apparatus events get their own suite, so both failures and positive evidence remain visible
  // even when no rule ran. Only the engine's fatal event kinds increment the CI failure count.
  if (infra.length + uncovered.length > 0) {
    out.push(`  <testsuite name="breaklint apparatus" tests="${infra.length + uncovered.length}" failures="${fatalInfra.length + uncovered.length}">`);
    for (const line of infra) {
      out.push(`    <testcase classname="breaklint apparatus" name="${escape(line.kind)}">`);
      const context = `${line.document}; ${line.measured.join("; ")}`;
      if (line.fatal) {
        out.push(
          `      <failure type="${escape(line.kind)}" message="${escape(line.detail)}">` +
            `${escape(context)}</failure>`,
        );
      } else {
        out.push(`      <system-out>${escape(`${line.level}: ${line.detail}; ${context}`)}</system-out>`);
      }
      out.push(`    </testcase>`);
    }
    for (const line of uncovered) {
      out.push(
        `    <testcase classname="breaklint apparatus" name="${escape(line.code)}">`,
        `      <failure type="${escape(line.code)}" message="${escape(line.detail)}">${escape(line.document)}</failure>`,
        `    </testcase>`,
      );
    }
    out.push(`  </testsuite>`);
  }

  for (const doc of report.documents) {
    out.push(
      `  <testsuite name="${escape(doc.path)}" tests="${Object.keys(doc.coverage).length}" ` +
        `failures="${doc.findings.length}">`,
    );
    for (const [ruleId, c] of Object.entries(doc.coverage)) {
      const ruleFindings = doc.findings.filter((x) => x.ruleId === ruleId);
      out.push(`    <testcase classname="${escape(doc.path)}" name="${escape(ruleId)}">`);
      for (const finding of ruleFindings) {
        out.push(
          `      <failure type="${escape(finding.severity)}" message="${escape(finding.message)}">` +
            `page ${finding.page}; measured ${finding.measurement.value} ${escape(finding.measurement.unit)}; ` +
            `threshold ${finding.measurement.threshold}</failure>`,
        );
      }
      // A rule that could not look is not a rule that passed. `skipped` is the only element in
      // this format that carries that difference, so it is used rather than omitted.
      if (!c.ok || (c.measured === 0 && c.candidates > 0)) {
        out.push(
          `      <skipped message="${requestedButUnmeasured(c) ? "requested by name, but no place could be measured" : c.ok ? `no candidate measured; floor ${c.floor} is met` : `coverage ${c.coverage ?? 0} below floor ${c.floor}`}; ` +
            `${c.notMeasuredCount} candidate(s) not measured"/>`,
        );
      }
      out.push(`    </testcase>`);
    }
    out.push(`  </testsuite>`);
  }
  out.push(`</testsuites>`);
  return out.join("\n") + "\n";
}
