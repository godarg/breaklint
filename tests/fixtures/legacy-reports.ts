import type { Report } from "../../src/core/types.ts";

/**
 * A stored Report 6, written from a current report the way 0.12.x wrote it: the paginator stands in
 * `environment.pagedjsVersion`, at the place that `layoutSource` took over.
 */
export function asStoredReport6(report: Report): Report {
  const six = structuredClone(report);
  six.schemaVersion = 6;
  six.environment = Object.fromEntries(Object.entries(six.environment).map(([key, value]) =>
    key === "layoutSource" ? ["pagedjsVersion", report.environment.layoutSource.version] : [key, value])) as unknown as Report["environment"];
  return six;
}

/**
 * A stored Report 5, written from a current report the way 0.6.0–0.11.x wrote it: the root
 * `evaluations` copy is present, `summary.exitReasons` is absent, and `gateTriggeredBy` is null
 * unless the finding gate decided. Built by migration rather than by restamping, so a reader test
 * observes the old structure and not merely the old number.
 */
export function asStoredReport5(report: Report): Report {
  const five = asStoredReport6(report);
  five.schemaVersion = 5;
  const summary = five.summary;
  delete summary.exitReasons;
  if (five.runVerdict !== "findings") summary.gateTriggeredBy = null;
  const { findings, ...rest } = five;
  const ordered = { ...rest, findings, evaluations: five.documents.flatMap((document) => document.evaluations) };
  ordered.summary = summary;
  return ordered as Report;
}

/** A stored Report 4: a Report 5 without `Finding.remediation`. */
export function asStoredReport4(report: Report): Report {
  const four = asStoredReport5(report);
  four.schemaVersion = 4;
  for (const document of four.documents) for (const finding of document.findings) delete (finding as { remediation?: unknown }).remediation;
  for (const finding of four.findings) delete (finding as { remediation?: unknown }).remediation;
  return four;
}
