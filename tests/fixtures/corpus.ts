/**
 * The snapshot corpus.
 *
 * Two halves, and the split is the point. The `trigger` fixtures each contain the complication
 * that makes exactly one rule fire — a corpus in which the breaking case is missing is not a
 * corpus. The `clean` fixtures contain the cases most likely to produce a false alarm: the
 * formula minus, the inch mark, the parity blank page, the deliberate chapter break, the
 * fully set page whose net fill reads far below 1.
 *
 * A false alarm on a clean fixture is a release blocker, not a note. A rule that cries wolf on
 * a correct document gets switched off after the second time, and a switched-off rule finds
 * nothing at all.
 */

import type { BlockRecord, PageRecord, Snapshot, SvgRecord, TextLine, TextRun } from "../../src/core/types.ts";
import { SNAPSHOT_SCHEMA_VERSION } from "../../src/core/enums.ts";

export interface CorpusEntry {
  name: string;
  kind: "trigger" | "clean";
  /** Which rule this fixture is about. Clean fixtures name the rule they must NOT trigger. */
  about: string;
  /** What makes it a real test — the complication that would be missing in a naive fixture. */
  complication: string;
  /**
   * Rules that may legitimately also fire here. Two rules can describe the same page from two
   * angles — a nearly empty page IS also an orphaned continuation page. The overlap has to be
   * DECLARED, so that an undeclared one stays a finding rather than being absorbed silently.
   */
  alsoFires?: string[];
  snapshot: Snapshot;
}

const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
const ink = (count: number) => ({ count, maskHash: `h${count}` });

function style(over: Partial<BlockRecord["effectiveStyle"]> = {}): BlockRecord["effectiveStyle"] {
  return {
    breakInside: "auto",
    breakBefore: "auto",
    breakAfter: "auto",
    columns: "auto",
    writingMode: "horizontal-tb",
    visibility: "visible",
    widows: 2,
    orphans: 2,
    textAlign: "left",
    wordSpacing: "normal",
    fontFamily: "Source Serif",
    fontSize: 11,
    lineHeight: 15.4,
    lang: "de",
    ...over,
  };
}

function page(n: number, over: Partial<PageRecord> = {}): PageRecord {
  return {
    pageNumber: n,
    nodeKey: `pg${n}`,
    epoch: 0,
    blank: false,
    isLast: false,
    contentBox: box(48, 48, 399, 606),
    marginBoxes: [],
    incomingBreakCause:
      n === 1
        ? { kind: "document-start", determinedBy: "document-boundary", cascadeHint: null }
        : { kind: "overflow", determinedBy: "break-token", cascadeHint: null },
    outgoingBreakCause: { kind: "overflow", determinedBy: "break-token", cascadeHint: null },
    fill: { vertical: 0.94, topGap: 0.02, net: 0.66, area: 1 },
    firstSemanticBlockKey: `sig:page${n}`,
    notMeasured: [],
    ...over,
  };
}

function block(id: string, over: Partial<BlockRecord> = {}): BlockRecord {
  return {
    nodeKey: id,
    sid: `s-${id}`,
    authorId: null,
    blockSignature: `signature of ${id}`,
    fragmentIndex: 0,
    fragmentCount: 1,
    page: 1,
    box: box(48, 48, 399, 60),
    tag: "p",
    classList: [],
    lineHeight: 15.4,
    spaceWidth: 4.2,
    effectiveStyle: style(),
    display: "block",
    marginCopies: 0,
    float: "none",
    position: "static",
    boundaryHyphen: false,
    lines: [0],
    ...over,
  };
}

function line(blockKey: string, index: number, width = 399): TextLine {
  return {
    blockKey,
    index,
    box: box(48, 48 + index * 15.4, width, 15.4),
    visible: true,
    ownText: true,
    width,
    wordBoxes: null,
  };
}

/** A wrapper's copy of a nested block's line: recorded under the wrapper, not its own text. */
function nestedLine(blockKey: string, index: number): TextLine {
  return { ...line(blockKey, index), ownText: false };
}

function run(blockKey: string, text: string, over: Partial<TextRun> = {}): TextRun {
  return { blockKey, text, nodeType: "text", ancestorTags: ["p", "body"], lang: "de", excluded: false, ...over };
}

/** Every block names the lines recorded for it, as the collector writes them; one without line boxes (`null`) stays so. */
export function listingItsLines(snapshot: Snapshot): Snapshot {
  return { ...snapshot, blocks: snapshot.blocks.map((item) => {
    const lines = snapshot.textLines.filter((entry) => entry.blockKey === item.nodeKey).map((entry) => entry.index);
    return item.lines === null || JSON.stringify(item.lines) === JSON.stringify(lines) ? item : { ...item, lines };
  }) };
}

function snapshot(parts: {
  pages?: PageRecord[];
  blocks?: BlockRecord[];
  textLines?: TextLine[];
  textRuns?: TextRun[];
  svg?: SvgRecord[];
  uriRefs?: Snapshot["uriRefs"];
  figureIndex?: Snapshot["figureIndex"];
  tableIndex?: Snapshot["tableIndex"];
}): Snapshot {
  return listingItsLines({
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    meta: {
      renderer: null,
      browserVersion: "",
      layoutSource: { engine: "pagedjs", version: "0.4.3" },
      platform: "",
      locale: "de-DE",
      inputIdentity: null,
      freezeSignature: "fixture",
      freezeRetries: 0,
      epochCount: 1,
      interventions: [],
    },
    source: {
      map: {},
      parser: "fixture",
      complete: true,
      injectedAttribute: "data-bl-sid",
      collisionChecked: true,
      input: { identityStatus: "unknown", rawBytesSha256: null, byteLength: null, encoding: null, complete: false },
      provenance: {
        binding: "unavailable", copyIntegrity: "unavailable", sourceRole: "unknown",
        producerId: null, receiptHash: null, diagnostics: ["fixture has no source-bound provenance"],
      },
    },
    ...(parts.figureIndex === undefined ? {} : { figureIndex: parts.figureIndex }),
    ...(parts.tableIndex === undefined ? {} : { tableIndex: parts.tableIndex }),
    pages: parts.pages ?? [page(1)],
    blocks: parts.blocks ?? [],
    textLines: parts.textLines ?? [],
    textRuns: parts.textRuns ?? [],
    svg: parts.svg ?? [],
    uriRefs: parts.uriRefs ?? [],
    resources: [],
    notMeasured: [],
  });
}

function svgWith(texts: SvgRecord["texts"], over: Partial<SvgRecord> = {}): SvgRecord {
  return {
    nodeKey: "svg1",
    page: 1,
    sourceKey: "svgsig:chart",
    measurable: true,
    viewportScreen: box(48, 48, 300, 200),
    overflow: "hidden",
    textTargetCount: texts.length,
    textTargetsCapped: false,
    unreadableTargets: 0,
    unsupportedTargets: 0,
    notRenderedTargets: 0,
    texts,
    shapes: [{ boxScreen: box(60, 60, 200, 120), strokeWidth: 2 }],
    paths: [],
    inkPasses: { E: ink(0), S: ink(9000), F: ink(11100) },
    inkCollected: true,
    inkStable: true,
    ...over,
  };
}

function svgText(key: string, T: number, T0: number, over: Partial<SvgRecord["texts"][number]> = {}) {
  return {
    targetKey: `bt-${key}`,
    svgTextKey: `svg:svgsig:chart|id:${key}`,
    boxScreen: box(60, 120, 80, 12),
    clipState: "clip-path" as const,
    ambiguityGroupSize: 1,
    ink: { T: { ...ink(T), intersectShapes: 0, missingInFull: 0 }, T0: ink(T0) },
    ...over,
  };
}

/** Snapshot 8 paint facts: a record box with a left bar and a background, or nothing painted. */
const RECORD_PAINT = { decoration: ["background-color" as const, "border-left" as const], inkElements: 0 };
const NO_PAINT = { decoration: [], inkElements: 0 };

/**
 * A decorated box split over pages 1 and 2. On page 1 its fragment sits at y 630 with `stubHeight`
 * px and the lines `firstLines`; its remaining two lines are on page 2.
 */
function splitBox(id: string, over: { firstLines?: number; paint?: BlockRecord["paint"]; stubHeight?: number; y?: number } = {}) {
  const first = over.firstLines ?? 0;
  const paint = over.paint ?? RECORD_PAINT;
  const y = over.y ?? 630;
  const lines: TextLine[] = [];
  for (let i = 0; i < first; i += 1) lines.push({ ...line(`${id}a`, i), box: box(48, y + 4 + i * 15.4, 399, 15.4) });
  lines.push(line(`${id}b`, first), line(`${id}b`, first + 1));
  return {
    blocks: [
      block(`${id}a`, { sid: `s-${id}`, tag: "blockquote", page: 1, fragmentIndex: 0, fragmentCount: 2,
        box: box(48, y, 399, over.stubHeight ?? 20), lines: Array.from({ length: first }, (_, i) => i), paint }),
      block(`${id}b`, { sid: `s-${id}`, tag: "blockquote", page: 2, fragmentIndex: 1, fragmentCount: 2,
        box: box(48, 48, 399, 40), lines: [first, first + 1], paint: { ...paint, inkElements: 0 } }),
    ],
    textLines: lines,
  };
}

export function loadCorpus(): CorpusEntry[] {
  return [
    // ---------------------------------------------------------------- layout/widow
    {
      name: "widow-trigger",
      kind: "trigger",
      about: "layout/widow",
      complication:
        "The continuation carries one line where widows asks for two, AND the total line count " +
        "is below widows+orphans, so no conforming split exists — the case the specification " +
        "explicitly permits and the rule must still report as a warning.",
      snapshot: snapshot({
        pages: [page(1), page(2)],
        blocks: [
          block("w1", { fragmentIndex: 0, fragmentCount: 2, page: 1, lines: [0, 1, 2] }),
          block("w2", { fragmentIndex: 1, fragmentCount: 2, page: 2, lines: [3] }),
        ],
        textLines: [line("w1", 0), line("w1", 1), line("w1", 2), line("w2", 3)],
      }),
    },
    {
      name: "widow-clean-widows-1",
      kind: "clean",
      about: "layout/widow",
      complication:
        "The same split with widows: 1. One line is exactly what was asked for. orphans is set " +
        "to 1 as well — the first version left it at 2, and layout/orphan then fired on the " +
        "same fixture. A clean fixture that carries an unintended complication is not clean.",
      snapshot: snapshot({
        pages: [page(1), page(2)],
        blocks: [
          block("w1", { fragmentIndex: 0, fragmentCount: 2, page: 1, effectiveStyle: style({ widows: 1, orphans: 1 }) }),
          block("w2", { fragmentIndex: 1, fragmentCount: 2, page: 2, effectiveStyle: style({ widows: 1, orphans: 1 }) }),
        ],
        textLines: [line("w1", 0), line("w2", 1)],
      }),
    },
    {
      name: "widow-clean-forced-break",
      kind: "clean",
      about: "layout/widow",
      complication:
        "A single line after a break the author asked for. Reporting it would report the " +
        "author's own decision back to them. Note the OUTGOING cause on page 1: the first " +
        "version set only the incoming cause on page 2 and left page 1 outgoing as overflow, " +
        "which violates the invariant that pages[i].incoming IS pages[i-1].outgoing — and " +
        "layout/orphan duly fired. A fixture that breaks a snapshot invariant tests nothing.",
      snapshot: snapshot({
        pages: [
          page(1, { outgoingBreakCause: { kind: "forced", determinedBy: "pagedjs-break-attributes", cascadeHint: "stylesheet" } }),
          page(2, { incomingBreakCause: { kind: "forced", determinedBy: "pagedjs-break-attributes", cascadeHint: "stylesheet" } }),
        ],
        blocks: [
          block("w1", { fragmentIndex: 0, fragmentCount: 2, page: 1 }),
          block("w2", { fragmentIndex: 1, fragmentCount: 2, page: 2 }),
        ],
        textLines: [line("w1", 0), line("w2", 1)],
      }),
    },
    {
      name: "widow-clean-multicolumn",
      kind: "clean",
      about: "layout/widow",
      complication: "A multi-column page. Not a defect, and the rule must decline rather than pass.",
      snapshot: snapshot({
        pages: [page(1), page(2)],
        blocks: [
          block("w1", { fragmentIndex: 0, fragmentCount: 2, page: 1, effectiveStyle: style({ columns: "2" }) }),
          block("w2", { fragmentIndex: 1, fragmentCount: 2, page: 2, effectiveStyle: style({ columns: "2" }) }),
        ],
        textLines: [line("w1", 0), line("w2", 1)],
      }),
    },
    {
      name: "widow-clean-vertical",
      kind: "clean",
      about: "layout/widow",
      complication: "Vertical writing mode — a layout this version does not measure.",
      snapshot: snapshot({
        pages: [page(1), page(2)],
        blocks: [
          block("w1", { fragmentIndex: 0, fragmentCount: 2, page: 1, effectiveStyle: style({ writingMode: "vertical-rl" }) }),
          block("w2", { fragmentIndex: 1, fragmentCount: 2, page: 2, effectiveStyle: style({ writingMode: "vertical-rl" }) }),
        ],
        textLines: [line("w1", 0), line("w2", 1)],
      }),
    },

    {
      name: "widow-partial-coverage",
      kind: "clean",
      about: "layout/widow",
      complication:
        "Two continuation fragments: one single-column and conforming, one multi-column and " +
        "therefore declined. Coverage lands at exactly 0.5 — the default floor for a warning. " +
        "This fixture is what makes the coverage floor testable at all; without it the floor " +
        "would only ever be exercised at 0 and 1, where a comparison bug is invisible. The " +
        "multi-column block's lines sit below the other block's: they used to share its line " +
        "boxes, a geometry no page has, and line ownership then gives a shared line to the later " +
        "record.",
      snapshot: snapshot({
        pages: [page(1), page(2)],
        blocks: [
          block("ok1", { fragmentIndex: 0, fragmentCount: 2, page: 1, effectiveStyle: style({ widows: 1, orphans: 1 }) }),
          block("ok2", { fragmentIndex: 1, fragmentCount: 2, page: 2, effectiveStyle: style({ widows: 1, orphans: 1 }) }),
          block("mc1", { fragmentIndex: 0, fragmentCount: 2, page: 1, effectiveStyle: style({ columns: "2" }) }),
          block("mc2", { fragmentIndex: 1, fragmentCount: 2, page: 2, effectiveStyle: style({ columns: "2" }) }),
        ],
        textLines: [line("ok1", 0), line("ok2", 1), line("mc1", 2), line("mc2", 3)],
      }),
    },
    {
      name: "widow-clean-wrapper",
      kind: "clean",
      about: "layout/widow",
      complication:
        "A section around a paragraph that splits 8+1 exactly as its own widows: 1 asks. The " +
        "collector records the paragraph's lines under the section too, and the section keeps the " +
        "initial widows: judged by it, the paragraph's requested split was a widow of the wrapper " +
        "(measured on patched Chromium 141, Paged.js 0.4.3). The section's lines on each page are " +
        "all its paragraphs', so it has none of its own at the break.",
      snapshot: snapshot({
        pages: [page(1), page(2)],
        blocks: [
          block("sec1", { tag: "section", fragmentIndex: 0, fragmentCount: 2, page: 1, box: box(48, 48, 399, 154) }),
          block("lead", { page: 1, box: box(48, 48, 399, 15.4) }),
          block("inner1", { fragmentIndex: 0, fragmentCount: 2, page: 1, box: box(48, 63.4, 399, 123.2), effectiveStyle: style({ widows: 1 }) }),
          block("sec2", { tag: "section", fragmentIndex: 1, fragmentCount: 2, page: 2, box: box(48, 48, 399, 15.4) }),
          block("inner2", { fragmentIndex: 1, fragmentCount: 2, page: 2, box: box(48, 48, 399, 15.4), effectiveStyle: style({ widows: 1 }) }),
        ],
        textLines: [
          ...[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => nestedLine("sec1", i)),
          line("lead", 0),
          ...[1, 2, 3, 4, 5, 6, 7, 8].map((i) => line("inner1", i)),
          nestedLine("sec2", 0),
          line("inner2", 0),
        ],
      }),
    },

    // ---------------------------------------------------------------- layout/orphan
    {
      name: "orphan-trigger",
      kind: "trigger",
      about: "layout/orphan",
      complication: "One line left at the foot of the page where orphans asks for two.",
      snapshot: snapshot({
        pages: [page(1), page(2)],
        blocks: [
          block("o1", { fragmentIndex: 0, fragmentCount: 2, page: 1, lines: [0] }),
          block("o2", { fragmentIndex: 1, fragmentCount: 2, page: 2, lines: [1, 2, 3] }),
        ],
        textLines: [line("o1", 0), line("o2", 1), line("o2", 2), line("o2", 3)],
      }),
    },
    {
      name: "orphan-clean-conforming",
      kind: "clean",
      about: "layout/orphan",
      complication: "Three lines at the foot; the request was two.",
      snapshot: snapshot({
        pages: [page(1), page(2)],
        blocks: [
          block("o1", { fragmentIndex: 0, fragmentCount: 2, page: 1, lines: [0, 1, 2] }),
          block("o2", { fragmentIndex: 1, fragmentCount: 2, page: 2, lines: [3, 4] }),
        ],
        textLines: [line("o1", 0), line("o1", 1), line("o1", 2), line("o2", 3), line("o2", 4)],
      }),
    },
    {
      name: "orphan-clean-wrapper-intro",
      kind: "clean",
      about: "layout/orphan",
      complication:
        "A section whose second paragraph moved to the next page whole: the section's first " +
        "fragment holds one line, the intro paragraph's, which is complete. Counted as the " +
        "section's own it was an orphan of the wrapper (measured on patched Chromium 141, " +
        "Paged.js 0.4.3); the unwrapped document is clean.",
      snapshot: snapshot({
        pages: [page(1), page(2)],
        blocks: [
          block("sec1", { tag: "section", fragmentIndex: 0, fragmentCount: 2, page: 1, box: box(48, 48, 399, 190) }),
          block("intro", { page: 1, box: box(48, 48, 399, 15.4) }),
          block("spacer", { tag: "div", page: 1, box: box(48, 63.4, 399, 170), lines: [] }),
          block("sec2", { tag: "section", fragmentIndex: 1, fragmentCount: 2, page: 2, box: box(48, 48, 399, 138.6) }),
          block("inner", { page: 2, box: box(48, 48, 399, 138.6) }),
        ],
        textLines: [
          nestedLine("sec1", 0),
          line("intro", 0),
          ...[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => nestedLine("sec2", i)),
          ...[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => line("inner", i)),
        ],
      }),
    },

    // ------------------------------------------- layout/unbreakable-block-too-tall
    {
      name: "too-tall-trigger",
      kind: "trigger",
      about: "layout/unbreakable-block-too-tall",
      complication: "A table at 1.4 times the page height that promises not to break.",
      snapshot: snapshot({
        blocks: [block("t1", { tag: "table", box: box(48, 48, 399, 848), effectiveStyle: style({ breakInside: "avoid" }) })],
      }),
    },
    {
      name: "too-tall-clean-fits",
      kind: "clean",
      about: "layout/unbreakable-block-too-tall",
      complication: "The same table at 0.9 times the page height. It fits, so it keeps its promise.",
      snapshot: snapshot({
        blocks: [block("t1", { tag: "table", box: box(48, 48, 399, 545), effectiveStyle: style({ breakInside: "avoid" }) })],
      }),
    },
    {
      name: "too-tall-clean-avoid-column",
      kind: "clean",
      about: "layout/unbreakable-block-too-tall",
      complication:
        "The table of the trigger with `break-inside: avoid-column`. The value contains the word " +
        "avoid, but it asks for nothing at a page break; read by that word, it was an error.",
      snapshot: snapshot({
        blocks: [block("t1", { tag: "table", box: box(48, 48, 399, 848), effectiveStyle: style({ breakInside: "avoid-column" }) })],
      }),
    },
    {
      name: "too-tall-clean-one-hundredth",
      kind: "clean",
      about: "layout/unbreakable-block-too-tall",
      complication:
        "A block whose recorded height is 0.01 px above the page's. Both heights are rounded to two " +
        "decimals, so the two may be equal.",
      snapshot: snapshot({
        blocks: [block("t1", { tag: "table", box: box(48, 48, 399, 606.01), effectiveStyle: style({ breakInside: "avoid" }) })],
      }),
    },
    {
      name: "too-tall-trigger-three-hundredths",
      kind: "trigger",
      about: "layout/unbreakable-block-too-tall",
      complication: "The same block 0.03 px above the page's height: more than two rounded numbers explain.",
      snapshot: snapshot({
        blocks: [block("t1", { tag: "table", box: box(48, 48, 399, 606.03), effectiveStyle: style({ breakInside: "avoid" }) })],
      }),
    },

    // ------------------------------------------------ layout/heading-at-page-bottom
    {
      name: "heading-bottom-trigger",
      kind: "trigger",
      about: "layout/heading-at-page-bottom",
      complication: "A heading as the last thing on the page, with nothing under it.",
      snapshot: snapshot({
        blocks: [block("h1", { tag: "h2", box: box(48, 630, 399, 20), lineHeight: 20 })],
      }),
    },
    {
      name: "heading-bottom-clean-followed",
      kind: "clean",
      about: "layout/heading-at-page-bottom",
      complication: "The heading has three lines of text under it on the same page.",
      snapshot: snapshot({
        blocks: [
          block("h1", { tag: "h2", box: box(48, 400, 399, 20), lineHeight: 20 }),
          block("p1", { box: box(48, 430, 399, 46) }),
        ],
      }),
    },
    {
      name: "heading-bottom-trigger-empty-stub",
      kind: "trigger",
      about: "layout/heading-at-page-bottom",
      alsoFires: ["layout/empty-box-fragment"],
      complication:
        "The heading has 6.2 of its line heights below it — above the threshold — and the only " +
        "block under it is the empty first fragment of the record box it introduces, whose lines " +
        "are all on page 2. Counted as content, the stub silenced the rule on a heading three " +
        "judges called stranded (Snapshot 8 paint facts). The page's ink ends with the heading " +
        "(fill.vertical 0.8: 532.8 px, the heading's box ends at 530 px).",
      snapshot: (() => {
        const stub = splitBox("q", { y: 560 });
        return snapshot({
          pages: [page(1, { fill: { vertical: 0.8, topGap: 0.02, net: 0.75, area: 0.75 } }), page(2)],
          blocks: [block("h1", { tag: "h2", box: box(48, 510, 399, 20), lineHeight: 20 }), ...stub.blocks],
          textLines: stub.textLines,
        });
      })(),
    },
    {
      name: "heading-bottom-clean-unrecorded-image-before-stub",
      kind: "clean",
      about: "layout/heading-at-page-bottom",
      alsoFires: ["layout/empty-box-fragment"],
      complication:
        "The heading and stub of the trigger, but an image without a record of its own (a bare " +
        "<img> in the section) prints between them: the page's ink reaches 551.9 px (fill.vertical " +
        "0.83), below the heading's box. No following block, yet content follows the heading.",
      snapshot: (() => {
        const stub = splitBox("q", { y: 560 });
        return snapshot({
          pages: [page(1, { fill: { vertical: 0.83, topGap: 0.02, net: 0.78, area: 0.78 } }), page(2)],
          blocks: [block("h1", { tag: "h2", box: box(48, 510, 399, 20), lineHeight: 20 }), ...stub.blocks],
          textLines: stub.textLines,
        });
      })(),
    },
    {
      name: "heading-bottom-clean-split-box-with-lines",
      kind: "clean",
      about: "layout/heading-at-page-bottom",
      complication:
        "The same heading and box, but the box's first fragment holds two of its lines: content " +
        "follows the heading on its page, and the box breaking later is not the heading's concern.",
      snapshot: (() => {
        const kept = splitBox("q", { y: 560, firstLines: 2, stubHeight: 40 });
        return snapshot({
          pages: [page(1), page(2)],
          blocks: [block("h1", { tag: "h2", box: box(48, 510, 399, 20), lineHeight: 20 }), ...kept.blocks],
          textLines: kept.textLines,
        });
      })(),
    },
    {
      name: "heading-bottom-trigger-empty-anchor",
      kind: "trigger",
      about: "layout/heading-at-page-bottom",
      complication:
        "The stranded heading with an empty anchor under it: a block of its own that prints nothing. " +
        "Counted as what follows the heading, it silenced the rule.",
      snapshot: snapshot({
        blocks: [
          block("h1", { tag: "h2", box: box(48, 630, 399, 20), lineHeight: 20, paint: NO_PAINT }),
          block("a1", { tag: "div", box: box(48, 650, 399, 0), lines: [], paint: NO_PAINT }),
        ],
        textLines: [{ ...line("h1", 0), box: box(48, 632, 200, 16) }],
      }),
    },
    {
      name: "heading-bottom-clean-image-beside-empty-anchor",
      kind: "clean",
      about: "layout/heading-at-page-bottom",
      complication:
        "An empty anchor and then a bare <img>, which has no record of its own. The heading has 1.7 of " +
        "its line heights left, and the page's ink reaches 640 px (fill.vertical 0.977): the image follows it.",
      snapshot: snapshot({
        pages: [page(1, { fill: { vertical: 0.977, topGap: 0.02, net: 0.7, area: 1 } })],
        blocks: [
          block("h1", { tag: "h2", box: box(48, 600, 399, 20), lineHeight: 20, paint: NO_PAINT }),
          block("a1", { tag: "div", box: box(48, 620, 399, 0), lines: [], paint: NO_PAINT }),
        ],
        textLines: [{ ...line("h1", 0), box: box(48, 602, 200, 16) }],
      }),
    },
    ...[2, 1].map((count): CorpusEntry => ({
      name: count === 2 ? "heading-bottom-clean-two-lines-overlapping-box" : "heading-bottom-trigger-one-line-overlapping-box",
      kind: count === 2 ? "clean" : "trigger",
      about: "layout/heading-at-page-bottom",
      complication: count === 2
        ? "A heading whose line box is three times its letters, and a paragraph pulled up into it: the " +
          "paragraph's box starts above the heading's lower edge, so no block follows by box geometry. Two of " +
          "its lines print below the heading's letters."
        : "The same heading with one line of the paragraph on the page. One line is no start of a section.",
      snapshot: snapshot({
        blocks: [
          block("h1", { tag: "h2", box: box(48, 560, 399, 60), lineHeight: 60 }),
          block("p1", { box: box(48, 600, 399, count * 20), lineHeight: 20, lines: Array.from({ length: count }, (_, i) => i) }),
        ],
        textLines: [
          { ...line("h1", 0), box: box(48, 579, 200, 22) },
          ...Array.from({ length: count }, (_, i) => ({ ...line("p1", i), box: box(48, 602 + i * 20, 399, 16) })),
        ],
      }),
    })),

    ...(() => {
      // The same stranded heading each time, 1.7 of its line heights above the page end, in a column of
      // its own; what differs is the text that stands beside it. None of it is the heading's section.
      const heading = block("h1", { tag: "h2", box: box(198, 600, 249, 20), lineHeight: 20 });
      const headingLine = { ...line("h1", 0), box: box(198, 602, 200, 16) };
      const lines = (key: string, x: number, width: number, ownText = true) =>
        Array.from({ length: 14 }, (_, i): TextLine => ({ ...line(key, i), box: box(x, 430 + i * 16, width, 14), width, ownText }));
      const indices = Array.from({ length: 14 }, (_, i) => i);
      const cases: [string, string, BlockRecord[], TextLine[]][] = [
        ["sidebar", "a sidebar to its left, before it in the source, runs on below it, in one section with it",
          [block("both", { tag: "section", box: box(48, 430, 399, 224), lines: [...indices, 14] }),
            block("side", { tag: "aside", box: box(48, 430, 160, 224), lines: indices }), heading],
          [...lines("both", 48, 160, false), { ...headingLine, blockKey: "both", index: 14, ownText: false }, ...lines("side", 48, 160)]],
        ["right-column", "a column to its right, after it in the source, runs on below it",
          [{ ...heading, box: box(48, 600, 249, 20) }, block("side", { tag: "aside", box: box(317, 430, 130, 224), lines: indices })], lines("side", 317, 130)],
        ["float-note", "a float inside the measure of the heading, after it in the source, holds paragraphs",
          [heading, block("note", { tag: "aside", float: "right", box: box(317, 430, 130, 224), lines: indices }),
            block("notetext", { box: box(317, 430, 130, 224), lines: indices })], [...lines("note", 317, 130, false), ...lines("notetext", 317, 130)]],
        ["absolute-note", "an absolutely positioned note over the measure of the heading holds paragraphs",
          [heading, block("note", { tag: "aside", position: "absolute", box: box(317, 430, 130, 224), lines: indices }),
            block("notetext", { outOfFlowAncestor: true, box: box(317, 430, 130, 224), lines: indices })], [...lines("note", 317, 130, false), ...lines("notetext", 317, 130)]],
      ];
      return cases.map(([name, what, blocks, textLines]): CorpusEntry => ({
        name: `heading-bottom-trigger-beside-${name}`, kind: "trigger", about: "layout/heading-at-page-bottom",
        complication: `A heading alone at the foot of its page: ${what}. Counted as lines that follow the heading, they silenced the rule.`,
        snapshot: snapshot({ blocks, textLines: [{ ...headingLine, box: { ...headingLine.box, x: blocks.find((b) => b.nodeKey === "h1")!.box.x } }, ...textLines] }),
      }));
    })(),
    {
      name: "heading-bottom-clean-bare-text",
      kind: "clean",
      about: "layout/heading-at-page-bottom",
      complication:
        "A heading and two lines of bare text in one <div>. The text has no record of its own, only the " +
        "<div> has, and that begins before the heading.",
      snapshot: snapshot({
        blocks: [
          block("d1", { tag: "div", box: box(48, 600, 399, 52), lines: [0, 1, 2] }),
          block("h1", { tag: "h2", box: box(48, 600, 399, 20), lineHeight: 20 }),
        ],
        textLines: [
          { ...line("d1", 0), box: box(48, 602, 200, 16), ownText: false },
          { ...line("d1", 1), box: box(48, 621, 399, 14) },
          { ...line("d1", 2), box: box(48, 637, 300, 14) },
          { ...line("h1", 0), box: box(48, 602, 200, 16) },
        ],
      }),
    },
    {
      name: "heading-bottom-clean-hidden-heading",
      kind: "clean",
      about: "layout/heading-at-page-bottom",
      complication:
        "A heading with `visibility: hidden` before an empty anchor. It takes up room and prints nothing, " +
        "so it ends no page.",
      snapshot: snapshot({
        blocks: [
          block("h1", { tag: "h2", box: box(48, 630, 399, 20), lineHeight: 20, paint: NO_PAINT }),
          block("a1", { tag: "div", box: box(48, 650, 399, 0), lines: [], paint: NO_PAINT }),
        ],
        textLines: [{ ...line("h1", 0), box: box(48, 632, 200, 16), visible: false }],
      }),
    },
    {
      name: "heading-bottom-trigger-overhanging-letters",
      kind: "trigger",
      about: "layout/heading-at-page-bottom",
      complication:
        "A large heading set tighter than its letters, before an empty anchor. The letters end 7 px below " +
        "the heading's own box; read as something printed below it, they silenced the rule.",
      snapshot: snapshot({
        // 48 + 0.987 * 606 = 646.1: the lower edge of the letters.
        pages: [page(1, { fill: { vertical: 0.987, topGap: 0.02, net: 0.7, area: 1 } })],
        blocks: [
          block("h1", { tag: "h2", box: box(48, 585, 399, 54), lineHeight: 54, paint: NO_PAINT }),
          block("a1", { tag: "div", box: box(48, 639, 399, 0), lines: [], paint: NO_PAINT }),
        ],
        textLines: [{ ...line("h1", 0), box: box(48, 578, 300, 68) }],
      }),
    },

    // --------------------------------------------------------- layout/empty-box-fragment
    {
      name: "empty-box-fragment-trigger",
      kind: "trigger",
      about: "layout/empty-box-fragment",
      complication:
        "A record box split over two pages whose first fragment is 20 px of left bar and " +
        "background with no line and no image: every line is on page 2.",
      snapshot: snapshot({ pages: [page(1), page(2)], ...splitBox("q") }),
    },
    {
      name: "empty-box-fragment-clean-undecorated",
      kind: "clean",
      about: "layout/empty-box-fragment",
      complication: "The same empty first fragment on a box that paints nothing of its own: nothing is drawn.",
      snapshot: snapshot({ pages: [page(1), page(2)], ...splitBox("q", { paint: NO_PAINT }) }),
    },
    {
      name: "empty-box-fragment-clean-first-lines-kept",
      kind: "clean",
      about: "layout/empty-box-fragment",
      complication: "The decorated box breaks after two of its lines: a normal split, both fragments hold text.",
      snapshot: snapshot({ pages: [page(1), page(2)], ...splitBox("q", { firstLines: 2, stubHeight: 40 }) }),
    },
    {
      name: "empty-box-fragment-clean-image-only",
      kind: "clean",
      about: "layout/empty-box-fragment",
      complication:
        "The first fragment holds no line but an image (inkElements 1): content, not a stub. A " +
        "rule reading line boxes alone would report every image-led box that breaks after its image.",
      snapshot: snapshot({ pages: [page(1), page(2)], ...splitBox("q", { paint: { ...RECORD_PAINT, inkElements: 1 } }) }),
    },
    {
      name: "empty-box-fragment-clean-zero-height",
      kind: "clean",
      about: "layout/empty-box-fragment",
      complication: "The empty first fragment has no height, so its bar and background draw nothing.",
      snapshot: snapshot({ pages: [page(1), page(2)], ...splitBox("q", { stubHeight: 0 }) }),
    },

    // --------------------------------------------------------- layout/half-empty-page
    {
      name: "half-empty-trigger",
      kind: "trigger",
      about: "layout/half-empty-page",
      complication: "A page holding one continuation paragraph, netFill 0.05.",
      alsoFires: ["layout/orphaned-continuation-page"],
      snapshot: snapshot({
        pages: [page(1, { fill: { vertical: 0.2, topGap: 0.02, net: 0.05, area: 1 } })],
        blocks: [block("c1", { fragmentIndex: 1, fragmentCount: 2 })],
      }),
    },
    {
      name: "half-empty-trigger-foot-line",
      kind: "trigger",
      about: "layout/half-empty-page",
      complication:
        "A single line at the FOOT of the page: verticalFill reads 0.992, which would look " +
        "fuller than a fully set page. This fixture is the regression guard for the measure " +
        "that was replaced — netFill is 0.049 and reports correctly.",
      snapshot: snapshot({
        pages: [page(1, { fill: { vertical: 0.992, topGap: 0.94, net: 0.049, area: 1 } })],
      }),
    },
    {
      name: "half-empty-clean-full-page",
      kind: "clean",
      about: "layout/half-empty-page",
      complication:
        "A full page of one long paragraph: netFill 0.72, measured on a middle page set at " +
        "11pt/1.5 serif on A4 with 20 mm margins (Chromium 141, Paged.js 0.4.3). Net fill sums " +
        "glyph boxes, not line boxes, so a full page reads far below 1; full prose pages at that " +
        "line height measured 0.58–0.72, some below the 0.60 threshold, which is why the rule is " +
        "experimental.",
      snapshot: snapshot({ pages: [page(1, { fill: { vertical: 0.99, topGap: 0, net: 0.72, area: 1 } })] }),
    },
    {
      name: "half-empty-clean-parity-blank",
      kind: "clean",
      about: "layout/half-empty-page",
      complication:
        "A parity blank page, netFill 0. It would fire under ANY threshold — and the author " +
        "asked for it with break-before: right. A checker that reports it is unusable for books.",
      snapshot: snapshot({
        pages: [
          page(1, {
            blank: true,
            fill: { vertical: 0, topGap: 0, net: 0, area: 0 },
            firstSemanticBlockKey: null,
            incomingBreakCause: { kind: "parity", determinedBy: "page-blank", cascadeHint: null },
            outgoingBreakCause: { kind: "parity", determinedBy: "page-blank", cascadeHint: null },
          }),
        ],
      }),
    },

    // ------------------------------------------ layout/orphaned-continuation-page
    {
      name: "orphaned-continuation-trigger",
      kind: "trigger",
      about: "layout/orphaned-continuation-page",
      complication: "A page whose only content is a one-line continuation fragment.",
      alsoFires: ["layout/half-empty-page"],
      snapshot: snapshot({
        pages: [page(1, { fill: { vertical: 0.1, topGap: 0.02, net: 0.06, area: 1 } })],
        blocks: [block("c1", { fragmentIndex: 1, fragmentCount: 2 })],
      }),
    },
    {
      name: "orphaned-continuation-trigger-carried-child",
      kind: "trigger",
      about: "layout/orphaned-continuation-page",
      complication:
        "A <section> whose paragraph ends on page 1 and whose own 200 px SVG fills a third of " +
        "page 2; its next child, a break-inside: avoid figure, did not fit and opens page 3. Page " +
        "2 carries only the section's continuation, net fill 0.31, and the section goes on — so a " +
        "rule that only asks whether the page's last block ends there calls it full. It is not: page " +
        "3 opens with the fresh figure, not with text running on.",
      alsoFires: ["layout/half-empty-page"],
      snapshot: snapshot({
        pages: [
          page(1, { fill: { vertical: 0.99, topGap: 0, net: 0.34, area: 1 } }),
          page(2, { fill: { vertical: 0.33, topGap: 0, net: 0.31, area: 1 } }),
          page(3, {
            isLast: true,
            fill: { vertical: 0.9, topGap: 0, net: 0.8, area: 1 },
            outgoingBreakCause: { kind: "document-end", determinedBy: "document-boundary", cascadeHint: null },
          }),
        ],
        blocks: [
          block("section:0", { sid: "s-section", tag: "section", fragmentIndex: 0, fragmentCount: 3, page: 1, box: box(48, 48, 399, 600) }),
          block("lines", { page: 1, box: box(48, 48, 399, 600) }),
          block("section:1", { sid: "s-section", tag: "section", fragmentIndex: 1, fragmentCount: 3, page: 2, box: box(48, 48, 399, 200) }),
          block("section:2", { sid: "s-section", tag: "section", fragmentIndex: 2, fragmentCount: 3, page: 3, box: box(48, 48, 399, 500) }),
          block("figure", { tag: "figure", page: 3, box: box(48, 48, 399, 500) }),
          block("after", { page: 3, box: box(48, 548, 399, 48) }),
        ],
      }),
    },
    {
      name: "orphaned-continuation-clean-forced",
      kind: "clean",
      about: "layout/orphaned-continuation-page",
      complication:
        "The same page after a break the author forced from a STYLESHEET. Read back from the " +
        "computed style this looks like `auto`; the cause comes from the collector instead.",
      alsoFires: ["layout/half-empty-page"],
      snapshot: snapshot({
        pages: [
          page(1, {
            fill: { vertical: 0.1, topGap: 0.02, net: 0.06, area: 1 },
            incomingBreakCause: { kind: "forced", determinedBy: "pagedjs-break-attributes", cascadeHint: "stylesheet" },
          }),
        ],
        blocks: [block("c1", { fragmentIndex: 1, fragmentCount: 2 })],
      }),
    },
    {
      name: "orphaned-continuation-clean-more-follows",
      kind: "clean",
      about: "layout/orphaned-continuation-page",
      complication: "The continuation is followed by two further paragraphs on the same page.",
      snapshot: snapshot({
        pages: [page(1, { fill: { vertical: 0.9, topGap: 0.02, net: 0.62, area: 1 } })],
        blocks: [block("c1", { fragmentIndex: 1, fragmentCount: 2 }), block("c2"), block("c3")],
      }),
    },
    {
      name: "orphaned-continuation-clean-full-middle-page",
      kind: "clean",
      about: "layout/orphaned-continuation-page",
      complication:
        "One paragraph over four pages. Pages 2 and 3 carry nothing but its continuation and read " +
        "a net fill of 0.49 against the 0.50 threshold — the numbers of a real full page at " +
        "line-height 2.2, where glyph boxes cover less than half the line pitch. But the paragraph " +
        "goes on to the next page and opens it with running text, so each page stopped because its " +
        "next line did not fit: it is full. A rule that never asks whether the next page opens with " +
        "text running on reports both.",
      alsoFires: ["layout/half-empty-page"],
      snapshot: snapshot({
        pages: [
          page(1, { fill: { vertical: 0.99, topGap: 0, net: 0.46, area: 1 } }),
          page(2, { fill: { vertical: 0.99, topGap: 0, net: 0.49, area: 1 } }),
          page(3, { fill: { vertical: 0.99, topGap: 0, net: 0.49, area: 1 } }),
          page(4, {
            isLast: true,
            fill: { vertical: 0.99, topGap: 0, net: 0.73, area: 1 },
            outgoingBreakCause: { kind: "document-end", determinedBy: "document-boundary", cascadeHint: null },
          }),
        ],
        blocks: [0, 1, 2, 3].map((i) =>
          block(`long:${i}`, {
            sid: "s-long",
            fragmentIndex: i,
            fragmentCount: 4,
            page: i + 1,
            box: box(48, 48, 399, 18 * 32.27),
            lineHeight: 32.27,
            effectiveStyle: style({ lineHeight: 32.27 }),
            lines: Array.from({ length: 18 }, (_, k) => i * 18 + k),
          }),
        ),
        // Eighteen 32.27 px lines per page, glyph boxes 16 px tall and centred in each line box:
        // every page after the first OPENS with the paragraph's running text.
        textLines: [0, 1, 2, 3].flatMap((i) =>
          Array.from({ length: 18 }, (_, k) => ({
            blockKey: `long:${i}`,
            index: i * 18 + k,
            box: box(48, 48 + k * 32.27 + 8.13, 399, 16),
            visible: true,
            ownText: true,
            width: 399,
            wordBoxes: null,
          })),
        ),
      }),
    },

    // ---------------------------------------------------- layout/hyphen-across-page
    {
      name: "hyphen-trigger",
      kind: "trigger",
      about: "layout/hyphen-across-page",
      complication: "The paginator's own class on a block that hands over to the next page.",
      snapshot: snapshot({
        pages: [page(1), page(2)],
        blocks: [
          block("y1", { fragmentIndex: 0, fragmentCount: 2, classList: ["pagedjs_hyphen"], boundaryHyphen: true }),
          block("y2", { fragmentIndex: 1, fragmentCount: 2, page: 2 }),
        ],
      }),
    },
    {
      name: "hyphen-clean-compound-word",
      kind: "clean",
      about: "layout/hyphen-across-page",
      complication:
        "A compound word ending the page with its own hyphen (Ein- und Ausgang) and NO " +
        "pagedjs_hyphen class. A character comparison would fire here; the class does not.",
      snapshot: snapshot({
        pages: [page(1), page(2)],
        blocks: [
          block("y1", { fragmentIndex: 0, fragmentCount: 2 }),
          block("y2", { fragmentIndex: 1, fragmentCount: 2, page: 2 }),
        ],
        textRuns: [run("y1", "Ein- und Ausgang")],
      }),
    },

    // -------------------------------------------------- svg/text-overflows-viewport
    {
      name: "svg-overflow-trigger",
      kind: "trigger",
      about: "svg/text-overflows-viewport",
      complication: "A text whose x lies beyond the viewBox width.",
      snapshot: snapshot({
        blocks: [block("svg1", { tag: "figure" })],
        svg: [svgWith([svgText("out", 100, 100, { boxScreen: box(300, 60, 120, 12), clipState: "none" })])],
      }),
    },
    {
      name: "svg-overflow-clean-visible",
      kind: "clean",
      about: "svg/text-overflows-viewport",
      complication:
        "The same overhang with overflow: visible on the SVG. The glyphs ARE painted, so the " +
        "rule declines instead of reporting — and declining is visible in the coverage account.",
      snapshot: snapshot({
        blocks: [block("svg1", { tag: "figure" })],
        svg: [
          svgWith([svgText("out", 100, 100, { boxScreen: box(300, 60, 120, 12), clipState: "none" })], {
            overflow: "visible",
          }),
        ],
      }),
    },
    {
      name: "svg-overflow-clean-inside",
      kind: "clean",
      about: "svg/text-overflows-viewport",
      complication: "The same text inside an enlarged viewBox.",
      snapshot: snapshot({
        blocks: [block("svg1", { tag: "figure" })],
        svg: [svgWith([svgText("in", 100, 100, { boxScreen: box(60, 60, 120, 12), clipState: "none" })])],
      }),
    },
    {
      name: "svg-overflow-trigger-outer",
      kind: "trigger",
      about: "svg/text-overflows-viewport",
      complication: "A legend in a nested SVG with overflow: visible. Its own viewport does not cut it, the chart around it does.",
      snapshot: snapshot({
        blocks: [block("svg1", { tag: "figure" })],
        svg: [svgWith([svgText("out", 100, 100, { boxScreen: box(300, 60, 120, 12), clipState: "none" })], {
          overflow: "visible", viewportScreen: box(290, 48, 50, 200), clipScreen: box(48, 48, 300, 200),
        })],
      }),
    },
    {
      name: "svg-overflow-clean-outer",
      kind: "clean",
      about: "svg/text-overflows-viewport",
      complication: "The same legend, reaching past its own viewport but not past the chart that clips.",
      snapshot: snapshot({
        blocks: [block("svg1", { tag: "figure" })],
        svg: [svgWith([svgText("in", 100, 100, { boxScreen: box(300, 60, 45, 12), clipState: "none" })], {
          overflow: "visible", viewportScreen: box(290, 48, 50, 200), clipScreen: box(48, 48, 300, 200),
        })],
      }),
    },
    {
      name: "svg-overflow-trigger-ink",
      kind: "trigger",
      about: "svg/text-overflows-viewport",
      complication: "A label whose descenders end 3 px below the viewport; its font box ends 4 px below.",
      snapshot: snapshot({
        blocks: [block("svg1", { tag: "figure" })],
        svg: [svgWith([svgText("cut", 100, 100, { boxScreen: box(60, 232, 80, 20), inkScreen: box(61, 236, 78, 15), clipState: "none" })])],
      }),
    },
    {
      name: "svg-overflow-clean-ink",
      kind: "clean",
      about: "svg/text-overflows-viewport",
      complication: "The same font box, and letters that end on the baseline: what leaves the viewport is the font's empty space.",
      snapshot: snapshot({
        blocks: [block("svg1", { tag: "figure" })],
        svg: [svgWith([svgText("whole", 100, 100, { boxScreen: box(60, 232, 80, 20), inkScreen: box(61, 234, 78, 14), clipState: "none" })])],
      }),
    },

    // ------------------------------------------------------------- svg/text-clipped
    {
      name: "svg-clipped-trigger-half",
      kind: "trigger",
      about: "svg/text-clipped",
      complication: "A clip path removing about half the glyph ink: 0.4492.",
      snapshot: snapshot({
        blocks: [block("svg1", { tag: "figure" })],
        svg: [svgWith([svgText("half", 2100, 3813)])],
      }),
    },
    {
      name: "svg-clipped-trigger-dilution",
      kind: "trigger",
      about: "svg/text-clipped",
      complication:
        "A small clipped target next to a large clean one. Under a shared mask the genuine " +
        "0.627 collapses to 0.0435 — below the threshold, so the defect would disappear. " +
        "Per-target measurement keeps it at 0.627. This is why the measure is per target.",
      snapshot: snapshot({
        blocks: [block("svg1", { tag: "figure" })],
        svg: [
          svgWith([
            svgText("small", 420, 1126),
            svgText("large", 12000, 12000, { clipState: "none" }),
          ]),
        ],
      }),
    },
    {
      name: "svg-clipped-clean-contained",
      kind: "clean",
      about: "svg/text-clipped",
      complication: "A clip path that contains the text entirely. A clip is not a defect per se.",
      snapshot: snapshot({
        blocks: [block("svg1", { tag: "figure" })],
        svg: [svgWith([svgText("whole", 3810, 3810)])],
      }),
    },
    {
      name: "svg-clipped-clean-unstable",
      kind: "clean",
      about: "svg/text-clipped",
      complication:
        "Two identical passes disagreed. The measurement is discarded, not averaged — an " +
        "averaged unstable value is an invented one.",
      snapshot: snapshot({
        blocks: [block("svg1", { tag: "figure" })],
        svg: [svgWith([svgText("wobbly", 420, 1126)], { inkStable: false })],
      }),
    },

    // ------------------------------------------------------- svg/text-ink-collision
    {
      name: "svg-collision-trigger-crossing",
      kind: "trigger",
      about: "svg/text-ink-collision",
      complication: "A 2 px line crossing a row of glyphs: 792 shared device pixels.",
      snapshot: snapshot({
        blocks: [block("svg1", { tag: "figure" })],
        svg: [
          svgWith([
            svgText("crossed", 5000, 5000, {
              clipState: "none",
              ink: { T: { ...ink(5000), intersectShapes: 792, missingInFull: 0 }, T0: ink(5000) },
            }),
          ]),
        ],
      }),
    },
    {
      name: "svg-collision-trigger-white-cover",
      kind: "trigger",
      about: "svg/text-ink-collision",
      complication:
        "An OPAQUE WHITE rectangle over the text. It carries no ink of its own, so the " +
        "intersection stays 0 while the text is wiped out — the case the collision band alone " +
        "cannot see, and the reason the occlusion band exists.",
      snapshot: snapshot({
        blocks: [block("svg1", { tag: "figure" })],
        svg: [
          svgWith([
            svgText("covered", 8263, 8263, {
              clipState: "none",
              ink: { T: { ...ink(8263), intersectShapes: 0, missingInFull: 8263 }, T0: ink(8263) },
            }),
          ]),
        ],
      }),
    },
    {
      name: "svg-collision-clean-line-in-gap",
      kind: "clean",
      about: "svg/text-ink-collision",
      complication:
        "A line running exactly through the gap BETWEEN two text lines. It crosses the shared " +
        "bounding box and not a single glyph — the case bounding-box overlap gets wrong in " +
        "2 of 8 fixtures. Ink measurement returns 0.",
      snapshot: snapshot({
        blocks: [block("svg1", { tag: "figure" })],
        svg: [
          svgWith([
            svgText("gap", 5000, 5000, {
              clipState: "none",
              ink: { T: { ...ink(5000), intersectShapes: 0, missingInFull: 0 }, T0: ink(5000) },
            }),
          ]),
        ],
      }),
    },

    // ------------------------------------------------------------ type/spaced-hyphen
    {
      name: "spaced-hyphen-trigger",
      kind: "trigger",
      about: "type/spaced-hyphen",
      complication: "Two spaced hyphens used as dashes in ordinary German prose.",
      snapshot: snapshot({
        blocks: [block("p1")],
        textRuns: [run("p1", "Der Bahnhof - direkt am Fluss - wurde saniert.")],
      }),
    },
    {
      name: "spaced-hyphen-clean-formula",
      kind: "clean",
      about: "type/spaced-hyphen",
      complication:
        "A minus sign in a formula. The orthography ruleset distinguishes hyphen from dash by " +
        "FUNCTION and says nothing at all about this case — mandatory fixture.",
      snapshot: snapshot({
        blocks: [block("p1")],
        textRuns: [run("p1", "Für x - y = 0 gilt die folgende Lösung.")],
      }),
    },
    {
      name: "spaced-hyphen-clean-code",
      kind: "clean",
      about: "type/spaced-hyphen",
      complication: "The same expression inside <code>.",
      snapshot: snapshot({
        blocks: [block("p1")],
        textRuns: [run("p1", "a - b", { ancestorTags: ["code", "p", "body"] })],
      }),
    },
    {
      name: "spaced-hyphen-clean-foreign-language",
      kind: "clean",
      about: "type/spaced-hyphen",
      complication:
        "An English span nested inside a German paragraph. The lang exclusion has to work on " +
        "the ancestor chain, which is the only place it can work.",
      snapshot: snapshot({
        blocks: [block("p1")],
        textRuns: [run("p1", "a - b", { lang: "en", ancestorTags: ["span", "p", "body"] })],
      }),
    },

    // ----------------------------------------------------------- type/straight-quotes
    {
      name: "straight-quotes-trigger",
      kind: "trigger",
      about: "type/straight-quotes",
      complication: "Typewriter quotes in German prose.",
      snapshot: snapshot({
        blocks: [block("p1")],
        textRuns: [run("p1", 'Er sagte "ja".')],
      }),
    },
    {
      name: "straight-quotes-clean-inch",
      kind: "clean",
      about: "type/straight-quotes",
      complication: "An inch mark after a digit. Legitimate, and the mandatory false-alarm case.",
      snapshot: snapshot({
        blocks: [block("p1")],
        textRuns: [run("p1", 'Ein 5" Bildschirm.')],
      }),
    },

    // ------------------------------------------------------------ type/short-last-line
    {
      name: "short-last-line-trigger",
      kind: "trigger",
      about: "type/short-last-line",
      complication: "A closing line of a three-character word: 12 px of a 399 px measure.",
      snapshot: snapshot({
        blocks: [block("p1", { lines: [0, 1] })],
        textLines: [line("p1", 0, 399), line("p1", 1, 12)],
      }),
    },
    {
      name: "short-last-line-clean-sixty-percent",
      kind: "clean",
      about: "type/short-last-line",
      complication: "A closing line filling 60 % of the measure.",
      snapshot: snapshot({
        blocks: [block("p1", { lines: [0, 1] })],
        textLines: [line("p1", 0, 399), line("p1", 1, 240)],
      }),
    },
    {
      name: "short-last-line-clean-nested-block-line",
      kind: "clean",
      about: "type/short-last-line",
      complication:
        "The paragraph's own text flow ends on a 240 px line; a block-level descendant recorded " +
        "under it ends on a 12 px line below. That line is the nested block's (ownText false), " +
        "not the paragraph's closing line — judged as the last line it was a stub.",
      snapshot: snapshot({
        blocks: [block("p1", { lines: [0, 1, 2] })],
        textLines: [line("p1", 0, 399), line("p1", 1, 240), { ...nestedLine("p1", 2), width: 12, box: box(48, 48 + 2 * 15.4, 12, 15.4) }],
      }),
    },
    {
      name: "short-last-line-clean-centred",
      kind: "clean",
      about: "type/short-last-line",
      complication: "Centred text. A short closing line is the point of centring.",
      snapshot: snapshot({
        blocks: [block("p1", { lines: [0, 1], effectiveStyle: style({ textAlign: "center" }) })],
        textLines: [line("p1", 0, 399), line("p1", 1, 12)],
      }),
    },

    // ----------------------------------------------------- type/excessive-word-spacing
    {
      name: "word-spacing-trigger",
      kind: "trigger",
      about: "type/excessive-word-spacing",
      complication: "A justified column with one long unbreakable word: gaps at 4.8× the space.",
      snapshot: snapshot({
        blocks: [block("p1", { effectiveStyle: style({ textAlign: "justify" }), spaceWidth: 4.2, lines: [0] })],
        textLines: [
          {
            ...line("p1", 0),
            wordBoxes: [
              { ...box(48, 48, 40, 15), text: "Der" },
              { ...box(108, 48, 40, 15), text: "Bahnhof" },
            ],
          },
        ],
      }),
    },
    {
      name: "word-spacing-clean-explicit",
      kind: "clean",
      about: "type/excessive-word-spacing",
      complication:
        "The same column with word-spacing set by the author. The width is a stated intention; " +
        "reporting it back reports the author.",
      snapshot: snapshot({
        blocks: [
          block("p1", {
            effectiveStyle: style({ textAlign: "justify", wordSpacing: "20px" }),
            spaceWidth: 4.2,
            lines: [0],
          }),
        ],
        textLines: [
          {
            ...line("p1", 0),
            wordBoxes: [
              { ...box(48, 48, 40, 15), text: "Der" },
              { ...box(108, 48, 40, 15), text: "Bahnhof" },
            ],
          },
        ],
      }),
    },
    {
      name: "word-spacing-clean-hyphenated",
      kind: "clean",
      about: "type/excessive-word-spacing",
      complication: "The same column after hyphenation: gaps back to 1.4× the space.",
      snapshot: snapshot({
        blocks: [block("p1", { effectiveStyle: style({ textAlign: "justify" }), spaceWidth: 4.2, lines: [0] })],
        textLines: [
          {
            ...line("p1", 0),
            wordBoxes: [
              { ...box(48, 48, 40, 15), text: "Der" },
              { ...box(94, 48, 40, 15), text: "Bahn-" },
            ],
          },
        ],
      }),
    },
    {
      name: "word-spacing-trigger-rtl",
      kind: "trigger",
      about: "type/excessive-word-spacing",
      complication:
        "The line of the trigger set right to left: the second word stands to the LEFT of the first. " +
        "Taken in document order the gap is negative and was skipped.",
      snapshot: snapshot({
        blocks: [block("p1", { effectiveStyle: style({ textAlign: "justify", lang: "he" }), spaceWidth: 4.2, lines: [0] })],
        textLines: [
          {
            ...line("p1", 0),
            wordBoxes: [
              { ...box(407, 48, 40, 15), text: "שלום" },
              { ...box(347, 48, 40, 15), text: "עולם" },
            ],
          },
        ],
      }),
    },
    {
      name: "word-spacing-clean-rtl",
      kind: "clean",
      about: "type/excessive-word-spacing",
      complication:
        "A left-to-right line with two Hebrew words at the natural distance. The first Hebrew word " +
        "stands to the right of the second, so in document order the way to it, across the second, " +
        "read as a gap of 11.5 spaces.",
      snapshot: snapshot({
        blocks: [block("p1", { effectiveStyle: style({ textAlign: "justify" }), spaceWidth: 4.2, lines: [0] })],
        textLines: [
          {
            ...line("p1", 0),
            wordBoxes: [
              { ...box(48, 48, 40, 15), text: "see" },
              { ...box(136.4, 48, 40, 15), text: "שלום" },
              { ...box(92.2, 48, 40, 15), text: "עולם" },
              { ...box(180.6, 48, 40, 15), text: "here" },
            ],
          },
        ],
      }),
    },
    {
      name: "word-spacing-trigger-mixed-direction",
      kind: "trigger",
      about: "type/excessive-word-spacing",
      complication:
        "The line of `word-spacing-clean-rtl` stretched to gaps of 5 spaces: the way across a word is no gap, " +
        "the space between the two Hebrew words is.",
      snapshot: snapshot({
        blocks: [block("p1", { effectiveStyle: style({ textAlign: "justify" }), spaceWidth: 4.2, lines: [0] })],
        textLines: [
          {
            ...line("p1", 0),
            wordBoxes: [
              { ...box(48, 48, 40, 15), text: "see" },
              { ...box(170, 48, 40, 15), text: "שלום" },
              { ...box(109, 48, 40, 15), text: "עולם" },
              { ...box(231, 48, 40, 15), text: "here" },
            ],
          },
        ],
      }),
    },
    {
      name: "word-spacing-trigger-direction-boundary",
      kind: "trigger",
      about: "type/excessive-word-spacing",
      complication:
        "The line of `word-spacing-clean-rtl` with a margin after the Hebrew words. Only the gap where the " +
        "direction changes is wide, and no two words around it are neighbours in the source.",
      snapshot: snapshot({
        blocks: [block("p1", { effectiveStyle: style({ textAlign: "justify" }), spaceWidth: 4.2, lines: [0] })],
        textLines: [
          {
            ...line("p1", 0),
            wordBoxes: [
              { ...box(48, 48, 40, 15), text: "see" },
              { ...box(136.4, 48, 40, 15), text: "שלום" },
              { ...box(92.2, 48, 40, 15), text: "עולם" },
              { ...box(218, 48, 40, 15), text: "here" },
            ],
          },
        ],
      }),
    },
    {
      name: "word-spacing-clean-word-inside-another",
      kind: "clean",
      about: "type/excessive-word-spacing",
      complication:
        "A raised note over a long word, and the next word at the natural distance from the long one. " +
        "From the end of the note, the way there is 24 spaces.",
      snapshot: snapshot({
        blocks: [block("p1", { effectiveStyle: style({ textAlign: "justify" }), spaceWidth: 4.2, lines: [0] })],
        textLines: [
          {
            ...line("p1", 0),
            wordBoxes: [
              { ...box(48, 48, 150, 15), text: "Donaudampfschifffahrt" },
              { ...box(90, 48, 12, 15), text: "12" },
              { ...box(202.2, 48, 40, 15), text: "fährt" },
            ],
          },
        ],
      }),
    },
    {
      name: "word-spacing-clean-exact-threshold",
      kind: "clean",
      about: "type/excessive-word-spacing",
      complication:
        "A gap of 12.6 px at a space of 4.2 px: three spaces, the threshold itself. As doubles the " +
        "difference of the positions is a little more than 12.6.",
      snapshot: snapshot({
        blocks: [block("p1", { effectiveStyle: style({ textAlign: "justify", lang: "he" }), spaceWidth: 4.2, lines: [0] })],
        textLines: [
          {
            ...line("p1", 0),
            wordBoxes: [
              { ...box(399.6, 48, 40, 15), text: "שלום" },
              { ...box(347, 48, 40, 15), text: "עולם" },
            ],
          },
        ],
      }),
    },

    // ------------------------------------------------------------- artifact/local-uri
    {
      name: "local-uri-trigger",
      kind: "trigger",
      about: "artifact/local-uri",
      complication:
        "A srcset candidate with a file: URI that the browser NEVER requested. Reading the " +
        "list of loaded resources would miss it entirely — which is why the rule reads uriRefs.",
      snapshot: snapshot({
        uriRefs: [
          {
            nodeKey: "img1",
            attribute: "srcset",
            rawValue: "file:///build/machine/logo@2x.png",
            resolvedUri: "file:///build/machine/logo@2x.png",
            scheme: "file",
            origin: "file://",
            requested: false,
            insideDistributionRoot: false,
          },
        ],
      }),
    },
    {
      name: "local-uri-clean-relative",
      kind: "clean",
      about: "artifact/local-uri",
      complication: "A relative path. It travels with the document.",
      snapshot: snapshot({
        uriRefs: [
          {
            nodeKey: "img1",
            attribute: "src",
            rawValue: "images/logo.png",
            resolvedUri: "images/logo.png",
            scheme: "",
            origin: "",
            requested: true,
            insideDistributionRoot: true,
          },
        ],
      }),
    },
    {
      name: "local-uri-clean-data",
      kind: "clean",
      about: "artifact/local-uri",
      complication: "A data: URI carries its own content and resolves anywhere.",
      snapshot: snapshot({
        uriRefs: [
          {
            nodeKey: "img1",
            attribute: "src",
            rawValue: "data:image/png;base64,iVBORw0K",
            resolvedUri: "data:image/png;base64,iVBORw0K",
            scheme: "data",
            origin: "",
            requested: true,
            insideDistributionRoot: true,
          },
        ],
      }),
    },
    {
      name: "local-uri-trigger-windows-drive",
      kind: "trigger",
      about: "artifact/local-uri",
      complication:
        "A path on a Windows drive. A URL parser reads its letter as the scheme `c`, which is neither " +
        "`file` nor empty.",
      snapshot: snapshot({
        uriRefs: [
          {
            nodeKey: "a1",
            attribute: "href",
            rawValue: String.raw`C:\build\out\report.pdf`,
            resolvedUri: String.raw`c:\build\out\report.pdf`,
            scheme: "c",
            origin: "c://",
            requested: false,
            insideDistributionRoot: false,
          },
        ],
      }),
    },
    {
      name: "local-uri-trigger-windows-share",
      kind: "trigger",
      about: "artifact/local-uri",
      complication:
        "A path on a Windows network share. It has no scheme at all, like a relative path that travels " +
        "with the document.",
      snapshot: snapshot({
        uriRefs: [
          {
            nodeKey: "a1",
            attribute: "href",
            rawValue: String.raw`\\fileserver\share\report.pdf`,
            resolvedUri: "file://fileserver/share/report.pdf",
            scheme: "",
            origin: "",
            requested: false,
            insideDistributionRoot: false,
          },
        ],
      }),
    },
    {
      name: "local-uri-clean-root-relative",
      kind: "clean",
      about: "artifact/local-uri",
      complication:
        "A path that starts with one slash. It can be a normal link on a web server, and the rule cannot " +
        "tell that from a path on the build machine.",
      snapshot: snapshot({
        uriRefs: [
          {
            nodeKey: "a1",
            attribute: "href",
            rawValue: "/assets/report.pdf",
            resolvedUri: "file:///site/assets/report.pdf",
            scheme: "",
            origin: "",
            requested: false,
            insideDistributionRoot: false,
          },
        ],
      }),
    },
    // Independent cell/row oracle: two source rows, fixed tracks, optional repeated head.
    ...["layout/table-header-not-repeated", "layout/table-column-drift"].flatMap(id =>
      [true, false].map((trigger): CorpusEntry => {
        const header = { sid: "t-head", cells: ["Name", "Value"].map((text, i) => ({ sid: `h${i}`, tag: "th", text, colSpan: 1, rowSpan: 1 })) };
        const data = { sid: "t-data", cells: ["Alpha", "1"].map((text, i) => ({ sid: `d${i}`, tag: "td", text, colSpan: 1, rowSpan: 1 })) };
        const render = (row: typeof header, shift = 0) => ({ ...row, cells: row.cells.map((cell, i) => ({ ...cell, visible: true,
          box: box(48 + i * 180 + (i ? shift : 0), 48, 180 - (i ? shift : 0), 24) })) });
        const repeated = id === "layout/table-column-drift" || !trigger;
        return { name: `${id.split("/")[1]}-${trigger ? "trigger" : "clean"}`, about: id, kind: trigger ? "trigger" : "clean",
          complication: "Cell edges and source membership are authored here, independently of the continuation predicates.",
          snapshot: snapshot({ pages: [page(1), page(2)], blocks: [block("table", { tag: "table", page: 1, fragmentCount: 2 }), block("table-next", { tag: "table", sid: "s-table", page: 2, fragmentIndex: 1, fragmentCount: 2 })],
            tableIndex: { complete: true, tables: [{ sid: "s-table", headerRowSids: ["t-head"], rows: [header, data], fragments: [
              { page: 1, flowReason: null, visible: true, box: box(48, 48, 360, 24), rows: [render(header)] },
              { page: 2, flowReason: null, visible: true, box: box(48, 48, 360, 48), rows: [...(repeated ? [render(header)] : []), render(data, trigger && id.endsWith("drift") ? 32 : 0)] },
            ] }] },
          }),
        };
      })),
    // Independent hand-written source/placement controls for the conservative figure rules.
    ...[true, false].map((separated): CorpusEntry => ({
      name: separated ? "caption-separated-trigger" : "caption-together-clean", kind: separated ? "trigger" : "clean", about: "figure/caption-separated",
      complication: "A wrapper's continuation does not count as an image; one actual body and one caption are independently addressed.",
      snapshot: snapshot({ pages: [page(1), page(2)],
        blocks: [block("caption", { tag: "figcaption", page: separated ? 2 : 1, authorId: "caption" })],
        figureIndex: { complete: true, ids: { plot: 1, caption: 1 }, referenceBlocks: [], figures: [{ sid: "s-plot", captionSids: ["s-caption"],
          body: { tag: "img", identity: "authored-image" }, bodyFragments: [{ page: 1, box: box(48, 48, 100, 60), visible: true, identity: "authored-image" }] }] },
      }),
    })),
    ...[true, false].map((missing): CorpusEntry => ({
      name: missing ? "figure-reference-trigger" : "figure-reference-clean", kind: missing ? "trigger" : "clean", about: "figure/dangling-reference",
      complication: "Reference identity is the containing source block; inline target IDs come from the complete authored inventory.",
      snapshot: snapshot({ blocks: [block("reference", { authorId: "reference" })],
        figureIndex: { complete: true, ids: missing ? {} : { plot: 1 }, namedAnchors: {}, figures: [], referenceBlocks: [{ sid: "s-reference", references: [{ href: "#plot", targetId: "plot" }] }] },
      }),
    })),
  ];
}
