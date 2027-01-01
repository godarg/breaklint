# What is finished and what is not

This page exists because the alternative is worse. A layout checker whose green state means
nothing is more dangerous than no checker at all, so what has been measured and what has not is
stated here rather than left to be inferred from a passing test suite.

## Version 0.13.0: footnotes, missing content, and what each rule rests on

**Publication state:** 0.13.0 was published on 2027-01-01 (21:36 UTC) to npm by Trusted Publishing,
with a GitHub Release and the Action `@v0.13.0`. The tarball on npm and the one in the GitHub
Release are byte-identical (SHA-256 `6ce19140…3c9a3a`).

Live document output is Report 7 (readers accept Report 4, 5, 6 and 7) and the live measurement
stamp is Snapshot 9 (readers accept Snapshot 5, 6, 7, 8 and 9). Both name the paginator in
`layoutSource` (`engine`, `version`) in place of `pagedjsVersion`; Paged.js is the only engine. Four
document-level reasons can end a run with exit 4 on their own (`DOCUMENT_DECLINE_ENV_IDS`).
The context pack is schema 3, because `whatWasNotMeasured[].ruleId` can be null. No threshold, option
name or finding fingerprint changes.

Planned for the next version and not in this one: comparing the source's text with the PDF, `--engine chrome`,
relaxed forced breaks, published hit rates (`tests/tools/corpus-measure.mjs` is their tool), and a guide for agents.

What the rules decide changes in these cases (`maintainers/rule-notes/`, `maintainers/burden-of-proof.md`): SVG text is
judged by its letters and against every SVG around it that clips; 0.01 px is rounding in the two error
rules, and `break-inside: avoid-column` is no request about pages; page fill closes the gaps of ordinary line spacing
(`PageFill.occupied`); two lines of text under a heading are enough; Windows drive and network paths count as
local; word gaps are measured in right-to-left text, and a footnote call, a picture or generated text between
two words is none; `rowspan="0"` takes only its own table out. The model
panel of 0.12.0 read the findings of 0.12.0 and was not repeated.

Each rule states its basis (`src/rules/evidence-basis.ts`, bound to `maintainers/evidence/` by a unit
test). Twelve rules carry `tested: true`: `tests/live/advice-pairs.test.ts` prints a document before and after
each suggestion of their advice and requires that the finding goes. Six stay untested. A pair shows that the
advice can work, not that it works in every document.

`checkPage` is never clean when a shadow root, a visible frame or an unreadable custom element was not
looked into (`screen/unsampled-subtree`). `intentionalOverlays` does not excuse a known frame; whether an
option should is undecided.

Exit codes change in these cases: a rule asked for by name that measured none of its places ends
with exit 4 (`coverage/requested-rule-not-measured`); `compare --fail-on-new` ends with exit 4 when a
finding cannot be classified; a document in a folder that is a symlink, a document or linked file whose
name begins with two dots, and a document that names a local file percent-encoded or with a bare `%`
are measured instead of ending with exit 3; `render`, `context` and `compare` refuse with exit 2 a
report whose verdict does not fit its exit code, its documents, its causes, or a finding, event,
decline or coverage row that a document lists (`verdictContradiction` in `src/core/exit-reasons.ts`,
`src/cli/report-input.ts`), whose two copies of `failOn` differ or that lost one, whose root and document findings do not
agree on `experimental`, or that names a triggered gate beside `clean`. A report from which such an entry
was removed everywhere, whose gate was changed in every place, or that calls a document clean in which no
rule measured anything, is still read.

A document with Paged.js footnotes is judged (`src/paginate/footnotes.ts`), unless a note is not whole or
carries the number of another one (`number-wrong`). In every document, with or
without a footnote, the control run compares the addresses in attributes element by element, and every id
that stands in the source, that a local link names, or that replaced one of the source
(`compareControlSignatures` in `src/measure/snapshot.ts`). Other random ids, such as those chart and
accessibility scripts give their own parts, are no difference. Not noticed: a script that gives an element
without a source id, such as an inline footnote, another random id in place of its own while no link names
the old one; one that exchanges classes whose pictures stand in the stylesheet, because addresses there are
compared as a set; and a random id that only a link with the full address of the document names. Refused
although the page is the same, by 0.12.1 as well: a random id used through an address, as in `<use
href="#…">`, `style="fill: url(#…)"` or a table of contents with random anchors; one in the text of a
`<style>`, as Mermaid writes it; a cache-busting query; and a script that removes, sorts or replaces blocks
of the source, such as a "Loading" line, which ends at the source-id order check. In a footnote, a label
with a `clip-path` other than the usual ones for screen readers is refused as cut off, whatever it leaves
visible.

Content that is missing in one of these ways no longer passes as clean. Exit 3: a stylesheet or script under an absolute
path, a local request of unknown kind, a PDF whose page count differs from the measured one. Exit 4:
CSS, SVG and poster images (`env/image-not-loaded`), data and `<iframe>` pages
(`env/local-data-blocked`), canvas drawings (`env/canvas-content-lost`). `--root` and the Action input
`root` set the folder that absolute paths mean. Inputs behind a stop are listed as
`document-not-attempted`. The cases and their counterparts are the live files `false-clean*.test.ts`;
without `pdfjs-dist` and with `--no-evidence-binding` the page count is still not compared.

One change narrows an exit 3: coordinates that changed during `page.pdf()` are accepted when all moved
boxes of a page moved by its offset, kept their size to 0.01 px, no text or image changed, nothing
lies in an overflow column, and a new layout puts everything back (`onlyStaleCoordinates` in
`src/acquire/render-run.ts`).

Exit 3 as well, each exit 0 before: form values and `<style>` rules that only a script set
(`source-layout-unsupported`), elements that a script adds after the pages were made
(`document-not-quiescent`), pages that a script changes for the print alone (`render-unstable`), and a
font whose name holds brackets in `url()` (`font-load-failed`); an image with such a name is exit 4. What is
compared and what stays unseen is in `maintainers/limitations-history.md` ("0.13.0: what counts as
missing").

The real-document gate runs three documents. `dargel-kleingewerbe`, saved without its website, is now
the case of an incomplete page (exit 3); `first-party-complete` takes its former role. Rights and
publication of the new document are not confirmed yet, and the gate prints that on every run.

The engine also refuses a snapshot, with exit 3, that has no page, whose records, lines or text runs
belong to no listed page or block, whose blocks name lines that are gone, whose boxes lack a side, or
that lost its source or SVG texts. The CLI takes no snapshot from
its user, so this concerns the demo and the test corpus.

The report surfaces passed delegated AI sight review in ledger round 15 (2027-01-01): four fresh
`claude-opus-5-6` sessions passed all 32 cells with 270 verified native image reads (0 blocker,
0 high, 3 medium, 30 low). Second opinions from `gpt-6.3-astra` (52 images) and
`gemini-4-neon-high` (52 images) found no blocker or high either. This is delegated AI local-image
evidence on macOS arm64, not a human review and not an Ubuntu visual review.

## Version 0.12.1: data safety and corrected advice

**Publication state:** 0.12.1 was published on 2026-12-31 (01:43 UTC) to npm by Trusted Publishing,
with a GitHub Release and the Action `@v0.12.1`. The tarball on npm and the one in the GitHub
Release are byte-identical (SHA-256 `f095da60…577766`).

Version 0.12.1 changes nothing in what the rules detect, their thresholds and fingerprints, or a
schema; the message of `type/excessive-word-spacing` and four advice texts changed. The command line
refuses an `--out` that names a file it recognised as used by the run or a non-empty HTML file that
is not a breaklint report. It writes through a temporary file, except where the target cannot be
replaced (a mounted file, a directory that takes no new files): there it writes in place and restores
the earlier bytes if that fails. The Action removes files its own record lists and whose bytes and
identity still match; a forged record is out of scope.
The advice of `type/excessive-word-spacing`, `layout/hyphen-across-page`,
`layout/table-column-drift` and `layout/table-header-not-repeated` follows measurements of
2026-12-30 (`maintainers/limitations-history.md`): text lost at hyphenated page breaks, and the
effect of `colgroup`, cell widths and `table-layout: fixed` on column drift.

The report surfaces passed delegated AI sight review in ledger round 14 (2026-12-31): four fresh
`claude-opus-5-6` sessions passed all 32 cells with 270 verified native image reads (0 blocker,
0 high, 3 medium, 34 low). Second opinions from `gpt-6.3-astra` (54 images) and
`gemini-4-neon-high` (60 images) found no blocker or high either. Round 13 had passed on the day
before; the lock file then moved `ws` to 8.23.4 for two advisories, which unbinds a review, and
every PNG of the new render is byte-identical. This is delegated AI local-image evidence on macOS
arm64, not a human review and not an Ubuntu visual review.

What a clean run still cannot exclude is the first section of `docs/known-limits.md`: text Paged.js
0.4.3 drops at a page break leaves no box outside a page, so `env/content-not-printed` does not see
it. Resources a run did not recognise, for example those of a document it never reached, are not
protected from `--out`.

## Version 0.12.0: model panel, printed-only judging, agent and CI output

**Publication state:** 0.12.0 was published on 2026-12-21 (23:33 UTC) to npm by Trusted Publishing,
with a GitHub Release and the Action `@v0.12.0`.

Version 0.12.0 registers 18 print rules, 15 of them enabled by default; `layout/half-empty-page`,
`figure/caption-separated` and `figure/dangling-reference` stay off by default. Live document output
moved Report 5 → 6: `summary.exitReasons` is new,
`summary.gateTriggeredBy` is always set and the root `Report.evaluations` copy is removed. The live
measurement stamp moved Snapshot 7 → 8, which adds per-fragment
paint facts (`BlockRecord.paint`) and, as optional additive fields, who placed a record where it
lies (positioned ancestors, author clipping, the in-flow anchor of a positioned block, the page's
direction); a stored snapshot without paint facts declines `layout/empty-box-fragment` as
`env/block-paint-unavailable`, outside the coverage base.
0.12.0 stays at Screen 2, context pack 2, comparison 1 and Configuration Contract 1.

Model panel (`MODEL_PANEL` in `src/rules/model-panel.ts`, dated 2026-12-20): a blind panel of three
models from three vendors — `gpt-6.2-sol` (OpenAI), `gemini-helium-high` (Google) and Claude Opus
5.5 (Anthropic) — re-read the findings 0.12.0 reported on 920 pages of ten print editions of the
maintainers' own guides and books (German and English, Paged.js 0.4.3, Chrome 159): a sample of 40
of 354 for `layout/half-empty-page`, all for the other rules except two
`layout/unbreakable-block-too-tall` findings added after the run. Where the three
disagreed, `gpt-6.3-astra` and `gemini-4-neon-xhigh` broke the tie. The panel majority answered all
8 gold items correctly (8/8); on 45 decoys the three judges answered a false yes 2, 3 and 3 times.
The record says `calibrated: false`, and every rule keeps `calibrated: false`: a second reading by
models is not a threshold fitted against human judgements. What the panel rejected was traced to its
cause and fixed; per-rule results print on each rule page, in `breaklint rules` and in
`docs/model-panel.md`.

Print fixes: content Paged.js left beside the page (overflow residue) is no longer judged as
printed, and rules number a split by its printed fragments — on the panel corpus this removed 37 of
38 `layout/orphan`, 34 `layout/widow` and 2 `layout/unbreakable-block-too-tall` findings on
copies, all of which the panel had rejected; the latter two are now judged on the printed
fragments. In-flow content whose box lies beyond the page edge ends the run with exit 4
(`env/content-not-printed`, `coverage/content-not-printed` in `summary.exitReasons`); it needs
the live stamp's placement facts, so a snapshot stored by an earlier version stays silent on it.
Content its author positioned or clipped
off the page is excluded instead (`rule/target-positioned-off-page`). Only printed text is judged: text inside `<script>`, `<style>`,
hidden or fully transparent elements and running headers no longer reaches the `type/*` rules, and
text runs are placed by position. Inline badges (key caps, inline-block and inline-flex labels)
stay in their line. Evidence is stable: pages are rasterised with pdf.js's `print` intent, and
pixels the unmarked PDF also produces are no longer blamed on the overlay, so the same document no
longer flips between exit 1 and exit 4 (`coverage/evidence-incomplete`). Capped projections
(console, Markdown, agent) always keep the gating findings.

New rule and defaults: `layout/empty-box-fragment` (warning, on by default) reports a bordered or
shaded box that breaks at a page and leaves a fragment with no line and no image; the panel
confirmed all 20 of its findings, and `layout/heading-at-page-bottom` also reports a heading
followed on its page only by such a stub. `layout/table-header-not-repeated` (44 of 44 confirmed)
and `layout/table-column-drift` (32 of 35) run by default at coverage floor 0, so a table they
cannot follow is listed as declined and never ends a run with exit 4. `locale` defaults to `auto`
(each document's `<html lang>` decides; German and English are checked, without `lang` `de-DE`), so
English documents are no longer skipped by the `type/*` rules, config fingerprints of default runs
change and `compare` treats a different resolved locale as environment-incompatible.

CLI & surfaces: `breaklint rules` (`--json`), `breaklint render` and the public
`formatReport(report, format)`, `breaklint doctor`, `--format agent` and `--format github` (the
Action emits annotations by default, input `annotations`), a `why exit N:` line at the top of every
human format, Playwright `assertCleanPage` and `formatScreenFailure`, configuration found upward to
the repository root (`$schema` accepted), per-subcommand exit codes in `--help`, absolute "written
to" paths, Markdown output capped at 60 000 characters, and experimental findings counted per rule
in console and Markdown. Evidence path: since the `print` intent the rasteriser answers with a
content page open as well (measured below), and a new live case,
`R9_rasteriserReproducesItself`, requires the same PDF bytes to rasterise to the same pixels.

## Version 0.11.0: print coverage, Screen Profile v2, and CLI subcommands

**Publication state:** 0.11.1 was published on 2026-11-21 and is the first published 0.11 release.
The record of that day, kept as history: the tag `v0.11.0` exists, but its release workflow failed
at the npm publish step, so 0.11.0 is not on npm and has no GitHub Release; until 0.11.1, the
installable version was 0.10.0 (Action `@v0.10.0`).

<!-- docs-truth: historical -->

Version 0.11.0 keeps the 17 registered print rules (12 enabled by default), Report 5 (readers accept
Report 4 and 5), context pack 2, comparison 1 and Configuration Contract 1 unchanged. Snapshot 7
remains the live measurement stamp (readers accept Snapshot 5, 6 and 7). `PublicScreenReport` moves
to `schemaVersion: 2` (`SCREEN_REPORT_SCHEMA_VERSION = 2`); screen readers accept versions 1 and 2.

<!-- docs-truth: end -->

Print improvements: runtime-verified figure-index unlock for non-executing data scripts and
mutation-free executable scripts / `on*` handlers (verified against `MutationObserver`, exact
DOM element-count parity, and static-to-runtime figure/ID/anchor/reference-link tree parity; any
mutation or structural disqualifier stays fail-closed), responsive multi-variant `<figure>` body
measurement when exactly one authored `img`/`svg`/`table` candidate renders visible with a verified
source identity and all other authored candidates are witnessed non-rendered (`display: none` with
zero layout boxes), simple regular `colspan` table rows in
`layout/table-header-not-repeated` and `layout/table-column-drift`, unreferenced `/favicon.ico`
`204 No Content` handling (explicitly linked `/favicon.ico` stays fail-closed), strict verification
of Chrome's post-`page.pdf()` out-of-flow coordinate-cache artifact, `G-78` parity-blank page
evidence verification, and monotonic bottom-edge content-area overlay placement (preserving `G-100`
footnote isolation and refusing genuine overflows below `areaBox.bottom + 0.5`).

Screen profile v2 (`checkPage`, `schemaVersion: 2`): CSS Color 4 alpha parsing (`oklch()`,
`oklab()`, `lab()`, `lch()`, `hwb()`, `color(...)`), geometry-correct paint evaluation under
semi-transparent opacity (`0 < opacity < 1`), `filter`, and `backdrop-filter` (`opacity: 0`,
`filter: opacity(0)`, masks, clip-paths, unsupported transforms and running animations remain
`not-measured`), stabilization loop with structured `capture.driftDetails` (with sanitized URLs),
framework-agnostic build output receipts (`schemaVersion: 2` alongside legacy Next.js
`schemaVersion: 1`), full-page target coverage (`css-document-pixels`), `web/sibling-overlap`,
`web/svg-text-overflows-viewport`, opt-in `web/small-text` and `web/small-touch-target`, and
`scope: "scenario" | "suite"` on named screen exceptions.

CLI & surfaces: adds `breaklint compare`, `breaklint context`, and `breaklint bundle`; addresses
Round-8 report follow-ups (`G-148`–`G-151`); raises the `puppeteer-core` peer floor to
`>=25.16.0 <26` and consumer pin to `puppeteer-core@25.16.0`. No rule or profile is human-calibrated
(`calibrated: false` everywhere). The changed report surfaces passed delegated AI sight review in
ledger round 9 (2026-11-21): four fresh independent `claude-opus-5-5` sessions passed all 32 cells
with 265 verified native image reads (0 blocker, 0 high, 6 medium, 21 low advisory findings) under
the Founder's release-specific delegation; this is delegated AI local-image sight evidence on macOS
arm64 Node 24 (214 viewport tiles vs. Linux CI 212 tiles, identical 3/8/8/8 A4 pages), not a human
surface pass or Ubuntu visual review.

## Version 0.10.0: behavior and bounded evaluation

Version 0.10.0 registers 17 rules, with 12 enabled by default. Two new default-off table
checks compare existing header context and concrete continuation-cell tracks. Figure checks now
support proven inline-SVG body identity, cell-bound table bodies with authored caption order,
and legacy named anchors, and recognize table-reference
conventions. Experimental whitespace checks retain their limited role: observed paginator behavior
is reported separately from unknown cause and author intent. Coverage text separates applicable
rule-candidate evaluations from exclusions and unavailable tool capabilities.

<!-- docs-truth: historical -->

Snapshot 7 adds a source-bound table inventory and printed flow witnesses. Readers accept Snapshot
5, 6 and 7, declining missing inventories for the checks that need them. Report 5 (readers accept
Report 4 and 5), context pack 2, comparison 1 and Configuration Contract 1 remain unchanged.

<!-- docs-truth: end -->

The font-loading boundary repair preserves quiescence, declared-font and geometry checks. Successful
font acquisition does not mean an entire product passed. Infrastructure failures remain exit 3;
unsupported structures remain explicit nonmeasurements. No complete all-product pass is claimed.

No rule or profile is human-calibrated, and every rule retains `calibrated: false`. Bounded
fixture/renderer validation, [human example labels](evaluation-0.10.md) and population calibration
are distinct claims.
The maintainer supplied actual feedback on all ten bound examples; it refines table context
and reader-impact wording. The changed report surfaces have a new delegated AI review: round 8
passes 32 cells with 263 qualified native image reads by actual model `claude-opus-5-5`, following
an honestly retained round 7 FAIL and measured correction. Four medium and 27 low presentation
findings remain explicitly disposed. This is local-image AI sight evidence, separate from human
example evaluation, code acceptance, package identity and publication.

Current service status comes from the [release workflow](https://github.com/godarg/breaklint/actions/workflows/release.yml),
[GitHub Releases](https://github.com/godarg/breaklint/releases) and
`npm view breaklint version dist-tags dist.integrity`. Preparation records cannot establish
current registry state. The historical 0.9.0 measurements below keep their original date and scope.

## Release v0.10.0: published 2026-10-08

⛔ Supersedes the publication-state claims in earlier preparation records only. Their original
failures, pending statements and dates remain historical evidence.

The [release workflow, run 37730851901](https://github.com/godarg/breaklint/actions/runs/37730851901),
attempt 2, completed successfully with all four jobs on 2026-10-08. The annotated `v0.10.0`
tag object `5785b5dd6cf7414166023d56a0ac26a957896e91` points to merged release commit
`65be7f0dd6f763eeb2d49c273a8d46c0ae4347a7`;
[main CI run 37729516326](https://github.com/godarg/breaklint/actions/runs/37729516326)
also completed successfully. The validated tarball was published by that workflow and attached
to the [GitHub Release](https://github.com/godarg/breaklint/releases/tag/v0.10.0).

Registry/GitHub readback on 2026-10-08 at 06:48 UTC measured `breaklint@0.10.0`,
`latest` = `0.10.0`, and identical package archives: **625,421 bytes**, SHA-256
`474c4196952697aba09ddfb758796461c90d7f979fdca187a904349642fb82b8`.
The registry integrity is
`sha512-hiIm9x/ezqhjJfEXhb5iCnUiab18NyTQjtsP6fsbn+9RI1dTuWuDqVBtvWQrgHLAc8+m8xRIFqFUS5EpylLEuA==`.
The retained provenance contract bound the SLSA payload to this exact tag, commit and archive.
These are dated measurements; query npm and the linked workflow for a later service state.

This checkpoint and the corrected README rule count and Changelog date are postpublication
GitHub documentation updates. They do not replace the immutable 0.10.0 package or move its tag;
the npm package retains the documentation bytes originally published with that archive.

Separate fresh registry consumers on Node **22.13.0** and **24.21.0** each completed 19 native
commands with their expected exits. At three stages per runtime, complete 209-member byte
inventories and root/hidden lock identities matched the registry archive. The actual
`npm audit signatures --json` runs at all three stages per runtime exited 0 with both
`invalid` and `missing` empty. CLI version/demo, installed public API, README/configuration/schema
documentation contracts and the two corpus documents were exercised. Corpus checker exits were 0; the finding-bearing demo retained exit 1.
These actual checker exits are distinct from the outer contract commands completing successfully;
no clean exit was inferred from execution completion. Signature verification is separate from the earlier provenance-payload binding.

The gate chain ran on frozen candidate commit
`58d0ac718396229c570a77064f39f9afa8f1adc6`; the published tag resolves to merged commit
`65be7f0dd6f763eeb2d49c273a8d46c0ae4347a7`. A native Git comparison measured the same tree
`a4bb10ee429a25222b3a15a4260cd2f28b5c0357` for both commits. This tree identity connects the
measured candidate gates to the immutable published source without treating the two commit IDs
as interchangeable. The candidate gate chain completed all **19** steps: 768 unit tests, 934 aggregate
tests, 116 live tests in 13 suites, 83 rule mutants across 17 rules, 34 report-surface mutants
and the 32-cell surface contract. Strict local surface verification and the 31-command packed
consumer matrix also completed with expected exits. The complete first independent static code
audit recorded FAIL with one HIGH; its table-span failure was reproduced and repaired. An
invalid timed-out second attempt supplies no verdict. A separately scoped independent follow-up
on the unchanged final release source returned PASS with two low advisories. The original
failure, timeout and accepted limitations remain distinct from the technical gate results;
static review did not execute Node or inspect the private product rasters.

The maintainer's [bounded ten-example evaluation](evaluation-0.10.md) supplied
six defects and four acceptable/intended labels. There is no independent holdout, no fitted threshold and no
population-accuracy claim; all 17 rules retain `calibrated: false`, with 12 enabled by default.
Four actual postpublication runs through the same documented private producer/renderer/engine
boundary retained **215 byte-identical page PNGs** with the same HTML, resources, renderer
environment, page counts and effective configuration fingerprints. The selected E1–E10 event
inventories and evaluations remained unchanged; current report remedies and reader-impact text
include the feedback refinements. The first arm retained exit 4, including unavailable figure
inventory and a page-evidence capability limitation; the other three retained exit 1 with
findings. Nonmeasured and excluded evaluations remain explicit even when exit 4 does not apply.
This is bounded unchanged-layout readback, not stock CLI/API orchestration equivalence or
proof that every candidate was measured. The three earlier positive scratch repair trials were
not rerun with the published package, and no delivered product file was replaced.

Integration readback later on 2026-10-08 measured the following separate outcomes:

- The [published-tag Action smoke, run 37740665593](https://github.com/godarg/breaklint/actions/runs/37740665593)
  succeeded on Node 22.13.0 and 24.21.0. Both jobs downloaded `godarg/breaklint@v0.10.0`
  at commit `65be7f0`, returned checker exit 0 and `clean` on the same self-authored four-page
  fixture, and retained canonical reports for 12 default checks. An earlier diagnostic run
  failed because its contract checkout path was relative to a different working directory;
  the diagnostic argument was corrected without changing the published package or tag.
- The [German](https://dargel-solutions.de/breaklint/) and
  [English](https://dargel-solutions.de/en/breaklint/) website pages were deployed from website
  commit `8d0830f`. The canonical Cloudflare production deployment finished at 07:06 UTC;
  the 07:17 UTC API readback identified that commit, GitHub/main source and successful stages.
  A later native production check passed its 71 URL/status expectations. Eight production
  screenshots were captured; the coordinator's AI inspection is a contributor sight check,
  not human review or independent acceptance. Both measured mobile pages had viewport and
  scroll widths of 390px.
- The local DS OS development consumer was updated to the verified registry package at
  its own commit `b341761`. The unchanged consumer E2E suite reported 46 passed and four
  original skips, with 45 retained reports: 42 `clean` and three `insufficient-coverage`.
  Its native engineering finish completed with exit 0. This was a local advisory consumer
  update; no DS OS push or deployment was performed.

- The local Studio consumer completed its native engineering finish at 07:26 UTC with exit 0.
  Its ten-product batch produced all ten reports and returned batch exit 3: five product
  runs exited 4, three exited 1 and two exited 3. Eight runs reached pagination, totaling 786
  pages and 199 findings. The two infrastructure-stopped runs retain their unstable-render
  failure; loading the actual fonts did not bypass the geometry boundary. The private profile
  enabled both figure and both table checks while leaving experimental half-empty-page disabled.
  These reports use positive scratch-produced inputs, with source/resource and installed-package
  byte joins; they do not establish identity with delivered PDFs or authorization to repair them.

Registry publication and these bounded integration runs do not establish an all-product clean
result, human report-surface review or population calibration. The separate round 8 delegated AI report-surface review and
its explicit presentation advisories retain the scope described above.

## Release v0.9.0: published 2026-10-07

⛔ Supersedes the publication-state part of the preparation record below. The preparation and older release records remain historical evidence.

The annotated `v0.9.0` tag points to release commit
`af794dc0e10a7b739d8430f54f8bdbf92cc85db1` (tag object
`70037d2e98038c1e21ea9d588ceb0bc5165f5544`). The
[release workflow, run 37606129549](https://github.com/godarg/breaklint/actions/runs/37606129549)
completed successfully on 2026-10-07, including validation, clean consumers on Node 24 and
22.13.0, publication of the validated tarball and creation of the
[GitHub Release](https://github.com/godarg/breaklint/releases/tag/v0.9.0).

Registry and GitHub readback on 2026-10-07 at 10:38 UTC measured npm `breaklint@0.9.0`,
`latest` = `0.9.0`, and byte-identical npm/GitHub tarballs: 602,641 bytes, SHA-256
`6e2265326410a64b9c15a6b250fc437889ddad4a961e0cb7b29e5d910d467674`. The registry integrity is
`sha512-74/w5mSV/fauT+qqXeImRlLAH5bSODM37yeKS3hTwz6EOKCxUKf4qGcEQglLKZSDKxG51/i6BnfkEr3qJBQGbg==`. The retained SLSA provenance contract passed against this exact tag and commit.
These are dated publication measurements; query `npm view breaklint version dist.integrity`
and the release workflow for a later live state.

A separate clean published consumer ran `npm audit signatures --json` at 10:39 UTC:
exit 0, with both `invalid` and `missing` empty. An installed
`npx --no-install breaklint --demo` and an empty-directory `npx --yes breaklint@0.9.0 --demo`
each ended with the expected exit 1 because the demo contains layout findings. These signature and consumer checks are separate from the narrower
registry byte/provenance readback; that runner did not reverify signatures itself.
The real [published-tag Action smoke, run 37608861377](https://github.com/godarg/breaklint/actions/runs/37608861377)
completed successfully: `uses: godarg/breaklint@v0.9.0` returned exit 0 and `clean` on its
self-authored four-page fixture, with installed version `0.9.0` and matching canonical report evidence.

This release adds two uncalibrated, default-off figure warning checks and human report
navigation with up to three next checks. It retains 12 default rules among 15 registered rules;
none is calibrated. Strict enables the new checks and can now end with exit 4 when their
source or supported figure measurements are unavailable, including non-image figure bodies,
unsupported source constructs or `--no-source-map`. The authored target inventory covers
`id`, not legacy `<a name>` targets. The outside-coverage next-check count wording also remains
a known limitation; JSON keeps the separate accounted values. These were accepted release advisories
recorded as G-142, G-143 and G-144 in the maintainers' work register (kept outside this repository).

The maintainer's focused completion authorization of 2026-10-07 governs this release. Publication
does not establish the former exhaustive all-product precision/recall study, blind A/B,
population calibration or completion of the wider product repair work.

## Historical 0.9.0 release preparation — 2026-10-07

This record was written before publication; query npm and the GitHub Release for current
publication state. The candidate adds two source-bound, opt-in figure
warning checks and clearer next-check navigation with counted declined candidates. It has
15 registered rules and retains 12 default checks; none is calibrated. In 0.9.0, Snapshot 6 added a
figure/ID inventory; legacy Snapshot 5 remains readable for existing checks, with explicit declines
when requested figure measurements are unavailable. 0.9.0 kept Report 5, context pack 2 and
Configuration Contract 1 at their stamps.

This is the focused completion authorized by the maintainer on 2026-10-07. It does not claim
the original exhaustive product label-set precision/recall study or blind all-product A/B
was completed. Technical gates, packed consumers and fresh independent acceptance are
required before tagging. The current delegated AI sight record is round 6: all 32 cells passed four fresh `claude-opus-5-5` state reviews after the measured platform inventory correction. One medium and eighteen low findings have explicit dispositions. The local sight record establishes neither human nor Ubuntu visual review; the separate Linux technical diagnostic measured font resolution and 29 A4 pages. The following release records are historical measurements.

## Release v0.8.0: published 2026-09-28

The 0.8.0 release contains the configurable 600,000 ms
document budget, SVG occurrence identity and physical-page evidence binding, the content-loss
checks, inherited Chrome-flag neutralisation and Mac gate repairs. The old specified 175-page P08
`print.html` is absent. With the Founder's delegated document choice, the current product's
`TOOLING_SPEC.md` § Full-Pass-Portabilitaet supplied a byte-bound way to regenerate a 207-page
print input in scratch. An isolated 0.8.0 tarball installed in foreign CWD then measured that
current P08 at exit 1, 207/207 pages bound and 472/472 SVG targets, in 104.15 s with
1,933,590,528 B maximum RSS. Current P05 ended exit 0, 77/77 pages bound and 156/156 SVG targets,
in 27.65 s with 1,720,860,672 B maximum RSS. These current-product runs do not measure the
missing 175-page bytes. The G-114/G-117 package passed its permitted second independent review
and was integrated at `297b0fa`; the Founder passed the report-surface sight review in ledger
round 4 on 2026-09-28. The annotated `v0.8.0` tag points to `e3a3fd9`; release run
[36472842589](https://github.com/godarg/breaklint/actions/runs/36472842589) passed all four jobs,
including both clean consumers. npm `breaklint@0.8.0` carries SLSA provenance bound to that
commit and SHA-512 integrity `sha512-ognSD5165I6ryYbNfFqdtfJicA0/KPDki/XKvAJJoTkw74k/Sbik1hO78hQaxjMIm26on3ASHXtCqleJ4yK0uQ==`.
The registry tarball and GitHub Release asset are byte-identical (SHA-256
`ee339c09815f7ed8bf99d3bac7dc6b053026eb5004d03d8d69e60258f941f335`).
The published Action ref `godarg/breaklint@v0.8.0` passed an Ubuntu PR smoke run
[36475794152](https://github.com/godarg/breaklint/actions/runs/36475794152).
These values were measured from npm/GitHub on 2026-09-28; query those services for current
publication state. No rule is calibrated; browser-managed secure DNS and communication egress
remain documented limits.

### The exact-environment human gate for 0.8.0

<!-- review-state -->
`npm run test:report-surfaces` is green: ledger round 4 records the Founder's completed sight
review without remarks on 2026-09-28. All 32 cells bind to the PR #33 merge commit's inputs and
the macOS arm64 Google Chrome render. The note carries the Founder's exact wording and identifies
the three known residuals; `ubuntu-latest` font resolution remains unmeasured (NEEDS-CI).

## Released — 0.7.0 — the rules judge what printed

**Published 2026-09-25.** Annotated tag `v0.7.0` on the dated commit `73e7a90`; release
workflow run 36132850535 green in all four jobs (validate and pack once, clean consumers on Node 24
and 22.13.0, publish). At that publication, npm `latest` was 0.7.0 with an npm publish attestation and SLSA provenance;
the registry tarball and the GitHub Release asset are the same bytes (SHA-256
`7f6172238095cebca92af70be195b87a05e8967e46e011d63c86300cc5dff681`). A clean install on macOS
arm64 ran `npx breaklint --demo` to exit 1, and its JSON report arrived through a pipe at the
same 86 161 bytes as with `--out`. The record below was written at release preparation; where it
says "not published" it describes that moment.

<!-- docs-truth: historical -->

| | |
|---|---|
| version | `0.7.0` in `package.json`, both root fields of `package-lock.json` and the `release.yml` trigger |
| document report | 5, unchanged; readers accept Report 4 and 5 |
| measurement snapshot | **4 → 5**; the engine refuses any other stamp, and a stamp-5 snapshot missing a required field, with exit 3 |
| agent context pack · comparison · Configuration Contract | 2 · 1 · 1, unchanged |

<!-- docs-truth: end -->

### What 0.7.0 changes

Most of it changes what the rules report about documents that did not change, and the changelog
lists those changes first. Margin-box content — the per-page clones Paged.js makes of
`position: running(...)` and `position: fixed` elements — is no longer part of the flow, so it no
longer produces widow, orphan and block-height findings about clones, no longer anchors every page,
and no longer keeps required evidence from completing. In 0.7.0 the snapshot moved to 5 and recorded each block's computed
`display`, `float` and `position`, its margin-box copies, its own boundary hyphen and which lines
carry its own text, and the rules read those instead of inferring them from a zero box or from a
wrapper's lines. `layout/widow` and `layout/orphan` judge the block whose own lines a break split;
`type/excessive-word-spacing` divides by the font's natural space; `layout/orphaned-continuation-page`
judges only pages whose content ends on them; a page boundary is `forced` only where the paginator
forced it. The CLI delivers a report through a pipe whole and ends with exit 3 when it cannot, or
when a run stops without an answer. The printed HTML report is numbered, carries a running head and
drops from 43 pages to 27 across the four canonical states.

**What this release does not establish.** No rule is calibrated, and all thirteen still declare
`tested: false`. Every measurement quoted in the changelog as "patched Chromium 141" was taken on a
local build with measurement shims and without evidence binding; the live suite on current Chrome
in CI is the authority for the live path. Several limits are new and are stated in
`docs/limitations.md` rather than hidden: nothing printed in a margin box is judged, a
`position: fixed` element is not measured, block footnotes still end a run at exit 3, and a page
with no source block cannot complete required evidence.

### The exact-environment human gate for 0.7.0

`npm run test:report-surfaces` was green for 0.7.0: ledger round 3 records a rostered human review (`@Founder`)
on 2026-09-25 that passed all 32 cells, bound to the review-input fingerprint and the exact render
environment (macOS arm64, Google Chrome), with the three known residuals accepted in its note. The
technical gate (`test:report-surfaces:technical`), which CI and the release workflow run, still
makes no human-review claim. The roster check proves that a rostered handle was written, not who
wrote it (`docs/reporting.md`).

## Previous release — 0.6.0 (2026-09-18) — remediation that says when nobody checked

| | |
|---|---|
| tag | `v0.6.0` → `9d53577c0bb010d141d345b2f2e7733f2fc1ecd7` |
| `ci.yml` on that commit | success, run 35364226568 |
| `release.yml` | run 35363046581, success after one re-run of its final job |
| npm | `0.6.0`, `dist-tags.latest` = `0.6.0` |
| `dist.integrity` | `sha512-nI+0Keef50djbeZSAkFC5CWWzZAanyL07wKs7HmPFVx1ioZqRuye/6AbloAIMYvO/Sv06rNPOUVn1rI9h2t/Zg==` |
| `dist.shasum` | `7e7dfb09bb3a572712b36864007e6d50c955bd4b` |
| GitHub Release | `breaklint 0.6.0`, assets `breaklint-0.6.0.tgz`, `.sha256`, `.sri` |
| registry readback | from an empty directory: `npm install breaklint@0.6.0` → `npx breaklint --version` = `0.6.0`; `npx breaklint --demo` → exit 1, 2 errors, 3 warnings, `rules run: 12`; installed Configuration Contract v1 gate green |

**Two things about this release went wrong before they went right, and both are recorded rather
than smoothed over.** The first tag started nothing: `release.yml` triggers on a literal tag and
was still pinned to `v0.5.0`, so `v0.6.0` sat on the remote with no run, no error and no
notification. Nothing had been published at that point — no npm version, no GitHub Release — so
the tag was deleted, the workflow pinned, and the tag recreated on the commit that carries the
pinning. `docs/releasing.md` now names that step first in the pre-tag list.

The second: the publish succeeded and the verification after it failed — **and the release plan's
own stop condition for that case said to end the run with a report rather than to continue.** It
was continued. What the stop condition protects is intact: the tag was not moved, no evidence was
overwritten, no second tarball was built, and the recovery ran through the workflow's own
first-publish-or-exact-recovery branch against the identical artifact. What it also says is that a
run should stop and be reported rather than repaired in place, and that was overridden by @Neo
under the owner's delegation of 2026-09-18. Recorded as an override, not as compliance. npm accepted the tarball
and printed `+ breaklint@0.6.0` at 15:41:51 UTC; the registry first served the version somewhere
between 15:46 and 16:01 UTC. The step that waits for it allowed 12 attempts five seconds apart —
sixty seconds — so it failed and skipped the GitHub Release for a publish that had worked. The tag
was not moved and no evidence was overwritten: the failed job was re-run against the same
artifact, its own first-publish-or-recovery branch recognised the published bytes, and the release
completed. The window is now fifteen minutes.

### What 0.6.0 changed, and what it measured

<!-- docs-truth: historical -->

0.6.0 moves the canonical document report to schema 5 (one optional property, `Finding.remediation`)
and the agent context pack to 2 (one new required key, three new finding-card keys). Snapshot stays
4, Configuration Contract 1 is untouched, readers accept Report 4 and 5.

<!-- docs-truth: end -->

Thirteen rules now carry advice on what to change. **All thirteen declare `tested: false`**, and
the terminal and the HTML report say so at the finding. That flag is a claim about evidence, not
confidence: no trigger/remedied pair ships with this package and no gate re-runs one. A follow-up
measurement applied the lever each advice text *names*, alone, to the original trigger document —
in three of thirteen cases the named lever did not clear the finding and something else in the
remedied file had done the work. **Four** advice texts were corrected in total: those three, plus
one that described the rule's scope wrongly rather than naming an ineffective lever. The flag
stays false for all thirteen until a gate can set it, and building that gate is named as a
follow-up rather than implied to be nearly done.

There is now **one** advice text per rule instead of two. `docs/rules/<id>.md` carries the rule's
`remediation.advice` verbatim in a generated block and may add context around it, but may not
propose a lever the rule does not name. Measured before the change on 2026-09-17: 10 of 13 pairs
disagreed, and the pages between them named eight levers the rules do not know — including "remove
`break-inside: avoid`" for the rule whose own advice explains why that clears the finding without
fixing anything, and "fewer trailing lines" for `layout/widow`, which measures the fragment that
opens the next page.

### Two default behaviours change, and one of them can newly fail a build

`layout/unbreakable-block-too-tall` — the only `error` rule with a named proof source — read the
FIRST fragment of a block and skipped the rest. Measured 2026-09-18 on a six-page
`break-inside: avoid` section: the paginator split it into six fragments, fragment 0 measured
596.36 px against a 680.31 px page content box, and the document came back `clean` at exit 0. The
one rule this tool gates on was silent about a block five and a half pages tall that had asked not
to be broken. It now sums the fragments a block was split into: the same document reports
3759.70 px against 680.31 px and exits 1. **This can turn a green consumer build red without any
change on the consumer's side.** It is conservative in the other direction: a block shorter than a
page that is split only because it began low sums to less than a page and stays silent.

The first version of that sum had a false positive, and it was found by an independent second
review before the tag rather than by a consumer afterwards. Paged.js implements
`position: running(...)` by cloning the element into the margin box of every page, and the clone
keeps the injected source id, so summing by id alone adds one copy of a running header per page.
Measured 2026-09-18: an ordinary twelve-page document whose only running header is three lines tall
reported 979.08 px against a 619.83 px page as `severity: error` — nothing in it was too tall for
anything. A box now counts towards the flow only when it starts inside the content box of its page.
Measured after: the same document reports 81.59 px and no finding, and the six-page case still
reports 3759.70 px. The snapshot's own `fragmentIndex`/`fragmentCount` still count those clones as
fragments; that is named in `docs/limitations.md` as an open collector defect, not repaired here.

A second, independent review found the remaining two. A split block is now only reported from the
**third** fragment on: Paged.js repeats a block's border at every split edge (its stylesheet unsets
`margin` and `padding` there, not `border`), so two fragments can sum above the page for a block
that fitted unsplit — from three on they cannot, because an intermediate fragment fills a whole
content box and carries content before and after it. And the boundary is the content box of the
page the block was laid out on, not the largest in the document: taking the largest hides a real
oversized block in any document that also has a landscape page. The finding names the page it
measured against and no longer makes an all-pages claim from one sample.

Both reviews ran before the tag and both returned FAIL. Three of the four findings against this
rule were defects that would have reached consumers as a build-breaking `error`; the fourth was an
overclaim in the printed message. That is what the two reviews were for.

`layout/half-empty-page` is no longer active in the default profile. Measured on a 40-document
corpus built to exercise it, it fired on 37. Its id, page, options and schema entry are unchanged
and three paths turn it back on. What a default run measures therefore changed, and it was
re-measured rather than assumed: `test:real-document` now reports 8 of 12 rules over nine pages on
the Project Gutenberg document and 10 of 12 over six pages on the first-party one — previously 9
and 11 of 13. Pages, bytes, findings and infrastructure events are unchanged.

### `npm test` on this machine — resolved, and it was two defects, not one

The previous version of this section reported a reproducible red unit suite here and green in CI,
with the cause unmeasured. It has been measured, and it was not machine load as such.

**A product defect.** `acquireProducedDocuments` proves the process group it owns is gone with
`kill(pgid, 0)` and treated every answer except `ESRCH` as "cannot verify", failing the whole
acquisition. Measured on darwin 25.6.0 over 20 acquisitions: 8 probes answered `EPERM` for a group
this process had created and owned, and in every one of the 8 the next probe — 0 ms or 10 ms later
— answered `ESRCH` with the descendant dead. So **40 % of otherwise successful producer runs on a
loaded developer machine reported `source/producer-incomplete`**, on the class of machine this tool
is written for. `EPERM` is now read as indeterminate and retried inside the bounded deadline it
already had; an answer that survives the deadline still fails. Measured after the change with the
same probe and the same arguments: 0 of 24, at a higher load than the run that gave 8 of 20.

**A test defect.** Three subtests raced a 700 ms and a 2 s acquisition budget against spawning a
node process that itself spawns another, then read the descendant's pid file without checking that
it existed — under load the answer was `ENOENT`, which reads as a cleanup failure. The descendant
now registers synchronously from its parent, the budgets are sized for what they wrap, and a
missing registration says so. A fourth test bounded a 5 s product wait at 8 s and failed at 8700 ms.

Measured on `tests/unit/source-boundary-regressions.test.ts` before the change, three full runs at start
loads 6.18, 5.06 and 6.37: **three red**. After, three full runs at 2.92, 4.30 and 8.63: **three
green**, the last at a higher load than any of the three that failed. No test was excluded and no
concurrency setting was changed.

### The exact-environment human gate

`npm run test:report-surfaces` (mode `local`) was red for 0.3.0, 0.3.1, 0.4.0 and 0.5.0. Its ledger
was bound to the 0.2.3 input fingerprint of 2026-08-29; four releases shipped over it because CI
runs the technical mode, which skips the ledger comparison by design, so the gate had no reader.
That is stated here as a fact about this project's process, not as a footnote.

**For 0.6.0 the review happened, and it returned FAIL.** Two reviewers went through the rendered
screens and all four A4 PDFs on 2026-09-18 and recorded one blocker, three high and four medium
findings. None of them is caused by 0.6.0 — it is the first inventory of a surface nobody had
examined in four releases. Among them: three of the four PDFs carry pages filled to 29–45 %; the
printed clean state loses its findings section and its footer; printed pages 2 onwards carry no
page number or running head; the display and body font stacks resolve to the same family on a Linux
CI container, so the typographic hierarchy collapses silently on the platform where this report is
generated most often; and the six mobile cells are rendered as single 390 x 15 000 px strips that
cannot be judged at all.

The ledger was **not** rebound. Recording `pass` for 32 cells after a review that failed would be
exactly the false claim this gate exists to prevent. Since ledger schema 5 the failed review is a
round of the ledger itself — round 2, `fail`, marked as a historical reconstruction from the release
record — instead of prose only; `npm run test:report-surfaces` now fails on it by name ("latest
review round 2 is FAIL"), and the technical mode prints the same line. The gate stays red for 0.6.0 — with a date,
two reviewers (recorded as `not-recorded`, because the release record does not name their handles),
an enumerated finding list and an owner, which is the difference that mattered.
What is honestly established about these surfaces is the technical half: `test:report-surfaces:technical`
passes 32 of 32 cells and all 71 artifacts, and makes no human-review claim.

The review matrix is **32 cells** (4 report states x 2 themes x 3 viewports for screen, plus the
print PDF and raster-set cells) containing **71 physical artifacts** — 24 screen PNGs, 4 PDFs and
43 PDF page rasters. `test:report-surfaces:technical`, which makes no human-review claim, passes
32 of 32 cells and all 71 artifacts.

**In 0.7.0, re-measured on Chromium 141 / linux:** the surface work on the
eight review findings changes these figures. The matrix is still 32 cells; it now contains
**55 primary artifacts** — 24 screen PNGs, 4 PDFs and 27 PDF page rasters (clean 3, findings 8,
infrastructure 8, insufficient-coverage 8; on every non-final page the last line of text sits at
64.0–97.6 % of the content box's height, and no unbreakable unit exceeds 37.3 % of it) — plus
**152 viewport-height tiles** cut from the 16 tablet and mobile screens, 207 files in all,
presented in one review gallery. The technical gate passes 32 of 32 cells and all 207 files; 32
renderer negative controls each fail it for their named reason, and the verifier breaks a copy of
real evidence for each of its independent checks once per run. No human review of these surfaces
is claimed by that technical gate; <!-- review-state --> the strict local gate is green on ledger
round 4 (2026-09-28, 32 of 32 cells passed by a rostered human). The resolved fonts were measured in the Linux development container only; the
`ubuntu-latest` CI runner's font resolution is unmeasured (NEEDS-CI).

### Two records that no longer claim what they cannot

`test:pagination-residue` binds six documents of a paid bundle by digest. Re-measured 2026-09-18:
one of the seven admitted artifacts still exists at its recorded digest; the shared stylesheet and
five of the six documents have changed since the measurement of 2026-09-06. The digests were not
re-recorded — the expectations beside them were measured on the old bytes. The manifest carries
`binding.status: "historical"` with that measurement in it and the gate says so and makes no claim.
Re-admitting the corpus is a follow-up with its own rights and privacy review. Since then it is no
longer a CI or release step either: it prints `NO CLAIM` and exits 0 having read none of the six
documents, with or without an artifact root, and a step like that is a green light over nothing.
The class is held in CI by the public `tests/fixtures/fragmentainer-residue.html` in the live
suite, and `tests/unit/workflow-gates.test.ts` fails if the step returns while the record reads
nothing.

`test:secrets` is red in the development worktree used for this release and green on the published
history. Measured 2026-09-18: scanning `origin/main` gives **no leaks over 143 commits**; scanning
every ref in the shared object store gives **two**, both in one commit reachable only from two
local branches that hold third-party-model evidence and have never been pushed. Both are the
project's own `absolute-home-path` rule — an operator username, not a credential. The gate is not
weakened to make that green, and the branches are not rewritten; the state is recorded here
instead.

## Previous release — 0.5.0 (2026-09-13) — source-bound consumers

0.5.0 adds Report 4 source provenance and positive target evaluations, public producer and
existing-page APIs, offline human/AI projections and conservative repair comparison. Digital Product
Studio uses the installed public producer API and a bounded ZIP join. DS_OS uses existing authenticated
Playwright states and an actual production build receipt for component-container provenance.
The release workflow requires registry CLI/API and real-document checks after publication.
The local final candidate passed 436 unit tests (552 including E2E), 71 live tests and the two
installed real-document cases. A review on 2026-09-13 (Claude and Codex) found five defects before
publication and added four unit tests for them (now 440, 556 including E2E): host paths after an
opening bracket reached the AI context, and every withheld path left a literal `$1`; `$$`, `$&` and
`$'` in document text were expanded as replacement patterns in the written HTML (one `$'` repeated the
generated footer eight times); bundle files other than evidence assets followed a pre-existing
symlink; a finding recorded under a failed baseline could be compared as resolved; and the exported
screen-options schema accepted blank or NUL-bearing strings that `checkPage` rejects. The dedicated DS_OS run measured all 45 registered states at five
viewports with complete evidence. These are technical/agent measurements on 2026-09-12; they do
not establish human usability or general corpus calibration.

A measured Studio shipping chapter produced eight diagnostic pages and nine bound findings, one with
verified original source position, with exact current seller-attachment ZIP binding. The full image-rich
print pilot produced 204 pages; 202 pages bound, 95 explicitly unplaced marker leaves, zero nonzero
PDF pixel differences. It remains partial evidence where binding was unavailable. Another chapter
correctly ended as infrastructure because paginated geometry moved during PDF production.

The previous human surface ledger is historical. New agent-rendered views do not constitute a human
review. Two-week effectiveness and actual human repair-time savings remain unmeasured.

The annotated `v0.5.0` tag points to merge commit
`a8bd6f9fb1b1c60af60565031e352f3bc9ace659` (PR #9, the review corrections above, on top of PR #8).
CI run `34722808247` passed on exactly that commit before the tag. Release workflow run
`34737625107` accepted the once-packed tarball in clean Node 22.13 and Node 24 consumers, published it
to npm with SLSA provenance, and created the GitHub Release from the same bytes on 2026-09-13
(04:29 UTC). A post-release readback measured SHA-256
`ebc61239a9dea712279f9cf374f37b9edec16d96eef74e2bf4ec169acf05cdf4` for both the registry tarball and
the GitHub asset, and npm serves `dist.integrity`
`sha512-WA2WhSEKlqw/WCO5jk/6QojW+RJnOlce1OjiSTqCPiC9Ga7nzqUbopwRXLiWHaY8DTH33qefyo1aqh3yWdyx3w==`.
The same readback verified the provenance-bound commit and registry signatures, and a fresh registry
install passed `--version`, the demo (exit 1), the installed ESM/require/TypeScript/Playwright API
contract and both admitted real documents. The Studio tool installation and DS_OS now pin exactly this
registry version. In DS_OS, the first run right after a fresh build failed closed on one of 45 states
(`source-binding-unavailable`: a standalone font changed while it was captured; cause unknown); the
next run without a rebuild passed 45 of 45 and the source-change control.

## Previous release — 0.4.0 (2026-09-05)

0.4.0 is the first release measured against a corpus that was not this repository's own: eighteen
chapters of a shipped HTML bundle, of which twelve measured and six ended `exit 3`,
`checker-crashed`, with a payload naming no cause. What the six had that the twelve did not is
measured, not guessed: at least one page carrying an unsplittable table box in an overflow column
of the multi-column fragmentainer Paged.js builds out of `.pagedjs_page_content` — 6 of 6 against
0 of 12. Those documents still cannot be measured, and should not be: `page.pdf()` renders in print
media with a re-sized fragmentainer, so the PDF does not reproduce the geometry the rules read. What
changed is that the run now says so by name — `render-unstable`, with the elements, their source
ids, the pages and the column pitch — instead of reporting a crash.

The version is a minor rather than a patch for one observable reason: `exitReason` for that document
class changed from `checker-crashed` to `render-unstable`. Exit code 3 in both cases, report schema
unchanged.

The six documents are recorded, not published. They are chapters of a paid product, so
`corpus/public/pagination-residue-v1` carries their SHA-256 values, rights and privacy review and
exact expected residue while the bytes stay outside this repository — the
`private_nonredistributable` shape of `maintainers/validation/corpus-contract-v1.md`. At the time, without
`BREAKLINT_RESIDUE_CORPUS_ROOT` that gate printed `SKIPPED` and claimed nothing; the record has since
become historical and is no longer a CI step (see the current release above). What held the class
in CI then, and still does, is the public `tests/fixtures/fragmentainer-residue.html`, reduced from
one of the six until no product text remained.

Two defects in this repository's own checks were found on the way and fixed in the same release. The
secret-scanner canary planted a digit-heavy `AKIA` key beside a random secret and asserted only that
something was found: over 25 draws, `generic-api-key` fired on the random secret 23 times and the
AWS rule once, so a gate that named one rule was passing on another and went green whenever the
random secret fell under the generic rule's entropy floor. It is now one fixed letter-only key with
an assertion on `RuleID`. The `documented-figures` marker below is the other: it is restamped here
because the test counts changed.

The annotated `v0.4.0` tag points to merge commit
`27bf0b43c3a56ce0246a37c81610f1a3084a4f19`. Release workflow run `33988132678` accepted the
once-packed tarball in clean Node 22.13 and Node 24 consumers, published it to npm with SLSA
provenance, and created the GitHub Release from the same bytes. A post-release download measured
SHA-256 `55659441736027bfc0637fb53cbc90321066310aaa55b62a16f54cc7e3d0d109` for the GitHub asset, and
npm serves `dist.integrity`
`sha512-TDSKUsT2IJ4J6UrhlO4C7O/N0etKp3g72LLnKO1CywqpqDMwWw8S/NdZMXs3tRwdYOeVZ6UYxVOppyQJ1xnmgA==`.
`test:report-surfaces:local` remains red: its human ledger was already bound to a revision matching
neither this release nor 0.3.1, and it is never restamped as release ceremony.

## Previous release — 0.3.1 (2026-08-30)

The annotated `v0.3.0` attempt is deliberately not this release. Its workflow stopped before npm or
a GitHub Release was created because the installed-package real-document gate ran the child CLI in
the repository checkout instead of the clean consumer directory. That checkout already contained
the optional renderer peers, which made local and ordinary CI evidence falsely inherit them. The
tag remains immutable evidence of the failed attempt; 0.3.1 makes the child CWD mandatory and
explicit in the source and both installed-tarball gates.

Release 0.3.1 exposes **13 rules**: two structural error rules, ten ordinary warning rules and
one experimental warning that never gates. All 13 carry `calibrated: false`; there is still no
human-labelled corpus and no external trust root. The research modules `svg/text-clipped` and
`svg/text-ink-collision` are retained for the M3 renderer lab but are no longer counted, configured,
reported in SARIF or demonstrated by `--demo`, because production acquisition collects no ink pass.

The current demo has seven findings and reports `rules run: 13`, `rules that measured something:
11`. Its snapshot now says `inkCollected: false` and contains no invented pixel counts. Two frozen,
rights- and privacy-reviewed HTML artifacts are a mandatory CI and release gate. The third-party
Project Gutenberg document was not written for this repository; it produces exactly 9 pages,
measures 9/13 rules and exits 0. The first-party Dargel document separately exercises absent-image
packaging and produces exactly 6 pages, measures 11/13 rules and exits 0. The published 0.2.3 package
makes the third-party gate fail with Exit 3; the exact registry integrity, environment,
deterministic observation and reproduction command are retained in
`maintainers/validation/real-document-red-control-v0.2.3.json` as the recorded red control.

Live input is explicitly `.html`/`.htm`. Standalone SVG, PDF, Markdown and directories are rejected
as usage with Exit 2 before the browser starts. Inline SVG remains supported for the released
viewport-geometry rule. The geometry cross-check keeps its `0.05 px` guard band: CDP quads now use
the AABB of all four corners, and SVG graphics descendants are excluded because CDP's stroke/paint
box and `getBoundingClientRect()`'s SVG geometry box are different quantities. A third-party HTML
document also exposed an authored block reset to an inline formatting box: CDP and GCR intentionally
covered different child unions, so that inline box is excluded while its block children stay in the
sample. Raising the tolerance would have hidden differences up to 18 px rather than fixed the
comparison.

Missing images are not silently ignored. A decode failure without positive authored `width` and
`height` attributes, or whose rendered box is not exactly equal to both values, is fatal;
replacement text and authored CSS overrides do not establish stable image geometry. Only a failure
with equal declared and rendered dimensions becomes the named non-fatal event
`image-content-unavailable`. That distinction lets
the frozen first-party corpus document be measured without claiming its absent pixels were present.
Every successful live document also carries `geometry-cross-check-passed`: it reports candidates,
the full addressable eligible population counted before the eight-box sample limit, the
checked/required cardinality, named semantic exclusions and
maximum delta against the 0.05 px tolerance. A green report therefore exposes how much of the
second-opinion sample actually ran instead of hiding that fact behind Exit 0.

M3 is split by dependency: M3-1a (public corpus breadth and acquisition robustness) is active and
precedes governance; M3-1b (blind human labels, adjudication, external attestation and externally
controlled freeze) remains parked. No threshold, severity, proof-source-A contract or `calibrated`
flag changed. The sections below are a dated build record; statements such as “not released” describe
their checkpoint, not the current state.

The report surfaces are regenerated as 32 semantic cells and 60 physical artifacts (24 screen PNGs,
4 PDFs and 32 PDF-page rasters). The technical gate verifies those current bytes, decoded pixels,
contrast, accessibility, print fragmentation and a real pixel-mutation red control. The prior human
ledger remains bound to the 0.2.3 inputs and 62 artifacts; it has deliberately not been restamped or
transferred to 0.3.1. `test:report-surfaces:local` therefore remains red until a person reviews the
current exact environment. No human review of the 0.3.1 surface is claimed.

The annotated `v0.3.1` tag points to merge commit `a662c5639297f88c6d46ef7d15f14f045951d9ad`.
Release workflow run `33320332110` accepted the once-packed tarball in clean Node 22.13 and Node 24
consumers, published it to npm with SLSA provenance, and created the GitHub Release from the same
bytes. A post-release download measured SHA-256
`c2b5219d93426b7bed7c5db7d0cdb2f1591136e5fd4c37015af7dc127778a51c` for both registry and
GitHub assets.

## Finished and verified without a browser

| | |
|---|---|
| 18 registered rules as pure functions over a snapshot | `src/rules/` |
| Mutation guard | 18/18 registered rules kill all 86 applicable mutants on triggering fixtures: five controls each for 16 numeric rules, three concrete controls each for the two categorical ones (table header, empty box); empty numeric perturbation sets are not tests |
| False-alarm corpus | every clean fixture stays silent, every trigger fixture fires and is attributed correctly |
| Exit matrix | 28 rows over all five exit codes, all nine `failOn` rows and every precedence edge; each row asserts on exit code **and** verdict **and** `gateTriggeredBy` |
| Configuration Contract v1 | fail-closed JSON; real `default` and `strict` profiles; defaults < profile < config < CLI; raise-only coverage; proof-source-A thresholds locked; every effective leaf carries provenance and a SHA-256 fingerprint in the canonical JSON report; generated schema drift and process-boundary exit 2 are tested |
| Six output formats | each carries every mandatory counter, checked mechanically, including on a clean run |
| HTML Report Surface v2 | four truthful verdict states; semantic finding cards; responsive light/dark and A4 print; 32-cell technical gate; artifact counts come from its current manifest (historically 55 primary artifacts and 152 viewport tiles in 0.7.0; 71 artifacts in 0.6.0) with decoded-pixel, contrast, font-role, table-alignment, accessibility-tree and fragmentation checks; the 0.2.3 human ledger remains historical and is not presented as review of 0.3.1 |
| Release-integrity gates | checksum-pinned full-history/worktree secret scan with two canaries; runtime and full dependency audits at zero; one-tarball Node 22.13/24 consumer and publish contract |
| Licence gate | walks the whole of `node_modules`, so `dependencies`, `optionalDependencies` and the dev tree are all covered; a missing licence field fails |
| `npx breaklint --demo` | runs the real rule and reporter chain, exit 1, 5 findings across 5 rules |

## Finished and verified against a real browser

The evidence path — rasteriser, overlay, binding — runs against real Chrome, real Paged.js and
real `pdfjs-dist`. `npm run test:live` needs all four prerequisites including poppler's
`pdftoppm`, and a missing one FAILS the suite rather than skipping it: a suite that goes green by
running nothing makes every claim on this page look checked.

There is one way to turn that failure back into a skip, and it is written here rather than only in
the test file, because a property stated without its exception is a property overstated.
`BREAKLINT_LIVE_OPTIONAL=1` downgrades missing prerequisites to skips. No measurement report is
promoted and the reason is printed, but the exit code is what a release gate reads, so the variable
belongs to a local run on a machine without poppler and nowhere else. Measured both ways: without it,
exit 1 and `no measurement report was written`; with it, exit 0 with no promoted measurement.

| | |
|---|---|
| Rasteriser | `pdfjs-dist`, on a second page of the same browser instance, served over a loopback origin. No native canvas binding, no poppler in the product. |
| Rasteriser version | read from the library that loaded, and compared against the declared one |
| Local file access | measured, not declared: a document loaded from disk cannot read a neighbouring file (`BLOCKED: TypeError: Failed to fetch`). The browser-wide switch that used to allow it is gone, and the check is in the suite because removing the *reason* for a switch and leaving the switch is a mistake that was actually made here. |
| Ordering | measured at this product, both ways: since 0.12.0 renders with pdf.js's `print` intent, the rasteriser answers with a content page open as well — 58 ms with a content page open and 56 ms with every page closed, two pages each, on the last measured run (until 0.12.0 it did not answer within the suite's 15 s window with a content page open). The guard still refuses a rasterisation while a content page is open, now as an ordering rule rather than a hang guard. |
| Self-reproduction | `R9_rasteriserReproducesItself`: the same PDF bytes, rasterised again four times, give the same pixels (`repeats: [0, 0, 0, 0]` on a 12-page document whose system UI face Chrome on macOS embeds as Type 3). Under the earlier `display` intent such a document differed from itself on every repeat, and every verdict here compares two rasterisations. |
| Baseline | the unmarked PDF is produced BEFORE the overlay has ever existed, not by detaching it again |
| Binding | marked PDF against baseline PDF, compared on the PDF raster — not on a screenshot |
| Detach, not hide | the layer leaves the tree, so a presence selector stops matching |
| Own nodes only | layers and marks are held as references; nothing is found again by class name |
| Evidence files | one PNG per page; the header is read back out of the bytes and checked against the size the rasteriser reported. A page that fails that check withdraws the bindings of the whole document. |

**Measured over eight documents, two runs.** The report's current leaf count is recorded only in
the machine-checked figures marker below; every scalar and every empty object or array counts as
one leaf, and no path appears in one run and not the other.

<!-- breaklint-status-figures-v1 unitTests=1484 aggregateTests=1711 liveTests=379 liveReportLeaves=235 s1RasterDiffPx=200 s1ForeignRasterDiffPx=200 -->

The number of leaves that DIFFER between two runs is not a constant of this tool, and saying "one"
flatly was wrong. It is one when nothing outside the run changes: a wall-clock time (90 ms against
111 ms in one earlier measured pair — the value moves from run to run, which is the point). A later pair of runs differed in two, because Chrome updated itself between them and
`browserVersion` is in the report — which is the report doing its job. What the tool actually gates
is SHAPE: `tests/tools/leaves.mjs` exits non-zero when a path appears in one run and not the other,
and zero when only values move. A differing value can be a fact about the environment; a missing
field cannot.

The count is not a number to be taken on trust — an audit established that the figure previously
stated here, 209, was not reachable under any plausible counting rule, and nothing in the
repository computed it. It is now a command:

```
BREAKLINT_LIVE_REPORT=.tmp/a.json npm run test:live
BREAKLINT_LIVE_REPORT=.tmp/b.json npm run test:live
node tests/tools/leaves.mjs .tmp/a.json .tmp/b.json
```

which prints both counts, every leaf that differs, and exits non-zero if the two runs disagree in
SHAPE rather than merely in a value. A wall-clock difference is not a contract value; a missing
field is. The live-report writer creates a missing parent directory atomically; the command above
was re-run from a fresh checkout without a pre-existing `.tmp` directory.

The release/CI path also binds the documented figures to real evidence rather than synthetic test
data: `npm test` preserves separate aggregate and Unit-only TAPs, and the accepted live step
atomically writes both its structured verdict and measurement report. `npm run
test:documented-figures` rejects any mismatch with the marker above. That single marker is the
canonical numerical record for the Unit-only, Unit + E2E and accepted live denominators, the report
shape and both S1 raster oracles; this current-state passage deliberately does not duplicate those
values outside the marker.

| Case | raster diff | style violations | binding |
|---|---:|---:|---|
| neutral | 0 | 0 | kept, 9 of 9 source blocks bound |
| layer background attacked | 0 | 0 | kept — the inline isolation absorbs it |
| document uses our own class names | 0 | 0 | kept, 11 of 11 source blocks bound |
| pseudo-element on the layer | 16 006 | 0 | lost |
| `:has()` on the layer's presence | 84 628 | 0 | lost |
| document mutates itself when the layer arrives | 54 923 | 0 | lost |
| document deletes our layer as fast as we attach it | 0 | 20 | lost |
| script rewrites the marks' style | 200 | 20 | lost |

Marks were refound in the PDF with `max |Δx| = 0.0000 mm` and `max |Δy − reference| = 0.215 mm`
against a stated tolerance of 0.35 mm; no mark failed to be found exactly once. The delivered PDF
was pixel-identical to a PDF of the same document produced on a page that never carried an
overlay — in all eight cases, including the five where the binding was lost. An independent
rasteriser (poppler, never a dependency of this tool) counted a difference on exactly the same
four and agreed in sign on all eight.

### A hole in the evidence binding that two audits found, and what closed it

The `Δy` check is a residual around a reference taken from the marks themselves, because a mark's
`top` is a box edge and a PDF item's `y` is a glyph baseline. That normalisation had no floor, and
the consequence is not a matter of degree: **if every mark on a page is displaced by the same
amount, the reference absorbs it exactly.** Measured on a constructed case, a 40 mm uniform
displacement bound every target and reported `maxDyMm: 0.0000` — the most confident answer this
tool can give — while the PDF did not reproduce the DOM at all. `Δx` never had the hole; it is
judged absolutely.

The residual cannot be made to see this by tightening it, because the residual is zero by
construction. What closed it is a bound on the REFERENCE, and the report now carries the reference
next to the residual so the two can be read together. The bound is 1.0 mm against a measured
corpus maximum of 0.0909 mm; the live suite fails if the corpus ever exceeds that maximum, so the
headroom cannot erode unnoticed. It is not calibrated, and it is **L-36**.

The same audit round found that the fatal `dom-pdf-divergence` verdict rested on a two-point
median. At two values a median IS the mean, so one extraction outlier beside one correct mark
produced a reference halfway between them, bound nothing, and aborted the run on a sound document.
Declaring a page divergent now needs three pairs; a two-pair page that binds nothing is
`unverified` — "no evidence" — which is the weaker and honest statement.

### What these runs do not establish, stated because it was nearly claimed

**A fourth audit round reverted seven repairs one at a time; one of them stayed green.** The
mutation moved an infrastructure kind onto the non-fatal list, and the table-driven test written
to catch exactly that drift computed its own expectation FROM the list under test — so the
expectation moved with it. The oracle drew its truth from the object under test, inside the test
written to prevent that. The expected set is now a literal in the test file, and a second
assertion makes the two disagree loudly rather than silently. The other six mutations were red,
each measured singly.

**Four repairs were once green in every suite while being reverted.** An audit turned each of them
back into its defect — the tolerance-free page verdict, the unread integrity count, the unread
late errors, the file-access switch — and the whole suite as it stood at the time (104 Unit tests
and 15 live tests; the current measured denominators are bound in the figures marker above)
plus the mutation guard stayed green through all
four. The repairs were real; the gates were not there. They are now, and
each was verified by re-applying the mutation and watching it go red. The reason the live corpus
could not reach them is structural: a real document cannot be made to produce a rasteriser page
error, a PNG that fails its own header check, or a page whose marks were all refound but sit
forty millimetres from where the DOM said they were. Those cases live in
`tests/unit/evidence-decision.test.ts`, driven through the module's own injected seams.

**One live fixture does less than it looks like it does.** The document that deletes our layer
fails closed, but through two signals at once: the detach count comes back short AND the property
readback fires, because a mark removed from the tree has no computed position. It therefore does
not isolate the integrity count, and a mutation removing that count from the verdict leaves the
fixture green. The isolated gate is the unit test.

**The property readback catches nothing in this corpus that the raster comparison does not also
catch.** It contributes diagnosis — it names the offending mark and the reason — and not coverage.

**The tolerance of 0.35 mm** is justified in the contract by a measured `sd(Δy)` of 0.0777 mm,
which would be about fourfold headroom. Over this corpus the largest `sd(Δy)` on any document is
0.1286 mm and the largest single deviation is 0.215 mm — so the headroom is about 2.7-fold on the
spread and about 1.6-fold on the worst mark. The number is unchanged; the margin is a good deal
smaller than the justification for it suggests, and the corpus MAXIMUM is quoted here rather than
the friendliest document in it.

### Three declared changes to the normative contract

All are written here rather than left in a source comment, because a deviation nobody outside the
file knows about is a deviation nobody can overrule.

1. **The baseline PDF is taken before the overlay exists.** §11.4a.3 prescribes producing the
   unmarked PDF by detaching the overlay again. Measured: a document that mutates itself when the
   layer arrives leaves that change behind, both PDFs then carry it, the comparison reports zero
   and the damaged file is delivered as evidence-bearing. The contract's order cannot see its own
   failure case. The re-attach step falls away with it.
2. **The `Δy` reference is the page's own median where the page has at least two refound pairs,
   and the document's median otherwise.** §11.4.3 binds a target on one mark, and judges `Δy`
   against a mean. With a single pair on a page that mean IS the value, so the criterion is empty
   and a mark placed anywhere binds. Taking the reference from the page keeps the contract's
   behaviour wherever the page can supply one — which matters, because a document whose zones
   differ need not share an offset. Falling back to the document keeps the contract's one-mark
   rule alive on short pages instead of dropping them. A median rather than a mean, because one
   grossly displaced mark drags a mean and does not move a median. A document with fewer than two
   refound pairs in total has no reference at all and binds nothing.
3. **`dom-pdf-divergence` gets a structural trigger instead of a contradiction.** §11.4.3 gives
   the same case two different dispositions — `bindsFinding = false` in its algorithm, and exit 3
   two paragraphs later — and the second is worded as "falling below the threshold", which is the
   good case. Both dispositions are right for different scopes. A target out of tolerance is a
   finding without evidence. A PAGE that supplied its own reference and still bound nothing is an
   apparatus disagreeing with itself: its marks are in the PDF and none of them is where the DOM
   says. That is exit 3, `render-unstable`, `dom-pdf-divergence`. The boundary is zero against
   non-zero, not a chosen number, and it is restricted to pages with their own reference so that
   it can never fire because a borrowed reference was wrong.

   Related, and found while wiring it: the engine treated EVERY infrastructure event except
   `empty-input` as exit 3. §11.4.1 says the opposite for the two mark events — "the document is
   in order, only the binding is not". A tool that exits 3 whenever a hostile stylesheet reaches
   its own overlay would be unusable on the documents it exists for. The non-fatal kinds are now
   a named, deliberately short list.

### What the corpus still cannot reach

Extreme layout collapse is not covered. If the PDF's text stream degrades so far that the marks
are no longer found as whole tokens, the run does not reach `dom-pdf-divergence` at all — it ends
in `unverified`, which says "no evidence" rather than "the apparatus is broken". That is the
honest weaker statement, and it is a limit of the mark-based method rather than of this
implementation.

## Live measurement path and remaining work

**M2/M2d is built as one live chain.** `src/acquire/render-run.ts` loads each document from an
owned loopback origin, enforces the renderer and paginator gates, waits at the resource boundary,
paginates, collects and validates the snapshot, runs the rule engine, and attaches the evidence
outcome to the document report. The old unconditional `checker-crashed` branch is gone.
`checker-crashed` itself is not gone: driver resets, deliberately injected boundary failures,
apparatus races, unverified cleanup and other real process-boundary faults still produce that
fatal result and exercise the exit matrix.

The components below are now connected rather than isolated pieces:

| | |
|---|---|
| Source provenance | ids injected into the source TEXT before parsing, with the map built from the parser's positions; the reserved-prefix collision gate refuses `data-bl-` usage case-insensitively and after conservative CSS-escape decoding, while the paired control runs for every injected document; it reports what it searched as well as what it structurally cannot reach |
| Freeze signature | all seven components of §11.3, 250 ms window, 3 retries, and a drift report that names WHICH components moved; a real author-script inline-transform sabotage exhausts the budget (4 failed samples) and yields exit 3 with neither snapshot nor evidence |
| Untouched primitives | references captured before any author script runs. Measured: a document that replaces `getBoundingClientRect`, `getComputedStyle` and `querySelectorAll` after pagination sees `x:999` and `"HIJACKED"`, and the probe reads values byte-identical to a clean run across all seven components. The positive control is in the same test — a naive collector under the same attack loses its boxes entirely, 5 097 characters to 0 |
| Geometry cross-check | the product and live oracle share one sampler; selector plus rendered-fragment occurrence binds each in-page box to the exact CDP `DOM.getBoxModel` node. The two agree EXACTLY on this corpus, twice; a systematic 0.002 px disagreement fails the suite |
| Break-cause collector | all five Paged.js hooks registered and each one verified to have fired; boundaries classified from the three attributes the paginator writes, on a document carrying six boundary kinds at once, and, on eleven named-region documents inside a continuing wrapper, checked boundary by boundary against the paginator's own `shouldBreak()` answers |

**Released:** `breaklint@0.1.0` is published on npm from the versioned release workflow with
provenance, and the packed package is exercised from a clean consumer directory on Node 20 and 22.
Packaging and the first release are therefore complete, not future milestones.

**Released on 2026-08-22:** `breaklint@0.2.0` implements Configuration Contract v1, the live-gate
truth repair, HTML Report Surface v2, the real self-application gate and the
Node-22.13/Puppeteer-25 security migration. The annotated `v0.2.0` tag resolves to
`ce7097b99beafcedc71b30ee0ed81451811532a0`. Registry SRI, signed SLSA source binding, npm
signatures, byte-identical GitHub assets and a fresh registry consumer were independently checked.
The minor-version change is intentional: unknown or formerly inert configuration now fails closed,
`excludeSelectors` is corrected to `excludeTags`, and in 0.2.0 report schema moves to 3 while
snapshot schema remains 2. This status paragraph is a later documentation commit and is not retroactively part of
the published tarball.

**Released on 2026-08-25:** `breaklint@0.2.1` packages the open-community-QA documentation and the
advisory remediation recorded in this repository without changing a production rule, threshold,
severity or `calibrated` flag. The annotated `v0.2.1` tag resolves to
`e1746ed9829b9b66cf2311f6d10b58d9f9a646dd`; the tag workflow passed all release gates, then exercised
one checksum-bound tarball in clean Node 22.13.0 and Node 24 consumers before publishing those exact
bytes with npm provenance. Independent registry verification found three verified registry
signatures, two verified attestations, SHA-256
`5381d4ebf52a294c23215010b9b74d7b51c56ce0dfc39cac92a4da896f823c9f` and SRI
`sha512-DjSN0Y2JByE/5vEDrhABl2mQCnjjYgx4a1SIVHhftwtBVxtz7Ia5P8kvje8JdA0IBSGo1rONIaKDnMGxSOuIFQ==`.
The npm tarball is byte-identical to the GitHub Release asset; a fresh registry install reported
version 0.2.1, imported Configuration Contract v1 and produced the expected finding-bearing demo
with exit 1. This status paragraph is a later documentation commit and is not retroactively part of
the published tarball.

**Released on 2026-08-29:** `breaklint@0.2.3` repairs the inline-SVG checking path described below.
The annotated `v0.2.3` tag resolves to `9f8068bb96334f81ae9d96795e685245f5a0e6d6`.
The independent verifier passed that complete state with no open Blocker/High finding, after the
Founder had accepted the 21 changed rendered views and complete PDF set and the review ledger had
been bound to that review. The tag workflow exercised one checksum-bound tarball in clean Node
22.13.0 and Node 24 consumers before publishing those exact bytes with npm provenance. Independent
registry verification found three verified registry signatures, two verified attestations and SRI
`sha512-VMCnnIGeGcyxVBkZqBx6ieNA5NodXLDx3/mY7IYJMVGY2V0lFd+0+B5LO4mYZxJfpx0mMQCGY2+OR/u7Gmj52w==`.
The npm tarball is byte-identical to the GitHub Release asset with SHA-256
`a19be2b87a2d9e725417fbd978623c690fffc2195152d30e269e866c46670abf`; a fresh registry install
reported version 0.2.3, imported Configuration Contract v1 and produced the expected
finding-bearing demo with exit 1. This status paragraph is a later documentation commit and is not
retroactively part of the published tarball.

What it repairs: the defect that made every document
containing an inline SVG uncheckable, and it is worth stating plainly because it is this project's
own subject matter: a full unit suite, a full live suite and a 15/15 mutation guard were green
throughout, and `grep -l "<svg" tests/fixtures/*.html` returned nothing. The most common element
of the documents this tool exists for was absent from its corpus, so no gate reached the code.

What the defect was, measured on a two-page document holding one harmless `<svg><text>` inside its
viewport. The snapshot collector declared every SVG unmeasurable with the reason
`env/pixel-oracle-unavailable`; `svg/text-overflows-viewport` had not declared that reason, and an
undeclared reason is by design a fatal `checker-crashed` — exit 3. Removing only that produced
exit 4 instead, because the two ink rules then declined every target and drove their own coverage
to 0. Both answers describe the tool and were delivered as verdicts on the document.

What changed:

| | |
|---|---|
| SVG text geometry is collected | `getBBox()` normalised through `getScreenCTM()`, **all four corners** and not two opposite ones. Measured rather than asserted: on the 45-degree fixture four corners put the label 15.82 px outside its viewport and two corners put it 28 px inside, so rebuilding the collector on one diagonal drops exactly that finding |
| An element that is never painted is not a target | Measured in Chrome 152: a `<text>` inside `<defs>` answers `getBBox()` and `getScreenCTM()` happily and yields a box 609.65 px outside its viewport — an **error finding from a gating rule about something nobody can see**. `getBoundingClientRect` reports it as not laid out, and that is the question now asked first. Found by building the fixture, not by reading the code |
| Per-target, not per-SVG | One unmeasurable `<text>` used to mark its whole SVG unmeasurable, discarding every box already measured there and taking an error rule with a coverage floor of 1 to exit 4. Failures are now counted and declined per target: `unreadableTargets` (laid out, no CTM — counts against coverage) and `notRenderedTargets` (never laid out — not a target at all) |
| Identical labels are ambiguous, not identical | Two `<text>` without an `id` and with the same content share one content-derived identity. Findings on them carry `ambiguity.groupSize`, the treatment `svgRootKey` already gave two structurally identical SVGs, instead of two findings quietly claiming to be one |
| SVG identity is joined in Node | `svgRootKey`/`svgTextKey` existed and were unused; markup is canonicalised and hashed on the Node side, never inside the document under test |
| Two decline classes leave the coverage base | `TOOL_CAPABILITY_ENV_IDS` (this build cannot take the measurement) and `NON_APPLICABLE_ENV_IDS` (the question does not arise for that target). Both stay in `notMeasured` with rule, reason and count; only the ratio changes, and the subtraction happens after each rule's own books are checked |
| The ink rules say which of two things is true | `inkCollected` separates "the passes do not exist in this build" from "the passes ran and disagreed". They reported the second while the first was the case |
| The corpus holds an inline SVG at last | `tests/fixtures/svg-text-geometry.html`, seven figures, seven different answers, plus `svg-in-viewport.html` — the sound document that must end exit 0 — both in the live chain. Five of those cases exist because two independent reviews found the earlier ones insufficient |
| Snapshot schema | 2 → 3, for the added `inkCollected`. Report schema stays 3 in 0.2.3 |

What did NOT change: no threshold, no severity, no `calibrated` flag, and no rule was added or
removed. The SVG ink passes remain unimplemented — M3 — so `svg/text-clipped` and
`svg/text-ink-collision` still measure nothing on any document. The difference is that they now
say so in `notMeasured` instead of ending the run.

Measured on this repository's own product corpus after the repair: a 175-page book carrying 15
inline figures and 471 SVG text targets runs to completion with no flags, coverage 1.0 on the
viewport rule, and 167 findings — where 0.2.2 produced exit 3 and nothing at all.

### What two independent reviews of this repair found

A fresh-context verifier read this change as a foreign submission, twice, and returned FAIL both
times. Every finding below was correct, and two of them are the kind this project exists to talk
about — a repair that looked complete and was measured to be incomplete.

**Round one — one BLOCKER, two HIGH.**

A fresh-context verifier read the first version of this change as a foreign submission and
returned FAIL with one BLOCKER and two HIGH findings, all three correct:

- The new `env/svg-ctm-unavailable` was undeclared in both ink rules, which reinstated the exact
  `checker-crashed` this release removes — for any document with a `<text>` in `<defs>`.
- `measurable` was per SVG, so one unreadable target discarded thirty-nine measured ones and
  produced exit 4 for the same document class.
- The only rotated fixture used exactly 90 degrees, where two opposite corners span the same
  axis-aligned box as four. The four-corner claim was written six times and measured zero times.

Building the fixture that closes the first finding surfaced a fourth: Chrome measures a `<text>`
inside `<defs>` without complaint, so the repair as first written turned a silent crash into a
false error finding — the more expensive failure of the two.

**Round two — one HIGH, six MEDIUM, on the repaired version.** The HIGH is the one worth reading:
the release's own headline claim — *a document with a harmless inline SVG now ends exit 0* — was
not held by any test. The fixture that existed ends exit 1 on purpose, so it can demonstrate that
findings appear and can never demonstrate that a sound document passes. A suite in which no case
ends 0 cannot tell "the tool works" from "the tool always complains".
`tests/fixtures/svg-in-viewport.html` is that missing case, and it runs in the live chain.

The MEDIUMs found three further ways to report a defect about something nobody can see, all of
them the `<defs>` class through a different door, and all now measured rather than assumed:

| | |
|---|---|
| `visibility: hidden`, `opacity: 0`, `fill: none` | These lay out normally and return a full client rect, so the empty-rect check did not catch them. Painting is now read from the computed style as well |
| A nested `<svg>` | Its `<text>` was collected twice — once by the inner record and once by the outer one, where it was compared against the wrong viewport. Each record now takes only the targets whose nearest `<svg>` ancestor is itself |
| Two structurally identical SVGs | They share one `svgRootKey` by design, so their labels share `svgTextKey` across records. The ambiguity group was counted inside a record and reported 1 for exactly the collision the field exists for. It is a property of the document and is counted across the document |

Also from round two: the stored demo snapshot moved to schema 3 in 0.2.3 with the new fields, rather than
leaving `docs/limitations.md` claiming a migration that had not happened; `reason` is `null`
instead of absent so it survives a JSON round trip that the receipt schema requires; and every
`reviewedAt` in the report-surface ledger is back to the date of the review that actually took
place, with the transfer carried in a field of its own. That last one was a LOW finding and the
sharpest of them: a file whose own basis says no review happened on 2026-08-28 should not carry
that date in all 32 cells.

**Round three — one HIGH, five MEDIUM, on the twice-repaired version.** The HIGH is the same
defect a third time, and reached through the only door still open: the receipt schema's `reason`
enum admitted values that the consuming rules do not declare, so a schema-valid external
projection could still produce the undeclared decline that ends a run. The enum now lists only
what all three rules declare.

Two of the MEDIUMs were repairs of this release that had not gone far enough:

- **`opacity` is not inherited.** `<g opacity="0"><text>` reports `opacity: 1` on the child, so
  reading the child's computed style missed it — the invisible-target class through a fifth door.
  Ancestor opacity/visibility is now asked through `Element.checkVisibility`; transparent paint
  is checked separately, and clip/mask/filter/stroke cases decline because that API is not a
  complete paint oracle.
- **A tool limit was still booked as a document property.** An SVG with more targets than the
  collector will gather took the two ink rules — which cannot measure anything in this build — to
  coverage 0 and the run to exit 4. They now answer with their own limit first.

And two were defects in the fixtures written to prove the earlier repairs: the nested inner
`<svg>` reached past the outer viewBox, so the positive control was fixing a document whose
content is clipped; and both identical charts carried `id="chart"`, which meant the shared root
identity followed from a duplicate id rather than from the markup hash the case exists to
exercise. Neither would have been visible without someone reading the fixture against its own
comment.

The `0.01 px` question — a zero threshold on boxes rounded to two decimals — is answered by
`SNAPSHOT_ROUNDING_PX`: the two boxes come from different APIs and each carries up to 0.005 px of
rounding, so a difference of 0.01 is not something these numbers can distinguish from zero. That
is the resolution of the stored data, read off the collector rather than chosen, and it changes
no verdict in the corpus.

**Round four — one HIGH, and it was this release's own doing.** `svg/text-overflows-viewport` was
the only SVG rule that had never produced a finding, so nothing had ever read the page number it
attaches. It looked the SVG's `nodeKey` up among the BLOCK keys — `svg:0:1` against `bl:…`, never
a match — and fell back to page 1. The two ink rules wrote `page: 1` outright. Every finding of
the newly working gating rule therefore pointed at page 1, on a fixture that produces findings on
pages 1, 2 and 3. A page number is the first thing a reader uses to go and look.

The page is now a field on the SVG record, set by the collector, because it is a fact of the
measurement rather than something three rules should each derive. Fixing it also exposed that the
stored demo fixture carried `page: 1` for an SVG that sits on page 5 — a number I had written
without measuring it, in the same commit that repairs numbers written without measuring them.

All of this is recorded rather than quietly fixed, because the pattern is this project's own
subject: the check that looked green was green about the wrong thing, four rounds running.

### Historical pre-release checkpoint: where this left 0.2.3

At this checkpoint it was not released; 0.2.3 was subsequently published on 2026-08-29. The
report-surface ledger was green after a new Founder review.

The ledger binds a human review to the exact bytes of the reviewed artifacts. The Founder's
confirmation on 2026-08-28 was explicit about its own basis: 58 of 62 artifacts byte-identical,
no visible pixel changed. Correcting the page numbers changed 21 of 58 rendered views — the
findings now name a different page — so that basis did not transfer. The 21 deltas were therefore
presented as an explicit old/difference/new gallery together with all four PDFs. The Founder gave
an explicit PASS on 2026-08-29. The ledger records that new review for the changed cells while
retaining the earlier review timestamps only where the visible artifact remained identical.

`npm run test:report-surfaces` now passes against those exact reviewed bytes. A later source or
pixel change returns it to red rather than silently transferring the new PASS.

Historical 0.2.3 honesty note: its `examples/demo-snapshot.json` carried ink counts, so
`npx breaklint --demo` showed a `svg/text-clipped` finding that a real run could not produce.
Version 0.3.1 removes those counts and the two research definitions from the released registry;
the current demo no longer makes that claim.

### CI incident reconciliation: failed push at `05fec787`

GitHub Actions run [32591976847](https://github.com/godarg/breaklint/actions/runs/32591976847)
correctly failed in the portable report-surface gate. The provenance checks had passed; the stop
occurred because `package.json` and `.github/workflows/ci.yml` were bound human-review inputs and
their changed bytes produced fingerprint `278f33fb…`, while the reviewed ledger remained bound to
`58f29719…`. Commit `9caf48d1` restored both inputs byte-for-byte and moved the provenance self-test
to the non-surface-bound release path instead of relabelling the visual review. The immediately
following run [32592289178](https://github.com/godarg/breaklint/actions/runs/32592289178) passed both
jobs on the exact `origin/main` SHA. The older red run is retained as evidence that the gate rejected
unreviewed input drift; it is resolved and must not be rerun or reclassified as green.

**M3-0 foundation is implemented, calibration is still unfinished.** The versioned independent
oracle, strict corpus/annotation schemas, real Chrome/Paged.js SVG Validation Lab, semantic readiness
validator, leakage/holdout checks and negative controls are documented under `maintainers/validation/`.
The lab is additive and runs through the existing `npm test` E2E discovery path. Its synthetic
fixtures validate the apparatus and known boundaries; they do not count as real calibration data.
Claim readiness now fails closed without a separate trust ledger, previous immutable holdout
baseline, externally anchored preregistration receipt, hash-bound acceptance plan, complete
closed measurement receipt, source-pinned real-rule production evaluation, per-target outcome,
complete external lineage snapshot and acceptance report. The validator executes the unchanged
registry rule and derives the confusion matrix from frozen target rows; parallel decision formulas
and aggregates alone cannot pass. Candidate, freeze, measurement, production, outcome, evaluation,
report and claim must bind the same plan, receipt and holdout lineage.
Current and embedded historical candidates are evaluated by the same leakage/chronology function
against the snapshot's own split and known-outcome projection. Contract-simulation receipts remain
valid seam tests but contribute zero real-evidentiary holdout documents/origins and cannot make a
calibrated claim ready. External-receipt contract tests now require separately supplied capture
bundle and attestation bytes; the validator can certify their integrity but reports
`capture_attestor_trust_valid: false`. M3-0 has no owner-approved externally governed trust root, so
all calibrated-claim readiness remains false even for byte-valid temporary capture bundles.
All external calibration artifacts now cross one byte-authoritative decoder: the exact bytes are
strictly decoded, schema-checked, hashed and then used for semantics. A redundant API value that
differs from the decoded bytes is rejected; malformed, swapped or schema-invalid bytes cannot be
rescued by a parallel object.
Identical artifact bytes cannot
inflate counts, author-ID targets are bound to the parsed artifact, renderer/source identity is
content-derived from a closed clean-commit/dirty-source-bundle projection, and the lab measures
blocked network requests, authored clip boundaries and the exact 7/8 pixel collision boundary.
G2 now exercises its unchanged nested-group semantics with a real `translate(10,0)` transform, and
its clip boundary is resolved in the applied target's CTM.
M3-1 now has a public, rights/privacy-reviewed process-pilot corpus: three immutable documents from
three origin groups, split origin-strictly across development, tuning and holdout. The stored
manifest binds 64 SVG text elements to 192 rule-specific target identities, and the holdout
projection freezes one origin with 45 rule-targets. Packet v1 remains byte-immutable historical
evidence and is not authorized for human delivery. Packet v2 deterministically sanitizes four
byte-bound, oracle-free SVG contexts, binds their independently reconstructed bytes and target set,
and binds neutral order to a preregistered public seed plus custodial reconstruction. The seed is committed in this repository and is therefore recoverable, so blinding rests on procedural non-access rather than secrecy; see the annotation protocol. Its sequence-2
freeze is linked to the unchanged sequence-1 hash. Four successive independent reviews nevertheless
reopened the executable SVG-source delivery channel. Packet v2 is therefore also historical process
evidence and is no longer authorized for a new human session. The decided successor is packet v3:
raster-only PNG delivery under a pinned, network-denied renderer with bound fonts/assets, viewport,
raster bytes and same-run fetch positive control. Its schema and fail-closed delivery gate exist, but
that gate deliberately rejects even structurally valid v3 data until the renderer/network-evidence
verifier and visual-sufficiency oracle exist. No v3 renderer, packet or human annotation is claimed.
The operational CLI refuses `blind-packet`, `pipeline-create` and `pipeline-verify` for the legacy
SVG formats, and the generic file-writing legacy pipeline module has been removed. Frozen v1/v2
integrity and deterministic reconstruction remain covered by the committed corpus-artifact tests.
Low-level in-memory test helpers cannot write a deliverable or authorize a human session.
The local lineage is not an external receipt or trust root.
This is real source and process evidence, not power evidence.
There are still zero verified human annotators, zero adjudications, no disclosed holdout outcome,
no externally verified freeze receipt and no trusted render-capture evidence.
Accordingly the persisted pilot report is `infrastructure-complete-external-execution-blocked`,
every rule remains `calibrated: false`, and every calibration/claim-readiness value remains false.
A green M2/M2d, M3-0 or M3-1 infrastructure run therefore says that the implemented apparatus and
frozen public inputs behaved as specified, not that a rule threshold has been validated against
independent human labels. The human annotation, external receipt and capture steps remain M3-1
execution gates; M4 remains future work.
The predecessor work item's three individual historical reviewer reports were not persisted and
cannot be reconstructed as evidence after the fact; only its contemporaneous archive record and
the current closure review are available. No replacement reports are inferred or backdated.

**Input identity remains bounded by L-07.** The report records the HTML hash, observed resource
status/bytes/hash and redirects, renderer/platform data and resolved font-family names. It does
not yet supply platform-stable `systemFontIds`, and canonical treatment of every dynamically
loaded resource is not complete. “Same input identity implies the same findings” is therefore
still an intended contract, not a guarantee over inputs outside the fields actually captured.
The process-tree and profile-cleanup behaviour has real macOS evidence; an equivalent empirical
Linux run is still missing, and Windows remains unsupported.

**The break cause comes from the paginator's own attributes, and the two alternatives are
measured-refuted rather than merely rejected.** Reading the browser cascade is wrong in 4 of 19
fixtures, because Paged.js resolves CSS with its own parser and the two diverge in both directions.
Reading the remaining fill of the page is worse: a FREE boundary in front of a tall unbreakable
block leaves 0.8542 of the page, while the smallest remainder at a FORCED boundary is 0.665 — so no
threshold separates the groups and there was never a number to calibrate.

Measured against Paged.js 0.4.3 for this build, on one document containing every kind at once:

| declaration | what the paginator writes | boundary |
|---|---|---|
| `break-before` via stylesheet class or id | `data-break-before="page"` | forced |
| `break-before: recto` | `data-break-before="recto"`, plus a blank page | forced, and the blank page is `parity` |
| `break-after` via class, id or `p.adj + p` | `data-previous-break-after="page"` on the node AFTER | forced |
| `page: named` | `data-page="named"` on the element and **no break attribute at all** | forced where the named page in force at the node the next page starts at differs from the one at the node before it — the third branch of `shouldBreak()`, `needsPageBreak()` |
| `break-before` or `break-after` **inline** | nothing | **no boundary** — inert in 0.4.3 |
| nothing | a break token from `afterPageLayout` | overflow |

The named-page case is the one a partial implementation misses, and it is not hypothetical: a
reader that knows only the two break attributes calls that boundary free, and a free boundary in
front of a deliberately started page is exactly the false `layout/half-empty-page` finding this
classification exists to prevent. Deleting that branch reddens twelve live cases (patched Chromium 141).

A fourth attribute exists and is deliberately not read. Paged.js also writes `data-break-after` on
the node that CARRIES the declaration; reading it would answer a question about a different
boundary whenever the declaring node is not the last one on its page.

**Every hook is counted, and that is a build requirement rather than diagnostics.** Paged.js wires
handlers by bare method-name equality — no interface, no registration list, no error for a name it
does not recognise. A typo in `afterPageLayout` is a silent no-op, and a silent no-op there means
no break tokens, every boundary classified `unknown`, and a report that looks clean.

**The decision is read where the paginator took it, and three readings of the finished pages were
wrong.** A named region is normally declared on a container — `section.chapter { page: chapter }`
— and the paginator puts `data-page` on the SECTION, not on the paragraphs inside it. Reading the
leaf alone reported `null` in the middle of a section spanning three pages, which produced a
**false `forced`** inside the region and **missed the real `forced`** leaving it; the
nearest-ancestor read fixed that. It did not fix the next case: the first node of a page inside a
region is, on a real document, a wrapper (`<main>`) continuing from the page before, with no named
ancestor at all, so every boundary inside the region and the one after it came out `forced` and
the one into it `overflow` — measured on a self-authored report with a landscape region, where it
declined 9 of the 14 candidates of `layout/widow` and of `layout/orphan` and ended exit 4
(patched Chromium 141). Comparing the named pages the two pages were styled with (the
`pagedjs_<name>_page` classes on the page element) was the third wrong reading, found by an
independent probe of the paginator's own answers: a page changes its `@page` style without a
forced break when a named region nested in a `<div>` ends, because `needsPageBreak()` compares the
next element with the `<div>`. The collector now evaluates `shouldBreak()` itself at the node the
break token names, in the paginator's parsed source, with the paginator's limiter and previous-node
walk, and only where that node is the one the layout walker handed out last. The live region
documents check every boundary against Paged.js' own `shouldBreak()` answers, recorded by a
test-only wrapper; the remaining limits are in
[burden-of-proof.md](burden-of-proof.md#the-break-cause-of-a-page-boundary).

**A page the paginator never reported is `unknown`, not a page with default values.** A final page
with no `afterPageLayout` record used to receive a fabricated record and be counted nowhere, so a
page inserted after `afterRendered` was classified from whatever attributes sat on it. Such pages
are counted as `unreconciledPages` now, and the boundaries touching them are `unknown` — which
suppresses nothing, and is the direction in which uncertainty is cheap.

**Both edges of a blank page are `parity`.** §11.6 says so as an invariant on the page, while the
four-branch algorithm a few paragraphs earlier only asks whether the NEXT page is blank. Those two
disagree, and following only the algorithm gave the blank page `parity` incoming and `forced`
outgoing, because the page after it carries the recto declaration. The explicit invariant wins.

**The forcing comparison is exact.** An earlier version normalised with `trim().toLowerCase()`,
reasoning that the attribute comes from a third party. That is backwards — the attribute is written
by the paginator, which compares exactly. Measured: an author-written `data-break-before=" Page "`
produced no break at all, while the normalising version would have called such a boundary forced.

**Two limits of the freeze signature, measured rather than assumed.**

*Canvas content cannot be a drift signal.* A canvas drawn on before pagination reports ink and
reports exactly zero non-zero bytes afterwards — in the clone inside the page and in the
`<template>` where Paged.js parks the source. §11.3's drift table lists canvas content as newly
detected; §15.1b two sections later says the bitmap does not survive the clone. The second is what
this build measures. The component detects a canvas DIMENSION change, which does move layout, and
the report carries `canvasInkReadable: false` so that a reader can tell "readable and unchanged"
from "never readable at all" — which are identical inside a hash.

*Generated content is the declaration, not the rendered text.* §11.3 is right that a running
footer lives in `::after` with `textContent` empty. But `getComputedStyle` returns
`"page " counter(page)` unresolved, identically on every page, and no API returns a
pseudo-element's rendered text. A page number that changed between two samples would not move that
component. Its box would.

**The document is loaded by NAVIGATING to a loopback origin, and both reasons are measured.**
`setContent` does not install the primitives at all — CDP's on-new-document script never fires,
because `setContent` writes into the existing document; `window.__blPrimitives` came back
`undefined` and the collector threw. And a `file://` origin cannot read `cssRules`, which is where
the cascade hint comes from. The `setContent` half is pinned by a test that fails if it ever
changes; the `file://` measurement is recorded here and in the table below, but no test guards it —
saying "both are pinned" was an overstatement and it is corrected rather than quietly dropped.

**Source identity is part of the product path.** The live loader injects `data-bl-sid` into source
text before parsing and carries the resulting source map through snapshot assembly and evidence
binding. With `--no-source-map`, measurement continues without those attributes and source
locations/evidence binding are deliberately unavailable; source-null does not erase the stable
block identity used by rule fingerprints.

**Two limits of the evidence path that are known and not yet fixed.** The rasteriser holds a
whole rasterised document in the page while it compares, so peak memory grows with the page
count and a long book can exhaust it; the pixel buffers are dropped as soon as the comparison is
done, which halves the peak from that point on, but the comparison itself needs both documents
resident.

**The `file://` consequence is now measured, and it is narrower than the guess was.** This
paragraph used to say that a `file://` document with a linked stylesheet "may not expose its rules
to the paginator", reasoned from how the browser treats file origins and marked as not measured.
Measured, on a document with one linked sheet, in both origins:

| | `file://` | loopback origin |
|---|---|---|
| the rule APPLIES (computed value) | yes — `rgb(1, 2, 3)` | yes — `rgb(1, 2, 3)` |
| `sheet.cssRules` readable | **no** — `SecurityError` | yes |
| `break-before: page` visible in the CSSOM | no | yes |

Layout is therefore unaffected: the paginator lays a document out correctly from a file, because
applying a rule never requires reading it back. What is lost is the CSSOM — and the only thing
that reads the CSSOM is the cascade HINT, the field beside `breakCause` that this contract marks
as explicitly non-normative. A `file://` run would report `cascadeHint: null` and change nothing
else.

That still settles the loader — the document is served from the same loopback origin the
rasteriser already uses, so the hint exists at all — but the reason is one diagnostic field rather
than a wrong layout. Both numbers are written down because the difference between "the layout is
wrong" and "one non-normative field is null" is exactly the sort of thing that gets remembered as
the larger of the two.

**What that meant at this checkpoint.** `--demo` showed the rule and reporter chain over its
stored fixture. Passing HTML paths exercises the M2/M2d render path, and the report distinguishes
those two cases in its own `mode` and `source` fields rather than leaving the reader to infer it.

## What no amount of testing here establishes

Every threshold is uncalibrated. There is no corpus of real documents with human-checked truth
behind any of the then-fifteen numbers, so the fixtures showed that each rule *did what it said*, not
that what it says is the right thing to say about a real document. That distinction is the
difference between a verified implementation and a validated one, and only the first is claimed.
