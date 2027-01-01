/**
 * What makes an advice text `tested: true`: stored before/after pairs, and the judgement on a pair.
 *
 *   tests/fixtures/advice/<rule id, "/" as "-">/<engine>-<n>/before.html and pair.json
 *
 * The change IS the advice: `pair.json` holds one exact replacement, and the after document is
 * generated from it. Nothing else can differ, and nobody can store an "after" that was improved by
 * hand.
 *
 * The finding going away is the weakest part of the proof: hiding the element, declining the
 * measurement or losing the text does that too. So the target must also still be measured, no
 * finding may arrive, and the printed text must be the text of the source.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { parse } from "parse5";

import type { DocumentReport, Snapshot } from "../../src/core/types.ts";
import { RULES_BY_ID } from "../../src/rules/index.ts";
import { pagePlacement } from "../../src/rules/placement.ts";
import { linesOfBlock } from "../../src/rules/shared.ts";

/**
 * What shows that the target is still measured after the change.
 *
 * Normally the rule itself does: it measures the target and finds nothing. Three rules cannot,
 * because success takes their candidate away: two judge only a block split at a page end, and a
 * block kept together is not split; one judges only justified text, and its advice is to set the
 * text left aligned. For them the same facts are read elsewhere.
 *
 * `whole`: the block prints as one piece, with every line it had.
 * `gaps`: the widest space in the print stays within the rule's own limit, read from the PDF.
 *
 * A longer list would readmit what this check is for: a finding that goes because nobody looks.
 */
export const OTHER_WITNESS: Readonly<Record<string, "whole" | "gaps">> = {
  "layout/widow": "whole",
  "layout/orphan": "whole",
  "type/excessive-word-spacing": "gaps",
};

export interface AdvicePair {
  rule: string;
  engine: "pagedjs";
  /** A literal part of the rule's advice: the suggestion this pair applies. */
  advicePart: string;
  /** The author id of the element the finding names; null where the rule names no element. */
  target: string | null;
  replace: { from: string; to: string };
  /** Characters the change makes the browser generate, such as the marks of `<q>`. */
  generated?: string;
}
export interface StoredPair { name: string; pair: AdvicePair; before: string; after: string }

const KEYS = ["rule", "engine", "advicePart", "target", "replace", "generated"];

export function loadPair(directory: string, name: string): StoredPair {
  const pair = JSON.parse(readFileSync(join(directory, "pair.json"), "utf8")) as AdvicePair;
  const before = readFileSync(join(directory, "before.html"), "utf8");
  const unknown = Object.keys(pair).filter((key) => !KEYS.includes(key));
  if (unknown.length > 0) throw new Error(`${name}: unknown key ${unknown.join(", ")}`);
  const { from, to } = pair.replace;
  if (from === to || from === "") throw new Error(`${name}: the replacement changes nothing`);
  if (/\n/u.test(from + to)) throw new Error(`${name}: a replacement over several lines moves the lines findings are compared by`);
  const found = before.split(from).length - 1;
  if (found !== 1) throw new Error(`${name}: the text to replace occurs ${found} times in before.html, not once`);
  return { name, pair, before, after: before.replace(from, () => to) };
}

export function loadPairs(root: string): StoredPair[] {
  return readdirSync(root).sort().flatMap((rule) =>
    readdirSync(join(root, rule)).sort().map((name) => loadPair(join(root, rule, name), `${rule}/${name}`)));
}

/** What pdf.js reads from a PDF: the text, the widest space it reports as an item of its own, in CSS px, and the addresses links lead to. */
export interface Print { text: string; widestSpacePx: number; links: string[] }
/** One judged document: the report over every rule, the snapshot and what printed. */
export interface Judged { report: DocumentReport; snapshot: Snapshot | null; print: Print }

const squeeze = (text: string): string[] => [...text.normalize("NFKC").replace(/\s+/gu, "")].sort();

interface Node { nodeName: string; value?: string; childNodes?: Node[] }
/** The text of the document's body as authored, in no particular order of characters. */
export function sourceText(html: string): string {
  const read = (node: Node): string => node.nodeName === "#text" ? node.value ?? ""
    : ["head", "style", "script", "template", "title"].includes(node.nodeName) ? "" : (node.childNodes ?? []).map(read).join(" ");
  return read(parse(html) as unknown as Node);
}

function difference(wanted: readonly string[], got: readonly string[]): string {
  const left = [...got];
  return wanted.filter((character) => {
    const at = left.indexOf(character);
    if (at === -1) return true;
    left.splice(at, 1);
    return false;
  }).join("");
}

/** The injected source id of the element with this author id, read from where its start tag stands. */
function sidOf(html: string, snapshot: Snapshot, id: string): string | null {
  const at = html.search(new RegExp(`<[a-z][a-z0-9]*\\b[^>]*\\sid="${id}"`, "u"));
  if (at === -1) return null;
  const offset = Buffer.byteLength(html.slice(0, at));
  return Object.entries(snapshot.source.map).find(([, source]) => source.offset === offset)?.[0] ?? null;
}

const key = (finding: DocumentReport["findings"][number]): string => `${finding.ruleId} at line ${finding.source?.line ?? "unknown"}`;

/** Why this pair does not prove its advice. Empty: it does. */
export function pairProblems(stored: StoredPair, before: Judged, after: Judged): string[] {
  const { pair } = stored;
  const problems: string[] = [];
  for (const [name, judged] of [["before", before], ["after", after]] as const) {
    if (judged.report.verdict === "infrastructure" || judged.snapshot === null) return [`${name}: the run did not finish`];
  }
  const targetOf = (html: string, judged: Judged): string | null => pair.target === null ? null : sidOf(html, judged.snapshot!, pair.target);
  const beforeSid = targetOf(stored.before, before);
  const afterSid = targetOf(stored.after, after);
  if (pair.target !== null && (beforeSid === null || afterSid === null)) return [`the element with id "${pair.target}" is not in both documents`];
  const findingsAt = (judged: Judged, sid: string | null) =>
    judged.report.findings.filter((finding) => finding.ruleId === pair.rule && (pair.target === null || finding.target.sid === sid));

  if (findingsAt(before, beforeSid).length === 0) problems.push("before: no finding at the target");
  if (findingsAt(after, afterSid).length > 0) problems.push("after: the finding is still there");

  const witness = OTHER_WITNESS[pair.rule] ?? "rule";
  if (witness === "gaps") {
    // pdf.js joins an ordinary space to its words and reports a wide one alone, so "after" may hold none.
    const limit = (judged: Judged, sid: string | null): number => {
      const natural = judged.snapshot!.blocks.find((block) => block.sid === sid)?.spaceWidth ?? Number.NaN;
      return natural * Number(RULES_BY_ID.get(pair.rule)!.defaultOptions["maxSpaceFactor"]);
    };
    if (!(before.print.widestSpacePx > limit(before, beforeSid))) problems.push("before: the print shows no wide gap, so the print cannot show that it went");
    if (!(after.print.widestSpacePx <= limit(after, afterSid))) problems.push(`after: a gap of ${after.print.widestSpacePx.toFixed(1)} px is still in the print`);
  } else if (witness === "whole") {
    const pieces = (judged: Judged, sid: string | null) => {
      const placement = pagePlacement(judged.snapshot!);
      // A copy Paged.js left beside the page is no piece of the block: nobody sees it.
      const blocks = judged.snapshot!.blocks.filter((block) => block.sid === sid && placement.of(block) === "page");
      return { count: blocks.length, lines: blocks.flatMap((block) => linesOfBlock(judged.snapshot!, block.nodeKey)).length };
    };
    const was = pieces(before, beforeSid);
    const is = pieces(after, afterSid);
    if (is.count !== 1 || is.lines !== was.lines || is.lines === 0) {
      problems.push(`after: the target prints in ${is.count} pieces with ${is.lines} lines, not as one piece with its ${was.lines} lines`);
    }
  } else {
    const rows = after.report.evaluations.filter((row) => row.ruleId === pair.rule && (pair.target === null || row.targetRef.sid === afterSid));
    if (!rows.some((row) => row.status === "measured" && row.predicate.violated === false)) {
      problems.push(`after: the target is no longer measured (${[...new Set(rows.map((row) => `${row.status}${row.reason === null ? "" : `, ${row.reason}`}`))].join("; ") || "no evaluation"})`);
    }
    const lost = rows.filter((row) => row.status === "not-measured");
    if (lost.length > 0) problems.push(`after: part of the target is declined (${lost[0]!.reason})`);
  }

  const known = before.report.findings.map(key);
  for (const finding of after.report.findings.map(key)) {
    const at = known.indexOf(finding);
    if (at === -1) problems.push(`after: new finding ${finding}`);
    else known.splice(at, 1);
  }

  // A relative link leaves the HTML clean and prints the address of the place it was printed from.
  for (const link of after.print.links.filter((url) => /^(?:file:|https?:\/\/(?:127\.0\.0\.1|localhost)[:/])/u.test(url))) {
    problems.push(`after: a link in the print leads to the machine it was printed on: ${link}`);
  }

  const wanted = squeeze(sourceText(stored.after) + (pair.generated ?? ""));
  const printed = squeeze(after.print.text);
  const missing = difference(wanted, printed);
  const extra = difference(printed, wanted);
  if (missing !== "") problems.push(`after: text did not print, these characters are missing: ${missing}`);
  if (extra !== "") problems.push(`after: text printed that the source does not have: ${extra}`);
  return problems;
}

/** Reads a PDF breaklint has just printed. */
export async function readPrint(pdf: Uint8Array): Promise<Print> {
  const root = dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
  const { getDocument } = await import(pathToFileURL(join(root, "legacy/build/pdf.mjs")).href) as {
    getDocument(options: object): { destroy(): Promise<void>; promise: Promise<{ numPages: number;
      getPage(n: number): Promise<{ getTextContent(): Promise<{ items: { str?: string; width?: number }[] }>;
        getAnnotations(): Promise<{ url?: string; unsafeUrl?: string }[]> }> }> };
  };
  const task = getDocument({ data: new Uint8Array(pdf), isEvalSupported: false, useSystemFonts: false, verbosity: 0 });
  try {
    const document = await task.promise;
    let text = "";
    let widestSpacePx = 0;
    const links: string[] = [];
    for (let page = 1; page <= document.numPages; page += 1) {
      const printed = await document.getPage(page);
      for (const { url, unsafeUrl } of await printed.getAnnotations()) {
        const link = url ?? unsafeUrl;
        if (link !== undefined) links.push(link);
      }
      for (const { str = "", width = 0 } of (await printed.getTextContent()).items) {
        text += `${str} `;
        if (str !== "" && str.trim() === "") widestSpacePx = Math.max(widestSpacePx, width * 96 / 72);
      }
    }
    return { text, widestSpacePx, links };
  } finally {
    await task.destroy();
  }
}
