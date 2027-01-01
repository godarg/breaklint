/**
 * The apparatus speaking about itself, in a form every reporter can project.
 *
 * This module exists because the same defect was found twice in two rounds. First: a run that
 * exited 3 printed `checked 0 pages in 1 document, no findings` on the console and named its
 * cause nowhere. That was repaired — in ONE of six reporters. An audit then measured the rest:
 *
 *   markdown  "Checked 0 pages in 1 documents. No findings."     the wording of a clean run
 *   html      <p class="empty">…No findings.</p>                  the same, verbatim
 *   junit     <testsuites tests="0" failures="0">                 a CI system reads this GREEN
 *   sarif     executionSuccessful:false, but no kind and no reason
 *
 * The repair had generalised over the reporter it was written in rather than over the property it
 * was about. So the projection lives here, once, and every reporter calls it.
 *
 * A second finding shapes the formatting: the console projection printed `measured` as one raw
 * `JSON.stringify` line, and a `render-unstable` over fifty divergent pages produced a single
 * 7 488-character line. `measured` grows with the document, so a book-length divergence yields a
 * five-figure line that no terminal and no reader can use.
 *
 * WHERE THE CAPS APPLY, stated because it was once claimed too widely. Five of the six formats
 * project through this module and are capped. `json` does not: `renderJson` serialises the report
 * itself, so it carries `detail` and `measured` at full length. That is deliberate — the JSON is
 * the canonical format and every other one is a lossy projection of it, and a truncated canonical
 * record would be a record that lost the thing a reader went to it for. The claim "capped in all
 * six reporters" was made once and is withdrawn; the property is five of six, by design, and the
 * test pins both halves.
 */

import type { DocumentReport, InfraEvent, Report } from "../core/types.ts";
import { IS } from "../core/enums.ts";
import { exitReasonsOf, residueHint } from "../core/exit-reasons.ts";
import { residueDetail, type FragmentainerReport } from "../measure/fragmentainer.ts";

export type InfraLineLevel = "error" | "warning" | "note";

/** One event, flattened for projection. `document` is the path the event belongs to. */
export interface InfraLine {
  document: string;
  kind: string;
  detail: string;
  /** Fatality is the engine contract, not something each reporter may infer from mere presence. */
  fatal: boolean;
  /** Projection level: fatal=error, successful oracle evidence=note, other non-fatal diagnostics=warning. */
  level: InfraLineLevel;
  /** `measured`, rendered as short `key=value` pairs. Long collections are summarised, not dumped. */
  measured: string[];
  /**
   * What Paged.js could not place (`measured.fragmentainerResidue`), one line per sampled element:
   * page, tag, display, source id and text. Empty when the event carries no residue.
   */
  residue: string[];
  /** One-line reading hint for an unplaceable-content residue; null otherwise. */
  hint: string | null;
}

/**
 * The event detail with the producer's residue sentence (`residueDetail`) replaced by a pointer to
 * the element lines, as one line. The text before and after the sentence is capped separately: both
 * are bounded producer sentences, and one cap over the whole cut the closing sentence ("so the
 * report is not written") that says what the event did. Without the sentence verbatim (an older
 * report) the detail is capped whole, like any other.
 */
function residueDetailLine(detail: string, measured: Record<string, unknown> | null): string {
  const at = residueClause(detail, measured);
  if (!at) return oneLine(detail);
  const before = oneLine(detail.slice(0, at.start)).trimEnd();
  const after = oneLine(detail.slice(at.end)).trim();
  return [before, "Unplaced content is listed below.", after].filter(Boolean).join(" ");
}

function residueClause(detail: string, measured: Record<string, unknown> | null): { start: number; end: number } | null {
  const residue = measured?.fragmentainerResidue as Partial<FragmentainerReport> | undefined;
  // Shape checked before the producer reads it: a stored report is input, not a trusted object.
  if (!residue || typeof residue.count !== "number" || typeof residue.atomicCount !== "number" ||
    !Array.isArray(residue.pages) || !Array.isArray(residue.sample) ||
    residue.sample.some((entry) => typeof entry !== "object" || entry === null)) return null;
  const clause = residueDetail(residue as FragmentainerReport);
  const start = clause === "" ? -1 : detail.indexOf(clause);
  return start < 0 ? null : { start, end: start + clause.length };
}

/** Residue elements printed per event; the JSON keeps the producer's whole sample. */
export const MAX_RESIDUE_LINES = 6;

interface ResidueShape { pages?: unknown; count?: unknown; atomicCount?: unknown; sample?: unknown }

function residueLines(measured: Record<string, unknown> | null): string[] {
  const residue = measured?.fragmentainerResidue as ResidueShape | undefined;
  if (!residue || typeof residue.count !== "number" || residue.count <= 0) return [];
  const pages = Array.isArray(residue.pages) ? residue.pages.filter((page) => typeof page === "number") as number[] : [];
  const shownPages = pages.length > 6 ? `${pages.slice(0, 6).join(", ")} and ${pages.length - 6} more` : pages.join(", ");
  const atomic = typeof residue.atomicCount === "number" && residue.atomicCount > 0 ? `; ${residue.atomicCount} unsplittable table box${residue.atomicCount === 1 ? "" : "es"}` : "";
  const lines = [`${residue.count} element${residue.count === 1 ? "" : "s"} left in an overflow column on page${pages.length === 1 ? "" : "s"} ${shownPages || "unknown"}${atomic}`];
  const sample = Array.isArray(residue.sample) ? residue.sample : [];
  for (const raw of sample.slice(0, MAX_RESIDUE_LINES)) {
    const entry = (raw ?? {}) as Record<string, unknown>;
    const text = typeof entry.text === "string" && entry.text !== "" ? ` "${entry.text}"` : "";
    lines.push(cap(flatten(`page ${String(entry.page)} <${String(entry.tag ?? "?").toLowerCase()}> display=${String(entry.display ?? "?")} ` +
      `sourceId=${typeof entry.sourceId === "string" ? entry.sourceId : "none"}${text}`), MAX_VALUE_CHARS));
  }
  const rest = residue.count - Math.min(sample.length, MAX_RESIDUE_LINES);
  if (rest > 0) lines.push(`${rest} more element${rest === 1 ? "" : "s"}; the JSON report keeps the sample of ${sample.length}`);
  return lines;
}

/** Beyond this many entries a collection is summarised. A reader cannot use fifty rows inline. */
export const MAX_COLLECTION_ENTRIES = 3;
/**
 * Beyond this many characters a single value inside `measured` is truncated.
 *
 * This constant was unreachable for one round. `renderValue` called `oneLine` first, which caps at
 * `MAX_DETAIL_CHARS`, so nothing could still exceed 160 by the time the comparison ran — the
 * constant could be raised to 10 000 with the whole suite green, and the truncation it names never
 * fired. The flattening and the capping are separate operations now, and each cap is applied once
 * at its own limit.
 */
export const MAX_VALUE_CHARS = 160;
/**
 * Beyond this many characters `detail` is truncated.
 *
 * The first version of this module capped `measured` and left `detail` alone — and the same page
 * list travels in BOTH. `evidence.ts` builds its divergence detail with `pages.join(", ")`, so
 * fifty divergent pages produce a ~490-character sentence and five hundred produce ~2 900. The
 * cap on collections took the worst line from 7 488 to 505 characters and the test that was
 * supposed to prove it used an 18-character stub, so it measured 185 and passed a 400-character
 * threshold that the real payload violates.
 */
export const MAX_DETAIL_CHARS = 220;

/**
 * Make a string safe to place on one line of any of the six formats.
 *
 * Newlines: markdown escapes `|` but has no escape for a line break, so one `\n` in `detail`
 * turns one table row into three and destroys the table. `detail` is built from arbitrary
 * `Error.message` values in `engine.ts`, so this is reachable without anything exotic.
 *
 * C0 control characters: XML 1.0 forbids most of them outright, and the junit escape helper
 * covers only `& < > "`. Measured: a U+0007 in `detail` made `xmllint --noout` reject the report
 * as not well-formed. They are replaced rather than escaped, because no reader wants them.
 */
function flatten(text: string): string {
  // eslint-disable-next-line no-control-regex -- the point is to remove exactly these
  const flattened = text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/gu, " ").replace(/[\r\n]+/gu, " ");
  return flattened;
}

/**
 * Cut to `limit`, and say how long the original was.
 *
 * The length disclosure is the point of the cut rather than decoration: a bare ellipsis tells a
 * reader that something was removed and not whether it was ten characters or ten thousand. The
 * previous version applied two caps in sequence and the second one sliced the first one's
 * disclosure back off, so a long value ended in an ellipsis with no size attached.
 *
 * The cut never falls inside a surrogate pair. Measured before this: 219 ASCII characters followed
 * by U+1F600 left one lone surrogate, which Node writes out as U+FFFD — mojibake in the last
 * character of any truncated value that happens to end on an astral character.
 */
function cap(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const end = /[\uD800-\uDBFF]/u.test(text[limit - 1] ?? "") ? limit - 1 : limit;
  return `${text.slice(0, end)}… (${text.length} chars)`;
}

/** "0 descendant(s)", "1 box(es)" from a producer sentence, as a reader would write them. */
function countedNouns(text: string): string {
  return text.replace(/\b(\d+)((?: [\w-]+){0,4}? )([\w-]+)\((e?s)\)/gu,
    (_match, count: string, between: string, noun: string, ending: string) => `${count}${between}${noun}${count === "1" ? "" : ending}`);
}

function oneLine(text: string): string {
  return cap(countedNouns(flatten(text)), MAX_DETAIL_CHARS);
}

function renderValue(value: unknown): string {
  if (value === null || value === undefined) return String(value);
  if (Array.isArray(value)) {
    // The COUNT is the fact a reader needs from a long collection; the first few entries are
    // orientation. Printing all of them is how the 7 488-character line happened.
    if (value.length > MAX_COLLECTION_ENTRIES) {
      const head = value.slice(0, MAX_COLLECTION_ENTRIES).map((v) => renderValue(v)).join(", ");
      return `[${value.length} entries: ${head}, …]`;
    }
    return `[${value.map((v) => renderValue(v)).join(", ")}]`;
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length > MAX_COLLECTION_ENTRIES) return `{${entries.length} fields}`;
    return `{${entries.map(([k, v]) => `${k}=${renderValue(v)}`).join(" ")}}`;
  }
  // Flatten first, then cut once at THIS limit. Calling `oneLine` here applied the longer
  // `detail` cap before the shorter value cap could be reached, which made `MAX_VALUE_CHARS`
  // unreachable and threw away the length disclosure the first cut had added.
  return cap(flatten(String(value)), MAX_VALUE_CHARS);
}

export function infraLines(report: Report): InfraLine[] {
  const lines: InfraLine[] = [];
  for (const doc of report.documents as DocumentReport[]) {
    for (const event of doc.infrastructure as InfraEvent[]) {
      const fatal = !IS.nonFatalInfraEventKind.has(event.kind);
      const residue = residueLines(event.measured);
      // With a residue, the sentence's residue clause is replaced by the element lines: a capped
      // "(484 chars)" sentence named the tags but not the elements a reader has to find.
      // Only the residue clause is replaced; what the producer wrote after it (the cross-check's
      // "so the report is not written", the PDF's print-media reason) stays.
      const detail = residue.length > 0 ? residueDetailLine(event.detail, event.measured) : oneLine(event.detail);
      lines.push({
        document: doc.path,
        kind: event.kind,
        detail,
        fatal,
        level: fatal ? "error" : event.kind === "geometry-cross-check-passed" ? "note" : "warning",
        measured: event.measured
          ? Object.entries(event.measured)
            .filter(([key]) => residue.length === 0 || key !== "fragmentainerResidue")
            .map(([key, value]) => `${key}=${renderValue(value)}`)
          : [],
        residue,
        // Worded per kind: a failed cross-check with the same residue is a probe disagreement first.
        hint: residue.length > 0 ? residueHint(event) : null,
      });
    }
  }
  return lines;
}

/**
 * What ends a run with exit 4 and belongs to no rule: an image that did not load, a lost canvas drawing,
 * unbound evidence. It is no infrastructure event and no coverage row, so a format that carries only
 * those two names no cause for it.
 */
export function uncoveredLines(report: Report): { document: string; code: string; detail: string }[] {
  return exitReasonsOf(report)
    .filter((item) => item.verdict === "insufficient-coverage" && item.ruleId === null)
    .map((item) => ({ document: item.document ?? "", code: item.code, detail: oneLine(item.detail) }));
}

/**
 * The empty-state sentence, or the refusal to use it.
 *
 * "No findings" is only true when the tool looked. Where the verdict is `infrastructure` it did
 * not, and saying so in the words of a clean run is the same failure the empty state was built to
 * prevent — one level up. Returned as a sentence so all six reporters phrase it identically.
 */
export function emptyStateSentence(report: Report): string {
  const measured = report.documents.filter((document) => document.pages > 0).length;
  const of = `${report.inputsFound} document${report.inputsFound === 1 ? "" : "s"}`;
  if (report.runVerdict === "infrastructure" && measured > 0) {
    return `Checked ${report.pagesAnalysed} page${report.pagesAnalysed === 1 ? "" : "s"} in ${measured} of ${of}, without findings there; ` +
      "the run could not finish its checks. This is not a clean result.";
  }
  if (report.runVerdict === "infrastructure") {
    return (
      `Checked nothing: the run stopped before it could measure ${of}. This is not a clean result.`
    );
  }
  return (
    `Checked ${report.pagesAnalysed} page${report.pagesAnalysed === 1 ? "" : "s"} in ${of}. No findings.`
  );
}
