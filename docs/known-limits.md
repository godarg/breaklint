# Known limits

What breaklint 0.12 does not measure.

## Content a clean run can miss

breaklint does not compare the source's text with the PDF. These can still end with exit 0:

- **Text at a page break.** Paged.js 0.4.3 can drop text where a page ends in a hyphenated word
  (`hyphens: auto` or `&shy;`) or a long `<pre>`, with or without `break-inside: avoid`.
- **Cut text:** a line past the paper edge, or text cut or covered by a box, such as a fixed height
  with `overflow: hidden`.
- **Damaged background images,** and a `<canvas>` in a shadow root.

## Results

- **Every threshold is uncalibrated.** Fixtures show that a rule does what it says, not that it
  suits your document.
- **Remediation advice is untested.** Re-run after repairing.
- **Typography: one language per document,** German or English from `<html lang>` (others
  unchecked), `de-DE` without one, or `--locale`. Nested text in another `lang` is skipped.

## Environment

- **Input.** Only `.html` and `.htm` paths (exit 2 otherwise); Markdown named `.html`: exit 3.
- **Paged.js exactly 0.4.3.** Any other version: exit 3; break causes come from attributes it
  does not guarantee.
- **macOS and Linux.** On Windows only `--demo`, rules and reporters work.
- **Declared fonts must load,** or the run stops. Rendering varies by machine; page images are no
  baseline.
- **`<img>`.** A failed decode is tolerated only when the rendered box matches a positive `width` and
  `height` declared in the HTML; otherwise the run stops.
- **Missing files.** Absolute paths start at the document's folder, or at `--root <folder>`. Only files
  that the HTML or its stylesheets name are served; one that only a script names, such as an
  imported module, counts as missing. Exit 3: a stylesheet or script. Exit 4: a CSS or SVG image
  (also one used only on screen, as `cursor` or preloaded), an `<iframe>` page, local data a script
  reads, or a `<canvas>` drawing, which Paged.js drops (even right of the page or clipped by its parent).
- **CSS escapes in image names.** `url(my\ image.svg)` ends with exit 4; write `url("my image.svg")`.
- **Time and memory.** One document may take 600000 ms by default (`--document-timeout-ms`,
  30000–1800000), then exit 3. Expect roughly 16 MiB per page.

## Untrusted HTML

Scripts run in Chrome. Page requests are blocked by default, but that is no egress
control: WebSocket, WebTransport, WebRTC and the browser's own traffic are not covered. Run untrusted
documents in a container without egress ([security](../SECURITY.md)).

## Print documents

- **Paged.js footnotes** end with exit 3.
- **Page margin boxes and `position: fixed` elements** are not measured by block, line and page rules.
- **Multi-column bodies** (print `column-count` or `column-width` on `body`) **and non-empty
  `display: contents` headings** end with exit 3: Paged.js can lose content there.
- **Content the paginator could not place** (left of the page in `rtl`): later-printed copies are
  excluded (`rule/overflow-residue`), the rest declined (`env/target-outside-page`; an older stored
  snapshot's textless copy too); an in-flow block or ink beyond the page edge: exit 4
  (`env/content-not-printed`). A legacy Snapshot 5–7 never ends with `env/content-not-printed`. Lost middles and wrapper parts pass for copies; an image or text-less SVG beside its printed wrapper
  goes undetected. Table rows there: exit 3; copied responsive figures: declined. `rtl` pages bind
  no evidence. Content positioned off the page elsewhere or beside a printed in-flow parent, an SVG
  under a positioned ancestor on any side, or content its clipping ancestor cuts off is excluded
  (`rule/target-positioned-off-page`), never claimed lost. A `clip-path` other than `inset()` or a
  rectangle clips everything under it.
- **Oversized blocks split in two.** `layout/unbreakable-block-too-tall` sums three or more pieces,
  or two after Paged.js left a copy beside an earlier page; otherwise two pieces are reported only if
  the first exceeds the page.
- **A fixed `height` or `min-height` near or above the page height** can end with exit 3
  (`geometry-cross-check-failed`), and one on `html` or `body` that hides pages does
  (`render-unstable`): remove it.
- **Nested tables.** Paged.js can stop at a table in a table in a table at a page end: exit 3, naming
  the first missing line.
- **SVG text** with complex paint (`<use>` references, filters, masks, a stroke "halo" touching the
  viewport edge) and SVG roots with borders, padding, rounded clipping or rotating transforms are
  declined. The viewport rule needs full coverage, so one declined label: exit 4.
- **Figures and tables** the checks cannot match exactly between source and pages (several bodies or
  captions, split images, missing source addresses, irregular `colspan`, `rowspan` in a table header,
  scripts that change the DOM) are declined with their reason.

### The break cause of a page boundary

A forced break (`break-before`, `break-after`, a change of named page) is the author's choice: widow,
orphan and continuation-page checks decline the fragments beside it (`env/forced-break`, counted
against coverage). A `display: none` element with `page:` still forces a break.

## Screen checks (Playwright)

- **Not rendered means not measured.** Hidden and off-viewport elements, the body of a closed
  `<details>`, and content under `content-visibility: hidden` or at effective opacity 0 are excluded.
- **No clean claim** with non-axis-aligned transforms, masks, clip paths, active animations (except of
  shadows and box colours), capture drift, a font timeout or a truncated inventory.
- **Overflow** is measured on HTML boxes, SVG text against its viewport; clipping by an HTML
  ancestor is still reported.
- **Small text and touch targets** are measured in CSS pixels, without `viewBox` or transform scaling.
- **Source locations** point to a verified build container at best, never a JSX line.

## Repair comparison

Only findings with a stable identity, which producer-bound runs record, can be confirmed as
repaired; with system or fallback fonts none can.

`compare` counts as shown: transparent or background-coloured text, an opacity just above 0,
`filter: opacity(0)`, a transparent mask, covered content and text cut off in a visible frame. It
counts as hidden, so confirms no repair: a `clip-path` it cannot compute (a circle, a slanted
polygon) and an empty box without a frame.

Release records: [maintainers](https://github.com/godarg/breaklint/tree/v0.12.1/maintainers).
