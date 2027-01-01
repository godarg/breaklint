# Limits by release: the detailed record

This is the maintainers' release-by-release record of limits, kept as it was written for each
version. It is history and evidence, not the current list: what holds now, in user terms, is
[`docs/known-limits.md`](../docs/known-limits.md); the argument for the error-rule boundary is in
[`burden-of-proof.md`](burden-of-proof.md).

## Source-bound 0.5.0 limits

The expanded robustness review is **partial**. Real Digital Product Studio inputs and independent third-party template groups were exercised, but not all admitted candidates paginated successfully. Some W3C/Alice candidates stop with DOM/PDF divergence, pagination residue or source-order mismatch. These are nonmeasurement results. Version 0.5.0 does not claim a complete broad-template robustness pass or increase calibration/trust status.

The 0.5.0 screen profile measured only the **currently visible viewport rectangle**, including when a full-page screenshot was requested (in 0.11.0, `output.screenshot: "full-page"` measures full-document targets in `css-document-pixels`, while `"viewport"` retains viewport-only scope). Authored scroll containers and intentional overlays use named exceptions. Source binding is a verified host-build container when supported, not a JSX line-level source map. Screen reports have no automatic `resolved` repair-comparison path.

Document repair comparison is limited to preserved, unambiguous author anchors, a compatible complete document set, verified local Git continuity and captured actual font identity. Page-only findings remain unmatchable; system/fallback font identity and reduced or absent measurements prevent a repair claim. CSS resources must be captured as dependency/asset inputs; the host's authoring documents are not a resource allowlist.

The real Studio repair attempt was performed by an independent agent. No fresh human usability trial, two-week field trial or measured long-term time saving is claimed. The technical surface gate and visual agent review do not replace the separate human surface ledger.


## 0.6.0 limits


**A per-fragment applicability decision can be silent about a property of the whole element.**
`layout/unbreakable-block-too-tall` skipped every fragment after the first and therefore compared
the height of a *piece* against the page. Measured on 2026-09-18: a six-page `break-inside: avoid`
section came back `clean` at exit 0, fragment 0 reading 596.36 px against a 680.31 px page. That
particular rule now sums its fragments. The **class** is not closed: every rule in this registry
decides applicability per fragment, and any future rule whose quantity belongs to the element
rather than to the piece can repeat this. There is no gate that detects the shape; what caught this
one was a red control that had quietly stopped being red.

**How often oversized `break-inside: avoid` blocks occur in real documents is not measured.** The
repair is arithmetically correct and conservative, but its frequency in the field is unknown, so
how much this changes in practice for a given project is unknown too. A project that sees a new
`error` after upgrading is seeing a block that never fitted; that is all this version claims.

**A two-fragment split is measured but never reported, and that is a proof obligation.** Paged.js
does not fragment natively — it produces two DOM elements — so `box-decoration-break` does not
apply here at all. What strips decoration at a split is Paged.js' own stylesheet, and it unsets
`margin` and `padding` on `[data-split-from]`/`[data-split-to]` but **not** `border`, and without
`!important`. A bordered block that is split therefore carries its border height once per fragment,
and an author rule with `!important` padding does the same — so two fragments can sum above the
page for a block that fitted unsplit. From three fragments on that cannot happen: an intermediate
fragment fills an entire content box and there is content before and after it, so the block is
taller than one page by construction. **The residual gap is a block split into exactly two
fragments whose real height does exceed the page: it is not reported, and the value recorded for it
is the first fragment's box rather than the sum** — exactly as in 0.5.0, and stated here because a
reader of the summed-height paragraph above would otherwise assume the sum is recorded everywhere. The residual risk
in the other direction is a block with borders thicker than the content of its own outer fragments,
which would have to be several tens of pixels per edge.

**The boundary is the content box of the page the block was laid out on.** Comparing against the
largest content box in the document was tried and is worse: in a document with a named landscape
page it raises the bar for every block on the portrait pages and hides real ones. What is observed
is that this block did not fit unbroken on this page, and that is what the finding says — it no
longer claims anything about pages it did not measure. A block that would have fitted on a
differently sized page elsewhere in the document is still reported, because it still broke its own
`break-inside: avoid` where it was.

**`kill(pgid, 0)` answering `EPERM` is read as indeterminate, not as failure.** Measured on darwin
25.6.0, macOS answers `EPERM` transiently for a process group this process created and owns while
that group is being torn down — 8 of 20 acquisitions, every one followed within 10 ms by `ESRCH`
with the descendant dead. The producer cleanup therefore retries inside its existing bounded
deadline instead of failing on the first sample. What this does NOT establish is the kernel reason
for the answer; the behaviour is measured, not explained, and it was measured on one platform and
one version. An `EPERM` that outlives the deadline still fails the acquisition. The retry itself
and the deadline-expiry failure have **no test**: both live in closures that only run when the
environment produces `EPERM`, which is not deterministic. What is pinned is the errno truth table.

**The 40-document corpus behind the `layout/half-empty-page` default is not in this repository.**
The 37-of-40 figure was measured on a corpus constructed for that purpose during the same work, and
it is not admitted here, not hashed here and not reproducible from this repository. Every place that
cites the number says "a corpus constructed for this purpose"; this paragraph says the rest of it.
The decision it supports is reversible by configuration and moves no exit code either way, which is
why it was taken on that evidence — the same standard would not have been enough for a gating rule.

## 0.7.0 limits

**In 0.7.0, `body { column-count: 1 }` could end `clean` over a PDF that lost most of its content.**
`column-count: 1` or `columns: 1` on `body` makes the body a multi-column container, and Paged.js
then lays its pages out inside it. Measured by
independent verifications of this release cycle: the produced PDF was missing most of the
document's content — in one run it held one page and about half the words — while the run
reported its pages as measured and ended `clean`, exit 0. In 0.8.0, a computed print `column-count`
or `column-width` on `body` ends exit 3 before the source can be called clean. This refuses even
one-column bodies because Paged.js may create its own pagination columns inside them. It is a
guard against this known failure mode, not a general multicolumn completeness proof.

**In 0.7.0, a `display: contents` heading split at a page break could lose its continuation.**
Paged.js does not carry the rest of such a heading to the next page: measured by an independent
verification of the 0.7.0 cycle, 17 of the heading's
89 words were printed, and the run ended exit 0. In 0.8.0, any nonempty heading with computed
print `display: contents` ends exit 3, including headings that would have fit. The guard names the
style; it does not attempt to reconstruct missing text after pagination.

**Nothing printed in a page margin box is measured by any block, line or page rule.** Paged.js
implements `position: running(...)` by deep-cloning the element into the margin box of every page,
and `position: fixed` by cloning it into every page box; both clones keep the injected source id.
The collector used to gather blocks from the whole `.pagedjs_page`, so every clone became one more
"fragment" of its source block. Measured on 2026-09-24 with Paged.js 0.4.3: a six-page document
with a one-line running title and an eight-line side running element carried seven records per
element and reported ten `layout/widow` and `layout/orphan` warnings, every one about a clone; under a running header,
the blank page a `break-before: recto` inserts was not blank, both of its boundaries came out
`overflow`/`forced` instead of `parity`, it drew a `layout/orphaned-continuation-page` finding, and
every page was anchored to the header, so three `layout/half-empty-page` findings on three pages
shared one fingerprint. An earlier repair of the one symptom that could fail a build —
`layout/unbreakable-block-too-tall` summing the clones — decided flow membership in that rule by
coordinates, and that test also discarded every fragment of a full-bleed block (see below).

The snapshot, the collector and the evidence overlay now all keep only source blocks inside a
page's content area, `.pagedjs_pagebox > .pagedjs_area`. That area holds the page content **and the
footnote area**: footnotes stay part of the page they are printed on, as before. It is an inclusion
test on the page structure rather than an exclusion by class name, so author markup that happens to
carry a `pagedjs_margin` class does not leave the flow, and a page with no content area stops the
run (exit 3) instead of being measured as empty. What that leaves unmeasured, stated because no rule
reports it:

- **Margin-box content.** A widow, an oversized block or an unfilled band inside a running header or
  footer is not judged. Generated margin content (`@top-center { content: "…" }`) never was.
- **A running element keeps exactly one record**: the in-flow original Paged.js leaves in the page
  content with an inline `display: none`. Snapshot 9 retains each block's computed `display` and how
  many margin-box copies of it Paged.js printed (`marginCopies`), so the block rules that could
  select the original — `layout/unbreakable-block-too-tall`, `layout/heading-at-page-bottom`,
  `type/excessive-word-spacing` — record it as `excluded` with the reason
  `rule/target-in-margin-box`, outside the coverage base, and never as measured. Until this repair
  it counted as measured at 0 px, and a document whose only avoid block was a running element
  reported full coverage for a check that looked at nothing. An element the author hid
  (`display: none`, no margin copies), or one inside a hidden subtree or a closed `<details>`, is
  `rule/target-not-rendered`. The type rules still read a running element's source text once,
  attributed to that hidden position, where there is no box for evidence to mark. A page is
  anchored to its first rendered block, so the hidden original never anchors one.
- **A `display: contents` block is judged by what it prints, never by its zero box.** It generates
  no box of its own while its text and children are laid out. `layout/unbreakable-block-too-tall`
  asks about a box, and `break-inside` does not apply to an element without one, so such a block is
  `not-applicable` with the reason `rule/target-generates-no-box`, outside coverage; its children
  are candidates in their own right. (An unreleased intermediate state declined it against
  coverage instead, and a key/value grid whose `li` items were flattened with `display: contents`
  under a print rule `li { break-inside: avoid }` ended exit 4 with twelve declines, where it had
  ended exit 0.) An
  image-only `display: contents` figure is the same case, not an unrendered one.
  `layout/heading-at-page-bottom` places such a heading, and a block below it, by its visible line
  boxes; with no visible line but recorded lines it is excluded as `rule/target-not-visible`, and
  with no line or unrecorded lines it is declined as `env/invalid-measurement`, counted.
  `type/excessive-word-spacing` reads the visible lines of every block: lines that are all
  invisible are `rule/target-not-visible`, a block with no line at all (empty, or image-only) is
  `rule/no-text-lines`, and lines the snapshot did not record are declined as
  `env/invalid-measurement` — never a measurement of factor 0.
- **A box of zero by zero is not by itself "not rendered".** A block counts as not rendered only
  when the snapshot shows nothing printed from it: `display: none`, or recorded lines none of which
  is visible (an element inside a hidden subtree or a closed `<details>` has no line box). A
  zero-size block that is neither — `width: 0; height: 0; overflow: visible` prints its text
  outside the box, or its lines were not recorded — is placed by its visible lines where the rule
  reads positions (`layout/heading-at-page-bottom`, and the continuation rule's flow), measured
  from its lines by `type/excessive-word-spacing`, and declined as `env/invalid-measurement`,
  counted, by `layout/unbreakable-block-too-tall`, whose question is the height of a box that
  printed nothing of its own. A line is visible when any text on it is: visibility is read from
  each text node's element, so `p { visibility: hidden } span { visibility: visible }` prints and
  is measured. What remains: `layout/unbreakable-block-too-tall` still reads the BLOCK's own
  visibility, so a hidden block with a visible descendant is excluded there as not visible.
- **A split block is judged at the first fragment that printed.** `layout/unbreakable-block-too-tall`
  takes the block's lead fragment to be the first one laid out with a box of its own and visible,
  joined by source id; earlier fragments are recorded `not-applicable` as
  `rule/fragment-not-rendered`. Measured on 2026-09-25 with hostile documents: a script that set
  `display: none` on only the first fragment of a four-page avoid block, or marked it as a note and
  moved it into the footnote area where it has no box, hid the whole block (exit 0, where the base
  reported it at exit 1), because the later fragments were skipped as continuations of an excluded
  candidate. What remains: a script that hides EVERY fragment hides the block, which is then also
  not printed; a script that changes the first printed fragment's own `break-inside` changes the
  question the rule asks; and a two-fragment block whose first fragment is hidden is judged by the
  second fragment's box alone, as every two-fragment block is (see the rule page).
- **A `position: fixed` element is not measured at all.** Paged.js removes it from the flow, so there
  is no in-flow original, and its per-page clones are outside the content area. (An element whose
  `position: fixed` is an INLINE style is not recognised by Paged.js at all: it stays in the flow,
  is measured there, and is painted at the viewport origin, where its evidence marks cannot be
  placed.)
- **Markup that reproduces the page structure inside a running element comes back into the flow.**
  The test asks whether an element has an ancestor that is the area child of a page box. A running
  element whose own markup contains `<div class="pagedjs_pagebox"><div class="pagedjs_area">` makes
  its descendants pass that test in every margin-box clone, so they are measured once per page again
  — the pre-repair behaviour, with its false `layout/widow` findings and shared fingerprints, for that markup only.
  It cannot hide flow content from measurement: that would need an element of the real content area
  to lose the ancestor it has. A class name alone (`pagedjs_area` without the page-box parent) does
  not pass the test.
- **Inline SVG inside a margin box is still collected once per page, and SVG text there stops the
  run.** The SVG collector still reads the whole page, so a running element that contains an SVG
  contributes one SVG record per page, all with one key. When that SVG carries `<text>` and the
  element repeats on two or more pages, every clone carries the same injected target id,
  `svg/text-overflows-viewport` sees one target evaluated twice, and its accounting invariant ends
  the run `checker-crashed` (exit 3). Measured on 2026-09-24 on a three-page document with a
  running logo; it predates the flow repair above and is not changed by it.
- **Footnotes are in the flow, but a document with footnotes does not reach the rules.** Measured on
  2026-09-24 with the real paginator: a block footnote moved into the footnote area is recorded on
  its page and is an edge of that page's flow, and the source-id check accepts its position after
  the page content (`tests/live/breaks.test.ts`). The production run stops before any rule, though:
  Paged.js gives each footnote call an `href` built from the paginator's per-run random `data-ref`,
  the paired control run reads that as a changed resource, and the run ends
  `injection-interference` (exit 3). That holds for block and inline footnotes alike, before this
  repair and after it. Before it, a block footnote already stopped the run one step earlier, at
  the source-id order check. Lifted in 0.13.0 (`src/paginate/footnotes.ts`): the comparison leaves out
  the link of a call that Paged.js itself drew and whose note is found whole, and compares every other
  address at its own element. A note that shows less in the footnote area than it did in the text, lost
  its number there, or is printed twice ends with exit 3.
- **The control run compared only the set of addresses, and no ids.** A script that exchanged two links
  or images between the two runs, or changed an id, could end clean. Closed in 0.13.0 for every document:
  addresses are compared element by element, ids where the source, a link or the element's own source id
  gives them a meaning.

**The source-id integrity check reads the order of the flow; copies outside it are checked for
identity, presence and the signature of the Paged.js step that put them there, not for order.**
Paged.js puts three kinds of copies out of source order: a running element's clones in the margin
boxes (which come before the content area in every page box), a block footnote in the footnote area
(after the page content) and a `position: fixed` clone at the head of every page box. The check used
to read every source id in the document in document order, so a running title that was not the
first element of the source — a heading before it, or a section around it — ended the run
`checker-crashed` (exit 3). What still fails the run: any attribute change of a reserved id,
anywhere; an unknown id, in the flow or out of it; an expected id that is nowhere; a flow whose
order differs from the source; an id found only in margin boxes, without the in-flow original every
running element keeps; an id in the footnote area outside an element Paged.js marked as a note
(`data-note="footnote"`); and an id in a page box that is not on every page, sits after the page's
content area, or also occurs in the flow — none of which Paged.js produces for a `position: fixed`
element. Each of those is an element a script moved out of the flow. What the signature cannot
tell apart is a script that reproduces it exactly — marks an element as a note before Paged.js moves
it, or clones it into the head of every page box and removes the original.

**Evidence marks follow the same boundary, and three kinds of page still cannot bind.** The overlay
places no mark on a margin-box or page-box clone: no finding can target one, and requiring a mark
for it left every page of a document with a running header unbound, so that the default run
(evidence binding on) ended exit 4 — measured on 2026-09-24 before this repair, with 24 unplaced
marks on a six-page document with two running elements. A fragment that bleeds into the side margin
is marked where it is printed, inside the page box; before this repair all 212 marks of a full-bleed
document were refused; measured after it, every one of the 212 is laid out exactly where the overlay
recorded it and inside the page box. Whether the PDF text layer then returns each mark at that
position can only be checked on a browser whose PDF carries the marks: the Chromium 141 build these
repairs were developed on writes a PDF with no mark in it at all, in the margin or not, so that
half is established by the live suite on current Chrome in CI and nowhere else. What does not bind,
and so ends a run with evidence binding on at `insufficient-coverage` (exit 4):

- a page whose flow contains a fragment pulled ABOVE or below the content box (a negative top
  margin, content hanging past the column): down the page a mark must lie inside the content box,
  so that mark is refused, and a fragment with no mark on its page leaves the page unbound. The
  bound is a conservative choice, not a measured necessity: the marks hang in Paged.js'
  multi-column fragmentainer, and on Chromium 141 a mark positioned above or below it printed at
  its DOM position; the vertical bound was kept rather than rely on that for every browser;
- a page carrying a footnote-area block, for the same reason (the footnote area lies below the
  content box); since 0.13.0 a Paged.js note has marks of its own in that area;
- **a page with no source block at all, such as the blank page a `break-before: recto` inserts.**
  A page binds only on marks it carries (`src/render/evidence.ts`), and required evidence is
  complete only when every page binds (`src/core/engine.ts`), so every document with a
  parity-blank page ends exit 4 under evidence binding, with or without running elements. That is
  the evidence contract as it stands, read from the code; the margin-box repair did not change it.

**A page is anchored to the first block that starts on it.** A block that spans pages — `<main>`,
`<article>`, a section, a full-bleed block — has a fragment on every page it covers, and as an
ancestor it comes first in document order, so it used to anchor every one of those pages: the page
findings on them shared one fingerprint. Now the first block whose first fragment is on the page
anchors it. Only a page on which nothing starts — the middle of a single block taller than a page —
falls back to its first continuing block, and two such pages of the same block share an anchor. A
wrapper that starts on page 1 still anchors page 1, keyed by its author id or, without one, by the
signature of all its text, so without an id that page's fingerprint follows any edit inside the
wrapper.

**Flow membership is decided by page structure, never by coordinates, so a fragment that bleeds
into the margin still counts.** `layout/unbreakable-block-too-tall` sums every record carrying the
element's source id. A coordinate test ("a real fragment starts inside the content box") cannot tell
a margin box from a fragment that bleeds into the margin: measured on 2026-09-24, a
`break-inside: avoid` block with negative side margins had all six fragments at x = 18.91 against a
content box at x = 56.69, the filter discarded every one of them, the first fragment (335.81 px
against 340.16 px) was measured instead of the 1865.61 px sum, and the document came back `clean`.
It is reported again.

**Fragments are correlated by authoring-source id, and a split block that cannot be correlated is
declined, not measured on one piece.** A split block whose fragments carry no `sid` — every block of
a `--no-source-map` run, or an element a script created — has nothing to join its fragments by, and
neither has one whose sid does not account for exactly the fragments the snapshot counted.
`layout/unbreakable-block-too-tall` used to measure the first fragment of such a block, which
compares a piece with the page and can call a six-page block clean. It now declines it as
`env/invalid-measurement`, which counts against the rule's coverage floor: the run ends
`insufficient-coverage` (exit 4) rather than `clean`. An unsplit block without a sid is the whole
block and is still measured. In a `--no-source-map` run a split block does not reach the rule today:
measured on 2026-09-24, the sid-less source join refuses it first (`checker-crashed`, exit 3). The
decline is what remains once that join can join fragments.

**Naming an off-by-default rule in a config file turns it on, even with only options.** `rules` is
read as "the caller has an opinion about this rule": `false` disables, anything else enables, and
that includes an options object such as `{ "layout/half-empty-page": { "minNetFill": 0.4 } }`. For
the twelve rules that are on anyway this is invisible; for the five that are not, it means tuning one
also activates it. That is the intended reading — configuring a rule you do not want is not a
thing anyone does — but it is not obvious, so it is written down.

**Page fill counts glyph boxes, not line boxes, and has no ceiling.** `netFill` merges the
vertical bands of every text run's client rectangles — the glyph content area, not the line box —
and of replaced elements, and divides by the content box height. Half-leading and block margins
never enter it, so a page no further line would fit on reads roughly glyph height over line pitch,
which the font and the leading set. Measured on full pages that are not the last of their document
(Chromium 141 on Linux, Paged.js 0.4.3, the machine's default serif and sans-serif; not re-measured
on the current Chrome that CI runs): 0.58–0.72 at `line-height: 1.5`, 0.51–0.54 at 2, 0.34–0.36 at
3 (12 pt on A5 and 11 pt on A4). Both page-fill rules read this quantity. `layout/half-empty-page`
now also checks bottom space against twice the smallest positive line height recorded for a visible
boxed block on the page. Low coverage with less room than those two line heights does not warn. Natural
document-end low coverage is accepted, and outgoing forced low coverage without a late start
declines. A late start can still warn; unavailable line height does not invent a measurement.
These are bounded guards, not a new fill quantity or proof of avoidability. The rule stays
experimental, default-off and non-gating. `layout/orphaned-continuation-page` judges only a page whose content ends on it:
the next page does not open with its text running on, because a page whose text runs on and opens
the next page stopped for want of room. On a page it does judge it still reads net fill, so at
`line-height: 3` every such page falls below its 0.50 threshold however full it is and whatever
follows it: measured, 11 of 13 lines before a figure that did not fit read 0.29, and a tail page
filled to its last line 0.34. The "running on" test relies on the collector keeping margin-box
content out of the snapshot, as this release's collector does: a clone in a side margin box lies
inside the content box and would count as running text. A line-box fill, each text rectangle
widened to its line height, is the named next step for the net fill. It changes the snapshot shape and the quantity
behind the public options `minNetFill` and `maxNetFill`, which needs an owner decision, and it is
not in this release. None of these readings is a calibration.

**Which block a split belongs to is read from four recorded facts and line geometry.** The
snapshot records a block's lines from every text node beneath it and carries no parent link, so a
wrapper and the paragraph inside it hold the same line boxes. `layout/widow` and `layout/orphan`
count a line as a block's own when the collector saw text on it whose nearest block container is
that block (`TextLine.ownText`, retained in Snapshot 9), and count only the run of the block's own lines next to
the break. The run ends at an in-flow nested block and passes over a float, a positioned box or an
inline-level box beside the block's text, which the recorded `display`, `float` and `position` tell
apart; and a run is judged only when the run on the other side of the break, in the block's
fragment joined by source id, is own text too. Checked against a probe of the same documents with
plain Paged.js and Range rectangles, at four thresholds each, on patched Chromium 141: 24 layouts,
all 96 judgements agreeing, and a second set of 19 layouts, 70 of 76 agreeing, where the six
disagreements are the two custom-element layouts at the three stricter thresholds — splits no rule
sees, and none reported wrongly. Pinned in `tests/live/rule-targets.test.ts`. On the first-party
robustness document (`dargel-kleingewerbe`) three `layout/orphan` findings and one `layout/widow`
finding were wrappers around nested blocks and are gone. What remains unseen: a block container the
snapshot does not record — a custom element, a `<span style="display: block">` — owns its text, so
its splits are not judged and the block around it is not judged on those lines; a split block
without a source id is judged on its own side of the break only; and a `display: contents` element
whose lines no recorded block holds is declined (`env/invalid-measurement`), not judged by its own
value. `type/excessive-word-spacing` asks about the text rather than its container: it gives a line
to the deepest record that records it, by geometry, because that element's font set the gaps, and
takes whether the line is justified from its block container; there, text of a block's own lying
between two nested blocks on one line (between two floats) is taken for theirs. Three more limits
of the fragmentation rules, found by an independent verification and not fixed in this release: a
recorded block inside an UNRECORDED inline-level box (a `<p>` in a `<span style="display:
inline-block">` or `inline-flex`) is taken for an in-flow block, so its lines end the surrounding
block's run and can give a false `layout/orphan` or `layout/widow` — the pass-over of inline-level
boxes holds only for boxes the snapshot records; text in an unrecorded absolutely positioned or
floated box counts as the surrounding block's own lines; and lines are grouped by the top edge of
their text rectangles within 0.5 px, so an inline `<code>`, `<sup>` or badge at another height
than its line forms a line of its own, which both these rules and `type/excessive-word-spacing`
count as one (the last predates this release).

**The natural space comes from the font, or from the layout where a canvas cannot reproduce the
font.** `type/excessive-word-spacing` divides by the advance of one space in the block's computed
font plus its `letter-spacing`, times its effective `zoom`, measured with a canvas inside the page
once `document.fonts` reports the font loaded. Where a canvas cannot reproduce the font —
`font-variation-settings` beyond a `wght` that restates the weight, `font-size-adjust`, a
non-keyword `font-stretch`, synthesised caps other than `small-caps`, a font not yet loaded — the
layout is sampled instead, pooled over the document per layout key (font, caps, `letter-spacing`,
`word-spacing`, variation settings, `font-size-adjust`, `font-kerning`, zoom): gaps between two
consecutive words of one text node (in left-to-right text; in right-to-left text the words are
paired in visual order and a gap between two text nodes can be sampled, which pollutes the divisor
only if every sample of the key is polluted alike, since samples that disagree decline the block)
whose element computes that key, separated by collapsible
whitespace only, on the last line of the last fragment of a justified block that is its own block
container, has no nested source block and whose `text-align-last` does not justify that line. The
median is taken only when every sample lies within 0.1 px or 3 % of it. A block for which neither
source gives a value is declined as `env/invalid-measurement` and counted against coverage, so a
document in which more than half of the justified blocks are declined ends `insufficient-coverage`
(exit 4). Gaps set in an inline element in another font or size are still measured against the
block's own space (a monospace `<span>` in serif read 2.41× on natural spaces); an inline element's
own `word-spacing` is not judged. `tests/live/rule-targets.test.ts` pins ten canvas-measured font
settings against their unjustified last lines and the two layout-measured ones against an
independent one-line control each (within 0.05 px; measured within 0.03 px on patched Chromium 141
with the machine's default fonts), and CI re-takes exactly those. No web font (`@font-face`) is
among them: on the Chromium 141 these changes were developed on, a document loading one does not
reach a quiescent state, so the pin could not be recorded there. Right-to-left text is not judged
at all, and this predates the release: word gaps are read in text order, which in right-to-left
text runs against their positions, so every gap reads negative and is skipped, and the block is
reported as measured with a largest factor of 0.


## Conservative figure checks

The two figure checks are warnings and off by default. No calibration or complete figure model is claimed. Caption separation supports one authored image or inline SVG with positively visible geometry,
or one source-matched table with actual visible-cell unions, and one visible caption fragment.
An image body requires one body page; a table may span pages and uses authored caption order
to compare the first or last body page. Missing order or ambiguous table membership declines. It never substitutes a figure wrapper for an image. Multiple bodies, split image bodies, hidden/mismatched geometry, several captions, missing
source addressing or unsupported flow decline explicitly. SVG body visibility requires a visible painted primitive; use-only/empty SVGs may be declined. A measured split does not establish the break cause, author intent, or that a keep remedy will fit.

Dangling references check fragment-only hrefs labelled Figure/Fig./Abbildung/Abb. or
Table/Tbl./Tabelle/Tab. plus a number. All authored IDs are inventoried, including inline IDs;
legacy `<a name>` targets are used only when no ID has that name. Duplicate targets or malformed
fragment encoding decline. A stored figure inventory lacking named anchors cannot prove that
a target absent from IDs is missing; that block declines. One candidate/finding aggregates a
containing source block. Printed numbering, exact inline link placement, external links and target
visibility remain outside scope. Non-executing data scripts (`application/ld+json`, `application/json`) do not mark a document script-bearing; documents with executable scripts or inline `on*` handlers unlock figure checks only when runtime-verified mutation-free with exact DOM element-count parity and static-to-runtime figure/ID/anchor/reference-link tree parity. Any DOM mutation, `<base>`, or authored `data-ref` / `data-next-break-before` remains strictly fail-closed. Missing
legacy inventories remain nonmeasurements. Source/delivery claims keep their existing requirements.

SVG body identity uses a full normalized content hash. Only observed paginator/parser metadata,
comments and non-text formatting nodes are normalized; meaningful SVG text whitespace and authored
drawing/style/content fields remain bound. Authored ownership of the normalized paginator
`data-ref` or `data-next-break-before` fields makes the source inventory unavailable rather
than discarding potentially meaningful source semantics. Source/runtime mismatch declines, and a wrapper box
cannot substitute for a painted body.

## Bounded table continuation checks

The two table checks are warnings, default-off and uncalibrated. They require a visible existing
header, exact row/cell membership and order, unchanged content, `rowSpan === 1` with uniform total
column width per row (supporting simple regular `colspan` group/separator rows and grouped headers),
and measured cells.
Source-script presence alone does not prevent this bounded measurement, but an unknown runtime
table, a missing source row or changed content does. Missing inventory, headerless tables, split
data rows, `rowSpan > 1` or irregular `colspan` totals, multicolumn/vertical flow and unusable geometry decline. An authored
`thead` or an initial contiguous all-`th` row run supplies the header; a data row never does.
Snapshot 9 represents positive integer spans. Valid `rowspan="0"` row-group growth and raw
attributes outside that representation withhold the optional table inventory; enabled table
checks decline explicitly while unrelated default checks continue. Browser recovery of malformed
span attributes is not modeled, and an unsupported zero is never replaced by a unit span.
The header check observes lost column context. The drift check observes changed cell tracks
relative to each fragment's origin, with a chosen 2 CSS px default tolerance. Neither proves
author intent or a particular CSS cause. Repeated-header and column-width repair suggestions
are untested; validate row preservation, wrapping and overflow after any change.

## Network lifecycle classification in 0.10

Transport completion uses public CDP request IDs, including redirect hops; a Puppeteer request
object or repeated URL is not proof of completion. An unconsumed local denied Fetch can produce
a terminal `Network.loadingFailed` after its HTTP403 response. This narrowly observed case is
accepted for same-origin Fetch/XHR, or a static origin-relative stylesheet/script route that the
existing standalone asset-closure policy has independently classified as an omitted deployment
asset. The latter set comes from source discovery, never user configuration or a dynamic request.
Both require the same request's observed403 response and a cancelled `net::ERR_ABORTED` terminal
event. It stays pending until that event. Other transport
failures, malformed or unjoined observations, remote requests and failed successful responses
remain fatal. Local required-resource roles and the independent font/image geometry barriers
still apply. This does not establish author intent or excuse an incomplete resource body.

Since 0.13.0 this acceptance decides only what the message says. A stylesheet or script that is not
there ends the run with exit 3 and is named, whether its path is absolute or relative; refused data
ends it with exit 4.

A failure diagnostic can name the observed logical resource route and status. It strips host
directories and URL credentials, query strings and fragments; canonical resource provenance
remains a separate record. This is not a universal anonymous-path promise for arbitrary authored
filenames.

## 0.12.1: losses a clean run can hide

Measured on 2026-12-30 with the 0.12.0 rules, Paged.js 0.4.3 and Chrome 159 on macOS. "Lost" means
text of the source that the printed PDF lacks.

**Hyphenation at a page break.** 40 generated German reports (EU law text; four font sizes, four line
heights, five fonts, three page sizes, left aligned and justified), each in these variants:

| variant | reports that lost text | losses | characters |
|---|---|---|---|
| `hyphens: auto` | 14 | 21 | 640 |
| `hyphens: manual`, `&shy;` at every position of the browser's own dictionary | 14 | 21 | 584 |
| the same, `&shy;` only in words of 12 or more letters | 8 | 8 | 249 |
| `hyphens: auto` and `&shy;` | 14 | 21 | 590 |
| `hyphens: manual`, no `&shy;` | 0 | 0 | 0 |

The table counts a Paged.js 0.4.3 print of each document outside breaklint. The CLI itself was run on
the first two variants: in each, 13 of the 40 runs ended with exit 0 and a PDF that lacks the text,
and one ended with exit 3 (`geometry-cross-check-failed`). With `hyphens: auto`,
`layout/hyphen-across-page` reported 57 pages; 18 of the 20 pages with a loss were among them.

Cause: `textBreak` (`src/chunker/layout.js` in Paged.js) looks for the first letter past the page
edge by its bounding box. The box of the first letter after an inserted hyphen also covers the end
of the line before, so the page is cut one letter too late ("Infor-mationen" becomes "Inform-" and
"ationen"). If that letter no longer fits on the line, it wraps past the page end and prints nowhere:
with `hyphens: auto` the start of the word goes with it, and `widows` can take a whole line. In the
one report where it was tried, `hyphens: none` or `white-space: nowrap` on the boundary word brought
the text back, in both variants.

**Other cases, the CLI on one document each, all exit 0:** a 30-line highlighted `<pre>` (16 lines printed
with `break-inside: avoid`, 15 without), a code manual with two lines missing and no hyphenation, a
`<pre>` line past the paper edge, a fixed-height box with `overflow: hidden`, a canvas drawn by a
script, a missing `/assets/app.css` and `/assets/app.js`, an existing JSON file read with `fetch()`,
and a missing CSS background, mask, `content` image and SVG `<image>`. A table column that lies wholly
beyond the paper edge does end with exit 4 (`env/content-not-printed`).

**Word spacing.** On two of the reports, justified in a column of 230 px, 52 and 49 blocks were
reported; at 640 px 2 and 6; left aligned none. So the advice promises a cure only for left
alignment.

**Table advice.** Paged.js rebuilds only the ancestors of the next row on the next page, so neither a
`colgroup` nor the header row is there to set the widths. Four plain tables were run, not three: on
the parts list as first written, every variant with widths split a row across pages, the check
declined all fragments (`env/table-structure-unsupported`) and the finding vanished unmeasured. The
published parts figures come from the same list with `tr { break-inside: avoid; }`. The first
wording (`th:nth-child(n), td:nth-child(n)` with `table-layout: fixed`) was withdrawn before release:
the first row on a page sets a fixed layout, and in a row with `colspan` the column number hits the
wrong cell.

| `colspan` table | no change | withdrawn wording | the same, `auto` layout | published advice |
|---|---|---|---|---|
| totals open page 2, 22 items | 265 px | 489 px | 485 px | 0 |
| the same, 23 items | 273 px | 489 px | 465 px | 0 |
| a subtotal after each item | 12 px | declined, cells overprinted | 0 | 0 |
| a group row before each item | 11 px | declined | 0 | 0 |
| grouped header | 12 px | 325 px, cells overprinted | 0 | 0 |
| German offer, `colspan` 2, 3 and 4 | 39 px | 0 | not run | 0 |
| the same, grouped header | 39 px | 166 px, cells overprinted | not run | 0 |

Every run ended with exit 0. The price of the `auto` layout: on a plain table with one text wider than
its column, 51 px of drift remained (116 px before, 0 with `table-layout: fixed`, where the text
leaves its cell). That remainder is reported; an overprinted, declined table is not.

## 0.13.0: what counts as missing

Most cases below are rows of `tests/live/false-clean*.test.ts`, which run each document twice, once
with its cause and once without it. `cursor`, styles for the screen, a damaged background, a canvas in
a shadow root, right of the page or clipped by its parent were run once by hand on 2027-01-01.

- **Images.** Every local request with the browser's role `image` that did not load, by file: CSS
  (also `cursor` and styles for the screen, because the page loads before print media apply), SVG,
  posters, `image-set()`, `<link rel="preload" as="image">`. Left out: an `<img>` of a fixed size that
  nothing else on the finished pages draws, unless the file exists and breaklint holds it back (a script
  named it). A file that loads and cannot be decoded is not noticed, except in an `<img>`.
- **Data.** Every other local request that failed and is not required: `fetch`, `XMLHttpRequest`,
  `EventSource`, a preload for a script, the page of an `<iframe>`. Left out: icons, manifests and
  `<link rel="prefetch">`.
- **Canvas.** Read before pagination, before the measurement and once more after the PDF; each canvas
  is held against its own copy on the page, by place, size and a digest of the pixels. One that
  cannot be read (WebGL, a foreign image, more than
  33 554 432 pixels) counts as lost and is marked so. Left out: a canvas nobody drew on, without a box,
  hidden, or left of or above the page. Counted although nobody would see it: one right of the page or
  clipped by its parent. Not seen: one in a shadow root.
- **Names.** Only files that the HTML or its stylesheets name are served. Paged.js 0.4.3 rewrites the
  backslash of a CSS escape to a slash, so `url(mein\ bild.svg)` is not on paper although the file
  exists; quoted without an escape it is. It writes every `url()` back without quotes, so a name with
  brackets is no valid CSS any more: an image counts as missing (exit 4), a font ends the run (exit 3).
  This is told from the source, so a rule that no element uses counts too. A custom property does not:
  Paged.js leaves it alone. It resolves `url()` in a `<style>` from the document's address and
  ignores `<base href>` there; that ends with exit 4 and the message names the cause.
- **Scripts.** Paged.js copies the body by its HTML and the text of each `<style>`. Before pagination the
  form fields and the rules of each `<style>` are compared with what their HTML yields when parsed anew;
  a difference is `source-layout-unsupported` (exit 3). Elements that a script puts into the original
  body afterwards are counted until the PDF is written (`document-not-quiescent`, exit 3); an element that
  only moves or goes again is not. A chart drawn after the PDF is not seen: the run has ended.
- **The print itself.** The pages are sampled just before the print, by a `beforeprint` listener that runs
  after those of the document, and by an `afterprint` listener that runs before them: boxes, generated
  content, images and drawings, and for each element display, visibility, opacity, colours, background
  image, filter, clip path and mask image. The last sample leaves the coordinates out. A difference, or a
  sample that could not be taken, is `render-unstable` (exit 3).
- **Animations** are switched off for the measurement. What one ends with (`fill: forwards` or `both`) is
  written into the `style` attribute first, in print media (read one second past the end: exactly at it,
  after a delay of 20 s, `commitStyles()` of Chrome 159 writes the beginning). A paused one is left where it is.
- **Not seen.** Rules that a script inserts into a linked stylesheet (`document.styleSheets[0]` is often
  one); a canvas that is hidden while the pages are made and shown and drawn on later; a `::before` or
  `::after` that fades in, which has no `style` attribute; a `box-shadow` or `text-shadow` that a script
  changes only for the print.
- **Requests without a name.** A web worker ends with exit 3: its script is asked for in the page's network
  session and answered in one of its own, which breaklint does not follow. The message names the worker,
  and the second reason the file it missed. An SVG `<use>` file and a JSON module that are missing end
  with exit 3 as before, now by name; the file of an `<object>` ends with exit 4.
- **`url("\\bild.svg")`, a name that starts with an escaped backslash,** is `/bild.svg` to the browser. In a linked
  stylesheet and in a `style` attribute it loads. In a `<style>` Paged.js reads the two backslashes as
  `//bild.svg`, another server: exit 3, and the message names `http://bild.svg/`.
- **Seen by the document.** Lazy images and frames are asked for by setting `loading` to `eager` and back in
  one step. No style is drawn with it, but a `MutationObserver` on attributes and a customized `<img>` with
  `observedAttributes` are told, and one that reacts can change or end the run. The browser offers no way
  without the attribute except a start switch, which changed how documents behave. `<noscript>` in the body
  is emptied, which an observer sees too.
- **Frames.** Paged.js takes a frame out and puts it on the next page while it loads. Requests are told by
  their frame: what a frame was loading is settled when the frame is gone. `about:srcdoc` has an end and no
  start in the protocol; its loader id is taken from the navigation. One that is taken out while it is
  being read has only an end, as a cancelled document; that is settled when a frame that showed nothing
  yet is taken out.

## 0.13.0: ordinary documents that are still refused

Measured on 2027-01-01 with small documents, each on 0.12.1 and on this version, with the same result.

- **Right-to-left as a whole** (`<html dir="rtl">`). One page: exit 4, because no page binds evidence
  (`coverage/evidence-incomplete`). Nine paragraphs over several pages: exit 3, `geometry-cross-check-failed`, 1559 px;
  the positions read in the page and those of the browser's layout tree differ. Right-to-left parts of a
  document that runs left to right are judged.
- **Paragraphs over inner columns** (`columns: 2` on an element inside the page): exit 3,
  `geometry-cross-check-failed`, 399 px and 478 px, when such a paragraph is among the first boxes of the document.
- **Web workers:** see "Requests without a name" above. A run with one ends with exit 3, even when
  the worker asks for nothing.
