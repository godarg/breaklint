/**
 * The data model. Two shapes matter and they are deliberately separate:
 *
 *   Snapshot — everything measured from one paginated document, serialisable, no DOM.
 *   Report   — everything said about one run, serialisable, no Snapshot.
 *
 * The snapshot is the seam. Rules are pure functions over it, which is why the bulk of the
 * test suite runs in milliseconds and needs no browser: a snapshot can be checked in as a
 * fixture, and reproducing a defect then needs no environment at all.
 */

import type {
  BlockDecoration,
  BreakCauseCascadeHint,
  BreakCauseDeterminedBy,
  BreakCauseKind,
  EnvId,
  EvidenceOrigin,
  FailOn,
  InfraEventKind,
  KeyType,
  LayoutEngine,
  NetworkMode,
  NotMeasuredScope,
  ProofSource,
  Rasterizer,
  ReportMode,
  ReportSource,
  RunVerdict,
  Severity,
  TextExcludedReason,
  TextUnavailableReason,
} from "./enums.ts";
import type { ConfigSource, EffectiveConfig, ProfileName } from "../config/contract.ts";
import type { DocumentLocale } from "./locale.ts";

/** CSS pixels, rounded to 0.01, in the screen coordinate system of the measuring instance. */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Where a node came from in the source. Absent means absent — never guessed. A node produced
 * by the paginator (a margin box, a continuation wrapper) has no source, and saying so is the
 * whole point of the field.
 */
export interface SourceRef {
  file: string;
  line: number;
  column: number;
  offset: number;
  endLine: number;
  endColumn: number;
  endOffset: number;
  coordinateSystem: "utf8-bytes-unicode-codepoints-v1";
}

/**
 * Why a page boundary is where it is.
 *
 * `kind` and `determinedBy` are normative. `cascadeHint` is explicitly not: it comes from
 * reading the browser cascade, and the paginator resolves CSS with its own parser that
 * diverges from the browser in both directions. A hint may stand next to a decision. It may
 * never suppress a rule or change a severity.
 */
export interface BreakCause {
  kind: BreakCauseKind;
  determinedBy: BreakCauseDeterminedBy;
  cascadeHint: BreakCauseCascadeHint | null;
  /**
   * False when the element that forced the break prints nowhere, so nobody can see why the page
   * ends (Snapshot 9, optional). Absent: it prints, or the snapshot does not say.
   */
  originRendered?: false;
}

/** The style properties a rule may read. Resolved after pagination unless noted otherwise. */
export interface EffectiveStyle {
  breakInside: string;
  breakBefore: string;
  breakAfter: string;
  columns: string;
  writingMode: string;
  visibility: string;
  widows: number;
  orphans: number;
  textAlign: string;
  wordSpacing: string;
  fontFamily: string;
  fontSize: number;
  lineHeight: number;
  lang: string;
}

export interface WordBox extends Box {
  text: string;
}

export interface TextLine {
  blockKey: string;
  index: number;
  box: Box;
  visible: boolean;
  /**
   * Whether some text on this line has this record as its BLOCK CONTAINER (Snapshot 5): the text
   * node's nearest source-block ancestor that is not `display: contents` or inline is this record.
   * A record records its descendants' lines too; this says which of them are its own. Always false
   * for a `display: contents` or inline record, whose text belongs to the container around it.
   */
  ownText: boolean;
  width: number;
  /** Always populated for justified blocks; measured at 4 221 bytes per page, so affordable. */
  wordBoxes: WordBox[] | null;
  /**
   * True when every text on this line sits under an absolutely or fixed positioned element inside
   * the record (Snapshot 8, optional; absent means in flow or not recorded). Such text lies where
   * its author put it — a visually-hidden label, an off-canvas toast — and never in an overflow
   * column on its own, so the print witness does not judge it as a part of the record
   * (src/rules/placement.ts, PRINTED WHOLE).
   */
  outOfFlow?: boolean;
  /**
   * True when every text on this line lies entirely outside the clip region of an element that
   * clips it (Snapshot 8, optional; absent means not clipped or not recorded): overflow other than
   * visible (per axis), a clip-path, a clip or paint containment on its element or an ancestor
   * inside the page's content area (AUTHOR CLIPPING, src/measure/snapshot.ts). Its author clipped it — a carousel card beyond an overflow: hidden track — so the
   * print witness does not judge it as a part of the record (src/rules/placement.ts).
   */
  clipped?: boolean;
}

export interface TextRun {
  blockKey: string;
  text: string;
  nodeType: string;
  ancestorTags: string[];
  lang: string;
  excluded: boolean;
  excludeReason?: string;
  /**
   * For text of an inline footnote: which entries of `Snapshot.footnotes` hold it, and from which of its
   * characters on, blanks not counted (Snapshot 9, optional). `blockKey` is the block that calls the note.
   */
  footnote?: { part: number; from: number }[];
}

/**
 * A Paged.js footnote that is no source block, such as a `<span>`: one entry per part, in the order of the
 * calls. Its lines are in no record, so the line rules do not judge them.
 */
export interface InlineFootnotePart {
  /** Counts the notes; the parts of one note share it. */
  note: number;
  /** The block that calls it. */
  blockKey: string;
  page: number;
  box: Box;
}

export interface BlockRecord {
  nodeKey: string;
  sid: string | null;
  /**
   * The author's `id` on the SOURCE block, read from the source map — never from the paginated
   * DOM. Measured: the attribute does not survive the split (27 fragments, 24 ids), so reading
   * it after pagination loses exactly the continuation fragments the page rules care about.
   */
  authorId: string | null;
  /** Normalised text of the WHOLE source block, not of the fragment. A fragment is layout. */
  blockSignature: string;
  fragmentIndex: number;
  fragmentCount: number;
  page: number;
  box: Box;
  tag: string;
  classList: string[];
  lineHeight: number;
  spaceWidth: number;
  effectiveStyle: EffectiveStyle;
  /**
   * The element's computed `display` (Snapshot 5). It is recorded because a zero box does not say
   * why there is no box: `none` generates none and prints nothing, while `contents` generates no box
   * for the element itself but lays out its text and children, and properties that apply to a box
   * (`break-inside`) do not apply to it. The rules read it; it is never inferred from geometry.
   */
  display: string;
  /**
   * How many copies of this element Paged.js printed in margin boxes (Snapshot 5): the clones of a
   * `position: running(...)` element, counted over every page. Zero for everything else. The
   * in-flow original of a running element is the record with `display: none` and a count above
   * zero, which is how the rules tell it from an element the author hid.
   */
  marginCopies: number;
  /**
   * The element's computed `float` and `position` (Snapshot 5). With `display` they say whether a
   * nested block sits IN the flow of the block around it, where its lines end that block's own run
   * of lines, or beside it — a float, an absolutely or fixed positioned box, an inline-block —
   * where the lines on either side of it are still one run. Geometry cannot tell a full-line
   * inline-block from a block child; these fields can.
   */
  float: string;
  position: string;
  /**
   * True when an ancestor of the element inside its page's content area is absolutely or fixed
   * positioned (Snapshot 8, optional; absent means none or not recorded). Such a record lies where
   * its author put that ancestor — a visually-hidden block, an off-canvas panel — and is never
   * listed as content that printed nowhere (src/rules/placement.ts, LOST CONTENT).
   */
  outOfFlowAncestor?: boolean;
  /**
   * For a record out of the flow (absolutely or fixed positioned, or under such an ancestor): the
   * node key of the record it hangs from in the flow — the nearest record above its outermost
   * positioned ancestor-or-self, on the same page — or null when it hangs from the page's content
   * area itself (Snapshot 8, optional; absent means in the flow or not recorded). When that anchor
   * printed whole on the page, a record beside the page on its inline-end side lies where its author
   * put it: Paged.js leaves positioned content in its overflow column only with the in-flow content
   * it hangs from (src/rules/placement.ts, POSITIONED OFF THE PAGE).
   */
  inFlowAnchor?: string | null;
  /**
   * True when the element's box (without one, every line of it) lies entirely outside the clip
   * region of an ancestor inside its page's content area that clips it: overflow other than visible
   * (per axis, and only for an element whose containing-block chain passes through the ancestor), a
   * clip-path, a clip or paint containment (Snapshot 8, optional; absent means not clipped or not
   * recorded). Its author clipped it — a carousel card beyond the right edge of an overflow: hidden
   * track — and it is never listed as content that printed nowhere (src/rules/placement.ts).
   */
  clipped?: boolean;
  /**
   * True when the element's own `clip` or `clip-path` leaves nothing of its box or cannot be computed,
   * or its content is skipped: by `content-visibility: hidden` on it or around it, or by a closed
   * `<details>` (Snapshot 9, optional; absent means neither, or not recorded). Read only for
   * `TargetEvaluation.targetPainted`; `clipped` speaks of what the elements around it cut away.
   */
  clippedAway?: boolean;
  /**
   * True for a block in the footnote area: a Paged.js footnote or a block inside one (Snapshot 9,
   * optional; absent means in the page's own flow, or not recorded).
   */
  footnote?: boolean;
  /**
   * Whether Paged.js marked a hyphen at a page split in this block's own inline content (Snapshot
   * 5): the block, or an inline element inside it that is not inside a nested source block,
   * carries `pagedjs_hyphen`. Paged.js marks the parent of the text node it cut, so the class alone
   * in `classList` misses a word cut inside `<em>`.
   */
  boundaryHyphen: boolean;
  /**
   * What this fragment paints besides text (Snapshot 8). Absent on Snapshot 5–7 and on hand-built
   * snapshots; a rule that needs it declines such a block as `env/block-paint-unavailable`.
   */
  paint?: BlockPaint;
  /**
   * Whether the browser paints the element itself (Snapshot 8, optional): checkVisibility with
   * visibility, content-visibility and opacity, an ancestor's opacity included. `false` for
   * `visibility: hidden`, `opacity: 0` on it or an ancestor, and an element without a box of its
   * own (display: contents), whose descendants are judged by its lines and `paint`. Absent when
   * the browser cannot answer and on snapshots written before the field: unknown, never read as
   * painted. Read by the print witness (src/rules/placement.ts).
   */
  painted?: boolean;
  /** Either populated, or `notMeasuredReason` says why not. Never silently empty. */
  lines: number[] | null;
  notMeasuredReason?: EnvId;
  /** Set when the source carried a forcing declaration the paginator did not act on. */
  inertBreak?: { side: "before" | "after"; cascadeHint: BreakCauseCascadeHint } | null;
}

/**
 * Snapshot 8: what one block fragment paints besides its text, read from the fragment's computed
 * style and its descendants on the same page. With the fragment's line boxes this says whether a
 * fragment is an empty stub — a border, background or shadow with nothing in it.
 */
export interface BlockPaint {
  /**
   * The painted parts of the fragment's own box, sorted: a border side with a style other than
   * `none`/`hidden`, a width above 0 and a colour that is not fully transparent; a background
   * colour that is not fully transparent; a background image; a box shadow; an outline. Empty when
   * the box itself paints nothing (padding alone is not painted).
   */
  decoration: BlockDecoration[];
  /**
   * Visible replaced, form or rule elements inside the fragment with a non-empty box: img, svg,
   * canvas, video, iframe, object, embed, input, select, textarea, button, meter, progress, hr.
   * Text is not counted here; it is in the fragment's line boxes.
   */
  inkElements: number;
}

export interface PageFill {
  /** Where the content sits. Measures position, not amount — kept because position matters. */
  vertical: number;
  topGap: number;
  /** Sum of semantic band heights over content height. The threshold quantity. */
  net: number;
  /**
   * Like `net`, with the gaps that ordinary line spacing leaves between bands closed (Snapshot 9,
   * optional). Never below `net`. Absent: `net` decides.
   */
  occupied?: number;
  /** Diagnostic only: the naive area union reads 1.000 on every single page, even a bare one. */
  area: number;
}

export interface PageRecord {
  /** Actual outer page rectangle in CSS screen coordinates, absent on legacy snapshots. */
  pageBox?: Box;
  /**
   * The computed inline direction of the page's fragmentainer (`.pagedjs_page_content`, Snapshot 8,
   * optional). Paged.js lays its overflow column on the inline-end side: to the right of the page
   * in `ltr`, to the LEFT in `rtl` (src/rules/placement.ts). Absent on snapshots written before the
   * field: read as `ltr`, which is what every earlier build assumed.
   */
  direction?: "ltr" | "rtl";
  pageNumber: number;
  nodeKey: string;
  epoch: number;
  blank: boolean;
  isLast: boolean;
  /** The room of the page's own flow. Paged.js takes the room of the footnotes away from it. */
  contentBox: Box;
  /** Where the page's footnotes lie, below `contentBox` (Snapshot 9, optional; absent means none, or not recorded). */
  footnoteArea?: Box;
  marginBoxes: Box[];
  incomingBreakCause: BreakCause;
  outgoingBreakCause: BreakCause;
  fill: PageFill;
  /** Fingerprint anchor for page findings: the page's first semantic block. */
  firstSemanticBlockKey: string | null;
  notMeasured: NotMeasured[];
}

/** Ink count plus a hash of the mask, never the raster itself. Images belong in `evidence/`. */
export interface InkPass {
  count: number;
  maskHash: string;
}

export interface SvgTextTarget {
  /** `btNNN`, run-local addressing for the isolation pass. NEVER part of a fingerprint. */
  targetKey: string;
  /** Source identity of the `<text>`. Stable across runs; this is the fingerprint key. */
  svgTextKey: string;
  /** Run-local injected address into source.map; never a fingerprint identity. */
  sourceAddressKey?: string | null;
  boxScreen: Box;
  /**
   * What the glyphs cover, in the coordinates of `boxScreen` (Snapshot 9, optional): their own box, or,
   * where one canvas run does not reproduce the text, the font's box without the empty space before its
   * first and after its last glyph. Recorded only where `boxScreen`, the font's box, leaves the clip
   * box. Absent there: not determined.
   */
  inkScreen?: Box;
  clipState: "none" | "clip-path" | "mask" | "both";
  /**
   * True when an element around the SVG cuts part of this text off (Snapshot 9, optional; absent means
   * none does or it was not recorded): the text leaves an `overflow: visible` SVG and meets the edge of
   * a wrapper that clips.
   */
  clipped?: boolean;
  /**
   * How many targets in this SVG share this exact `svgTextKey`.
   *
   * Identity is content-derived where a `<text>` has no `id`, so two identical labels — the
   * repeated axis tick "0" of a generated chart — are one identity. Which of two identical
   * objects is meant is not a well-formed question; the answer is to key them together and let
   * the finding say the group is larger than one, the same treatment `svgRootKey` gives two
   * structurally identical SVGs.
   */
  ambiguityGroupSize: number;
  /**
   * Target quantities. `T` is this target's own glyph ink, `T0` the same with clipping
   * neutralised. The two bands hang off `T` because they are properties of THIS target: `S`
   * and `F` are shared per SVG, `T` is not, and under a shared mask a genuine 0.627 collapses
   * to 0.0435. A band on a dilutable quantity is not a band.
   */
  ink: {
    T: InkPass & {
      /** |T intersect S| — glyph ink sharing a device pixel with shape ink. */
      intersectShapes?: number;
      /** |T and not F| — glyph ink absent from the full run, i.e. covered by something opaque. */
      missingInFull?: number;
    };
    T0: InkPass;
  };
}

export interface SvgShape {
  boxScreen: Box;
  strokeWidth: number;
}

export interface SvgRecord {
  nodeKey: string;
  /**
   * The page this SVG was laid out on, 1-based.
   *
   * Carried on the record because it is a fact of the MEASUREMENT. Three rules used to derive it
   * instead — one by looking the SVG's nodeKey up among the BLOCK keys, which never match
   * (`svg:0:1` against `bl:…`), the other two by writing `page: 1` outright. Every finding of the
   * one gating SVG rule therefore claimed page 1, on a fixture that produces findings on pages 2
   * and 3. A page number is the first thing a reader uses to go and look, and it was wrong in
   * every case.
   */
  page: number;
  sourceKey: string | null;
  measurable: boolean;
  /**
   * null when the SVG as a whole was measurable. The collector always sets one or the other, so
   * the key survives a JSON round trip and the receipt schema can keep it required. It stays
   * OPTIONAL in the type because the snapshot validator's negative control removes it, to prove
   * that an unmeasurable SVG without a reason is rejected.
   */
  reason?: EnvId | null;
  viewportScreen: Box;
  /** Overflow on the SVG element itself; `visible` means the text is shown after all. */
  overflow: string;
  /**
   * What is left of this SVG after it and its SVG ancestors have clipped (Snapshot 9, optional);
   * null: none of them clips. Absent: `viewportScreen` and `overflow` decide.
   */
  clipScreen?: Box | null;
  /**
   * True when the SVG root or an element around it inside its page's content area is absolutely or
   * fixed positioned (Snapshot 8, optional; absent means none or not recorded): a screen-only chart
   * in a visually-hidden wrapper lies where its author put it (src/rules/placement.ts).
   */
  outOfFlowAncestor?: boolean;
  /**
   * True when the SVG's viewport lies entirely outside the clip region of an ancestor inside its
   * page's content area that clips it (Snapshot 8, optional; `BlockRecord.clipped`).
   */
  clipped?: boolean;
  textTargetCount: number;
  textTargetsCapped: boolean;
  /**
   * Targets the browser laid out and this tool could not measure — a `<text>` with client rects
   * but no CTM. A real measurement failure: it counts against coverage.
   */
  unreadableTargets: number;
  /**
   * Laid-out text whose painted bounds cannot be proven by the geometry collector. This covers
   * instantiated `<use>` text and paint effects that `getBBox()` explicitly omits (stroke,
   * clipping, masking, filters and paint servers). These remain candidates and therefore make an
   * error rule fail closed through coverage instead of becoming a clean result or false finding.
   */
  unsupportedTargets: number;
  /**
   * Targets the browser never laid out: `<text>` inside `<defs>`, `<symbol>`, `<clipPath>` or
   * `<pattern>`, or under `display:none`. Not drawn, therefore not a target of any rule about
   * what the viewport clips — no candidate, no decline. The distinction is measured through
   * `getBoundingClientRect`, not assumed from the markup.
   */
  notRenderedTargets: number;
  texts: SvgTextTarget[];
  shapes: SvgShape[];
  paths: SvgShape[];
  /** SVG quantities: empty ground, shapes only, full run. */
  inkPasses: { E: InkPass; S: InkPass; F: InkPass };
  /**
   * Whether the ink passes were run at all. False and `inkStable: false` are not the same
   * statement: one says the passes do not exist in this build, the other says they were made and
   * disagreed with each other. A rule that cannot tell them apart reports the wrong reason, and
   * this build reports the first — the pixel oracle is M3 work and is not implemented.
   */
  inkCollected: boolean;
  inkStable: boolean;
}

export interface UriRef {
  nodeKey: string;
  attribute: string;
  rawValue: string;
  resolvedUri: string;
  scheme: string;
  origin: string;
  /** False for candidates the browser never fetched — a `srcset` entry, an unapplied rule. */
  requested: boolean;
  insideDistributionRoot: boolean;
}

export interface ResourceRecord {
  requestedUri: string;
  resolvedUri: string;
  scheme: string;
  origin: string;
  status: number | null;
  bytes: number | null;
  sha256: string | null;
  outcome: "loaded" | "blocked" | "failed";
}

export interface NotMeasured {
  scope: NotMeasuredScope;
  ruleId: string | null;
  reason: EnvId;
  target: { keyType: KeyType; nodeKey: string; sid: string | null } | null;
  /** At least 1. Aggregated: a 2 000-page multi-column document must not produce 10 000 rows. */
  count: number;
  /**
   * Optional observed sub-cause of `reason`, e.g. "script mutated DOM: 3 records before pagination"
   * or "rowSpan > 1 in thead". Human-readable only; `reason` stays the machine-readable code.
   */
  detail?: string;
}

export interface InputIdentity {
  html: string;
  resources: {
    resolvedUri: string;
    status: number | null;
    bytes: number | null;
    sha256: string | null;
    outcome: "loaded" | "blocked" | "failed";
  }[];
  resourcesHash: string;
  browserVersion: string;
  platform: string;
  fontFamilies: string[];
  systemFontIds: string[];
  redirects: { from: string; to: string; status: number }[];
}

/** What laid the document out, and its version. Read it with `layoutSourceOf` (src/core/layout-source.ts). */
export interface LayoutSource {
  engine: LayoutEngine;
  version: string;
}

export interface SnapshotMeta {
  renderer: string | null;
  browserVersion: string;
  /** Snapshot 9. Older snapshots carry `pagedjsVersion` instead. */
  layoutSource: LayoutSource;
  platform: string;
  locale: string;
  inputIdentity: InputIdentity | null;
  freezeSignature: string;
  freezeRetries: number;
  epochCount: number;
  interventions: string[];
}

/** Snapshot 6: authored relations and separately measured image bodies, never wrapper geometry. */
export interface FigureBodyCandidate {
  tag: "img" | "svg" | "table";
  identity: string;
  tableSid?: string;
}
export interface FigureBodyFragment {
  page: number;
  box: Box;
  visible: boolean;
  /** True only when the element or an ancestor is `display: none` and produces zero layout rects. */
  nonRendered?: boolean;
  identity: string;
}
export interface FigureIndex {
  complete: boolean;
  ids: Record<string, number>;
  /** Snapshot 7: legacy HTML a[name] targets, separate because IDs take precedence. */
  namedAnchors?: Record<string, number>;
  figures: {
    sid: string;
    captionSids: string[];
    body: FigureBodyCandidate | null;
    /** Optional authored body candidates when a figure contains multiple responsive variants. */
    bodyCandidates?: FigureBodyCandidate[];
    /** Authored ordering, not an author-intent inference; required for table captions. */
    captionPosition?: "before" | "after" | null;
    bodyFragments: FigureBodyFragment[];
  }[];
  referenceBlocks: { sid: string; references: { href: string; targetId: string | null }[] }[];
}

/** Snapshot 7: source rows and their concrete cell boxes on each printed table fragment. */
export interface TableCell {
  sid: string | null;
  tag: string;
  text: string;
  colSpan: number;
  rowSpan: number;
}
export interface TableRow {
  sid: string | null;
  cells: TableCell[];
}
export interface TableFragment {
  /** Measured on the table and its paginated ancestors, not inferred from its wrapper box. */
  flowReason: "env/multicolumn" | "env/vertical-writing" | null;
  page: number;
  box: Box;
  visible: boolean;
  /** True only when the table or an ancestor is `display: none` and produces zero layout rects. */
  nonRendered?: boolean;
  rows: { sid: string | null; cells: (TableCell & { box: Box; visible: boolean })[] }[];
}
export interface TableIndex {
  complete: boolean;
  tables: {
    sid: string;
    headerRowSids: string[];
    rows: TableRow[];
    fragments: TableFragment[];
    /**
     * A cell has a span this inventory cannot represent (`rowspan="0"`); `rows` and `fragments` are
     * then empty and the table is declined, not the document's other tables (Snapshot 9, optional).
     */
    unsupportedSpans?: true;
  }[];
}

/** One run of the source's text that the PDF does not show, or that could not be judged. */
export interface TextPassage {
  /** The nearest source block. */
  sid: string | null;
  /** At most 80 characters, white space collapsed. */
  text: string;
  /** Full length after normalising. */
  characters: number;
  /** Up to 30 characters that precede it. */
  before: string | null;
  /** Page of the last matched character before it, and of the first one after it. */
  pageBefore: number | null;
  pageAfter: number | null;
}

/** One block whose text the author clipped or positioned. */
export interface TextBlockFact {
  sid: string | null;
  nodeKey: string | null;
  page: number | null;
  /** Page of the last matched character before the block. */
  pageBefore: number | null;
  cut: "box" | "ellipsis" | "line-clamp" | null;
  characters: number;
  missing: number;
  text: string;
}

/**
 * The source's text against the PDF's (Snapshot 9 and Report 7). `textComparisonIssue`
 * (src/core/text-comparison.ts) holds the relations between these fields.
 */
export interface TextComparison {
  method: "reference-print-v1";
  status: "complete" | "partial" | "unavailable";
  /** Set exactly when `status` is `unavailable`. */
  reason: TextUnavailableReason | null;
  detail: string | null;
  characters: {
    /** All visible characters of the source, without `excluded`; the sum of the last five. */
    visible: number;
    /** The part of `visible` in the normal flow. */
    flow: number;
    /** Found in the PDF. */
    matched: number;
    /** In the flow, not in the PDF, confirmed by both readers. */
    lost: number;
    /** Positioned or SVG text that was not found: a warning, never called lost. */
    missing: number;
    /** The readers disagree, or the source changed between the two loads. Every such place is a passage in `unclear`. */
    unclear: number;
    /** Vertical writing, or a font without Unicode values. */
    unread: number;
  };
  excluded: { reason: TextExcludedReason; characters: number }[];
  /** At most 50 passages; `lostTotal` counts all of them. */
  lost: TextPassage[];
  lostTotal: number;
  unclear: TextPassage[];
  unclearTotal: number;
  /** Blocks under an author's clip box. */
  boxed: TextBlockFact[];
  /** Positioned blocks and SVG text. */
  positioned: TextBlockFact[];
  reference: { pages: number; fontScale: number } | null;
}

/** `TextComparison` in a report: every passage names its source range where one is known. */
export interface DocumentTextComparison extends Omit<TextComparison, "lost" | "unclear"> {
  lost: (TextPassage & { source: SourceRef | null })[];
  unclear: (TextPassage & { source: SourceRef | null })[];
}

export interface Snapshot {
  schemaVersion: number;
  meta: SnapshotMeta;
  source: {
    map: Record<string, SourceRef>;
    parser: string;
    complete: boolean;
    injectedAttribute: "data-bl-sid";
    collisionChecked: boolean;
    /**
     * Exact original-source leaves from a verified producer, keyed by the injected input
     * address. `map` above always remains the inspected input artefact's map.
     */
    originalMap?: Record<string, SourceRef>;
    /** Multiple original leaves for one output address are kept explicit, never selected. */
    originalAmbiguity?: Record<string, SourceRef[]>;
    input?: {
      identityStatus: "verified" | "declared" | "unknown";
      rawBytesSha256: string | null;
      byteLength: number | null;
      encoding: "utf-8" | null;
      complete: boolean;
    };
    /** Digest inventory for original producer inputs. It contains no source bytes. */
    files?: readonly {
      file: string;
      sha256: string;
      byteLength: number;
      role: "authoring" | "dependency" | "asset";
    }[];
    provenance?: {
      binding: "producer-bound" | "declared" | "unavailable";
      copyIntegrity: "verified" | "unavailable";
      sourceRole?: "exact-original-range" | "verified-container-only" | "declared-matching-bytes" | "unknown";
      producerId?: string | null;
      receiptHash?: string | null;
      /** Bound executable and canonical producer-option digests, never code or options bytes. */
      codeSha256?: string | null;
      optionsSha256?: string | null;
      diagnostics: string[];
    };
  };
  /** Absent on stored Snapshot 5: enabled figure rules explicitly decline the unknown inventory. */
  figureIndex?: FigureIndex;
  /** Observed sub-cause when a live run withheld `figureIndex`; carried into the decline detail. */
  figureIndexDecline?: string;
  /** Legacy snapshots lack this inventory; enabled table checks decline, never guess. */
  tableIndex?: TableIndex;
  pages: PageRecord[];
  blocks: BlockRecord[];
  textLines: TextLine[];
  textRuns: TextRun[];
  /** The inline footnotes of the document (Snapshot 9, optional; absent means none, or not recorded). */
  footnotes?: InlineFootnotePart[];
  svg: SvgRecord[];
  uriRefs: UriRef[];
  resources: ResourceRecord[];
  notMeasured: NotMeasured[];
  /** The source's text against the PDF's (Snapshot 9, optional). Absent: not compared, no claim. */
  textComparison?: TextComparison;
}

export interface Measurement {
  value: number;
  threshold: number;
  unit: string;
  /** Population calibration is not established. Limited human evaluation is separate evidence. */
  calibrated: false;
  proofSource: ProofSource | null;
}

export interface StableTargetIdentity {
  status: "unique" | "ambiguous" | "unavailable";
  value: string | null;
  candidates: string[];
  identityContract?: "logical-source-value-v1";
  canonicalization?: "canonical-node-v1";
  authorAnchorSha256?: string;
  semanticSha256?: string;
}
export interface TargetInventory { complete: boolean; omittedCount: number; reason: string | null; }
export interface DocumentFontIdentity {
  diagnostic?: "css-source" | "source-inventory" | "cdp-readback" | "system-or-fallback";
  status: "verified" | "unavailable";
  complete: boolean;
  fonts: { resource: string; sha256: string }[];
  actualFamilies?: string[];
  method?: "captured-css-fonts-and-cdp-custom-glyphs-v1";
  reason: "fonts/actual-byte-identity-unavailable" | null;
}
export interface DocumentRevision {
  status: "verified";
  adapter: "host-local-git-v1";
  repositoryId: string;
  projectId: string;
  head: string;
  tree: string;
  workingTreeSha256: string;
  capturedSourcesSha256: string;
  codeSha256: string;
  optionsSha256: string;
  observedAt: string;
}
export interface FindingRemediation {
  readonly advice: string;
  readonly tested: boolean;
}

export interface Finding {
  /** Canonical run-local identifier; `fingerprint` remains the cross-run stable projection. */
  runFindingId: string;
  fingerprint: string;
  stableIdentity: StableTargetIdentity;
  recheck?: { status: "required"; reason: "repair-requires-compatible-positive-measurement"; identityContract: "logical-source-value-v1" };
  ruleId: string;
  severity: Severity;
  /** `layout/half-empty-page` only. An experimental threshold never moves an exit code. */
  experimental: boolean;
  message: string;
  document: string;
  /** Presentation only. NEVER part of the fingerprint — a page number is a layout product. */
  page: number;
  target: {
    keyType: KeyType;
    nodeKey: string;
    sid: string | null;
    /**
     * The collector's index of the record `nodeKey` names, not its rank among the printed pieces: a
     * paragraph moved whole, its copy left beside the page as record 0, is judged on record 1. It
     * stays raw because evidence binding finds the record by (sid, fragmentIndex) and target
     * evaluations are unique per (sid, fragmentIndex); a printed rank would point at the copy.
     * Never part of the fingerprint.
     */
    fragmentIndex: number;
    boxScreen: Box | null;
    renderBox?: Box & { pageWidth: number; pageHeight: number; coordinateSystem: "css-page-top-left" };
  };
  source: SourceRef | null;
  measurement: Measurement;
  ambiguity: { groupSize: number; resolvable: false } | null;
  evidence: { ref: string | null; bindsFinding: boolean };
  /** Source/actionability truth, present since report schema 4; scalar `source` remains the legacy projection. */
  originalSource: {
    status: "verified" | "declared" | "ambiguous" | "unavailable";
    role: "exact-original-range" | "verified-container-only" | "declared-matching-bytes" | "unknown";
    location: SourceRef | null;
    /** Digest for `location.file`, present only when the exact original leaf is inventory-bound. */
    integrity: { sha256: string; byteLength: number; role: "authoring" | "dependency" | "asset" } | null;
    candidates: SourceRef[];
  };
  actionability: "actionable" | "recheck-required" | "unknown-source";
  /** Machine-actionable remediation advice with empirical test verification status. */
  remediation?: FindingRemediation;
}

export interface EvaluationMeasurement {
  name: string;
  value: number | boolean | string | null;
  unit: string | null;
  operator: "<" | "<=" | ">" | ">=" | "=" | null;
  threshold: number | boolean | string | null;
}

/** An actual per-target rule decision, including healthy and declined targets. */
export interface TargetEvaluation {
  stableIdentity?: StableTargetIdentity;
  evidenceBound?: boolean;
  ruleId: string;
  semanticsVersion: "rule-decision-v1";
  targetRef: Finding["target"];
  /** Distinguishes multiple independently judged occurrences at one concrete target address. */
  occurrenceKey?: string;
  /** Count carried by one explicitly unaddressable aggregate, otherwise exactly one. */
  targetCount?: number;
  status: "measured" | "not-measured" | "excluded" | "not-applicable";
  /** False for a real target inventory row outside this rule's historic coverage candidates. */
  countsTowardCoverage?: boolean;
  /** Written only when the target is not visible on its page, an SVG text when part of it is not (Report 7, optional). */
  targetPainted?: false;
  reason: string | null;
  measurements: EvaluationMeasurement[];
  predicate: { connective: "all" | "any" | "single"; violated: boolean | null };
}

export interface InfraEvent {
  kind: InfraEventKind;
  detail: string;
  measured: Record<string, unknown> | null;
}

export interface Evidence {
  key: string;
  page: number;
  path: string;
  origin: EvidenceOrigin;
  pdfConformance: "verified" | "unverified";
  conformance: {
    marksMatched: number;
    marksTotal: number;
    maxDxMm: number;
    maxDyMm: number;
    sdDyMm: number;
    /**
     * The value `maxDyMm` is a residual around. Reported because the residual alone cannot
     * distinguish "the marks sit where the DOM says" from "the marks all sit in the same wrong
     * place": under a uniform vertical displacement the residual is 0 for any displacement.
     */
    referenceDyMm: number;
  } | null;
  overlayCheck: {
    styleViolations: number;
    /**
     * Pixels only the overlay explains: they differ from the baseline and from its second
     * rasterisation. -1 when the pages are not comparable (page count or dimensions differ).
     */
    rasterDiffPx: number;
    removed: boolean;
    /**
     * Report 6, optional. Marked against baseline before the noise check; present when the pixel
     * comparison ran. Above `rasterDiffPx` when the rasteriser's own noise excused pixels. -1 when
     * the pages are not comparable, as for `rasterDiffPx`.
     */
    unattributedDiffPx?: number;
    /**
     * Report 6, optional. Baseline against its second rasterisation; present when one was made.
     * -1 when the two are not comparable, as for `rasterDiffPx`.
     */
    baselineSelfDiffPx?: number;
  };
  bindsFinding: boolean;
  unplacedMarks?: { sid: string; side: "start" | "end"; reason: "fragment-outside-page" }[];
  /** Bytes actually written by this run. Absent on legacy/imported evidence. */
  integrity?: {
    sha256: string;
    byteLength: number;
    widthPx: number;
    heightPx: number;
    coordinateSystem: "raster-pixels-top-left";
    dpi: number;
  };
}

/** The selected PDF from the same acquisition; never an address in a separately shipped PDF. */
export interface DocumentRenderArtifact {
  kind: "diagnostic-pdf";
  path: string;
  sha256: string;
  byteLength: number;
  inputHtmlSha256: string | null;
  withEvidenceOverlay: boolean;
  relation: "same-acquisition";
  delivery: "not-asserted";
}

export interface DocumentEvidenceCoverage {
  required: boolean;
  status: "complete" | "partial" | "unavailable" | "not-requested";
  expectedPages: number;
  writtenPages: number;
  boundPages: number;
  reason: "evidence/required-page-binding-incomplete" | null;
}

/** Host consumer's measured binding to an archive and, separately, a delivery readback. */
export interface DocumentDeliveryBinding {
  schemaVersion: 1;
  scope: "document-and-loaded-resources";
  status: "available" | "unavailable";
  level: "local-package-bound" | "delivery-verified" | null;
  archive: { sha256: string; bytes: number; memberCount: number } | null;
  coveredMembers: { logicalPath: string; role: "document" | "resource"; member: string; sha256: string; bytes: number }[];
  omittedMembers: { member: string; sha256: string; bytes: number }[];
  reasons: string[];
  witness: {
    channel: "gumroad-seller-attachment";
    productId: string;
    fileId: string;
    observedAt: string;
    archiveSha256: string;
    kind: "seller-attachment-readback";
  } | null;
}

export interface RuleCoverage {
  candidates: number;
  measured: number;
  notMeasured: NotMeasured[];
  /** Sum of `notMeasured[].count`. The invariant uses this, never `notMeasured.length`. */
  notMeasuredCount: number;
  coverage: number | null;
  floor: number;
  ok: boolean;
  /** The user asked for this rule by name (Report 7, optional). */
  requested?: true;
}

export interface DocumentSourceBinding {
  /** Input-artifact identity. Raw source bytes are deliberately never projected. */
  input: NonNullable<Snapshot["source"]["input"]>;
  /** Current producer capability and integrity metadata, without the private receipt or source. */
  provenance: NonNullable<Snapshot["source"]["provenance"]>;
  /** Digest inventory of original source leaves; only entries here can support verified originals. */
  files: readonly { file: string; sha256: string; byteLength: number; role: "authoring" | "dependency" | "asset" }[];
}

export interface DocumentReport {
  /**
   * The language the type/ rules checked this document's text in (since 0.12.0; additive). Under
   * locale `auto` it comes from the root `<html lang>`, else the de-DE fallback with a `note`.
   * Absent when no snapshot was measured or the caller passed no locale to the engine.
   */
  locale?: DocumentLocale;
  fontIdentity?: DocumentFontIdentity;
  path: string;
  revision?: DocumentRevision;
  comparisonScope?: { projectId: string; documentId: string; scenario: "document-print" };
  targetInventory?: TargetInventory;
  renderArtifact?: DocumentRenderArtifact;
  deliveryBinding?: DocumentDeliveryBinding;
  evidenceCoverage?: DocumentEvidenceCoverage;
  inputIdentity: InputIdentity | null;
  /** Full typed request outcomes retained when acquisition withdraws an invalid snapshot. */
  resources?: ResourceRecord[];
  /** Public canonical source-binding projection for report consumers. */
  sourceBinding: DocumentSourceBinding;
  verdict: RunVerdict;
  exitReason: string | null;
  pages: number;
  coverage: Record<string, RuleCoverage>;
  findings: Finding[];
  notMeasured: NotMeasured[];
  infrastructure: InfraEvent[];
  evidence: Evidence[];
  evaluations: TargetEvaluation[];
  /** The source's text against the PDF's (Report 7, optional). Absent: not compared, no claim. */
  textComparison?: DocumentTextComparison;
}

export interface ReportEnvironment {
  browserVersion: string;
  platform: string;
  rendererPath: string | null;
  rendererPresent: boolean;
  /** Report 7. Older reports carry `pagedjsVersion` instead. */
  layoutSource: LayoutSource;
  rasterizer: Rasterizer | null;
  /** Mandatory once `rasterizer` is set. Read from what the loaded rasteriser reports. */
  rasterizerVersion: string | null;
  textPositionExtractor: { name: string; version: string; license: string } | null;
  fontFamiliesResolved: string[];
  locale: string;
}

export interface ReportConfig {
  contractVersion: 1;
  /**
   * The JSON configuration file the run read: `origin` "cli" for `--config`, "discovered" for the
   * nearest `breaklint.config.json` between the working directory and the repository root; `path`
   * is relative to the working directory and never names a directory outside it (otherwise the
   * file name alone, with `redacted: true`). Null when no file was read. Absent in reports written
   * before 0.12.0. Not part of `effective` or `fingerprint`.
   */
  file?: { path: string; origin: "cli" | "discovered"; redacted?: true } | null;
  /**
   * What absolute paths in the documents were resolved against: each document's own folder, or one
   * site folder (Report 7, optional). Like `file`, not part of `effective` or `fingerprint`.
   */
  documentRoot?: "document-folder" | "site-root";
  fingerprint: string;
  profile: ProfileName;
  profileSource: ConfigSource;
  failOn: FailOn;
  activeRules: string[];
  disabledRules: string[];
  coverageFloors: { ruleId: string; default: number; effective: number; source: ConfigSource }[];
  effective: EffectiveConfig;
  sources: Record<string, ConfigSource>;
  interventions: string[];
  sourceMapInjection: boolean;
  evidenceBinding: boolean;
  network: { mode: NetworkMode; allowed: string[]; blocked: number };
}

/**
 * One stated cause of the run's exit code (since Report 6). `summary.exitReasons` lists every cause that
 * contributes, strongest verdict first: the entries whose `verdict` equals `runVerdict` decided the
 * exit code; later entries are causes that stand behind it (for example error findings under an
 * exit-4 coverage shortfall) and decide the exit once the stronger cause is gone. Empty exactly
 * when the run is clean.
 */
export interface ExitReason {
  /** Stable machine code: `infrastructure/<event kind>`, `coverage/<cause>` or `gate/<severity>`. */
  code: string;
  /** The verdict this cause produces on its own. */
  verdict: Exclude<RunVerdict, "clean">;
  /** The exit code of that verdict. */
  exitCode: 1 | 2 | 3 | 4;
  ruleId: string | null;
  document: string | null;
  /** Events, unmeasured applicable candidates, unbound pages or gating findings behind the cause. */
  count: number;
  detail: string;
  /** A reading hint, not a tested repair. */
  hint: string;
}

export interface ReportSummary {
  error: number;
  warn: number;
  info: number;
  experimental: number;
  suppressed: number;
  ambiguousGroups: number;
  /**
   * The severity of the findings that reach the configured gate (`failOn`), whatever verdict
   * decided the run. Since Report 6 it is set under `infrastructure` and `insufficient-coverage`
   * too, so errors behind an exit 3 or 4 stay visible; `exitReasons` says which cause decided.
   * Reports 4 and 5 set it only when the finding gate decided the verdict.
   */
  gateTriggeredBy: "error" | "warn" | null;
  /** What the finding gate *would* have said under `failOn: warn`. */
  gateCandidate: "error" | "warn" | null;
  /** Since Report 6: every cause of the exit code, in verdict precedence. Absent on Reports 4 and 5. */
  exitReasons?: ExitReason[];
}

export interface Report {
  schemaVersion: number;
  profileKind: "document";
  /** Caller-supplied current-run identity; legacy callers receive the explicit unbound sentinel. */
  runId: string;
  mode: ReportMode;
  source: ReportSource;
  /** Both paths run through one rule module and one reporter module. This says which. */
  chain: "v1-rule-and-reporter-chain";
  tool: { name: string; version: string; commit: string | null };
  runVerdict: RunVerdict;
  exitCode: 0 | 1 | 2 | 3 | 4;
  startedAt: string;
  durationMs: number;
  inputsFound: number;
  pagesAnalysed: number;
  rulesRun: number;
  measuredRules: number;
  environment: ReportEnvironment;
  config: ReportConfig;
  documents: DocumentReport[];
  findings: Finding[];
  /**
   * Legacy Reports 4 and 5 only: a byte-identical flattened copy of `documents[].evaluations`.
   * Since Report 6 it is not written; read `documents[].evaluations` (see `reportEvaluations`).
   */
  evaluations?: TargetEvaluation[];
  summary: ReportSummary;
}

/**
 * Reserved P4 contract. It deliberately cannot masquerade as `Report`: a screen capture has a
 * route, viewport and DOM artifact instead of Paged.js/PDF/page counters. `checkPage` supplies
 * the concrete producer in P4.
 */
export interface ScreenReport {
  schemaVersion: 4;
  profileKind: "screen";
  runId: string;
  runVerdict: RunVerdict;
  exitCode: 0 | 1 | 2 | 3 | 4;
  scope: { projectId: string | null; documentId: string | null; scenario: string; viewport: { width: number; height: number; deviceScaleFactor: number } };
  artifact: { kind: "dom-capture"; domSha256: string | null; url: string; buildStatus: "bound" | "declared" | "unknown" };
  targetInventory: { complete: boolean; omittedCount: number; reason: string | null };
  evaluations: TargetEvaluation[];
  findings: Finding[];
  infrastructure: InfraEvent[];
}
