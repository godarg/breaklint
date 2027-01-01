# Breaklint for Autonomous Agents

This document is the operating contract for coding agents using breaklint to verify or repair documents.

> The most important thing an agent needs to know about breaklint is that silence is not approval, exit 0 is the only success, and the tool measures geometry — it does not understand typography or design intent. If your fix makes the document look worse to achieve a clean exit, you have misunderstood the assignment.

Every rule id, verdict, `env/` reason, report field and repair lever this page names is held against the code by `tests/unit/agent-contract.test.ts`: the verdicts and exit codes against `src/core/enums.ts`, the ids against the rule registry, the fields against a real `--demo --format json` run, and the levers against each rule's own `remediation.advice`. Where this page and a rule's advice ever disagree, the advice is the source.

---

## 1. Exit Code Semantics

Always check the process exit code before inspecting findings. Never interpret missing findings as success unless the exit code is 0.

| Exit Code | Verdict | Meaning | Agent Action |
|:---:|:---|:---|:---|
| **0** | `clean` | Every requested rule measured its candidates to its coverage floor and nothing gated reached its threshold. | **Success.** Document passes layout gates. |
| **1** | `findings` | At least one non-experimental finding reached the gate set by `failOn`. | **Repair needed.** Inspect findings, locate source, apply remediation. |
| **2** | `usage` | Invalid invocation: unknown option, invalid or unknown configuration, a missing input path, an input that is not a `.html`/`.htm` file, or an `--out` that would destroy a file of the user. **No report is written** — nothing on stdout, nothing at `--out`. | **Fix invocation.** Do not edit the document; correct the command line or the config file. When `--out` was refused, choose a new file name. |
| **3** | `infrastructure` | The run could not measure: no renderer or driver, a font, stylesheet or script that failed to load, pagination aborted, a PDF with another number of pages than were measured, a geometry cross-check that failed, an unstable render, a script that changes what is printed (`infrastructure/source-layout-unsupported`, `infrastructure/document-not-quiescent`, `infrastructure/render-unstable`; the detail says what it did), a crashed checker, or an earlier document that stopped the run (`infrastructure/document-not-attempted`). A failure before any document was measured (no renderer, for example) writes no report; a failure inside one document writes a report whose `documents[].exitReason` names it. | **Investigate setup.** Read stderr and `exitReason`; the document may be fine. For a missing stylesheet or script correct its path, or pass `--root <folder>` for a website with absolute paths. |
| **4** | `insufficient-coverage` | Nothing or too little was judged. `documents[].exitReason` says which: an in-flow block or ink beyond the page edge that prints on no page (`coverage/content-not-printed` in `summary.exitReasons`; text dropped at a page break is not detected, see `docs/known-limits.md`), an image, local data or a canvas drawing that is missing, a rule's declined candidates took it below its coverage floor (`<rule> below its coverage floor`), a rule asked for by name could judge none of its places (`coverage/requested-rule-not-measured` in `summary.exitReasons`), no rule measured a single candidate, the input was empty, or required evidence binding is incomplete. | **Do NOT treat as clean.** Even if `findings: []`, the checks did not run to completion. `summary.exitReasons` lists every cause in precedence order, including error findings (`gate/error`) that decide exit 1 once coverage is restored; `summary.gateTriggeredBy` names them too. |

### Critical Rule for Exit 4 (`insufficient-coverage`)
When breaklint exits with code 4, the report may show zero findings (`findings: []`). **This is not a clean pass.**
Exit 4 does not require a decline: `--only layout/widow --disable layout/widow` leaves no rule to run and ends exit 4 with "no rule measured a single candidate". Where candidates were declined, `documents[].coverage` shows the rule below its floor and `documents[].notMeasured[].reason` names why, as an `env/` id. The two `error` rules require full coverage in the default profile, so one decline by either of them is enough: `layout/unbreakable-block-too-tall` declines on `env/multicolumn`, `env/vertical-writing`, `env/invalid-measurement` (a split block whose fragments cannot be joined by source id, or a printed block with no box of its own), `env/footnote-area` (a block that would fit a page without the footnotes of its page) or `env/target-outside-page` (content Paged.js left beside the page that printed on no page), and `svg/text-overflows-viewport` on `env/svg-not-inline`, `env/svg-no-text`, `env/svg-too-many-text-targets`, `env/svg-ctm-unavailable`, `env/svg-viewport-geometry-unsupported`, `env/svg-painted-bounds-unsupported` or `env/target-outside-page`. Each list is complete for its rule; `tests/unit/agent-contract.test.ts` fails when a rule declares a coverage-relevant reason this page does not list. A target that is out of scope altogether — `env/svg-overflow-visible` — does not count against coverage.

A rule named in `--only`, set to `true` in the configuration, or turned on there by its options must measure at least one of its places, whatever its floor. `coverage/requested-rule-not-measured` says it could not: read `documents[].notMeasured` for that rule. Removing the rule from the request is not a repair.

Content that is missing from a page that was measured ends with exit 4 as well. The JSON report names the files or drawings in `summary.exitReasons[].detail`, up to four of a kind:

- `coverage/image-not-loaded`: a CSS or SVG image did not load, or Paged.js dropped it because its name in `url()` holds brackets. Correct its path, name the file in the HTML or a stylesheet if only a script does, write `%28` and `%29` for brackets, or pass `--root`.
- `coverage/local-data-blocked`: local data or an `<iframe>` page was not served. Write the data into the document. Only for a request nothing depends on, skip it in the checked run: `if (!navigator.webdriver) fetch(…)`.
- `coverage/canvas-content-lost`: Paged.js does not keep canvas drawings. Replace the canvas with an image (`toDataURL()`) or SVG.

`infrastructure/document-not-attempted` is no verdict on that document: repair or leave out the one named in the detail, then run again.

**Document runs do not write `context.json` directly.** `--format` on a document check offers `json | sarif | console | html | junit | markdown | agent | github` and nothing else (`agent` is a compact, lossy text projection of the same report: gating findings first, experimental ones counted, one fix hint per rule, at most about 10 KB); produce the bounded context pack from a saved report JSON with `breaklint context <report.json>` (or `breaklint bundle <report.json> --out-dir <dir>` / the library call `writeReportBundle(report, {outDir})`, which writes `report.json`, `context.json`, `report.html`, `bundle.json` and the verified `assets/` together — see `docs/reporting.md`). On a direct document check, `report.json` is the canonical machine-readable surface. To get another format from it without a second run, use `breaklint render <report.json> --format <format>` or `formatReport(report, format)`. Before a first run, `breaklint doctor --json` lists every missing prerequisite with a fix, exit 0 or 2.

---

## 2. Stable vs. Ephemeral Contract Fields

Breaklint's canonical output is `report.json`. `context.json` is a bounded projection of it, produced from `report.json` via `breaklint context`, `breaklint bundle`, `createContextPack`, or `writeReportBundle`. Key on stable fields; never rely on ephemeral ones:

| Field | Stability | Purpose & Safe Usage |
|:---|:---:|:---|
| `finding.fingerprint` | **Stable** | Deterministic SHA-256 of rule id, key type and target key — and deliberately of *nothing else*. It contains no page number, no fragment index and no node key, which is what makes it survive a repair: if your edit moves a defect without removing it, the fingerprint does not change. **One exception, and it is load-bearing:** a finding scoped to a page that carries no semantic block at all keys on `ord:<pageOrdinal>`, so for those the ordinal does participate and the fingerprint moves when pages shift. Those findings are marked `stableIdentity.status` other than `unique` — check it before you treat a fingerprint as an identity. See `src/core/fingerprint.ts` for the mutation battery that settled this. |
| `finding.source` | **Stable**, nullable | Mapped position in the authoring source. `null` whenever the node was produced by the paginator and has no authoring source. Three released rules set it unconditionally — `layout/half-empty-page`, `layout/orphaned-continuation-page` and `artifact/local-uri` — so for those you will never get a line number, and no amount of re-running will produce one. `--no-source-map` sets it null for every finding. `offset`/`endOffset` are UTF-8 byte offsets; `line`/`column` follow `coordinateSystem`. A screen-profile finding carries a different `source` shape (`status`, `file`) and no line numbers. |
| `finding.remediation` | **Stable** | `advice` is the rule author's guidance. `tested` says whether a trigger/remedied document pair in this repository shows, for every suggestion in the advice, that it removes the finding without hiding the target, loses no text and adds no finding. **`tested: true` today: `layout/heading-at-page-bottom`, `layout/table-column-drift`, `layout/unbreakable-block-too-tall`, `layout/widow`, `svg/text-overflows-viewport`, `type/excessive-word-spacing`, `type/short-last-line`, `type/spaced-hyphen`, `type/straight-quotes`, `artifact/local-uri`, `figure/caption-separated`, `figure/dangling-reference`.** The pairs are small documents under Paged.js 0.4.3 (`tests/fixtures/advice` in the repository): they show that the advice can work, not that it works in your document. Rerun after every change. |
| `finding.ruleId` | **Stable** | Canonical rule identifier (for example `type/straight-quotes` or `layout/widow`). |
| `finding.measurement` | **Semi-stable** | Measured value, unit and threshold. Check `measurement.calibrated`. |
| `finding.runFindingId` | **Ephemeral** | Identifies the finding within one run only. Do NOT match across runs; a document finding has no other id field. |
| `finding.target.boxScreen` | **Ephemeral** | Absolute screen pixel coordinates. Shifts with any upstream content or styling changes. |

---

## 3. Proof source, not calibration

Every finding includes `measurement.calibrated`. **Every released rule ships `calibrated: false`.**
There is no `calibrated: true` in this package; an agent keying on that value will never match one.
A warning never establishes an objective defect, and no threshold here has been calibrated against
a corpus of real documents with human-checked truth. Never sacrifice document design or readability
to satisfy one.

What separates the two `error` rules from the sixteen candidate warnings is `measurement.proofSource`, not
calibration: their threshold is structural — zero occurrences, or the page box itself — rather than
chosen. `svg/text-overflows-viewport` and `layout/unbreakable-block-too-tall` are the two, and they
are the only rules that gate by default. See `docs/known-limits.md` for what "uncalibrated" carries.

### Whitespace findings need a cause check

`netFill` is glyph/visual-band coverage, not line-box occupancy. Historical collector experiments
found full prose pages below the 0.60 threshold; those readings are not current population accuracy.
The candidate compares remaining bottom space with twice the smallest recorded positive line height.
Low coverage at a natural document ending does not warn; low coverage at an outgoing forced ending
without a late start declines. A late start can still warn. The rule is experimental, default-off
and never gates.

Read the paginator break kind and measurement before proposing a change. A forced break records
Paged.js's decision; it does not prove author intent. Heading and isolated continuation warnings
likewise leave cause/intent unknown. Acceptable chapter endings, title/part pages and deliberate
spacing need human/source context. Do not inflate fonts, stretch leading or add filler to satisfy
a fill ratio. Verify the following image, table or keep chain before trying a small change, then
check both pages and downstream layout. `remediation.tested` says whether a suggestion was ever shown to work.

### Coverage and default checks

Coverage totals sum applicable rule-candidate evaluations, not unique objects. Not-applicable
exclusions and unavailable tool capabilities are outside the denominator; applicable declines
remain inside it. A copy Paged.js left beside the page whose element printed elsewhere is
`excluded` (`rule/overflow-residue`): it is not a candidate of any rule. A shared rule ID does not prove a shared cause. JSON retains canonical counts.

Strict enables all 18 registered checks. Default enables 15; `layout/half-empty-page`,
`figure/caption-separated` and `figure/dangling-reference` are off, and `layout/table-header-not-repeated`,
`layout/table-column-drift` and `layout/empty-box-fragment` run at coverage floor 0: their declines
are listed, and end a run with exit 4 only when the rule was asked for by name and measured nothing. Legacy snapshots lacking their source inventories explicitly decline.
A missing target is not proved by an old ID inventory that lacks legacy named anchors. Table
checks require exact source/runtime row/cell membership and content, visible existing headers,
`rowSpan === 1` with uniform column-grid width (supporting simple regular `colspan` rows) and
supported flow; they do not invent headers or accept a wrapper as cell geometry.

Ten selected examples received human labels; the maintainers record their selection, results and
limits in [`maintainers/evaluation-0.10.md`](https://github.com/godarg/breaklint/blob/v0.12.1/maintainers/evaluation-0.10.md).
Selected-example labels, rules adjusted from those labels, bounded validation and population
calibration must be reported separately. `calibrated: false` remains the contract.

---

## 4. Repair Strategy and When to STOP

When iterating on document repairs:

### Safe Repair Actions
Each item names only levers its rule's own `remediation.advice` proposes; the advice in the finding is the full text.

1. **Punctuation (`type/straight-quotes`):** replace straight quotes with the curly pair for the
   language checked — `&bdquo;`…`&ldquo;` for German, `&ldquo;`…`&rdquo;` for English. Read it from
   the report's `documents[].locale.resolved` (by default the root `<html lang>`, else `de-DE`)
   before you substitute.
2. **Dashes (`type/spaced-hyphen`):** replace a spaced hyphen ` - ` with a spaced en dash
   (`&ndash;`) or an unspaced em dash (`&mdash;`).
3. **Split paragraphs and table rows (`layout/widow`, `layout/orphan`):** inside a table row, keep
   the row together with `tr { break-inside: avoid; }`. For a paragraph, prevent the split with
   `break-inside: avoid`, force an earlier break with `break-before: page`, or reword the text.
   *(Note: CSS `widows` and `orphans` do take effect on paragraphs: Paged.js never reads them, but the
   browser applies them through its own fragmentation inside Paged.js's flow. Each value is also its
   rule's threshold, so changing it is not a fix.)*
4. **Headings at the bottom (`layout/heading-at-page-bottom`):** add `break-after: avoid` to the
   heading, or insert `break-before: page` before it.
5. **Oversized blocks (`layout/unbreakable-block-too-tall`):** make the block shorter — split its
   content into smaller sections deliberately, or reduce its padding, font size or contained rows.
   Do not remove its `break-inside: avoid` to clear the finding: the finding then disappears only
   because the rule has no candidate, while the block is exactly as tall and is still broken.

### The STOP Rules (Mandatory Abandonment)
You must **STOP** and revert your edit immediately if:
1. **New Finding Introduced:** The edit resolves finding A but causes finding B on the same or subsequent pages (e.g., forcing a break creates a half-empty page or cascades content into an orphan).
2. **Visual Degradation:** The edit degrades typographical hierarchy, introduces awkward spacing, or alters document semantics.
3. **Two-Attempt Limit:** If a targeted change does not eliminate the finding after 2 iterations, revert to the baseline and report the finding as an unresolvable layout constraint.
4. **Exit 4 Encountered:** If your edit introduces an element that the renderer cannot measure, you have reduced coverage rather than fixing a defect. Revert.
