# Known limits

What breaklint 0.12 does not measure and what results do not establish. Exit 3 means the checker could not finish; exit 4 that too little was measured.

## Results

- **Every threshold is uncalibrated.** Fixtures show that each rule does what it says, not that it
  is right for your document. Every finding carries `calibrated: false`.
- **Only two rules fail a build by default**, the two whose boundary is not a chosen number:
  `layout/unbreakable-block-too-tall` and `svg/text-overflows-viewport`.
- **Remediation advice is untested.** Re-run after repairing.
- **Typography: one language per document,** German or English from `<html lang>` (others
  unchecked), `de-DE` without one, or `--locale`. Nested text in another `lang` is skipped.

## Environment

- **Paged.js exactly 0.4.3.** The break cause is read from attributes Paged.js writes and does not
  guarantee as an interface. Any other version ends with exit 3; no flag overrides it.
- **macOS and Linux.** Live runs rely on POSIX process groups. On Windows only `--demo` and the rule
  and reporter chain work.
- **Fonts must load.** A declared font that fails to load stops the run: a missing font changes
  breaks. Rendering varies across machines; page images are evidence, not a baseline.
- **Images.** A failed image decode is tolerated only when the HTML declares a positive `width` and
  `height` and the rendered box matches both; anything else stops the run.
- **Time and memory.** One document may take 600000 ms by default (`--document-timeout-ms`,
  30000–1800000); reaching it ends with exit 3. Expect roughly 16 MiB per page.

## Untrusted HTML

The document's scripts run in Chrome. breaklint uses a fresh profile, keeps Chrome's sandbox
on, and blocks page requests to anything but its own loopback origin unless you allow an origin.
That interception is not an egress control: WebSocket, WebTransport and WebRTC connections and the
browser's own traffic (secure DNS, component updates) are not covered. Run documents you do not
trust in a container or network namespace without egress. Details: [SECURITY.md](../SECURITY.md).

## Input

Only `.html` and `.htm` paths are accepted (exit 2 otherwise). Content is not sniffed: Markdown
saved as `.html` ends with exit 3.

## Print documents

- **Footnotes.** Paged.js footnotes end the run with exit 3: per-run identifiers make the control
  run differ.
- **Margin boxes and fixed elements.** Nothing printed in a page margin box (running headers and
  footers) is measured by block, line or page rules; `position: fixed` elements are not
  measured.
- **Multi-column bodies and `display: contents` headings.** A print `column-count` or
  `column-width` on `body`, or a non-empty heading with `display: contents`, ends with exit 3:
  Paged.js can silently lose content there.
- **Content the paginator could not place** (left of the page in `rtl`): later-printed copies are
  excluded (`rule/overflow-residue`), the rest declined (`env/target-outside-page`; an older
  stored snapshot's textless copy too); in-flow text or ink printed nowhere or cut at the page
  edge: exit 4 (`env/content-not-printed`). A legacy Snapshot 5–7 never ends with
  `env/content-not-printed`: it records no author placement. Lost middles and
  wrapper parts pass for copies; an image or text-less SVG beside its printed wrapper goes
  undetected. Table rows there: exit 3; copied responsive figures: declined. `rtl` pages bind no
  evidence. Content positioned off the page elsewhere or beside a printed in-flow parent, an SVG
  under a positioned ancestor on any side, or content its clipping ancestor cuts off is excluded
  (`rule/target-positioned-off-page`), never claimed lost. A `clip-path` other than `inset()` or a
  rectangle clips everything under it.
- **Oversized blocks split in two.** `layout/unbreakable-block-too-tall` sums a block split
  into three or more pieces, or into two after Paged.js left a copy beside an earlier page;
  otherwise a two-piece split is reported only if its first piece exceeds the page.
- **A fixed `height` or `min-height` near or above the page height** can end with exit 3
  (`geometry-cross-check-failed`): remove it.
- **SVG text.** Text with complex paint — `<use>` references, filters, masks, or a stroke "halo"
  that touches the viewport edge — and SVG roots with borders, padding, rounded clipping or
  rotating transforms are declined. The viewport rule needs full coverage: one declined
  label ends the run with exit 4.
- **Figures and tables** are checked conservatively and only when enabled. Anything the checks
  cannot match exactly between source and pages — several bodies or captions, split images,
  missing source addresses, irregular `colspan`, `rowspan` in a table header, documents whose
  scripts change the DOM — is declined with its reason.

### The break cause of a page boundary

Widow, orphan and continuation-page checks read Paged.js' own break decision. A break it forced
(`break-before`, `break-after`, a change of named page) is the author's choice: the fragments next
to it are declined as `env/forced-break` and counted against coverage. An element hidden with
`display: none` that carries `page:` still forces a break.

## Screen checks (Playwright)

Screen checks are uncalibrated; start in report mode.

- **Not rendered means not measured.** Hidden and off-viewport elements, the body of a closed
  `<details>`, content under `content-visibility: hidden`, and elements whose effective opacity is
  0 are excluded, never reported as fine.
- **No clean claim** with non-axis-aligned transforms, masks, clip paths, active animations (other
  than of shadows and box colours), capture drift, a font timeout or a truncated inventory.
- **Overflow** is measured on HTML boxes; SVG text is judged against its viewport, and clipping
  by an HTML ancestor is still reported.
- **Small text and touch targets** are measured in CSS pixels; `viewBox` or transform scaling is
  ignored.
- **Overlap between siblings** is off by default (`geometry.rules.siblingOverlap`): intentional
  layering is common.
- **Source locations** point to a verified build container at best, never a JSX line.

## Repair comparison

A repair is confirmed only for findings with a stable identity, which producer-bound runs record;
findings of a plain CLI run compare as `unmatchable`. System or fallback fonts cannot prove a
repair, and reduced coverage is never a repair.

## Where the reasoning lives

The argument behind the two error rules and the record of each release's limits are maintainer
documents in the [source repository](https://github.com/godarg/breaklint/tree/v0.12.0/maintainers).
