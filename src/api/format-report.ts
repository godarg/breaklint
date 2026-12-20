/**
 * The public reporter registry: one finished document report, projected into one format.
 *
 * Before this existed, the GitHub Action imported `dist/report/index.js` by path, a module the
 * package does not export, and consumers who wanted SARIF or JUnit from a saved `report.json` had
 * to do the same or run the checker again. This is the same `render()` the CLI uses after a run,
 * behind the input check the CLI's report readers apply, extended by the run-level fields the
 * reporters print (counters, mode, gate, severity counts): a value that is not a document report
 * of a readable schema, lacks one of those fields, or a format that does not exist, is a
 * `TypeError` naming what is wrong, never a half-empty projection a pipeline could read as success.
 *
 * Nothing is re-measured. The report's verdict, findings and coverage are projected as recorded;
 * `json` returns the report itself (paths under the home directory redacted, as every reporter
 * does), not a migration to the current schema.
 */
import { OUTPUT_FORMATS, READABLE_REPORT_SCHEMA_VERSIONS, type OutputFormat } from "../core/enums.ts";
import type { Report } from "../core/types.ts";
import { assertRenderableReport } from "../cli/report-input.ts";
import { render } from "../report/index.ts";

export type ReportFormat = OutputFormat;

export interface FormatReportOptions {
  /** ANSI colour in the `console` format. Default false; ignored by every other format. */
  colour?: boolean;
  /**
   * `markdown` without its 60 000-character cap. Default false; ignored by every other format.
   * The GitHub Action sets it for its `markdown-file` output; a step summary or a comment needs the cap.
   */
  uncapped?: boolean;
}

/** The formats `formatReport()` and `breaklint render --format` accept. */
export const REPORT_FORMATS: readonly ReportFormat[] = OUTPUT_FORMATS;

/**
 * Projects a canonical document report (readable schema versions only) into `format`. Throws a
 * `TypeError` for an unknown format or for a value that is not a readable document report with
 * every field the reporters print.
 */
export function formatReport(report: Report, format: ReportFormat, options: FormatReportOptions = {}): string {
  if (!(OUTPUT_FORMATS as readonly unknown[]).includes(format)) {
    throw new TypeError(`formatReport: unknown format ${JSON.stringify(format)}; expected one of ${OUTPUT_FORMATS.join(", ")}.`);
  }
  if (options === null || typeof options !== "object") {
    throw new TypeError("formatReport: options must be an object when given.");
  }
  for (const key of ["colour", "uncapped"] as const) {
    if (options[key] !== undefined && typeof options[key] !== "boolean") {
      throw new TypeError(`formatReport: options.${key} must be a boolean when given.`);
    }
  }
  let readable: Report;
  try {
    readable = assertRenderableReport(report);
  } catch (error) {
    throw new TypeError(
      `formatReport: not a breaklint document report of schema ${READABLE_REPORT_SCHEMA_VERSIONS.join(" or ")}: ` +
        `${error instanceof Error ? error.message : String(error)}.`,
    );
  }
  return render(readable, format, { colour: options.colour === true, uncapped: options.uncapped === true });
}
