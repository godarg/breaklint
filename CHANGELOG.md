# Changelog

## 0.13.0 — 2027-01-01

This version checks documents with footnotes, and it stops calling a document clean when part of it is
missing from the PDF. Several rules decide differently in some documents, so a build can turn red, or
green, without a change of yours. No threshold, option name or fingerprint of a finding changed. What
exit 0 does not prove is in [known limits](docs/known-limits.md): text that Paged.js drops at a page
break is still not noticed.

### What can change an exit code

- **0, 1 or 4 → 3, something is missing:** a stylesheet or script linked with an absolute path does
  not exist, the PDF has another number of pages than were measured, or a local request fails whose
  kind breaklint cannot tell.
- **0, 1 or 4 → 3, a script changes the document:** it fills in form fields, changes the rules of a
  `<style>`, adds elements after the pages were made, changes the pages only for the print, or it
  swaps links or images, or changes a block's own `id` or a linked one, from one load to the next.
- **0, 1 or 4 → 3, a font:** a stylesheet names a font file with brackets in `url()`.
- **0 or 1 → 4, something is missing:** a CSS or SVG image, local data, the page of an `<iframe>` or a
  `<canvas>` drawing is missing from the PDF.
- **0 or 1 → 4, nothing was measured:** a rule you ask for by name could not judge any of its places.
- **0 or 1 → 4, `compare --fail-on-new`:** a finding cannot be classified as new or old.
- **0 → 1:** text of an SVG that lies in another SVG is cut by the outer one. With `--fail-on warn`
  also: Windows drive and network paths, widows with a raised word on their line, headings followed
  only by empty elements, and word gaps in right-to-left paragraphs.
- **1 → 0:** SVG text that crosses the edge of its viewport only with the empty space of its font, a
  difference of 0.01 px, and `break-inside: avoid-column`. With `--fail-on warn` also: a heading with
  two lines of text under it, pages that looked empty because of their line spacing, and word gaps
  that were a picture or generated text.
- **1 → 4:** an SVG label at the edge whose letters cannot be measured exactly, when the cut may have
  met only empty space.
- **3 → the document's own result:** documents with Paged.js footnotes, as long as every note is
  printed whole with its own number; a document in a folder that is a symlink, a document or linked file whose name begins
  with two dots, and a document that names a local file in percent-encoded form or with a bare `%`;
  lazy images, frames that move to the next page or hold their page in `srcdoc`, positioned footers,
  `<base href>` and `<link rel="prefetch">`, each as described below.
- **3 → 4:** the file of an `<object>` is missing.
- **Another file is checked:** `link/../x.html`, when a symlink stands before the `..`.
- **2 instead of a result:** `render`, `context`, `bundle` and `compare` refuse a report that
  contradicts itself or lost its gate setting; a run refuses an `--out` that names an existing file
  when it cannot tell which files one of its documents uses.
- **`checkPage`, `clean` or `findings` → `insufficient-coverage`:** the page shows content in an open
  shadow root, in a frame or in a custom element that cannot be read. Fixes in the other direction are
  listed below.

The entries below give the details.

### Added

- **Documents with footnotes are checked** (`float: footnote`). Rules about page breaks skip the
  notes, and rules about lines skip a note that stands inside a paragraph; the other text rules read
  them. A note that is cut off, hidden or printed twice, or whose number is cut off or wrong, ends the run
  with exit 3 and a hint. Wrong numbers come from `counter(footnote)` in `::footnote-marker`; Paged.js
  needs `counter(footnote-marker)` there. The table rules do not judge a table with a note in a cell. What is not checked inside a note is in known limits. A block that fits its page
  only without the footnotes of that page is not judged (`env/footnote-area`, which counts against
  coverage).
- **`--root <dir>` and the Action input `root`** name the folder of a website, so that absolute paths
  such as `/assets/app.css` find their files. Every input must lie below it. It changes where files
  are looked up, not which are served.
- **Each rule states what it rests on:** a reader experiment, a norm or specification, or a
  convention, where its limit comes from, and its sources. It stands on the rule's page, in `breaklint
  rules` and as `basis` in `rules --json`. An experiment on the case itself was found for one rule
  only, `type/excessive-word-spacing`.

### Changed

- **A missing stylesheet or script ends with exit 3, also when it is linked with an absolute path.**
  Before, a file such as `/assets/app.css` that the document's folder does not hold was ignored and
  the unstyled document was judged. The message names the file and, where it applies, `--root`.
- **Images that did not load and local data that was refused end with exit 4** and are named:
  `coverage/image-not-loaded` for CSS backgrounds, masks, `content`, SVG images and video posters,
  `coverage/local-data-blocked` for data that a script reads or preloads and for `<iframe>` pages. Such
  a run could end with exit 0. Images used only on screen, a `cursor` image and a preloaded image count
  too. A missing `<img>` with a fixed size and no `alt` text stays a note in the report, unless something
  else draws the same file; with `alt` text the run ends with exit 3, because that text changes the box. breaklint still serves only files that the HTML or its stylesheets name, so a file that
  only a script names counts as missing, even when it exists; the message then says so. That holds for
  an `<img>` of a fixed size too.
- **A name with brackets in `url()`** ends with exit 4, for example `url("photo (1).png")` in a
  stylesheet, and with exit 3 for a font. Paged.js writes the name back without quotes, which is no
  valid CSS, so the image was missing with exit 0. Write `%28` and `%29`; a `style` attribute is not
  concerned.
- **What a script does to the document, and Paged.js does not print, ends with exit 3.** Each ended with
  exit 0 and is now named: values put into form fields, rules changed with `insertRule()` in a
  `<style>`, elements added after the pages were made, and pages that are changed when the print begins
  and restored when it ends.
- **A drawing on a `<canvas>` ends with exit 4** (`coverage/canvas-content-lost`), because Paged.js
  prints an empty copy. The report gives the number of the canvas and, if it can, the line of the element
  around it. A drawing made on that canvas after pagination or for the print counts as well; a canvas
  nobody drew on or a hidden one does not. A script that draws on the printed copy must draw the same
  there.
- **The number of pages in the PDF is compared with the measured pages,** also with
  `--no-evidence-binding`. A difference ends with exit 3, for example when a fixed height on `html` or
  `body` hides the rest. Without `pdfjs-dist` the pages of the PDF cannot be counted.
- **A local request whose kind breaklint cannot tell** ends with exit 3 when it fails, for example a
  WebSocket to the document's own server.
- **Every input appears in the report when a run stops early,** for example at the time limit of one
  document. The documents behind it are listed as `document-not-attempted` with the one that stopped
  the run; before, they were missing. `--out` protects the files they use as well.
- **When breaklint cannot tell which files a document uses,** `--out` replaces an existing file only if
  it is empty or an earlier breaklint output. Otherwise the run ends with exit 2. That is so when
  the document declares no encoding it can be read in, or holds a script or frame and its run stopped
  before it was measured.
- **A rule you ask for by name must measure something.** That is a rule in `--only`, one set to
  `true` in the configuration, or one that your options turn on although the profile leaves it off.
  If the document has places for it and none can be measured, the run ends with exit 4 and the
  reason `coverage/requested-rule-not-measured`, whatever the coverage floor. Such a run could end
  with exit 0. A rule without a place in the document does not count. The report marks these rules
  with `requested: true`. The mark is part of the configuration fingerprint, so `compare` treats a
  run with it and one without it as configured differently.
- **`compare --fail-on-new` says when it cannot tell.** It ends with exit 1 only when every new
  finding is known to be new, and with exit 4 when a finding cannot be classified as new or old; the
  message names both counts. Before, it ended with 0 when no finding was certainly new. A finding is
  new only if the earlier run could have shown it: its rule met its coverage floor there and had not
  declined that target, or one that may be it. Findings without a stable identity, such as those
  about a whole page, are paired one for one by document, rule and fingerprint, so an unchanged
  project still ends with 0. When no finding can be matched at all, as between plain CLI runs, the
  exit code is 4 as before. Across two commits pass `--repository`; without it no finding can be
  confirmed as new.
- **`compare` confirms a repair only when the target can be seen.** A finding is no longer
  `resolved` when its target is hidden by `display`, `visibility` or `opacity: 0`, lies off the
  page, is cut away by a `clip` or `clip-path`, lies in a closed `<details>` or in anything with
  `content-visibility: hidden`, is a one-pixel box, or shows no line, image or frame; nor when an
  SVG text lies partly off the paper or is cut by an element around the SVG. The same holds when
  either document lost content, or when the rule missed its coverage floor in the before report.
  Reports before 7 cannot say that a target was hidden, so two of them confirm no repair either.
  [Known limits](docs/known-limits.md) names what `compare` does not see.
- **Report 7, Snapshot 9 and context pack 3.**
  - `environment.layoutSource` in the report and `meta.layoutSource` in the snapshot (`engine`,
    `version`) say what laid the document out and replace `pagedjsVersion`. `engine` is always
    `pagedjs`. The console footer reads `layout: Paged.js 0.4.3`. Reports 4 to 6 and Snapshots 5 to
    8 stay readable.
  - Evaluations carry `targetPainted: false` when the target is known to be hidden on its page, or
    when part of an SVG text is.
  - The context pack also counts and lists what the whole document was declined for, such as
    content that printed on no page. `ruleId` is `null` in these entries of `whatWasNotMeasured`.
  - `config.documentRoot` says whether absolute paths started at the document's own folder
    (`document-folder`) or at `--root` (`site-root`).
- **Advice says whether it was tested.** Twelve rules now carry `tested: true`: for each, documents
  before and after the repair are printed through Paged.js in this repository's tests, and every
  suggestion of the advice removes the finding. Six remain untested.
- **Some advice was wrong and is corrected.** `svg/text-overflows-viewport` no longer suggests
  widening an SVG that has a `viewBox`. `layout/heading-at-page-bottom` says what to do when a
  subheading or an empty box follows. `figure/caption-separated` warns against `break-before: avoid`
  on a caption below a table longer than a page, which made Paged.js print rows twice.
  `artifact/local-uri` advises an absolute address for links, because a relative link in a PDF leads
  to where it was printed. The `--format agent` hint of `type/straight-quotes` names the apostrophe
  first.
- **`layout/heading-at-page-bottom` accepts a heading with two lines of text under it** on the page.
  Text beside it (a sidebar, the next column, a float or a positioned note) does not count.
- **A web address, a `file:` address or a PDF as input** is answered with what to pass instead. The
  exit code stays 2. User name, password, query and fragment of a web address are not printed.
- **Reports are easier to read.** The line `first issue` is now `first gating finding`, or `most
  severe finding` when nothing reaches the gate. The HTML report links to that finding, says beside
  exit 3 and 4 that error findings did not set the code, and explains coverage and proof source in
  words. In print, run facts and short lists are no longer split.
- **`checkPage`: content that is not checked is never clean.** Open shadow roots, visible frames and
  custom elements that cannot be read or are too large to look through give
  `screen/unsampled-subtree`; the event `screen-subtree-unsampled` names the first three.
- **`checkPage`: text turned by `rotate`, `scale`, `translate` or `offset-path`** is not measured, as
  with `transform`.
- **`checkPage`: text shortened with `text-overflow` or a working `-webkit-line-clamp`** is no finding
  (`target/declared-truncation`). Images and blocks in such a box, and cuts at another edge, are still
  reported.

### Fixed

- **Images and frames with `loading="lazy"` are loaded,** also far down the document. Before, such a
  document could run into the time limit.
- **A frame that Paged.js moves to the next page while it loads** no longer ends the run with exit 3, as
  it could before. Nor does an `<iframe srcdoc>`, which always did.
- **Content that fades in stays on paper.** breaklint switches animations off; what an animation ends
  with (`forwards`) is now kept. Before, such content was missing from the PDF, with exit 0.
- **Nothing in a `<noscript>` acts any more.** Paged.js makes elements of it, so its styles and frames
  took effect in the PDF although scripts run.
- **A missing or refused `<link rel="prefetch">`** no longer ends the run with exit 3.
- **Messages name the file** when a request keeps the network from getting quiet, or say that it is a web
  worker, and the image when a `<picture>` or `srcset` chooses another one for the paper (both exit 3).
- **A positioned header or footer on coloured pages** no longer ends with `render-unstable` when Chrome
  only reports old coordinates after printing. breaklint accepts this only if all moved boxes of a page
  moved by the offset of that page and a new layout puts everything back where it was measured.
- **File names in the HTML resolve from `<base href>`, as in the browser,** also with the producer API.
  Paged.js ignores it for `url()` in a `<style>`; that image is missing on paper, and the message says so.
- **A backslash in a file name is read as a slash, as in the browser,** also after a CSS escape. It
  ended the run with exit 3 and `unsafe document resource relative path`.
- **More ways to name a file are understood:** `image-set()`, `<feImage>`, `@import"x.css"` without a
  space, `imagesrcset`, the `background` attribute, and names with brackets, two slashes, `#` or `?`.
- **When Paged.js stops before the end of a document, the report says so,** with the number of missing
  blocks and the line of the first. Before, it read like a crash of breaklint. The exit code stays 3.
- **A missing stylesheet is named as the document writes it,** not by a path of your machine.
- **`--out` recognises the files of a document in UTF-16 or in an encoding it declares,** which it could
  overwrite.
- **`link/../x.html` checks the file the operating system means.** breaklint shortened the path
  first and could check another file without saying so. `--out-dir link/../proof` follows the same
  rule; it used to end with exit 3 and a message about the browser.
- **A document in a folder that is a symlink is checked.** It used to end with exit 3. A document
  that is itself a symlink is still refused with exit 3.
- **Percent-encoded file names are found.** An existing stylesheet, script or image `my style.css`,
  linked as `my%20style.css`, ended the run with exit 3. So did a name with a bare `%` beside a space
  or an umlaut, such as `50% new.css`.
- **A document or a file it uses may have a name that begins with two dots,** such as
  `..chapter.html` or `..theme.css`; it was refused as lying outside its folder.
- **A source file that delivers more or fewer bytes than the size it reports** is refused instead
  of used in part.
- **`--out /dev/stdout` writes the report alone,** without a confirmation behind it, and a long
  report no longer ends in an `EAGAIN` error on a pipe. No confirmation lands behind a report that
  the shell appends to the same file (`--out r.json >> r.json`).
- **`--out` protects two more files:** an input that the shell also appends to through
  `/dev/stdout`, `/dev/stderr` or `/dev/fd/N`, which macOS let through, and the snapshot that `--demo`
  reads.
- **`breaklint doctor --out-dir link/../proof` checks the folder a run writes to,** and no longer the
  one that the shortened path names.
- **`compare` counts and explains correctly.** An id used twice before no longer turns an old
  finding into a new one, a deleted target is named as such, and the order of keys in a report file
  does not matter.
- **Damaged reports are refused with exit 2** by `render`, `context`, `bundle` and `compare`: an
  exit code that does not belong to the verdict, a verdict that is not the strongest of its documents
  or of the causes it names, a failed run that names no cause, two lists of findings that differ, or
  a coverage row, target box or decline of the wrong type. `compare` ended with exit 0 when the
  documents' list had lost a new finding. `createContextPack()` and `renderReport()` mark a report
  whose verdict, exit code and causes disagree as invalid instead of summarising it.
- **Reports name the real cause of an incomplete run.** The HTML report no longer blames a coverage
  floor for every exit 4, console and HTML say when this build cannot measure the places of a
  requested rule, and JUnit no longer calls a coverage of 0 below a floor of 0. The console no longer
  says that all checks passed when it lists a finding that did not reach the gate.
- **Large documents are checked faster.** Looking up a source line no longer takes longer the
  longer the document is; positions are the same.
- **SVG text is judged by its letters,** not by the box of its font, also at an angle and in groups
  that are moved or scaled. Text of a nested SVG is held against every SVG around it that clips.
- **Differences of 0.01 px are no longer errors** in `svg/text-overflows-viewport` and
  `layout/unbreakable-block-too-tall`; they come from rounding. `break-inside: avoid-column` no longer
  triggers the second one: it says nothing about pages.
- **`artifact/local-uri` finds Windows paths:** `C:\...`, `\\server\...` and `file://server/share`,
  with the same fingerprint in every checkout folder.
- **`type/excessive-word-spacing` measures right-to-left text** and lines that mix directions. The
  space between two columns, or from a line to a float or note beside it, is no longer read as a word
  gap, nor is a footnote number, a picture or generated text between two words.
- **JUnit and SARIF name every cause of exit 4.** An image that did not load, a lost canvas drawing,
  refused data, content printed nowhere and unbound evidence are now a failure in JUnit and an error
  notification in SARIF; the JUnit file of such a run showed none.
- **Modules named `.mjs` run, and frames may show a `.htm` page.** Chrome refused the module because of
  its type, and the document was judged without it, with exit 0.
- **A missing image is no longer called a crash of breaklint.** The run still ends with exit 3, now
  with the cause `source-acquisition-failed` instead of `checker-crashed`, the name of the file and,
  where it applies, `--root`.
- **The closing lines say what was checked.** When a rule could judge none of its places, the console
  says so instead of "all requested checks ran and passed", and a run that stopped after some of its
  documents no longer says that it checked nothing.
- **`--out` writes no colour codes into a file** when breaklint is started in a terminal.
- **`layout/heading-at-page-bottom` finds a heading followed only by empty or hidden elements,** and
  no longer reports a heading that is itself hidden with `visibility: hidden`.
- **`layout/widow` finds a one-line widow** whose line holds raised text, a footnote mark or another
  font.
- **`layout/half-empty-page` and `layout/orphaned-continuation-page` count ordinary line spacing as
  filled.** Nearly full pages with wide lines were called almost empty. The option names `minNetFill`
  and `maxNetFill` stay.
- **A cell with `rowspan="0"` silences only its own table** in `layout/table-header-not-repeated` and
  `layout/table-column-drift`, not all tables of the document.
- **A block whose text is in a shadow root** no longer counts as empty in `layout/empty-box-fragment`.
- **`checkPage` judges each axis by its own `overflow`.** Content cut behind a border, or before the
  start of a scrolling box where nobody can scroll to it, is found. A positioned element is judged
  only by the boxes that hold it.
- **`checkPage` no longer reports as cut** the legend of a `<fieldset>`, the caption of a table,
  inline elements with `overflow: hidden` and text in tight lines. Icons with `fill="none"` or an
  unpainted spacer path no longer end the check as `insufficient-coverage`.

### Documentation

- The pages of `layout/widow` and `layout/orphan` cite the right section of CSS Fragmentation Level
  3: 4.4, not 4.3.

### Upgrading from 0.12.1

- **Programs that read `report.environment.pagedjsVersion`** read
  `report.environment.layoutSource.version` and check `layoutSource.engine === "pagedjs"`. The
  exported type `Report` no longer has the old field.
- **Make a new baseline for `compare`.** Between a Report 7 and an older one nothing is confirmed
  as repaired or new, so `--fail-on-new` ends with exit 4 for any finding the old report does not
  have. Between two older ones no repair is confirmed.
- **Readers of the context pack** accept `schemaVersion` 3 and a `ruleId` of `null` in
  `whatWasNotMeasured`.
- **Documents of a website with absolute paths** need `--root`, or the Action input `root`.
- **Data that a script fetches** has to stand in the document. A request that nothing depends on can be
  left out of the checked run: `if (!navigator.webdriver) fetch(…)`.
- **TypeScript code that handles every value one by one** meets four new ones: the infrastructure
  kind `document-not-attempted` and, in `notMeasured`, the reasons `env/image-not-loaded`,
  `env/local-data-blocked` and `env/footnote-area`.
- **Scripts that look for `first issue`** in console or Markdown output look for `first gating finding`
  or `most severe finding`.

## 0.12.1 — 2026-12-31

A patch release for data safety and correct advice. What the rules detect, their thresholds,
fingerprints and the report schemas are the same as in 0.12.0; the advice of four rules and the
message of `type/excessive-word-spacing` changed.

### Fixed

- **`--out` no longer destroys your files.** `breaklint --out book.html book.html` replaced the
  document with its own report, and `--out in.html in2.html` (a forgotten value) replaced `in.html`
  without checking it. A run now ends with exit 2 and leaves the file as it is when `--out` names
  - a document it checks or the configuration file in use,
  - a local file it recognised as used by a document (best effort: some valid references, such as
    CSS names written with escapes, can be missed), or
  - an existing `.html` file that is not empty, unless it is a breaklint report and the format is
    `html`.

  This also holds through relative paths, symlinks, hard links and directories that do not exist
  yet (`new/../book.html`). `compare`, `context` and `render` follow the same rule, and `bundle`
  no longer reaches a used directory through such a path or through a dangling symlink.
- **A failed write keeps the earlier report.** The report is written completely before it replaces
  the old one, and keeps its ordinary permission bits (not its owner or access list). Where the old
  file cannot be replaced (a single file mounted into a container, a directory that takes no new
  files), breaklint writes over it and puts the old content back if that fails; a stop in the middle
  or a second failure can still damage it. A report there that breaklint may not read is left alone
  (exit 3), as is any file it may not write.
- **The GitHub Action deletes only its own files.** It used to remove `evidence/` and the report
  files in `output-dir` before any check, including files you had put there; a document in
  `evidence/` was deleted and left unchecked with a green step. Each run now records what it wrote
  in `.breaklint-action-manifest.json`, and the next run removes exactly those files, once its setup
  has succeeded. Anything else at those names ends the step with exit 2. breaklint writes into a
  temporary directory first, and the Action places the files without replacing any: a file another
  process puts there during the run is left alone, and the step ends with exit 3 if it is in the
  way. The record is no protection against somebody who can write to `output-dir`: whoever can forge
  it can delete the files. Give the Action an `output-dir` that nothing else writes to while it
  runs.
- **An old report is not mistaken for a new one.** When the Action fails before breaklint starts,
  the files of an earlier run move to `breaklint-previous/<name>.previous`. One that cannot
  move, because its place is taken or its name would be too long, stays where it is.
- **The Action checks both documents** when a path such as `link/../x.html` crosses a symlink; it
  used to drop the second as a duplicate.
- **`type/excessive-word-spacing` no longer recommends hyphenation as a plain fix.** With Paged.js
  0.4.3, 14 of 40 generated German reports lost text at a page break with `hyphens: auto`, 14 with
  soft hyphens, and none without hyphenation. The advice now puts left alignment first and names
  the risk. `layout/hyphen-across-page` tells you to compare the text at the break with the source.
- **`layout/table-column-drift` no longer recommends a `colgroup`,** which raised the drift on every
  table where drift could still be measured. It gives cell widths that removed it, also where a
  subtotal row or a grouped header with `colspan` opens a page, and says how to tell a repaired
  table from one no longer measured.
- **`layout/table-header-not-repeated` no longer suggests `display: table-header-group`,** which
  changed nothing in tests.

### Added

- `writeReportBundle()` accepts `overwrite: false` and then throws a `TypeError` before writing
  when the output directory exists and is not empty. The default is unchanged.

### Documentation

- [Known limits](docs/known-limits.md) now starts with the content a clean run can miss: text lost
  at page breaks, cut text, canvas drawings, missing root-relative stylesheets and scripts, blocked
  local `fetch()` data, and missing CSS and SVG images. Exit 0 does not prove the PDF is complete.
- [SECURITY.md](SECURITY.md): the Paged.js 0.4.3 dependency chain was reviewed again on 2026-12-30.

### Upgrading from 0.12.0

- **`--out report.html` needs `--format html`** when `report.html` exists and is not empty; other
  formats end with exit 2 instead of replacing it.
- **An Action `output-dir` kept between runs** (a self-hosted runner, for example): delete the
  reports of 0.12.0 once. They carry no record, so the first run ends with exit 2 and names them.
  The default directory needs nothing. A run cancelled while the Action places the reports leaves
  files without a record too.

## 0.12.0 — 2026-12-21

A blind panel of three AI models from three vendors (OpenAI, Google, Anthropic) re-read the
findings breaklint reported on ten printed guides (a sample of 40 for the off-by-default
`layout/half-empty-page`; for the other rules all but two late
`layout/unbreakable-block-too-tall` findings). What they rejected was traced to its cause and
fixed; how often they confirmed each rule is now printed on its rule page and by `breaklint rules`.
Thresholds stay uncalibrated: `calibrated` is `false` everywhere.

### New in 0.12

- **`breaklint rules`** lists every rule with its severity, whether it runs by default and the
  model panel's result (`--json` for tools). [docs/model-panel.md](docs/model-panel.md) gives the
  method, the per-rule table and its limits.
- **New rule `layout/empty-box-fragment`** (warning, on by default at coverage floor 0): a bordered
  or shaded box breaks at a page and leaves a fragment with no line and no image in it. The panel saw this defect
  where no rule reported it, then confirmed all 20 of the new rule's findings.
  `layout/heading-at-page-bottom` also reports a heading followed on its page only by such a stub.
- **The two table checks run by default.** `layout/table-header-not-repeated` (44 of 44 confirmed)
  and `layout/table-column-drift` (32 of 35) start at coverage floor 0, so a table they cannot
  follow is listed as declined and never ends a run with exit 4.
- **Output for agents and CI.** `--format agent` is compact text for a coding agent, gating
  findings first; `--format github` writes Actions annotations at each finding's source line, and
  the Action emits them by default (input `annotations`, default `true`).
- **Why this exit code.** Every human format starts with a `why exit N:` line naming the first
  gating finding; the JSON report states every cause in `summary.exitReasons`.
- **`breaklint render`** turns a saved report into any format without a second run; the public
  `formatReport(report, format)` does the same in code.
- **`breaklint doctor`** checks, without rendering, whether a print run can start: Node, the three
  renderer peers, the browser, the configuration and the evidence directory, with one fix per
  failed item.
- **Playwright:** `assertCleanPage` and `formatScreenFailure` turn a screen report into a test
  failure that names the findings.
- **Typography in each document's language.** `locale` defaults to `auto`: each document's
  `<html lang>` decides (German and English are checked, other languages are not), without `lang`
  `de-DE`. English documents are no longer skipped by the `type/*` rules.
- **Configuration is found upward.** Without `--config`, the nearest `breaklint.config.json` from
  the working directory up to the repository root is used; `$schema` is accepted for editors.

### Fixed

- **Content Paged.js left beside the page** (overflow residue) is no longer judged as printed: on
  the panel's corpus this removed 37 of 38 `layout/orphan` and 34 `layout/widow` findings, all of
  which the panel had rejected; the 2 rejected `layout/unbreakable-block-too-tall` findings on a
  copy move to the block's printed fragment, measured on its printed height (a block that
  split over two pages and left a copy beside an earlier one is judged on both printed fragments). Rules number a
  split by its printed fragments, judge text, references, captions and tables on the record that
  printed (typography evidence binds there too, a table-backed or responsive figure keeps its
  caption check, two table fragments beside one page are declined instead of exit 3), and
  recognise a copy without source ids by the collector's fragment identity. Only positive evidence
  that the element printed (on a page, painted, opacity included) on a later page makes another
  record a copy: content that printed nowhere, or only on or before its page, stays in the coverage
  base. A record or table fragment that touches its page while a line or painted cell of it lies
  beside the page, in the overflow column on the page's inline-end side (to the right in `ltr`, to
  the LEFT in `rtl`), did not print whole: it is declined, never measured, and proves no copy. Text
  moved off the screen on purpose (a visually-hidden label at `left: -10000px`, or `right:
  -10000px` in `rtl`; an image-replacement heading at `text-indent: -9999px`, also in an `rtl`
  section of an `ltr` page; text inside an absolutely positioned element) does not count, and neither does the copy of content that has no
  record of its own (an inline SVG chart, a custom element) when its element printed on a later
  page. A table row whose right-hand cells are clipped at the page edge printed: the table rules
  keep measuring the table, also when a straddling cell's right-aligned text is cut off. A target
  its author positioned off the page, out of the flow and away from the overflow column (a
  screen-reader table or a screen-only chart at `left: -10000px`, or an SVG under a positioned
  ancestor on either side), is excluded (`rule/target-positioned-off-page`), not declined, and so
  is an out-of-flow block beside the page whose in-flow parent printed whole there or, as the copy
  Paged.js left behind, on a later page (a popover beside its card, a screen-only chart container
  at body level), and one outside an ancestor that clips it (a
  carousel card beyond an `overflow: hidden` track or outside a `clip-path: inset()` window).
  Overflow clips per axis and only what its containing block chain passes through
  (`content-visibility: auto` or `hidden` contains and clips); a `clip-path` other than `inset()`
  or a rectangle clips everything under it. `layout/orphaned-continuation-page` still
  reports a blank page that holds only a fragment that paints nothing after a copy, or only the
  continuation of an element positioned off the page.
- **Content that printed nowhere ends the run with exit 4** (`env/content-not-printed`, a
  document-level decline; `summary.exitReasons` code `coverage/content-not-printed`), whatever the
  per-rule coverage floors absorb: a record in the flow left in the overflow column, or clipped
  past the page's inline-end edge (a table wider than the page). Before, a one-page `rtl` document
  missing eight of its paragraphs came back clean. Content under a positioned ancestor, content its
  author clipped, hidden decoration and empty boxes do not count; a tail left on a printed line's
  baseline does, and is stated beside any exit-3 cause. A stored Snapshot 5–7, which records
  neither positioned ancestors nor clipping, never ends with it.
- **Only printed text is judged.** Text inside `<script>`, `<style>`, hidden or fully transparent
  elements and running headers no longer reaches `type/straight-quotes`, `type/spaced-hyphen`,
  `type/short-last-line` or `type/excessive-word-spacing`; text runs are placed by position.
- **Inline badges** (key caps, inline-block and inline-flex labels) stay in their line, so
  `type/short-last-line`, `layout/widow` and `layout/orphan` no longer see phantom lines, also not
  from an image-replacement icon, while a badge's visibly overflowing text keeps its width; nor
  does an absolutely positioned footnote marker or
  visually-hidden label count as a paragraph line (`type/excessive-word-spacing` still judges a
  positioned annotation printed on the page).
- **Stable evidence.** The same document no longer flips between exit 1 and exit 4
  (`coverage/evidence-incomplete`): pages are rasterised with pdf.js's `print` intent, and pixels
  the unmarked PDF also produces are no longer blamed on the evidence overlay. Each evidence
  record's `overlayCheck` states the count before that excusal (`unattributedDiffPx`) and the
  rasteriser's own noise (`baselineSelfDiffPx`), both optional.
- Capped projections (console, Markdown, agent) always keep the gating findings.

### Upgrading from 0.11

- **Report schema 6.** `summary.exitReasons` is new. `summary.gateTriggeredBy` names the gating
  severity whatever verdict decided: an exit 3 or 4 report with a gating error now says `"error"`
  where Report 5 said `null`. The root `Report.evaluations` copy is removed: read
  `documents[].evaluations`. Readers accept
  Report 4, 5 and 6. Screen 2, context pack 2, comparison 1 and Configuration Contract 1 are
  unchanged.
- **Snapshot 8** adds per-fragment paint facts (`BlockRecord.paint`, optional `BlockRecord.painted`)
  and optional placement facts (`PageRecord.direction`, `TextLine.outOfFlow`, `TextLine.clipped`,
  `BlockRecord.outOfFlowAncestor`, `BlockRecord.clipped`, `SvgRecord.outOfFlowAncestor`,
  `SvgRecord.clipped`); readers accept Snapshot 5–8. A stored snapshot without `paint` declines `layout/empty-box-fragment`
  as `env/block-paint-unavailable`, outside the coverage base; without `painted`, a copy beside the
  page whose element shows no visible line or ink is declined, not excluded. So a stored Snapshot 5–7
  with a moved box without text (an image-only `break-inside: avoid` figure) can now end with exit 4
  where an earlier build of this release excluded the copy: nothing in it proves the box printed.
- **Default runs change.** 15 of 18 rules run by default (was 12 of 17). Config fingerprints of
  default runs change because `effective.locale` is now `auto`; `compare` treats reports with a
  different resolved locale as environment-incompatible. Pass `--locale de-DE` for the 0.11
  behaviour.
- **A configuration above the working directory now applies**, up to the repository root. Pass
  `--config` to name one, or put a `breaklint.config.json` in the working directory.
- **Exit 4 has a new cause:** content that printed on no page (`env/content-not-printed`).
- **`parse5` 8.1.1** replaces 8.0.1 (GHSA-wp8c-jm64-5g84, denial of service).
- **New findings are possible** from the table checks, from `layout/empty-box-fragment`, from
  `layout/heading-at-page-bottom` above an empty box fragment, and from the `type/*` rules on
  English documents.
- **Each subcommand's `--help`** lists only its own exit codes; "written to" confirmations print the
  absolute path (home shown as `~`).
- Markdown output is capped at 60 000 characters; the Action's `markdown-file` and
  `formatReport(report, "markdown", { uncapped: true })` stay complete;
  console and Markdown count experimental findings per rule instead of listing them.

## 0.11.1 — 2026-11-21

The first 0.11 release on npm; changes are listed against 0.10.0. 0.11.0 was tagged but never
published to npm, so the Action pinned to `@v0.11.0` fails with its default installation
(`use-project-install` and `breaklint-tarball` are not affected); use 0.11.1.

### New in 0.11

- Documents with scripts are checked instead of aborted, and the browser's automatic favicon
  request no longer stops a run.
- Table and figure checks work on real manuals: tables with `colspan` group rows and grouped
  headers, and responsive figures with several image variants.
- `checkPage` for Playwright now also reports SVG labels cut off by their viewport, measures full
  pages, can opt in to overlap, small-text and touch-target checks, and gates with `failOn`.

### Upgrading from 0.10

- **Peers:** `puppeteer-core` must be `>=25.16.0 <26`:
  `npm i -D puppeteer-core@^25.16.0 pagedjs@0.4.3 pdfjs-dist@6.2.108`. A lockfile that still
  holds zod 4.6.5 keeps it until re-resolved, for example with `npm update zod` (see SECURITY.md).
- **Screen reports** have `schemaVersion: 2`; readers accept Screen 1 and 2. In TypeScript,
  `PublicScreenReport` is now the emitted form only; type stored 0.10 reports as
  `PublicScreenReportV1` or `ReadableScreenReport`.
- **`allowedScrollContainers` exempts only the container:** its own horizontal overflow and the
  clipping it causes. Its descendants are measured, so a wide child, such as a long `<pre>` line,
  can now be reported; name it too, or fix it. An exception that matches `html` or `body` emits
  `screen-exception-too-broad` and makes the run `insufficient-coverage`.
- **Selectors** in exceptions and `sourceBinding` that the browser cannot parse are rejected with
  a `TypeError` before the first measurement.
- **Source binding:** `verified-container-only` now also requires the output build ID the page
  renders in the new `sourceBinding.compiledOutputAttribute`. Without it, existing bindings report
  `declared`. With an output receipt of version 2, name a `buildMarkerPath` so the page can render
  that ID; without one, the receipt's build ID must equal its `filesSha256`.
- **Stabilization:** `checkPage` now waits for two identical layout samples, and
  `stabilizationTimeoutMs` (default 2000) bounds that whole loop, not only the wait for fonts. Let
  loading states and animations finish before calling it; a page still moving ends as
  `screen-stabilization-timeout` and `insufficient-coverage`.
- **Releases** are published only through npm Trusted Publishing, each with provenance.

### Print

- Documents with scripts can use the figure checks when breaklint observes that the scripts did
  not change figures, IDs or links before pagination; data-only scripts (`application/json`,
  `application/ld+json`) do not count as scripts. HTML inside an SVG `<foreignObject>` counts as
  part of that SVG figure.
- Responsive figures with several image variants are measured when exactly one variant is
  rendered and the others are `display: none`.
- The table continuation checks measure tables with simple `colspan` rows (group and separator
  rows, grouped headers); `layout/table-column-drift` compares continuations against the edges it
  observed on the first page. An edge never seen there is declined on its own while the observed
  edges are still compared; irregular spans and `rowspan` stay declined.
- A declined check names what it observed (`notMeasured[].detail`; console: `(observed: …)`), for
  example `rowSpan > 1 in thead` or the number of script mutations before pagination.
- The browser's default `/favicon.ico` request is answered with 204 when the document declares no
  icon, statically or by a script; declared icons and other missing resources still stop a run.
- Absolutely positioned elements that Chrome reports at a shifted position after PDF output no
  longer stop a run when the element, its offset parent and its geometry styles are unchanged.
- Blank pages that Paged.js inserts for page parity, and split fragments ending exactly at the
  bottom of the content area, are bound to evidence instead of being refused.

### Screen

- New rule `web/svg-text-overflows-viewport` (on by default): SVG text is measured against the
  SVG viewport that clips it, including nested SVGs; one clipped label is one finding.
- New opt-in rules: `web/sibling-overlap` (`geometry.rules.siblingOverlap: true`),
  `web/small-text` and `web/small-touch-target`.
- `checkPage` takes `failOn`: `"warn"` by default, the 0.10 rule (any finding makes the verdict
  `findings`, though new default rules can add findings); `"error"` keeps warnings in the report
  without the verdict `findings`.
- Full-page coverage, and exceptions scoped to a scenario or a suite.
- Content that is not rendered is excluded instead of judged: the body of a closed `<details>`,
  content the browser skips under `content-visibility`, and elements with an effective opacity
  of 0.
- Geometry is measured with CSS Color 4 colours, semi-transparent opacity, `filter` and
  `backdrop-filter`; masks, clip paths, unsupported transforms and running animations stay
  not measured, except animations of shadows, box colours and background position.
- `checkPage` waits for two identical layout samples, reports what drifted, and reports timeouts,
  the attempt limit, loading fonts and real drift as separate events
  (`capture.stabilizationEndedBy`, `capture.firstSampleMs`); `stabilizationTimeoutMs: 0` waits
  for nothing, as in 0.10. A browser call that fails, on a closed page for example, ends as
  `infrastructure` with a report instead of throwing.
- Build output receipts can come from any framework, not only Next.js.
- Capture signatures are keyed per run and no longer allow conclusions about page text.

### CLI and reports

- New subcommands `breaklint compare`, `breaklint context` and `breaklint bundle`. Each help
  lists its options, ranges and exit codes. Input that is not a readable breaklint report, an
  `--out` that would overwrite an input, and a non-empty `bundle --out-dir` end with 2; a failed
  write ends with 3 and leaves the previous output in place. `compare` ends with 4 when the after
  report is `insufficient-coverage` or no finding can be matched, which includes two reports with
  findings from a plain CLI run and two reports of different documents; `compare --fail-on-new`
  ends with 1 when a result is `new`, and `--repository <dir>` reads the ancestry for
  producer-bound reports.
- SARIF rules link to the rule page of the exact release tag.
- HTML reports escape every report value where it is written and print `unavailable` for a
  number that is not one; they name an ambiguity partner only when it is in the same document,
  and word declines, coverage and the finding gate more clearly.

## 0.11.0 — 2026-11-21

*Tagged, not published to npm.* Its changes are listed under 0.11.1.

## 0.10.0 — 2026-10-08

This version changes judgments on unchanged inputs and adds two optional checks. The bounded
human example evaluation is recorded in `docs/evaluation-0.10.md`; publication and verification
records are kept separately in `docs/status.md`.

Published by release workflow run 37730851901, attempt 2, on 2026-10-08. The dated
status checkpoint distinguishes registry/package verification, bounded human evaluation
and unchanged-input readbacks from separately measured integration completion.

- Add `layout/table-header-not-repeated` and `layout/table-column-drift`. Both require an
  existing visible authored header, exact source row/cell membership and content, unit spans,
  concrete cell geometry and supported horizontal single-column flow. Missing inventories,
  spanning/split rows and unsupported flow decline; no header is invented. Both are warnings,
  default-off and uncalibrated; suggested repairs are untested.
- Emit Snapshot 7 with the table inventory and printed flow witnesses. Read Snapshot 5, 6 and 7;
  absent legacy inventories decline enabled checks. Report 5 (readers accept Report 4 and 5),
  context pack 2, comparison 1 and Configuration Contract 1 remain unchanged.
- Withhold optional table inventory for spans outside its positive-integer representation,
  including valid `rowspan="0"`. Enabled table checks decline; unrelated default checks continue.
  Do not replace unsupported spans with unit spans or weaken validation of present snapshots.
- Recognize local Table/Tbl./Tabelle/Tab. links alongside figure conventions. Honor legacy
  `<a name>` fragment anchors with authored IDs taking precedence. An older inventory lacking
  named anchors cannot prove a missing target and declines the ambiguous block.
- Extend caption separation to source-matched table bodies. Union actual visible cell boxes on
  every body page and use authored caption order to compare its first or last boundary page.
  Missing order, ambiguous membership and unsupported flow remain declines; improved
  measurability is separate from finding a new defect.
- Bind inline SVG figure bodies with a full normalized content hash, preserving meaningful SVG
  text whitespace and authored drawing/style fields. Normalize only witnessed paginator/parser
  metadata changes; never substitute a wrapper box for the body. Source-script figure inventory
  remains unavailable. Table checks can still measure script-bearing source only when the full
  source/runtime table inventory, row/cell membership and content match.
- Guard experimental half-empty-page warnings with remaining space versus twice a recorded line height.
  Accept low coverage at a natural document ending; decline low coverage at a forced paginator
  ending when no late start is measured. Late starts remain advisory. Heading and continuation
  messages name the paginator observation and leave cause and author intent unknown.
- Separate applicable unmeasured evaluations from not-applicable and unavailable-capability
  counts in console, HTML and Markdown. Totals count rule-candidate evaluations, not unique
  objects; repeated rule IDs do not establish a shared cause. Canonical JSON remains unchanged.
- Repair the CDP font-loading boundary while retaining acquisition, quiescence, declared-font
  and geometry gates. A successfully acquired font is not proof that the later document gates pass.
  A cancelled local Fetch/XHR of a denied sibling is accepted only after the same CDP request ID
  records the loopback403 response and its terminal `ERR_ABORTED` cancellation. Source-discovered
  omitted static deployment styles/scripts with those same exact observations settle according
  to the existing standalone resource policy. This does not accept undeclared
  or dynamically missing layout dependencies. Pending requests, required layout resources, failed successful responses and remote transport failures still block.
  Failed-resource diagnostics identify observed logical routes/statuses without host directories
  or URL credentials, queries and fragments.
- Keep coverage-table edges aligned on the measured 768px tablet surface after the explicit
  `Unmeasured` heading made its intrinsic width exceed the content column. Compact cell padding
  preserves whole rule-name segments, numeric alignment and the separate print-specific padding.
  On the 390px mobile surface, shared weighted tracks also keep that whole heading aligned with
  its counts, without reducing the existing label size.
- Keep each printed run fact's label and value together across a page break, so source and
  configuration values retain their context.
- Correct the handwritten insufficient-coverage surface fixture's applicable-unmeasured
  reason accounting (23 = 20 + 3), with independently specified invariant/projection controls.
  Supply native desktop tiles as well as tablet/mobile tiles. The original failed sight review
  remains round 7; fresh round 8 passes all 32 cells with qualified image-read receipts and
  explicitly disposed presentation advisories.

All 17 registered rules retain `calibrated: false`; 12 are enabled by default. A bounded human
evaluation of ten selected real pages supplied six defect and four acceptable/intended labels.
Header-only table context and reader-impact wording were refined; no threshold was fitted to
these pages and no rule or profile became calibrated. See `docs/evaluation-0.10.md` for scope
and limits.

## 0.9.0 — 2026-10-07

Behavior on unchanged documents:

- Two opt-in warning checks inspect standard single-image figures: `figure/caption-separated`
  compares the concrete body and caption pages; `figure/dangling-reference` checks local
  Figure/Fig./Abbildung/Abb. links against the authored ID inventory. Unsupported or ambiguous
  sources are counted as declined. Neither check establishes author intent, printed numbering
  or a full figure model. Both remain disabled by default and uncalibrated.
- `--profile strict --demo` now exits 4: the hand-written snapshot has no original HTML from which the
  requested new figure checks can establish an inventory. Default `--demo` retains exit 1.
- Snapshot 6 adds the authored figure/ID inventory and concrete body witnesses. The engine
  still reads Snapshot 5 for existing checks; enabled figure checks explicitly decline when
  that legacy snapshot lacks their inventory. Report 5, context pack 2 and Configuration
  Contract 1 are unchanged.

- Console, HTML and Markdown start with up to three deterministic next checks. Incomplete
  measurements take priority; repeated rule IDs remain separate individual findings.
- Human reports now show counted reasons for declined candidates even when the coverage floor
  is met. Passing a coverage floor does not mean every candidate was measured.
- Markdown includes each finding's actual message and the rule registry's remedy, with its
  tested or untested status. JSON, severity and exit decisions remain canonical and unchanged.
- The report surface ledger moves from schema 5 to 6, preserving all earlier review rounds.
  An explicitly delegated AI sight review has its own kind and complete PNG/page hash binding.
  It is never presented as a human review; ordinary agent records still cannot pass a cell.

## 0.8.0 — 2026-09-28

### Behaviour and limits

- G-112 (`svg/text-overflows-viewport`): the SVG viewport rule now distinguishes printed occurrences of a source `<text>`
  while preserving the duplicate-target guard within each occurrence. A repeated SVG no longer
  crashes solely because its copies share one source address.
- G-111: the live document budget is configurable with `--document-timeout-ms` and
  `documentTimeoutMs` (30000–1800000 ms); the default is 600000 ms. Invalid values exit 2,
  and a timeout names the effective budget and flag. The producer boundary shares the default.
- G-89 and G-103: a boxless `display: contents` heading and a body forced to one CSS column
  are no longer silently reported clean when the checker cannot establish the intended page
  structure. G-85 and G-92 remove inherited Chrome escape flags before launch; the remaining
  browser-managed egress limits are stated in `SECURITY.md` and `docs/limitations.md`.
- G-113: page evidence binds to a physical page and an occurrence rather than only to a reused
  source id. This prevents colliding ids in repeated content from borrowing evidence from another
  page. G-114 measures a visible SVG text stroke only when a conservative painted-bounds envelope
  fits strictly inside its viewport. Boundary-touching strokes and complex paint remain unmeasured
  and can still produce insufficient coverage (exit 4). On the current generated P08 print edition,
  all 472 SVG targets were measured and the 207-page document ended with findings (exit 1).
- G-117: a stroke painted only by a `<tspan>` descendant now stays in the candidate count and
  declines even when its outer `<text>` has no stroke or paints nothing itself. This closes a
  false-clean path found by the independent G-114 review; it does not change the SVG coverage floor.

### Tooling

- G-115 and G-116: the live overlay count and the drift fixture now measure the actual emitted
  leaves and wait for the injected control page. The Freeze assertion itself is unchanged.
- Document the Action's Bash 4 globstar prerequisite and skip its Bash-dependent unit tests with an explicit reason on older shells. Keep every assertion active when Bash 4+ is available.
- Make the report font mutation assert the platform's actual undeclared sans face and report a missing Python `fontTools` dependency before running the mark-font generator.
- <!-- review-state --> `npm run test:report-surfaces`, the rostered review gate, is green on ledger round 4:
  the maintainer reported a completed 32-cell sight review without remarks on the PR #33 merge
  commit's render on 2026-09-28. Ubuntu font resolution remains NEEDS-CI.

## 0.7.0 — 2026-09-25

A minor rather than a patch for the reason `docs/releasing.md` gives for 0.5.0 and 0.6.0: a
versioned structure changes, so its stamp moves. **Snapshot 4 → 5.** The document report stays at
5 (readers accept Report 4 and 5), the agent context pack at 2, the report comparison at 1 and the
Configuration Contract at 1. Most of this release changes what the rules report about documents
that did not change, and those changes come first.

### What a consumer has to do

- **In 0.7.0, Snapshot 5 became the only snapshot the engine judged.** Every `BlockRecord` gains the required
  fields `display` (computed), `marginCopies` (how many copies Paged.js printed in margin boxes —
  the clones of a `position: running(...)` element), `float` and `position` (computed) and
  `boundaryHyphen` (Paged.js marked a boundary hyphen in the block's own inline content), and every
  `TextLine` gains `ownText` (text whose nearest block container is the record is on the line).
  `TextLine.visible` is now true when any text on the line is visible, read from each text node's
  element, where it used to copy the block's visibility. The engine refuses a snapshot of any
  other stamp, and a stamp-5 snapshot that lacks one of these fields, with `checker-crashed`
  (exit 3) and names what is missing; there is no reader for the previous stamp. The one stored
  snapshot the package ships, `examples/demo-snapshot.json`, is migrated, and the demo's findings
  do not change. A consumer that stores or produces snapshots must produce stamp 5.
- **Findings change on documents that did not change.** Seven rules judge differently — see
  *Rule behaviour*. Some documents gain findings (a full-bleed `break-inside: avoid` block, a split
  block whose first fragment a script hid, a boundary hyphen inside `<em>`, justified text whose
  first space the old divisor read wrongly, a wrapper whose own two lines split 1+1) and many lose
  them (clones of running elements, full pages whose text runs on, wrappers around a nested
  paragraph).
- **Take a new baseline if you key on page-finding fingerprints.** A page finding is keyed to the
  page's first semantic block. For a document with running elements, `position: fixed` elements or
  a page whose first block is `display: none`, that used to be the same clone on every page, so
  several page findings shared one fingerprint; for a document wrapped in `<main>`, `<article>`,
  `<section>` or a long `<div>`, it was the wrapper on every page it covered. A page is now
  anchored to the first block of its content area that starts on it, skipping only blocks nothing
  was printed from — a running element's `display: none` original, another `display: none` block,
  or a box-less block whose recorded lines are all invisible; a block with a box anchors even when
  it is `visibility: hidden`. Margin-box clones are not in the snapshot at all. Only a page on
  which nothing starts falls back to its first continuing block. Old page findings will read as gone and the
  re-keyed ones as new in anything that keys on `Finding.fingerprint` or SARIF
  `properties.fingerprint`. `compareReports` does not match page findings by fingerprint and is
  not misled.
- **More runs can end `insufficient-coverage` (exit 4), and fewer do for running elements.**
  `layout/unbreakable-block-too-tall`, `layout/heading-at-page-bottom`,
  `type/excessive-word-spacing`, `layout/widow` and `layout/orphan` newly declare
  `env/invalid-measurement` and decline, counted against coverage, what they cannot measure instead
  of judging it on a stand-in. No new `env/` id is added. New non-measurement reasons outside the
  coverage base: `rule/target-in-margin-box`, `rule/target-not-rendered`,
  `rule/target-generates-no-box`, `rule/fragment-not-rendered`,
  `rule/fragment-without-visible-box` and `rule/no-text-lines`. In the other direction, with
  evidence binding on (the default), a running element, a `position: fixed` element or a fragment
  bleeding into the side margin no longer ends a run at exit 4 by itself. What `evidenceCoverage`
  means is unchanged; its outcome changes for those documents.
- **Exit codes.** A report that cannot be delivered to stdout — the reader closed
  early (`| head`) or the device is full — now ends with exit 3 and one
  `breaklint: could not write to stdout (…)` line, whatever the verdict; before, a reader that closed
  early left the run at its verdict's exit code, with no message. A run that stops without an answer — the work it waits on can
  no longer settle — now ends with exit 3 and a one-line explanation, where Node ended it with exit
  0 and no output. An input that is not a regular file (a directory named `chapter.html`) is exit 2
  before Chrome starts, where it was exit 3.
- **Message and advice wording changed** — a consumer that matches or stores these strings will
  see new ones:
  - `layout/orphaned-continuation-page`: "Page N carries only content continued from an earlier
    page, which ends there, and its net fill is X %"; its evaluations carry a third measurement,
    `ends-on-page`, **inserted at index 1**: `continuation-only` stays at index 0 and `net-fill`
    moves from index 1 to index 2. A consumer that reads the measurements by position must read
    them by `name`.
  - `layout/half-empty-page`: the message no longer states a "measured ceiling"; it says that net
    fill sums the glyph boxes of text, not its line boxes, so a page a reader calls full can read
    below the threshold.
  - `layout/widow` and `layout/orphan`: "1 line of this block continues" / "remains" (was "1 line
    … continue" / "remain"). Both rules' evaluations gain two informational measurements
    (`opening-`/`closing-fragment-lines-of-nested-blocks`,
    `previous-fragment-closing-lines`/`next-fragment-opening-lines`), and
    `type/excessive-word-spacing` gains `lines-of-nested-blocks`.
  - `Finding.remediation.advice` changes for `layout/unbreakable-block-too-tall`, `layout/widow`,
    `layout/orphan`, `layout/hyphen-across-page` and `type/excessive-word-spacing` (see *Rule
    behaviour*).
  - The source-id check's refusal for an element moved into the footnote area now names what is
    missing (`data-note="footnote"`); still exit 3.
  - `repair.options` for `layout/unbreakable-block-too-tall` in the context pack and on the HTML
    bundle's finding card (see *Reporting*).
- **Snapshot break-cause reasons can name a different source id.** A forced boundary's reason now
  names the element at the break, not a wrapper around it (see *Fixed*). No stamp moves for this.
- **The HTML report's CSS custom properties are renamed to a `--bl-` prefix** in both renderers
  (they were `--ds-`, and bare names such as `--ink` in the bundle view's `report.html`). A
  consumer who restyled the report through those properties must rename them. The HTML model gains
  `remediationSummary { withAdvice, untested }`; the JSON report is unchanged.

### Rule behaviour

- **`layout/unbreakable-block-too-tall` decides what a fragment is by the page structure, not by
  coordinates.** In 0.6.0 the filter that kept margin-box clones out of the fragment sum tested
  only the vertical axis, so a short running element placed in a side margin box (`@left-middle`,
  `@right-middle`) and repeated on three or more pages could be summed into a false `error`
  (582.00 px against 340.16 px for a 97 px element on six pages). The 0.6.0 entry below says that
  exclusion held "by construction"; it held for the top and bottom margin boxes only. Margin-box
  content now leaves the snapshot altogether (see *Fixed*), and the rule sums every fragment of the
  element wherever its box lies: the side-margin element is silent, and a full-bleed block with
  negative side margins is still reported (1865.61 px). Measured with Paged.js 0.4.3 on the live
  fixtures `margin-running-elements.html` and `fullbleed-avoid.html`.
- **The same rule declines a split block it cannot join, and judges a split block at its first
  fragment that printed.** Fragments are joined by source id. A split block without one — every
  block of a `--no-source-map` run, or an element a script created — or one whose id does not
  account for exactly the fragments the snapshot counted is declined as `env/invalid-measurement`
  instead of being judged on its first fragment; the decline counts against the coverage floor, so
  such a run can end `insufficient-coverage` (exit 4) where it ended `clean`. An unsplit block
  without a source id is measured as before. A split block is judged at its first fragment laid out
  with a visible box of its own, over the sum of all its fragments; earlier fragments are
  `not-applicable` (`rule/fragment-not-rendered`, `rule/fragment-without-visible-box`). A script
  that hid only the first fragment of a four-page avoid block used to turn a finding (exit 1) into
  a clean run (exit 0); the block is reported again.
- **Three rules no longer count a block nothing was printed from as measured.** A block the
  browser did not lay out was a measured candidate of `layout/unbreakable-block-too-tall` (at 0 px),
  `layout/heading-at-page-bottom` and `type/excessive-word-spacing`. The case that matters is the
  in-flow original of every `position: running(...)` element, which Paged.js hides with
  `display: none`: a document whose only avoid block was a running element reported coverage 1/1
  and a clean run, also under `--profile strict`, for a check that had looked at nothing. Such a
  block is now `excluded`, outside the coverage base, with `rule/target-in-margin-box` for a running
  element's original and `rule/target-not-rendered` for a block the author hid (or one in a hidden
  subtree or a closed `<details>`). An empty paragraph (full width, zero height) has a box and is
  still measured.
- **A block's computed `display`, not a zero box, decides how it is judged.** A
  `display: contents` block has no box of its own but prints its text and children:
  `type/excessive-word-spacing` measures it from its lines, `layout/heading-at-page-bottom` places
  such a heading and the block below it by their visible line boxes (it used to read the zero box
  at the page origin and call every such heading followed), and `layout/unbreakable-block-too-tall`
  records it as `not-applicable` (`rule/target-generates-no-box`, outside coverage), because
  `break-inside` does not apply to it. An image-only `display: contents` figure is no longer called
  unrendered. Where a box-less block has no line to read, the heading rule excludes it when its
  lines are all invisible (`rule/target-not-visible`) and declines it as `env/invalid-measurement`
  when it has no line or unrecorded lines. A zero-size block that printed its text outside its box
  (`width: 0; height: 0; overflow: visible`) is placed by its lines by the heading rule, measured
  by the word-spacing rule and declined, counted, by `layout/unbreakable-block-too-tall`.
  `type/excessive-word-spacing` no longer measures a factor of 0 from lines nobody saw: all lines
  invisible is `rule/target-not-visible`, no line at all (an empty or image-only justified block) is
  `rule/no-text-lines`, both outside coverage, and unrecorded lines are declined, counted.
- **`layout/unbreakable-block-too-tall`'s advice no longer claims the block "cannot fit unbroken on
  any page".** It now says the block is taller than the content box of the page it was laid out
  on, as the finding message already did.
- **`layout/widow` and `layout/orphan` judge a split at the block whose own lines it split, not at
  a wrapper around it.** The collector records a block's lines from every text node beneath it, so
  a `<section>` or `<div>` crossing a page break carried its paragraphs' lines, and both rules
  judged them by the wrapper's own values: a paragraph that asked for single-line widows and split
  8+1 was reported as a widow of the section around it, and a section whose second paragraph moved
  whole to the next page as an orphan of the intro paragraph's one line. Both rules now count the
  run of the block's own lines next to the break (`TextLine.ownText`), end the run at an in-flow
  nested block's line and pass over the lines of a float, a positioned box or an inline-block
  beside the text (told apart by the recorded `display`, `float` and `position`), and judge the run
  only when the break split it — the fragment on the other side, joined by source id, must meet
  the break with own text too. A real widow inside a wrapper is reported once, on the paragraph; a
  section whose own two-line text split 1+1 below a nested paragraph is now an orphan, which the
  old count missed. A block whose lines no recorded block holds is declined as
  `env/invalid-measurement`. For a block without nested blocks nothing changes. Checked against an
  independent probe (plain Paged.js and Range rectangles) at four thresholds: 96 of 96 judgements
  agree on 24 layouts, and 70 of 76 on a second set of 19, the six others being splits inside
  custom elements that no rule sees. Known limits, in `docs/limitations.md`: a recorded block inside
  an unrecorded inline-block or inline-flex box is taken for an in-flow block and can give a false
  `layout/orphan`; text in an unrecorded floated or absolutely positioned box counts as the
  surrounding block's own; lines are still grouped by the top edge of their text within 0.5 px.
- **`layout/widow` and `layout/orphan` no longer say that CSS `widows`/`orphans` are "ignored by
  Paged.js".** Paged.js 0.4.3 never reads either property, but it cuts every page where the
  browser's own fragmentation broke, and the browser applies both there (measured on Chromium 141:
  `widows` 1, initial and 5 split a 9-line paragraph 8+1, 7+2 and 4+5). The advice now says so,
  that what is left to report is a split the browser had to relax, and that changing the block's
  own value moves the threshold and is not a fix. The levers are unchanged.
- **`layout/hyphen-across-page` no longer recommends soft hyphens, `hyphens: manual`, `&nbsp;` or
  block-level `hyphens: none` in justified text.** Paged.js marks a split right after a soft hyphen
  exactly like a split inside a word, so the old cure re-created the finding, and `manual` is the
  value under which soft hyphens break. In a justified block the advice now changes only the
  boundary word — `<span style="hyphens: none">`, `white-space: nowrap` or rewording; in a block
  that is not justified, `hyphens: none` on the paragraph remains the fix.
- **`layout/hyphen-across-page` reports a boundary hyphen inside an inline element.** Paged.js
  puts `pagedjs_hyphen` on the parent of the text node it cut; for a word cut inside `<em>`, `<a>`
  or `<span>` that is the inline element, and the rule, reading the block's own classes, missed it.
  It now reads `BlockRecord.boundaryHyphen`. An author's `pagedjs_hyphen` class on an element that
  holds no cut word is no longer read as a boundary hyphen.
- **`type/excessive-word-spacing` and `layout/hyphen-across-page` say which of them owns
  `hyphens` and soft hyphens.** The word-spacing rule owns the block-level `hyphens` setting and the
  soft hyphens of justified blocks; the hyphen rule defers to it there and changes only the
  boundary word. The word-spacing advice adds that `hyphens: auto` hyphenates only where the
  rendering browser has a dictionary for the language — the measured headless Chromium 141 had
  none for English, so soft hyphens were the lever that worked. The order is declared in the new
  registry field `remediation.interactions`, which does not travel into reports.
- **`type/excessive-word-spacing` divides by the font's natural space, not by the block's first
  rendered space.** In justified text no rendered space is natural: at a line end it collapses (a
  monospace block recorded 0.02 px and reported an ordinary gap as "540.50× the natural space"),
  and inside a line it is stretched with that line (a block with six- and seven-space gaps was
  clean). `spaceWidth` now records the block's own font's advance for one space plus its
  `letter-spacing`, times its effective `zoom`, measured with a canvas that is never inserted into
  the document and only once the font has loaded. Where a canvas cannot reproduce the font
  (`font-variation-settings` other than a matching `wght`, `font-size-adjust`, a non-keyword
  `font-stretch`, synthesised caps other than `small-caps`, a font not yet loaded) it is read from
  the rendered layout — word gaps on the unjustified last lines of justified blocks, pooled per
  layout key and taken only when every sample agrees within 0.1 px or 3 %. When neither exists or
  the samples disagree, the block is declined as `env/invalid-measurement`, counted: a document in
  which more than half of the justified blocks decline ends `insufficient-coverage` (exit 4). It
  used to divide by a third of the font size. Gaps inside an inline element with its own
  `word-spacing` are no longer judged. Right-to-left text is still not judged: its gaps read
  negative in text order and are skipped. Expect more findings on justified documents whose first
  spaces were stretched and fewer where they were collapsed. The field keeps its shape.
- **`type/excessive-word-spacing` judges a line at the block whose font sets it.** A justified
  wrapper records its paragraphs' lines too, and reported a monospace paragraph's gap a second
  time, on the serif `<div>` around it. A line now belongs to the deepest record that records it,
  a wrapper is measured on its own text only, and whether a line is justified is its block
  container's `text-align`: a `display: contents` paragraph with `text-align: left` inside a
  justified `<div>` prints justified lines, and its gap is now reported.
- **`layout/orphaned-continuation-page` judges only pages whose content ends on them.** A page is
  judged only when the next page does not open with text running on from it. Until now every page
  between the first and last page of a block was reported as soon as its net fill read below 0.50;
  such a page stopped because its next line did not fit, so it is full, but net fill counts glyph
  boxes and reads 0.34–0.36 at `line-height: 3`. A long paragraph with generous leading produced
  one warning per middle page; it produces none. A page that ends early is still reported, whatever
  the shape of its wrapper. Only blocks of the page's flow count, so a running element's original
  or a margin-box clone no longer hides a two-line tail page under a running header, which 0.6.0
  did not report. The extra room at the top of the next page is given for inline SVG only: the
  snapshot records no box for an inline `<img>`, `<canvas>` or `<video>`, so the full page before
  such a line is still reported. At `line-height: 3` every page whose content ends on it is still
  reported, however full; a line-box fill would remove that and is not in this release
  (`docs/limitations.md`).
- **`layout/half-empty-page` no longer states a "measured ceiling".** Net fill has no ceiling:
  full, non-last prose pages at `line-height: 1.5` read 0.58–0.72, and 6 of 16 such pages read
  below the 0.60 threshold. The 0.6.0 entry below, which gives "about 0.686" for a full page, is
  corrected by this entry rather than rewritten. The rule stays experimental and off by default.

### Fixed

- **Margin-box content is no longer part of the flow.** Paged.js clones every
  `position: running(...)` element into a margin box of every page and every `position: fixed`
  element into every page box, and each clone keeps the source id, so every clone was one more
  fragment of its source block. A six-page document with a running title and a side running
  element reported ten `layout/widow`/`layout/orphan` warnings, all about clones; under a running
  header, the blank page a `break-before: recto` inserts was not blank, its boundaries were
  classified `overflow` and `forced` instead of `parity`, and every page was anchored to the header.
  The snapshot, the in-page collector, the evidence overlay and the page anchors now keep only
  blocks inside a page's content area (the page content and the footnote area). A page with no
  content area stops the run at exit 3 instead of being measured as empty. **Newly unmeasured, and
  stated in `docs/limitations.md`:** nothing printed in a margin box is judged by any rule, and a
  `position: fixed` element is not measured at all. For every document with running elements,
  `blocks`, `fragmentIndex`/`fragmentCount`, `blank`, the break causes and `firstSemanticBlockKey`
  mean something different.
- **With evidence binding on, running elements, `position: fixed` elements and side-margin bleed
  no longer end the run at exit 4.** The evidence overlay tried to mark every source element on the
  page, clones included, and a clone outside the content box stayed unplaced, so required evidence
  never completed (24, 6 and 212 unplaced marks on three measured documents; 0 after). The overlay
  now skips everything outside the content area and places a mark for an in-flow fragment in the
  side margin where it is printed. Still unbindable, so still exit 4 with evidence on, and stated in
  `docs/limitations.md`: a fragment pulled above or below the content box, a footnote-area block,
  and a page with no source block at all, such as the blank page a `break-before: recto` inserts.
- **A running title that is not the first element of the source no longer stops the run at
  exit 3.** The post-pagination source-id check compared the order of every id in the page box with
  the source order, and the margin boxes come first, so a running title written after a heading
  ended the run `checker-crashed`. Order is now checked over the page content only; margin-box
  clones, footnote-area blocks and `position: fixed` clones are checked for identity, presence and
  the signature Paged.js leaves. A changed, unknown, missing or reordered id, and an element a
  script moved into the page box or the footnote area without that signature, still fail the run
  (exit 3). Block footnotes still end the run at exit 3 (`injection-interference`), because Paged.js
  gives each footnote call a per-run random `href`; see `docs/limitations.md`.
- **A page boundary is `forced` only where Paged.js' own break decision forced it.** The named page
  of a page was taken from its first source-bearing node, which in a document wrapped in `<main>`
  or `<article>` is the wrapper's continuation, so every boundary inside a named-page region read
  as `forced` and `layout/widow`, `layout/orphan` and `layout/orphaned-continuation-page` declined
  across the whole region (`env/forced-break`, counted): on a report with a landscape region, 9 of
  14 widow and orphan candidates were declined and the run ended exit 4 (patched Chromium 141, no
  evidence binding). The collector now
  evaluates the paginator's own `shouldBreak()` at the node the break token names; on the same
  report 2 candidates of each rule are declined, at the two boundaries the paginator forced, and
  widows and orphans hidden before can now be reported. A `break-after` whose next element sits
  inside a continuing wrapper, or is loose inline content, is `forced`; a `page:` on an inline
  element breaks where its text starts; a token with no node to evaluate makes the boundary
  `unknown` (`break-cause-undetermined`, not fatal). See `docs/limitations.md`, *The break cause of
  a page boundary*.
- **A report written to a pipe arrives whole.** Through 0.6.0 the CLI exited as soon as it had
  handed the report to stdout, so behind `| cat`, `| jq` or a slow uploader a report larger than
  the pipe buffer arrived cut at a multiple of it, usually 65 536 bytes on Linux — in every format,
  on Node 22 and 24, while the exit code still stated the verdict. The demo's own JSON report is
  larger than that. The CLI now exits only after every write has been accepted. `--out` and a
  `> file` redirect were never affected. With `--out`, the file is complete before stdout is
  touched; if the confirmation line then cannot be written, the run keeps its verdict's exit code
  and says so on stderr.
- **`--help` described exit 4 as including "no input";** a run without an input path is exit 2.
  The exit-2 line now names every usage case and says that no report is written.

### Added

- **A GitHub Action for gating HTML-to-PDF builds** (`action.yml` at the repository root; not in
  the npm package). `uses: godarg/breaklint@<ref>` installs `breaklint@<version>` from npm, where
  `<version>` is that ref's `package.json` version — so a branch ref runs the last published
  release, and a tag works only after its npm publish succeeded — with the pinned peers
  `puppeteer-core@25.8.0`, `pagedjs@0.4.3` and `pdfjs-dist@6.2.108` (or the project's own install),
  hands it the runner's Chrome with the sandbox on, and writes the canonical JSON plus SARIF, JUnit
  and Markdown from that one report; the Markdown goes to the step summary. The step ends with
  breaklint's exit code; exits 2, 3 and 4 always fail it, and only exit 1 can be left ungated.
  Inputs are never pasted into a script.
- **`docs/ci-recipe.md`**: a workflow to copy — build, check, keep the reports, upload SARIF from a
  separate job that alone holds `security-events: write` — with what each exit code does to the
  job, several documents, pull-request summaries and caching.

### Reporting

- **Printed reports are full, numbered and shorter.** Findings now split between their units
  (head, each fact, tail), never inside one, with the card frame repeated and the tail labelled
  with the finding's number and rule; boxed blocks share the column's edges. Every printed page
  shows "Page N of M", every page from the second a running head with the verdict, exit code and
  run id, and the report ends with an end mark. The printed clean report keeps its findings section
  ("0 findings"). The four canonical printed states drop from 43 pages to 27, and a long document
  path no longer makes Chrome shrink the whole print.
- **Coverage is one aligned table per document** instead of thirteen cards: the rule id as row
  header, right-aligned counts, coverage and floor, the result in words, `n/a` for a rule with no
  candidates; on phones a two-line grid per row without sideways scroll.
- **The untested-advice caveat is stated once, under the Findings heading, with the count it
  applies to,** and each remediation box carries a compact `untested` marker instead of the
  sentence repeated per finding.
- **Commands and paths no longer break inside themselves.** A command such as
  `--disable layout/widow` is one unbreakable `<code>`; rule ids break only after their namespace
  slash on narrow screens and never in print; paths break after a slash.
- **Headings are set in a serif,** running text in a sans and identifiers in a mono stack, so the
  display and body roles no longer resolve to the same face on Linux. No font file ships.
- **Landmarks, a skip link and a "Report contents" navigation.** The verdict header is the banner,
  the footer is the content info, and print omits the navigation.
- **The bundle view printed with `theme: "dark"` is legible;** its labels printed at 1.6:1.
- **The context pack's repair option for `layout/unbreakable-block-too-tall` no longer proposes a
  false repair.** `repair.options` said to adjust "the verified block's break constraint", which is
  the one lever the rule's advice says clears the finding without making the block fit. It now
  says to shorten or split the block, not only to remove its `break-inside: avoid`. Context pack
  schema unchanged (2).

### Documentation

- **`--out-dir <dir>` is documented.** It was parsed, validated and applied — every live run writes
  its page PNGs and checked PDF there, by default `./breaklint-report` — and appeared in neither
  `--help`, the README nor `docs/configuration.md`.
- `docs/configuration.md` says that any rule value other than `false` — an options object, even an
  empty one — enables a rule, and that `strict` also enables `layout/half-empty-page`.
- **Stale contract statements corrected.** The README said live reports use Report 4 (they use 5),
  that `examples/demo.html` is the document behind the demo snapshot (no such file exists), that
  print uses a "verified" A4 layout (the 0.6.0 human review did not pass) and that a live run needs
  `puppeteer-core@25.8.x` (the peer range is `>=25.8.0 <26`). `docs/source-bound-findings.md` and
  `docs/reporting.md` named stale stamps. `docs/limitations.md` described a Paged.js exit 3 for a
  Markdown file; a non-`.html` name has ended with exit 2 before any renderer since 0.3.1. The
  shipped type declarations called `renderReport`'s input "a Report4"; comment-only, no type changed.
- **`docs/agent-contract.md` contradicted the code in six places,** among them recommending the
  removal of `break-inside: avoid` for `layout/unbreakable-block-too-tall`, an exit-2 verdict named
  `usage-error` (it is `usage`), and research rules counted among the released rules that null
  `finding.source`. It is now held against the code by a unit test. **Erratum to 0.6.0:** the 0.6.0
  entry says "`selfcheck:static` reads it, so its claims are held against the code"; it scanned the
  file only for wording, which is why those contradictions shipped, and its "five rules set
  `finding.source` unconditionally to null" counted two research rules.
- **`SECURITY.md`** named 0.2.x as the supported line; only the latest published version receives
  fixes. It said the sandbox claim was checked in the test suite, and no test checked it; one does
  now (`tests/unit/sandbox-boundary.test.ts`).
- Rule pages: `layout-widow.md` and `layout-orphan.md` replace "Chromium does not honour it under
  Paged.js" with the measured splits; `layout-hyphen-across-page.md` adds a justified example and
  the measured limit that a split next to a non-ASCII letter such as `ü` is not reported; the
  remedied examples of `layout-orphaned-continuation-page.md` and
  `layout-unbreakable-block-too-tall.md` no longer use a lever their rule's advice does not
  propose — the latter set `break-inside: auto`, the false repair its advice warns about.
- `docs/limitations.md` now states that a page carrying no source block cannot complete required
  evidence (exit 4 under evidence binding), that naming an off-by-default rule with only an options
  object enables it, what page fill counts, and the new margin-box and break-cause limits above.
- `CONTRIBUTING.md` carries the complete local gate in `ci.yml`'s order, and `docs/releasing.md` is
  version-neutral and complete, with the release as seven numbered steps and the human
  report-surface review as a precondition of the tag.
- **The security statements no longer overclaim.** `SECURITY.md`, the README and
  `docs/limitations.md` said the network is blocked by default and that nothing about a document
  leaves the machine, and that no flag turns the sandbox off. The offline policy is request
  interception: it does not cover WebSocket, WebTransport or WebRTC connections a document opens,
  nor the browser's own secure DNS and component updater traffic (measured on 0.7.0: a WebSocket to
  another loopback port delivered, a WebRTC STUN request sent, verdict `clean`). And the
  environment can turn the sandbox off: puppeteer-core adds `--no-sandbox` for
  `PUPPETEER_DANGEROUS_NO_SANDBOX=true` and honours `PUPPETEER_TEST_EXPERIMENTAL_CHROME_FEATURES`,
  and the browser inherits variables such as `CHROME_EXTRA_FLAGS`. The documents now say so, tell
  operators to keep those variables unset, and recommend a container or network namespace with no
  egress for untrusted documents. The `--help` line for `--allow-network` now says the same;
  nothing else in the code changed.
- `docs/limitations.md` lists two known false-clean defects this release does not fix:
  `body { column-count: 1 }` can end `clean` (exit 0) over a PDF missing most of the document, and
  a `display: contents` heading split by a page break can lose its continuation at exit 0. Its
  0.7.0 limits now have a section of their own instead of standing under the 0.6.0 heading.
- The README's film poster is loaded from the `v0.7.0` tag instead of `main`, so the published
  README shows the image it was released with.

### Tooling

These change how this repository is checked and released, not what the package does.

- **The release workflow names its version once.** `release.yml` carried the release version 28
  times; the literal tag trigger is now the only one in an executable line, every job derives the version and package
  file name from the triggering tag after proving that the tag, the trigger, `package.json` and
  both root fields of `package-lock.json` agree, and `npm run test:release-tag` fails on every pull
  request that moves only one of them. A version bump whose tag starts nothing — the 0.6.0
  incident — fails before the tag.
- **The changelog is checked against git in three states** (between releases, release
  preparation, the tag commit), in `npm run test:release-tag` and in the release workflow: the tag
  commit must carry a dated heading. The published 0.6.0 tarball says `## 0.6.0 — unreleased`.
- **The shipped README and docs are checked against the shipped code.** The packed-consumer steps
  of `ci.yml` and `release.yml` run the README's demo excerpt against the installed CLI and every
  schema stamp named in README, `SECURITY.md` and `docs/**` against the installed package's own
  stamps; the published 0.6.0 README says "seven findings" and `rules run: 13` where its demo prints
  five and 12. In the release workflow the stamp check refuses any pending correction.
- **`npm run docs:rules:check` is a CI and release step,** and `tests/unit/workflow-gates.test.ts`
  fails when `release.yml` leaves out a gate step `ci.yml` runs, or a packed-consumer check stops
  running in a way whose exit code reaches the job.
- **The pagination-residue record is no longer a CI or release step.** It printed `NO CLAIM` and
  exited 0 having read none of its six private documents; a step that passes over zero documents is
  retired, and the workflow test fails if it returns while it reads nothing.
- **A live suite asks the browser what the widows/orphans and soft-hyphen advice claims**
  (`tests/live/fragmentation-levers.test.ts`), and a registry guard holds every published sentence
  about `widows` and `orphans` against that pin.
- **Lever guards.** The rule pages' Examples, the context pack's repair map and
  `docs/agent-contract.md` are checked against the levers each rule's advice proposes, removals
  included; the reader is a tested heuristic (`tests/tools/remediation-levers.ts`).
- **`remediation.interactions` is validated** by `defineRule` and the registry test, and
  `npm run docs:rules:write` renders a generated "Precedence" line into both rule pages.
- **SARIF output is validated against the SARIF 2.1.0 JSON schema** (vendored, test-only, MIT, with
  its source commit and sha256); JUnit and Markdown get structural checks. breaklint's SARIF needed
  no change. A new `action` CI job runs the Action from the same commit's tarball in seven arms.
- **The report-surface gates.** The review ledger can record a failed review (ledger schema 4 → 5),
  a pass is recorded only by a closed roster of reviewer roles, rounds are
  ordered in time and a review time in the future is refused; the render manifest declares the
  review environment (schema 4 → 5, artifact contract 3 → 4); the technical gate accepts any
  Chromium-based browser; and the verifier re-measures the print checks independently and proves
  its own checks with red controls on broken copies of real evidence. `npm run test:report-surfaces`, the rostered review gate, was green for 0.7.0: ledger
  round 3, a rostered review on 2026-09-25, passed all 32 cells on the release commit's render.
- **The live late-mutation test no longer depends on when a timer fires;** it requires what the
  product guarantees — an event, or neither the measured snapshot nor the delivered PDF carrying
  the late text.
- **The four workflow tools this release adds refuse any argument they do not know** (exit 2), and
  `tests/unit/sandbox-boundary.test.ts` reads the one browser launch with the TypeScript parser.

## 0.6.0 — 2026-09-18

A minor rather than a patch for the reason `docs/releasing.md` gives for 0.5.0: the canonical
document report changes structure, so its schema stamp moves. **Report 4 → 5** and **agent context
pack 1 → 2**. Snapshot stays 4 and Configuration Contract stays 1.

### What a consumer has to do

- **Report 5 adds one optional property, `Finding.remediation`** — `{ advice: string, tested:
  boolean }`. Nothing was removed and nothing changed type. A reader that accepts Report 4 will
  usually accept Report 5 unchanged; a strict decoder that rejects unknown properties will not,
  which is the whole reason the stamp moved rather than staying at 4.
- **Stored Report-4 artefacts remain readable.** `READABLE_REPORT_SCHEMA_VERSIONS` is `[4, 5]`, and
  `compareReports`, `writeReportBundle` and `createContextPack` all accept both. A saved schema-4
  report is pinned in the suite to still produce a full context pack rather than the legacy stub.
  Only the emitter moved.
- **Context pack 2 gains a required key and three card keys.** The pack itself gains
  `whatWasNotMeasured`; each finding card gains `fingerprint`, `source` and `remediation`. A
  consumer that validates the pack against schema 1 must move to 2; there is no shape in which 1
  and 2 are distinguishable by inspection, which is why the stamp moved.
- **The context pack's own limits are unchanged, and no 100/1200 default ever shipped.** A schema
  bump invites the opposite assumption, and a draft of this work did briefly raise the defaults to
  `maxFindings: 100` / `maxTextPerField: 1200` and drop the input clamp — that draft was never
  released and is not in this version's history. Against the released 0.5.0, measured rather than
  asserted: `git show v0.5.0:src/api/context.ts` reads `?? 40` and `?? 400`, the current file reads
  the same, and both clamp a caller's value into range. For the same reason `repair.options` has
  nothing removed from it: `RuleMeta.remediation` is new in this release, so there was no generic
  advice in 0.5.0's `repair.options` to take out. What did change there is named above — the
  `layout/widow` and `layout/orphan` strings.
- **`whatWasNotMeasured[].candidateCount` is `null` in the screen profile.** `checkPage` records a
  two-rule candidate total, so a per-rule denominator does not exist there. `declinedCount` counts
  rule/target decisions in both profiles and stays comparable; `floor` was already null.

### Two default behaviours change, and one of them can newly fail a build

- **`layout/unbreakable-block-too-tall` now measures a split block over its fragments.** Until now
  it read the FIRST fragment and skipped the rest, on the stated ground that "the block's height is
  a property of the block" — which holds only while the block is unfragmented. Measured on
  2026-09-18 with a six-page `break-inside: avoid` section: the paginator split it into six
  fragments, fragment 0 measured 596.36 px against a 680.31 px page content box, and the document
  came back `clean` at exit 0. The one rule this tool gates on by default was silent about a block
  five and a half pages tall that had asked not to be broken. The same document now reports
  3759.70 px against 680.31 px and exits 1.
  **This can turn a green build red.** A project whose documents contain oversized
  `break-inside: avoid` blocks that the paginator was already splitting will see a new `error`.
  That is the correct outcome — the block never fitted — but it arrives without any change on the
  consumer's side, so it is named here rather than in a footnote. The change is conservative in the
  other direction: a block SHORTER than a page that is split only because it began low on one sums
  to less than a page and stays silent. Fragments are correlated by their authoring-source id; a
  block whose fragments carry none keeps the old first-fragment behaviour rather than guessing.
  A four-eyes review of that sum found a false positive before it shipped, and it is worth naming
  because the mechanism is not obvious: Paged.js implements `position: running(...)` by cloning the
  element into the margin box of every page, and the clone keeps the source id. Measured: an
  ordinary twelve-page document with a three-line running header reported thirteen "fragments" of an
  81.59 px header, 979.08 px against a 619.83 px page, as `severity: error`. A box now only counts
  towards the flow when it starts inside the content box of its page, which excludes a margin box by
  construction. The underlying `fragmentIndex`/`fragmentCount` fields of the snapshot still count
  those clones; repairing the collector is a separate change and is named in `docs/limitations.md`.
  A second independent review then found the other two ways the sum can lie, and both are closed.
  **A split block is only reported from the third fragment on.** Paged.js does not fragment
  natively — it produces separate DOM elements — and its own stylesheet unsets `margin` and
  `padding` at a split edge but not `border`, and without `!important`. Two fragments can therefore
  sum above the page for a block that fitted unsplit; from three on they cannot, because an
  intermediate fragment fills a whole content box and carries content before and after it. A
  two-fragment block records the FIRST fragment's box and is reported only if that alone exceeds
  the page, exactly as in 0.5.0 — so a block that really is too tall and happens to split into
  exactly two pieces is still not reported. `docs/limitations.md` names that gap rather than
  leaving a reader of the summed-height sentence above to assume the sum applies everywhere.
  **And the boundary is the page the block was laid out on.** The message used to end "It cannot fit
  on any page", which is an all-pages claim from one sample; comparing against the largest content
  box in the document was tried instead and is worse — in a document with a named landscape page it
  raises the bar for every block on the portrait pages and hides real ones. The finding now names
  the page and its content box and says the block did not fit *there*.
- **`layout/half-empty-page` is no longer active in the default profile.** Measured on a
  40-document corpus built to exercise it, it fired on 37 of them. Its quantity saturates —
  `netFill` sums line-box heights and so counts neither leading nor block margins, capping a fully
  set text page at about 0.686 against a threshold of 0.60 — so most of those 37 are pages a reader
  calls full. A warning that appears on nine documents in ten teaches its reader to skip warnings,
  and that cost is paid by the twelve rules that are right.
  Nothing is removed: the rule keeps its id, its page, its options and its place in the config
  schema, it is still `experimental` and still moves no exit code, and three unchanged paths turn
  it on — `profile: "strict"`, `rules: { "layout/half-empty-page": true }`, or
  `--only layout/half-empty-page`. The id is unchanged deliberately: it has been public since 0.5.0
  and lives in configurations, `--disable` invocations, stored reports and fingerprints. The
  threshold was NOT lowered instead; 0.60 is uncalibrated, and a second uncalibrated number would
  have moved the noise rather than accounted for it.
  A profile now decides WHICH rules run, not only how loudly they report. `profile: "strict"` is
  therefore no longer expressible as `default` plus `failOn: warn` plus full coverage floors — it
  also asks for the off-by-default rule, and the contract test that asserted the equivalence says
  so now.

### Thirteen rules now say what to change, and say when nobody checked

- Every rule carries `remediation.advice`: what in the source produces the finding and what
  concretely to change. It reaches the terminal, the HTML report and `Finding.remediation`.
- **All thirteen declare `tested: false`,** and the terminal and HTML say so at the finding. The
  flag is a claim about evidence, not confidence: it can only become true once a gate runs a
  trigger/remedied pair, holds the applied diff against the advice text, checks that no new finding
  arrived, and deletes its target before each run. No such gate ships yet. The previous shape let
  the engine stamp `tested: true` on every remediation it copied, which is how an unverified string
  reaches an agent as a verified one.
- Four advice texts were corrected because a measurement applied the lever each one NAMES, alone,
  to the original trigger document. In **three** of the four the named lever left the finding in
  place and something else in the remedied file had done the work; the fourth described the rule's
  scope wrongly rather than naming an ineffective lever. The four: `artifact/local-uri` (there is no distribution root; every absolute path
  is reported), `layout/unbreakable-block-too-tall` (removing `break-inside: avoid` removed the
  candidate, not the height), `svg/text-overflows-viewport` (`overflow: visible` makes the target
  non-applicable and silences the only rule that gates by default), `layout/hyphen-across-page`
  (the rule keys on the paginator's own hyphenation class, so `hyphens: none` alone leaves the
  finding in place).
- `type/excessive-word-spacing` advises `hyphens: auto` and `layout/hyphen-across-page` advises
  `hyphens: none`. Both texts now name the other rule and say the two pull in opposite directions
  and that neither threshold is calibrated. A human loses an evening to that; an agent on a
  two-attempt budget oscillates.
- **`repair.options` changed for `layout/widow` and `layout/orphan`.** They recommended adjusting
  "the widows setting" and "the orphans setting" — the one advice this project has measured to be
  inert on its own corpus. They now name `break-inside: avoid`, `break-before: page` and rewording,
  and they say which fragment the rule measures: `widow` the one that opens the next page, `orphan`
  the one that closes the page. Consumers reading `repair.options` will see different strings.
- The coverage shortfall block no longer offers `--disable <rule>` in the same words for every
  rule. For a rule whose `error` severity is the only gate this tool has by default, the line now
  says what disabling it costs.

### Reports

- The terminal report opens with a verdict banner and an exit code, sorts findings by document,
  page, severity, rule and position on the page, and prints a coverage block.
- The HTML report carries a remediation box per finding, the untested sentence where it applies,
  and an itemised coverage shortfall block that names the verbatim decline reason and the options.
- **The printed report is longer: 43 page rasters across the four canonical states, up from 32**
  (clean 5, findings 12, infrastructure 13, insufficient-coverage 13). The remediation surface is
  what grew.
- **The printed report no longer ends on a page carrying a single coverage record.** Records do not
  fragment, so the terminal page receives the remainder of the pack, and which remainder that is
  depends on where the findings section above happens to end — measured: twelve pages, ninety-three
  non-whitespace characters on the last. The last two records are now bracketed in a container that
  may not break. The bracket changes no flow height and is inert for every other remainder.

### Documentation

- **One remediation text per rule, and a gate that keeps it that way.** `remediation.advice` in
  `src/rules/**` is what the CLI prints and what travels to every consumer as
  `Finding.remediation`; `docs/rules/<id>.md` is what a person reads. They were written separately,
  and measured on 2026-09-17, 10 of 13 pairs disagreed — the pages between them named eight levers
  the rules do not know, including "remove `break-inside: avoid`" for the one rule whose own advice
  explains why that clears the finding without fixing anything, and "leaving fewer trailing lines"
  for `layout/widow`, which measures the fragment that OPENS the next page. The rule is now the
  single source: each page carries the advice verbatim in a generated block, may add context around
  it, and may not propose a lever the rule does not name. `npm run docs:rules:write` regenerates,
  `npm run docs:rules:check` verifies, and `tests/unit/registry.test.ts` carries the same assertion
  so the unit suite fails on drift. Two doc-only levers were promoted into the rules because they
  are true and checkable from the code — `type/straight-quotes` now names the tags it never
  measures and its `excludeTags` option, `artifact/local-uri` now names an absolute URL on the
  publishing host. The rest were dropped rather than promoted, `text-wrap: pretty` among them:
  nothing in this repository has checked them.
- New `docs/agent-contract.md`: what an agent driving this tool can rely on. It states that no rule
  ships `calibrated: true`, that the fingerprint deliberately carries no page, ordinal, fragment
  index or node key — with the `ord:<n>` exception that applies to a page carrying no semantic
  block — and which five rules set `finding.source` unconditionally to null. `selfcheck:static`
  reads it, so its claims are held against the code.
- `docs/rules/layout-half-empty-page.md` replaces "fires on approximately 90 % of real-world
  documents" with what was measured: 37 of 40 on a corpus constructed for the purpose, and no
  real-world corpus measured at all.

### Apparatus

- Three print mutation controls — `broken-coverage`, `broken-trust-geometry` and
  `broken-terminal-density` — were declared in the renderer and run by nothing, so none of them had
  ever executed. Measured: the first two produce a genuine failing run and are now wired into
  `test:report-surface-mutants`; `broken-terminal-density` could not go red at all and is removed.
  The mutation runner now holds the renderer's allowlist against its own control list, so a control
  that nobody runs is a failing gate.
- New control `broken-tail-cohesion` releases the coverage tail bracket and forces four records per
  page, reproducing the underfilled terminal page exactly. It asserts the phase it reproduces, so a
  future rule count that no longer leaves a remainder of one fails loudly instead of going green.
- The report-surface render manifest carries its own version. Report 4 → 5 briefly moved that stamp
  too; it is back at 4, because the manifest's own structure did not change.
- **The pagination-residue record says that it is historical, instead of failing forever.** Its
  private half compares admitted digests against a bundle that is not in this repository. Measured
  on 2026-09-18: one of the seven admitted artifacts still exists at its recorded digest; the shared
  stylesheet and five of the six documents have changed since the measurement of 2026-09-06. The
  digests were not re-recorded — the expectations beside them were measured on the old bytes, and a
  drifted byte is a red gate, not a re-recorded expectation. The manifest now carries
  `binding.status: "historical"` with the re-measurement in it, and the gate prints a NO CLAIM line
  naming that reason, the same no-claim shape it already used for an absent artifact root. The class
  itself is unaffected: `tests/fixtures/fragmentainer-residue.html` is public and is what CI runs.
- **A cleanup verification read one errno as a verdict it does not carry.** `acquireProducedDocuments`
  closes the process group it owns and then proves it is gone with `kill(pgid, 0)`. Every answer
  except `ESRCH` was treated as "cannot verify" and failed the whole acquisition. Measured on
  darwin 25.6.0 over 20 acquisitions: 8 probes answered `EPERM` for a group this process had created
  and owned, and in all 8 the next probe — 0 ms or 10 ms later — answered `ESRCH` with the
  descendant dead. So 40 % of otherwise successful producer runs on a loaded developer machine
  reported `source/producer-incomplete`, which is the machine this tool is for. `EPERM` is now read
  as indeterminate and retried inside the bounded deadline it already had; an indeterminate answer
  that survives the deadline still fails the acquisition, and a group that is genuinely still there
  still fails as "survived bounded cleanup". The errno truth table is pinned in a unit test.
  Measured after: 0 of 24 spurious failures at a higher load than the 8-of-20 run.
- **Three unit tests bounded a subprocess start-up and reported the result as a product defect.**
  `source-boundary-regressions` raced a 700 ms and a 2 s acquisition budget against spawning a node
  process that spawns another, and read the descendant's pid file without checking it existed —
  under load the answer was `ENOENT`, which reads in the TAP output as a cleanup failure. The
  descendant now registers synchronously from its parent the moment it is spawned, the budgets are
  sized for what they wrap rather than for a stopwatch, and a missing registration says so instead
  of throwing. `render-run`'s cleanup-escalation test bounded a 5 s product wait at 8 s and failed
  at 8700 ms on a busy machine; the lower bound is the claim and is unchanged, the ceiling now only
  separates "waited" from "hung". Measured on this machine before the change: three full runs of
  that file, three red. After: three full runs, three green, the last at a higher load than any of
  the three that failed.
- **The `selfcheck:live` red control had an expiry date and reached it.** It multiplied the first
  finding card's own height with `transform: scaleY(20)`, so the injected fault was a multiple of
  the card's content. Once each card gained a remediation box, the same injection produced a card
  the paginator fragmented into nineteen pieces; the rule measured fragment 0 at 895.9 px against a
  1031.8 px page and the whole chain went green on a real fault. The injected height is now
  absolute, and the control additionally asserts that the block it reported is the one that was
  injected, at its whole height. Verified to go red on this release and on 0.5.0 alike, and
  verified to fail loudly when the injected height is put back below the page.

## 0.5.0 — 2026-09-13

- Add installed public producer, existing-page, comparison and canonical report-bundle APIs.
- Version live document Report/Snapshot contracts to 4; preserve separate Configuration Contract 1.
- Bind generated input bytes and verified original source ranges through bounded producer receipts; preserve unknown and ambiguous provenance.
- Preserve the exact diagnostic PDF and hash-bound page evidence; fix cross-page overlay marks that could change print scale. Required evidence gaps now prevent a clean claim.
- Add visible web overflow and clipping diagnostics with named scroll/overlay exceptions, bounded inventory and explicit unsupported paint/stability states.
- Compare positive target measurements under verified revision, configuration, resource and renderer conditions; reduced coverage is never a repaired finding.
- Add offline human cards and bounded untrusted AI context from the same JSON, with checked evidence assets and explicit omissions.
- Extend the Actions one-tarball release route to test ESM, require(ESM), TypeScript and a real Playwright consumer.
- Pre-release review corrections: withhold host paths after brackets in AI-context diagnostics, keep `$` sequences from document text literal in written HTML, refuse symlinked bundle files, require a positively measured baseline before a comparison reports `resolved`, and align the exported screen-options schema with runtime validation.


## 0.4.0 — 2026-09-05

A minor rather than a patch for one reason: on a document whose paginator left unplaceable
table content in an overflow column, `exitReason` changed from `checker-crashed` to
`render-unstable`. Exit code 3 in both cases, report schema unchanged.

### Content a paginator could not place is now named, not reported as a crash

The first run against a corpus that was not this repository's own: eighteen chapters of a shipped
HTML bundle. Twelve measured. Six ended `exit 3`, `checker-crashed`, with the payload
`{"freezeChanged":true,"mutationDelta":0,"sidMutationDelta":0,"sidIssues":[],"pageErrors":[],
"networkActivity":0,"inFlight":0,"pendingBodies":0}` — a fatal verdict with no cause a reader could
act on, and no fixture in this repository had ever produced it.

- **Measured what the six had that the twelve did not.** Not size, not inline script, not generated
  content, not duplicate ids, not the number of tables. Paged.js fragments a page by making
  `.pagedjs_page_content` a multi-column container whose pitch is the content width plus a gap of
  `margins + bleed + 1000px` — 1816 px on this corpus. Content it fails to move onto a new page
  stays in the second column, one pitch to the right, clipped out of sight by an `overflow: hidden`
  sheet. **6 of 6** failing documents had at least one page carrying a TABLE box there; **0 of 12**
  passing documents did. Two of the twelve carried residue of other kinds — a `<p>`, an `<em>` — and
  measured cleanly, which is why residue alone is reported and not made fatal on its own.
- **Why a table.** `page.pdf()` renders in print media, where Paged.js's own stylesheet re-sizes
  `.pagedjs_page` and `.pagedjs_sheet` to `height: 100%`. The fragmentainer height changes and the
  overflow column is re-fragmented. Ordinary block content reproduces its boxes; a table row cannot
  be split, so it moves back into the first column — and it stays moved. Sampled four times at
  300 ms after the PDF, the layout never returned to its pre-PDF state.
- The PDF reconciliation now reports `render-unstable` rather than an anonymous `checker-crashed`.
  Nothing crashed: the PDF does not reproduce the geometry the rules measured, which is the same
  statement `evidence.ts` already makes about a divergent mark page. The event names the freeze
  components that moved, the individual box entries with both values, and the residual elements with
  their source ids, pages and the column pitch.
- The geometry cross-check names the same cause. Measured on a reduced document: the in-page probe
  and CDP's layout tree disagreed by exactly one pitch, 1816.0000 px against a 0.05 px tolerance,
  and the sentence told the reader that this tool's own probe could not be trusted. It could.
- Added `tests/fixtures/fragmentainer-residue.html`, reduced from one of the six until no product
  text remained: no `@page`, no print stylesheet, no `break-inside`, no script — a default-letter
  page, a 68ch measure and a table that crosses a page boundary. That reduction is itself the
  measurement that nothing exotic is required, and it is what holds this class in CI.
- Added `corpus/public/pagination-residue-v1` as a **hash-only record**. The six documents are
  chapters of a paid product — 27 492 of that bundle's 69 017 words — and this repository is public
  and MIT, so their SHA-256 values, byte lengths, rights and privacy review and exact expected
  residue are public while their bytes are not. This is the `private_nonredistributable` shape
  `docs/validation/corpus-contract-v1.md` already defines: *"a hash-only public record documents
  existence without pretending that an unavailable artifact was verified."* Without
  `BREAKLINT_RESIDUE_CORPUS_ROOT` the gate prints `SKIPPED`, says how many documents it did not
  read, and makes no success claim; with it, nothing is softened — every admitted byte is hashed
  before Chrome starts and the per-document residue pages, counts and pitch are compared exactly.

### Named, with numbers: what a haloed SVG label costs

`env/svg-painted-bounds-unsupported` reads as an environment limit and is not one.
`docs/limitations.md` now carries the measurement: over the same eighteen documents, two chapters
measured 30/30 and 24/24 SVG `<text>` targets at coverage 1, while three declined 15, 17 and 3 —
exactly their count of `<text paint-order="stroke fill" stroke="var(--bg)">`, the ordinary halo that
keeps a diagram label legible over a line. `getBBox()` returns the fill outline, so the tool refuses
to judge an overflow against a box that describes different ink. The named next step is written down
too: the fill box and the fill box inflated by `stroke-width / 2` are a sound two-sided bound, and on
that corpus the halos are 2–4 px, so almost all 35 declined targets are decidable without an ink
pass.


## 0.3.1 — 2026-08-30

The first `v0.3.0` tag run stopped before publication: both clean consumers installed the optional
renderer peers correctly, but the real-document gate started their CLI with the repository checkout
as its working directory. Local and ordinary CI runs inherited the checkout's dev dependencies and
therefore hid that boundary error. Version 0.3.1 makes the child working directory mandatory and
passes it explicitly in the source and both installed-package gates; the failed tag is retained
rather than moved, and no `breaklint@0.3.0` package or GitHub Release was created.

### Real-document robustness before trust infrastructure

- Added a mandatory real-document gate over two frozen, rights- and privacy-reviewed public HTML
  artifacts. The third-party Project Gutenberg document was not authored for this repository; it
  produces exactly 9 pages, measures 9/13 rules and exits 0. A first-party document
  separately exercises absent-resource packaging: exactly 6 pages, 11/13 rules measured and Exit 0.
  Both admitted SHA-256 values, exact semantic counts and infrastructure contracts are pinned. The
  published 0.2.3 package is the recorded red control: the third-party document ends Exit 3 before
  producing a usable report. CI, the source release gate and both clean installed tarball consumers
  run both documents.
- Fixed the geometry oracle without widening its `0.05 px` tolerance. CDP's four-corner quad is now
  converted to an axis-aligned envelope using all corners; the former shortcut was wrong by 23 px
  on a rotated HTML block. SVG graphics descendants are excluded from the CSS-box cross-check
  because CDP includes stroke/paint extents while `getBoundingClientRect()` reports SVG geometry.
  Authored CSS can likewise reset a source block to an inline formatting box whose child-union has
  different CDP/GCR semantics; that box is excluded while its block children remain eligible. The
  two real corpus SVGs differed by up to 0.5477 px and 3.0656 px, and the third-party HTML exposed
  an 18 px inline-box difference. None was a tolerance problem.
- Standalone `.svg` and every other non-HTML input now fail deterministically with usage Exit 2
  before the renderer starts. Inline SVG in `.html`/`.htm` remains supported by the released SVG
  viewport rule. The previous path parsed arbitrary extensions as `/document.html` and failed late.
- A failed image decode is no longer an anonymous `checker-crashed` when the source explicitly
  declares positive `width` and `height` attributes and the browser measures a box exactly equal
  to both values. It
  becomes the named, non-fatal
  `image-content-unavailable` event with a non-identifying resource index and measured dimensions.
  Absolute file URLs and remote query strings are not persisted in the report. Missing authored
  dimensions, a differing or zero-size rendered box, and authored CSS overrides remain fatal because
  replacement text is not stable image geometry and the absent content can change layout.

### Thirteen released rules, not fifteen advertised definitions

- Withdrew `svg/text-clipped` and `svg/text-ink-collision` from the released registry, CLI config,
  generated schema, SARIF catalogue, community issue form and demo. Production acquisition has no
  ink pass and never wrote `inkCollected: true`; counting both rules was a capability claim over a
  path no document reached. Their modules and 78/78 real-renderer M3 lab remain explicitly
  research-only for a later, separately designed ink milestone.
- Migration from 0.2.x: a config that names either withdrawn rule ID now fails closed as invalid
  usage (Exit 2). Remove those keys; there is no replacement rule until a production pixel pass
  has an independent oracle and real-document coverage.
- Removed all hand-authored ink counts and `inkCollected: true` from the demo snapshot. `--demo`
  now reports seven real rule-chain findings, 13 rules run and 11 rules measured; it cannot display
  an SVG ink finding that live acquisition cannot create.
- Kept every released rule `calibrated: false`. No threshold, severity, structural proof-source-A
  threshold or calibration type changed.

### Plan and public truth

- Split the former parked M3-1 plan: M3-1a covers rights-cleared corpus breadth and acquisition
  robustness and is active before governance; M3-1b retains blind human labels, adjudication,
  external attestation and externally controlled freeze and remains parked. The disabled
  attestation workflow stays disabled.
- Rewrote the current-state section and marked contradictory pre-release passages as historical.
  README, rule docs, limitations and generated schema now describe the same 13-rule,
  0/13-calibrated product contract. The coordinated website copy has a separate repository,
  work item and deployment gate; this package does not claim that deploy before it is live.
- Kept the 0.2.3 human report-surface ledger historical instead of restamping 32 cells without a
  person. The 0.3.1 release gate reconstructs all 32 current cells and verifies 59 physical
  artifacts (24 screens, 4 PDFs, 31 page rasters), decoded pixels, contrast, accessibility, print
  fragmentation and a pixel-mutation red control, while making no human-review claim.

## 0.2.3 — 2026-08-29

Released from annotated tag `v0.2.3` after the independent verifier passed the complete state with
no open Blocker/High finding. The maintainer reviewed and accepted the 21 changed rendered views and
the complete PDF set, and the ledger is bound to that review. The tag workflow exercised one
checksum-bound tarball in clean Node 22.13.0 and Node 24 consumers before publishing those exact
bytes to npm with signed provenance and attaching them to the GitHub Release.

### Any document with an inline SVG can be checked

- **Fixed: a single inline `<svg>` made a document uncheckable.** The snapshot collector marked
  every SVG unmeasurable with `env/pixel-oracle-unavailable`; `svg/text-overflows-viewport` had
  not declared that reason, and an undeclared decline is a fatal `checker-crashed` — exit 3 on a
  clean two-page document holding one harmless label. Isolated at a minimal fixture: with the SVG,
  exit 3; without it, exit 0. Nothing in the suite reached the case, because not one live fixture
  contained an `<svg>`.
- **`svg/text-overflows-viewport` now measures.** SVG text geometry is collected as `getBBox()`
  normalised through `getScreenCTM()`, using all four transformed corners — under a rotation the
  min/max over one diagonal understates the extent in both axes, and this rule compares extents.
  The primitives are the ones captured before any author script runs. `svgRootKey`/`svgTextKey`
  existed unused and are now the identity of every target, joined in Node so no hash is computed
  inside the document under test.
- **Two decline classes left the coverage base.** `TOOL_CAPABILITY_ENV_IDS` names measurements
  this build cannot take; `NON_APPLICABLE_ENV_IDS` names questions that do not arise for a target
  (`overflow: visible`). Both stay in `notMeasured` with rule, reason and count; each rule's own
  measured-plus-declined-equals-candidates check still runs first. A decline naming a property of
  the INPUT still counts, which is what exit 4 is for, and `tests/unit/coverage-base.test.ts`
  holds both halves of that pair.
- **`inkCollected` separates two states the ink rules were conflating**: passes that do not exist
  in this build, and passes that ran and disagreed. They reported the second while the first was
  true. Snapshot schema 2 → 3; report schema unchanged at 3.
- **Failures are per target, not per SVG.** One unreadable `<text>` used to mark its whole SVG
  unmeasurable, discarding every box already measured there and taking an error rule with a
  coverage floor of 1 to exit 4. `unreadableTargets` (laid out, no readable box — counts against
  coverage) and `notRenderedTargets` (never laid out — not a target at all) replace that.
- **An element that is never painted is not a target.** Chrome answers `getBBox()` and
  `getScreenCTM()` for a `<text>` inside `<defs>` and yields a box 609.65 px outside the viewport,
  which a gating rule reported as an error about something nobody can see. The collector now asks
  `getBoundingClientRect` first. Found by building the fixture, not by reading the code.
- **Two identical labels are ambiguous, not identical.** Findings on `<text>` elements sharing one
  content-derived identity carry `ambiguity.groupSize` instead of quietly claiming to be one.
- **The live corpus now holds an inline SVG.** `tests/fixtures/svg-text-geometry.html` carries
  seven figures with seven different answers — inside, outside, rotated-out at 90 and at 45
  degrees, painted-anyway, a `<defs>` element that is not a target, and four ways to be laid out
  and still invisible — and `svg-in-viewport.html` carries the sound document that must end
  exit 0. Both run in the M2d live chain. Five of those cases exist because three independent
  reviews found the earlier ones insufficient; the 45-degree case is what binds the four-corner
  claim to a number.
- **A document whose SVGs are all inside their viewports has a fixture at last.**
  `tests/fixtures/svg-in-viewport.html` ends exit 0 — the claim this release is about, which no
  test held until a second independent review pointed out that the only SVG fixture ends exit 1
  by design and therefore cannot show that a sound document passes.
- **Three more ways to report a defect about something nobody can see, all closed.**
  `visibility: hidden`, `opacity: 0` and `fill: none` lay out normally and return a full client
  rect, so painting is now read from the computed style as well; a nested `<svg>` had its text
  collected twice and compared against the outer viewport; and the ambiguity group is counted
  across the document, because two structurally identical SVGs share one identity by design and
  the group was reported as 1 for exactly that collision.
- The stored demo snapshot moved to schema 3 with the new fields; `reason` is `null` rather than
  absent so it survives the JSON round trip the receipt schema requires; every `reviewedAt` in
  the report-surface ledger is the date of the review that actually happened, with the transfer
  in a field of its own.
- **Findings carry the page they are on.** All three SVG rules got it wrong: one looked the SVG's
  `nodeKey` up among the BLOCK keys, which never match, and fell back to page 1; the other two
  wrote `page: 1` outright. Nobody had noticed, because the gating rule had never produced a
  finding for anyone to read. The page is now a field on the record, set by the collector.
- **Complex SVG geometry now fails closed instead of guessing.** Text instantiated through
  `<use>`, paint bounds changed by clip paths, masks, filters, paint servers, text decoration or
  visible stroke, and SVG roots or transformed ancestors whose box geometry makes
  `getBoundingClientRect` a different box from the viewport are explicit coverage-relevant
  declines. They therefore end an error-rule run in exit 4 instead of disappearing as a silent
  false negative or becoming a false error finding. Solid fill text in an ordinary viewport
  remains measurable; alpha-zero paint is correctly excluded as not rendered.
- **The 500-target cap now counts potential paint targets, not definitions.** A separate 5,000
  element raw-DOM ceiling bounds classification work, while 501 never-instantiated `<defs>` texts
  beside one visible label no longer make the SVG unmeasurable.
- No threshold, severity or `calibrated` flag changed, and no rule was added or removed. The ink
  passes remain unimplemented (M3), so `svg/text-clipped` and `svg/text-ink-collision` still
  measure nothing — they now say so instead of ending the run. README, `docs/status.md`,
  `docs/limitations.md` and all three SVG rule pages state that plainly for the first time.

## 0.2.2 — 2026-08-26

Released as tag `v0.2.2`; this heading replaces an "Unreleased / planned patch version 0.2.2"
block that was never renamed when the tag went out.

### Verification truth and calibration safety

- Corrected the shipped Unit-test figure from the former 439-test Unit + E2E aggregate to the
  current measured 336-test Unit-only denominator. `npm test` now preserves the current 444-test
  aggregate and Unit-only run as separate TAP artefacts, so the
  CI documentation guard measures the field it names instead of accepting the aggregate by mistake.
- Retired executable SVG-source packets v1/v2 from new human annotation sessions after the
  preregistered repeated-channel stop criterion fired. A raster-only packet-v3 schema now requires
  declared renderer, asset/font, viewport, raster and blocked-fetch-positive-control bindings, while
  the real annotation CLI retires all legacy packet/pipeline creation and verification seams, the
  generic file-writing legacy pipeline module is removed, and v3 stays blocked until those
  declarations have an external verifier; no v3 renderer, packet, calibration or human annotation
  is claimed yet.
- Repaired historical v2 reconstruction without changing frozen bytes: URL targets are checked before
  the independent parenthesis balance; reference discovery, namespace/ID inspection and rewriting use
  parsed elements with located attributes rather than matching the whole document string; attribute
  stripping can no longer cross quoted markup boundaries; unknown namespaces are refused on opening
  and closing tags; and one-pass, Unicode-aware reference rewriting keeps prefix-equal IDs distinct.
  All three same-document `url()` quoting forms are asserted.
- Closed the physical right edge of every print coverage card. Chrome reported the declared border in
  computed style but omitted it from paged PDF output around the float-based print layout; a tokenized
  child-border edge now survives rasterization without depending on printed backgrounds; a separate
  background-disabled A4 probe verifies that property on both the ordinary and strong-left-border
  variants. Independent renderer/verifier passes require all 15 cards in each report state to have complete
  visible left and right edges. Whole-edge, one-sided partial-edge and simultaneous two-sided
  partial-edge mutations run as genuine expected-red CI subprocesses and must all fail for the
  measured side or sides.

## 0.2.1 — 2026-08-25

### Real-corpus validation infrastructure

- Added a public, rights- and privacy-reviewed process-pilot corpus with immutable document and
  rule-target hashes, origin-strict development/tuning/holdout assignments, a blind annotation
  packet, a holdout freeze projection and deterministic verification reports.
- Added fail-closed contracts and checks for source intake, human identity separation,
  multi-valued annotation and adjudication, split leakage, external freeze receipts and
  GitHub-OIDC/Sigstore-backed attestation verification. Local fixtures and caller-supplied trust
  material cannot create claim readiness.
- Added a machine-readable bridge to the existing M3-0 readiness vocabulary. It records the
  verified intake and split facts while keeping every calibration, capture and claim gate false
  until the missing renderer, oracle, human annotation, external receipt and acceptance evidence
  actually exist.
- This infrastructure changes no runtime rule, threshold, severity, package version or published
  surface. All fifteen rules remain `calibrated: false`; no calibration claim is authorized.
- Community intake now screens the issue TITLE as well as the body for credential patterns; a hit in either field
  classifies the report `sensitive-warning` and the public dashboard replaces the title with
  `Sensitive content withheld`. Markdown escaping is not redaction, so the title is withheld rather than escaped.
- Added blind packet v2 with deterministic SVG metadata sanitization, fail-closed content checks,
  independently reconstructed context bytes, target-set commitments and custodial neutral-order
  verification. Packet v1 and its freeze remain unchanged historical evidence; the linked local
  sequence-2 freeze is not an external receipt or authorization for human annotation.

### Open community QA intake

- Added an open, unpaid community-testing guide and structured GitHub intake for public or
  disposable reproductions. No application or tester selection is required.
- Added a data-only intake classifier and dashboard workflow. Submitted content is never executed;
  reports with missing declarations or sensitive-data patterns fail closed into explicit labels.
- Governed sections now have exact cardinality and normalization-aware duplicate detection;
  sensitive-input detection covers unquoted/provider/auth/URL/token forms without echoing payloads.
- Community reports remain non-blind product QA. They are not human calibration annotations,
  external holdout receipts, trust roots or authority to change thresholds, version or release.

### Reproducibility and dependency disposition

- Live measurement reports now create missing parent directories before their atomic partial-file
  write, so the documented fresh-checkout command works without pre-created local state.
- Documentation figures in `docs/status.md` carry a machine-readable marker, and a drift guard
  (`tests/tools/documented-figures.mjs`) compares it against separate measured Unit and aggregate
  TAPs, the accepted structured live-test denominator, live-report shape and both S1 raster oracles.
  `npm test` preserves `.tmp/unit.tap` and `.tmp/test.tap`; the live CI and release steps atomically
  write the structured verdict and measured browser report, then invoke `npm run test:documented-figures`
  against the real `docs/status.md`. The synthetic unit test remains the negative-control harness,
  while the release gate now rejects stale published figures from measured evidence.
- Paged.js 0.4.3 remains pinned after review: the obsolete polyfill chain is not reached by the
  measured browser-bundle path and no known advisory was found. The risk acceptance expires on
  2026-11-24 or earlier on an upstream, advisory or integration trigger.

## 0.2.0 — 2026-08-22

### Configuration Contract v1

- Configuration is now fail-closed: unknown top-level fields, profiles, rules and rule options,
  invalid types or ranges, proof-source-A overrides and lowered coverage floors end with exit 2
  before any input document is opened.
- `default` and `strict` are real profiles. Resolution is defaults < profile < config < CLI;
  `strict` gates warnings and requires full coverage for every active rule. A later
  `--profile default` cannot weaken a strict config-file floor.
- Coverage floors may be raised or kept equal, never lowered. The same resolved floor is passed to
  the engine and recorded in the report.
- Canonical JSON reports use schema 3 and carry Configuration Contract version 1, every effective
  value, provenance for every leaf and a deterministic SHA-256 fingerprint. Stored snapshots stay
  on schema 2 because their format did not change. The selected preset is reported with its source
  but excluded from the semantic hash, so a fully expanded equivalent config hashes identically.
- `breaklint.schema.json` is generated from the same rule registry as runtime validation, shipped
  in the package and guarded against drift during tests and `prepack`.
- The misleading type-rule option `excludeSelectors` is replaced by `excludeTags`, matching its
  actual HTML-ancestor-tag semantics. Tag names are validated, lower-cased and deduplicated.
- A short repository constitution in `AGENTS.md`, the full contract in
  `docs/configuration.md`, process-boundary CLI tests and independent fingerprint reproduction
  document and enforce the new trust boundary.
- The packed-consumer gate now runs the complete config contract on Node 22.13 and Node 24:
  exported schema, valid report, provenance, independent hash and four fail-closed controls.

### Live-gate truth

- The live runner now consumes structured `node:test` failure events. A suite-level `after`-hook
  failure can be printed as `not ok` while Node still exits 0 and reports zero scalar failures;
  that state no longer promotes a measurement report.
- A failed rerun removes both its partial report and any stale report already present at the
  explicitly requested output path, so an older green artefact cannot survive under a red run's
  name.
- Renderer cleanup now has one shared ownership order for the product path and the live evidence
  harness: the rasterizer target receives a bounded head start before browser-wide shutdown. This
  removes the race between `Target.closeTarget` and `Browser.close` without suppressing lifecycle
  errors.
- Deterministic regressions cover both the cleanup order and a green test body followed by a red
  suite hook.
- The deliberately blocked R6 rasterizer probe now owns a sacrificial browser process and joins
  its pending CDP operation before exit. The live runner also isolates every live file: it accepts
  only one structured top-level suite pass, the exact 18/7/7/25 leaf denominators and zero
  fail/skip/cancel/todo events. A process that lingers after that complete verdict is terminated
  only after a bounded natural-exit grace; an early exit, wrong denominator or after-hook failure
  remains red.

### HTML Report Surface v2

- The HTML report now has four status-true states: clean, blocking findings, checker failure and
  insufficient coverage. Exit 3 and 4 explicitly say that the run is not clean.
- Findings use semantic vertical articles instead of a wide table. Severity, rule, document,
  source, measurement, threshold, calibration, proof source, evidence and ambiguity remain
  available at mobile widths and in A4 print.
- Light, dark and print consume one token layer. The report remains script-free, self-contained
  and offline; only tool-shaped relative evidence references become links.
- A deterministic render gate covers 24 screen surfaces, four A4 PDFs and four independently
  rasterized PDF page sets. It checks layout invariants, real computed WCAG AA contrast, hashes,
  dimensions and a 32-cell visual review ledger without using volatile container-byte equality as
  a portable oracle.
- The human-review pass is bound to a SHA-256 fingerprint over 47 current inputs, the exact
  browser/platform/render environment and independently reconstructed stable fingerprints for all
  32 cells. Exact PNG/PDF hashes remain the audit trail of the 62 files actually reviewed; visible
  PDF equivalence is bound to all 34 independently rasterized pages. A real temp-copy source
  mutation invalidates the old pass, and an unreviewed fingerprint fails with all cells pending.
- Checker-failure reports never call partial measurement trusted coverage. Existing counts remain
  visible as partial evidence under `Not trustworthy`.
- breaklint now checks its own final HTML report through the real browser, paginator, evidence and
  both proof-source-A rules. A deliberately oversized unbreakable finding card is the red control.

### Release integrity and runtime

- The supported runtime starts at Node 22.13 and is tested again on Node 24. The browser peer is
  `puppeteer-core >=25.8.0 <26`; both the runtime and full development graphs audit to zero known
  advisories after removal of the vulnerable `extract-zip` chain.
- Gitleaks 8.30.1 is checksum-pinned. CI and release scan complete history and the worktree, then
  prove the scanner with generated secret and absolute-home-path canaries.
- The release workflow creates one tarball, binds it with SHA-256 and SHA-512 SRI, gives those exact
  bytes to both clean consumers and npm, verifies registry integrity, and attaches the package plus
  checksums to the GitHub Release. An annotated tag must equal `package.json`, resolve to
  `origin/main` and have a successful main CI run for the same commit before publishing; a real Git
  process-boundary canary proves that a lightweight tag is rejected before the ref is peeled.
- The paginator is installed over the browser-driver boundary after authored loading. This lets
  breaklint inspect CSP-bearing HTML without disabling the document's CSP and changing author
  script semantics.

## 0.1.0 — 2026-08-14

First published version. What it is: a measurement chain that runs end to end and states, in every
finding, what it measured and against which threshold. What it is not: a calibrated instrument. No
threshold in this release has been checked against a corpus of real documents with human-labelled
truth, and `uncalibrated` therefore appears in the type, in every finding and on every rule page.

### The check itself

- Fifteen rules as pure functions over a snapshot, with a mutation guard that kills every mutant
  on a fixture that actually triggers the rule.
- Two rules can fail a build by default, twelve are advisory under `--fail-on warn`, and
  `layout/half-empty-page` is experimental and never moves an exit code.
- Six output formats — json, sarif, console, html, junit, markdown — each carrying every mandatory
  counter, including on a clean run.
- Exit precedence with a 28-row matrix over all five exit codes, asserting exit code, verdict and
  gate reason together.
- `npx breaklint --demo` runs the real rule and reporter chain over a stored snapshot: exit 1,
  eight findings across seven rules, no browser required.

### The live path

- A run over real HTML loads each document from an owned loopback origin, enforces the renderer
  and paginator gates, waits at the resource boundary, paginates, collects and validates the
  snapshot, runs the rule engine and attaches the evidence outcome to the report.
- Paged.js is pinned to exactly 0.4.3, because the break cause is read from attributes the
  paginator writes into the tree and does not guarantee as an interface. Any other resolved
  version stops the run with exit 3, and no flag overrides that.
- `checker-crashed` is a real fault path, not a placeholder: driver resets, injected boundary
  failures, apparatus races and unverified cleanup all produce it and are exercised by the exit
  matrix.
- The document is loaded by navigating to a loopback origin rather than via `setContent`, and both
  reasons were measured rather than assumed.

### Evidence

- `pdfjs-dist` rasterises the produced PDF on a second page of the same browser instance, served
  over a loopback origin, so no browser-wide file-access switch is needed.
- Invisible marks are placed after pagination, and the binding is decided by comparing the marked
  PDF against a baseline PDF taken BEFORE the overlay existed — not by detaching it again, because
  a document that mutates itself when the layer arrives leaves that change in both PDFs.
- Verified against real Chrome, real Paged.js, and poppler as an independent rasteriser.
  `npm run test:live` fails rather than skips when a prerequisite is missing.
- Not every infrastructure event ends a run. `mark-style-overridden` and `mark-raster-diff` mean
  the evidence was lost, not that the document could not be measured; a page whose own marks all
  miss does end it.
- The `Δy` reference is bounded, not only the residual around it. A displacement shared by every
  mark on a page was previously invisible by construction — the reference absorbed it, and the page
  reported a maximum deviation of zero for a displacement of any size.
- Declaring a page divergent, which ends the run, needs three refound pairs rather than two. At two
  a median is a mean, so one extraction outlier beside one correct mark aborted the run on a sound
  document. A two-pair page that binds nothing is `unverified` instead.

### The apparatus was measuring its own footprint

- **Evidence binding never worked on Linux, and the first public CI run is what said so.** (The
  fix below is measured in a Linux container, not yet on the x86_64 CI runner — the numbers
  reproduced there within a few pixels of the runner's, which is what identifies the mechanism,
  not what closes the platform.) The
  marks are text, and text pulls glyphs from a font. Set in the same font as the document's own
  prose, the marks ENLARGED the font subset Chrome embeds — measured on the neutral fixture,
  17 584 bytes of font program against 15 508, different hash, same name. A different font program
  rasterises differently: pdfjs, which installs embedded fonts through the browser's own text
  machinery, reported 1116 differing pixels between the marked PDF and its baseline, while poppler
  reported 0 on the same two files. The overlay check read that as contamination and withheld the
  evidence for every document. The pixels were never in the document; they were the shadow of the
  measuring apparatus.

  The marks now have a font of their own — seventeen characters, one rectangle each, generated by
  `tools/make-mark-font.mjs` and carried as a constant. It cannot enlarge anyone's subset because
  no document will ever set type in it.

- Two things about that font were wrong on the first attempt, and both are worth keeping:

  Its glyphs were empty, which looked strictly better — invisibility that does not depend on a
  colour a hostile stylesheet might reach. Chrome emits no drawing operation for a glyph with
  nothing to draw, so the font never reached the PDF at all, the tokens vanished from the text
  stream, and not one mark bound. The raster comparison went to a perfect 0 while the evidence
  went to nothing, which from the outside is indistinguishable from success.

  And it was registered by the overlay, through a `<style>` element. That is a new node in a
  document that has already been measured and frozen, which is exactly what this product's own
  tamper detection exists to catch — nine cases of the live chain went red, correctly. Moved to
  the FontFace API it stopped being a node and started being a resource load, which the network
  guard refused, also correctly. It now goes in with the rest of the apparatus, before the
  document exists. The apparatus does not get an exemption from the rules it enforces.

- **The readback measures that the font arrived, rather than trusting that it did.** With the
  registration removed, the computed `font-family` still reads back as ours while the glyphs come
  from somewhere else — measured at 5.13px for a nine-character token instead of 9px. The advance
  width is what catches it, and a mark font that did not arrive now drops the binding instead of
  quietly reporting the old wrong number.

- **A blank-page assertion was measuring one platform's line breaking.** Every evidence page had
  to carry more than 500 inked pixels or the rasteriser was declared broken. On Linux, Liberation
  Serif is wider than the macOS serif these fixtures were written against, so a fixture paginates
  to three pages and the third holds the two words that no longer fit: 169 pixels, and a green
  suite turned red for a document that was fine. The threshold is gone. A sparse page is now
  allowed exactly when poppler — which shares no code with the product — finds it sparse too, and
  a page that is blank here and inked there still fails, which is the case the check exists for.

### Gates that were missing and are now there

- **The tool now runs when it is installed.** npm links a `bin` as a symlink, so node is handed
  the link path while the module reports the path of the real file. The entry guard compared the
  two with `path.resolve`, which never touches the filesystem — so every installed copy did
  nothing at all: no output, no findings, exit 0. For a checker that is the worst available
  failure, because a build gate reads exit 0 as a clean document. Both sides are resolved through
  the filesystem now, and the gap that hid it is closed at two levels: an end-to-end test invokes
  the CLI through a symlink on the SOURCE, which reproduces the mechanism on every `npm test`, and
  a CI step packs the tarball, installs it into a foreign directory and runs `npx breaklint` there
  — which is the artefact and the path a user actually takes. The first alone would not have
  caught it in the form it shipped; saying otherwise was the same mistake one level up.

- The reason reported for an exit names the event that caused it. A run without a snapshot used to
  name whichever event arrived first, so a fatal exit could be attributed to a kind that cannot
  cause one.
- Every infrastructure kind has its fatality asserted individually, against a list written out in
  the test rather than derived from the list under test.
- `package.json` no longer lists files that do not exist, and a test checks that it cannot.

### Known limits in this release

- No threshold is calibrated. The implementation is verified, not validated.
- Windows is not supported; process termination rests on POSIX process groups. The termination and
  profile-cleanup path is measured on macOS, and an equivalent Linux measurement is still missing.
- Input identity is bounded: the report records the HTML hash, observed resource status, bytes,
  hashes and redirects, renderer and platform data and resolved font families, but not
  platform-stable system font identifiers.
- SVG ink passes against the real renderer, and the wider corpus work, are unfinished.
  `docs/status.md` states what has been measured and what has not.
