# Known limits

What breaklint 0.12 does not measure.

## Content a clean run can miss

breaklint does not compare source text with the PDF. These can end with exit 0:

- **Text at a page break.** Paged.js 0.4.3 can drop text where a page ends inside a hyphenated word
  (`hyphens: auto` or `&shy;`) or a long `<pre>` block, with or without `break-inside: avoid`.
- **Cut text:** a line past the paper edge, or text cut or covered by a box, such as fixed height
  with `overflow: hidden`.
- **Canvas** drawings are not printed.
- **Missing or blocked files.** The document's folder is the server root. A stylesheet or script
  linked as `/assets/app.css` and missing there is ignored; the unstyled document is judged. Local
  `fetch()` is blocked. A missing CSS background, mask or `content` image or SVG `<image>` raises no
  event. The JSON report lists them as `blocked`.

## Results

- **Every threshold is uncalibrated.** Fixtures show what a rule does, not that it suits your
  document.
- **Remediation advice is untested:** re-run after repairing.
- **Typography: one language per document,** German or English from `<html lang>` (others
  unchecked), `de-DE` without one, or `--locale`. Nested text in another `lang` is skipped.

## Environment

- **Input.** Only `.html` and `.htm` (exit 2 otherwise); Markdown named `.html`: exit 3.
- **Paged.js exactly 0.4.3.** Other versions end with exit 3: break causes come from
  attributes they do not guarantee.
- **macOS and Linux.** On Windows only `--demo` and the rule and reporter chain work.
- **Declared fonts must load,** or the run stops. Rendering varies across machines; page images are
  no baseline.
- **`<img>`.** A failed decode is tolerated only when the HTML declares a positive `width` and
  `height` and the rendered box matches both; otherwise the run stops.
- **Time and memory.** One document may take 600000 ms by default (`--document-timeout-ms`,
  30000–1800000), then exit 3. About 16 MiB per page.

## Untrusted HTML

The document's scripts run in Chrome. Page requests are blocked by default; WebSocket,
WebTransport, WebRTC and browser traffic are not. Run untrusted documents in a container without egress ([SECURITY.md](../SECURITY.md)).

## Print documents

- **Footnotes.** Page-break rules skip them, line rules inline ones (`rule/target-in-footnote`).
  Links to a note's `id` break. Notes cut off, hidden or printed twice, numbers cut off, or
  `--no-source-map`: exit 3. Unnoticed: numbers removed by `display: block`, in the paper's colour,
  or made with `::before` and cut off. Unchecked: backgrounds, borders, form fields, SVG text,
  masks, filters, covers, faint/tiny text, other generated blocks.
- **Scripts** that change an address, a block's own `id` or a linked one between loads, or remove,
  sort or replace blocks: exit 3. Other random ids pass unless a `href`, `style` or `<style>` uses
  them (Mermaid).
- **Margin boxes and fixed elements.** Block, line and page rules do not measure page margin boxes
  or `position: fixed` elements.
- **Multi-column `body` or `display: contents` headings with text** end with exit 3: Paged.js can
  lose content.
- **Content the paginator could not place** (left of the page in `rtl`): later-printed copies are
  excluded (`rule/overflow-residue`), the rest declined (`env/target-outside-page`; an older stored
  snapshot's textless copy too); an in-flow block or ink whose box lies beyond the page edge: exit 4
  (`env/content-not-printed`). A legacy Snapshot 5–7 never ends with `env/content-not-printed`. Lost
  middles and wrapper parts pass for copies; an image or text-less SVG beside its printed wrapper
  goes undetected. Table rows there: exit 3; copied responsive figures: declined. `rtl` pages bind
  no evidence. Content positioned off the page elsewhere or beside a printed in-flow parent, an SVG
  under a positioned ancestor on any side, or content its clipping ancestor cuts off is excluded
  (`rule/target-positioned-off-page`), never claimed lost. A `clip-path` other than `inset()` or a
  rectangle clips everything under it.
- **Oversized blocks split in two.** `layout/unbreakable-block-too-tall` sums a block split
  into three or more pieces, or into two after Paged.js left a copy beside an earlier page;
  otherwise a two-piece split is reported only if its first piece exceeds the page.
- **A fixed `height` or `min-height` near or above the page height** can end with exit 3
  (`geometry-cross-check-failed`): remove it.
- **SVG text.** Complex paint — `<use>` references, filters, masks, or a stroke "halo"
  that touches the viewport edge — and SVG roots with borders, padding, rounded clipping or
  rotating transforms are declined. The viewport rule needs full coverage: one declined
  label ends the run with exit 4.
- **Figures and tables.** What checks cannot match between source and pages — several
  bodies or captions, split images, missing source addresses, irregular `colspan`, `rowspan` in a
  table header, documents whose scripts change the DOM — is declined.

### The break cause of a page boundary

A forced break (`break-before`, `break-after`, a change of named page) is the author's choice: widow,
orphan and continuation-page checks decline fragments beside it (`env/forced-break`, counted against
coverage). A `display: none` element that carries `page:` still forces a break.

## Screen checks (Playwright)

- **Not rendered means not measured:** hidden and off-viewport elements, closed `<details>` bodies,
  content under `content-visibility: hidden`, effective opacity 0.
- **No clean claim** with non-axis-aligned transforms, masks, clip paths, active animations (other
  than of shadows and box colours), capture drift, a font timeout or a truncated inventory.
- **Overflow** is measured on HTML boxes, SVG text against its viewport; clipping by an HTML ancestor
  is still reported.
- **Small text and touch targets** are measured in CSS pixels, ignoring `viewBox` or transform scaling.
- **Source locations** point to a verified build container at best, never a JSX line.

## Repair comparison

Only findings with a stable identity, which producer-bound runs record, can be confirmed
repaired. System or fallback fonts cannot prove a repair.

`compare` counts as shown: transparent or background-coloured text, an opacity just above 0,
`filter: opacity(0)`, a transparent mask, covered content and text cut off in a visible frame. A `clip-path` it cannot compute (a circle, a slanted polygon)
and an empty box without a frame count as hidden: that repair is not confirmed.

Release records: [maintainers](https://github.com/godarg/breaklint/tree/v0.12.1/maintainers).
