# Known limits

What breaklint 0.13 does not measure.

## Content a clean run can miss

The PDF's text is not compared with the source. Still exit 0:

- **Text at a page break.** Paged.js can drop text where a page ends in a hyphenated word
  (`hyphens: auto` or `&shy;`) or a long `<pre>`.
- **Cut text:** a line past the paper edge, or text cut or covered by a box (fixed height with
  `overflow: hidden`).
- **Damaged background images,** and a `<canvas>` in a shadow root.

## Results

- **Every threshold is uncalibrated:** breaklint's choice.
- **Repair advice can fail.** Re-run after repairing.
- **Typography: one language per document,** German or English from `<html lang>` (others
  unchecked), `de-DE` without one, or `--locale`. Nested text in another `lang` is skipped.

## Environment

- **Input.** Only `.html` and `.htm` paths (exit 2 otherwise); Markdown named `.html`: exit 3.
- **Paged.js exactly 0.4.3.** Any other version: exit 3.
- **macOS and Linux.** On Windows only `--demo`, rules and reporters work.
- **Declared fonts must load,** or the run stops.
- **`<img>`.** A failed decode stops the run unless the rendered box matches a positive `width` and
  `height` in the HTML.
- **Missing files.** Absolute paths start at the document's folder, or at `--root <folder>`. Files
  that only a script names, such as an imported module, count as missing. Exit 3: a stylesheet or script. Exit 4: a CSS or SVG image
  (also screen-only, `cursor` or preloaded), an `<iframe>` page, local data a script
  reads, or a `<canvas>` drawing, which Paged.js drops.
- **Image names in `url()`.** A CSS escape or a bracket ends with exit 4; write
  `my%20image%281%29.svg`.
- **Time and memory.** One document may take 600000 ms by default (`--document-timeout-ms`,
  30000–1800000), then exit 3. Roughly 16 MiB per page.

## Untrusted HTML

Scripts run in Chrome; blocking page requests, the default, is no egress control. Use a container
without egress ([security](../SECURITY.md)).

## Print documents

- **Footnotes.** Page-break rules skip them, line rules inline ones (`rule/target-in-footnote`).
  Links to a note's `id` break. Notes cut off, hidden or printed twice, cut numbers, or
  `--no-source-map`: exit 3. Missed: numbers removed by `display: block`, in the paper's colour, or
  made with `::before` and cut off. Unchecked: backgrounds, borders, form fields, SVG text, masks,
  filters, covers, faint or tiny text, other generated blocks.
- **What scripts do.** Exit 3: a web worker, form values they set, rules they insert into a `<style>`,
  elements they add after pagination, pages they change only for the print; an address, a block's own
  `id` or a linked one that differs between loads; blocks they remove, sort or replace. Random ids
  used by a `href`, `style` or `<style>` (Mermaid) count as well. Missed: rules inserted into a
  linked stylesheet, a hidden canvas shown late, a pseudo-element that fades in.
- **Page margin boxes and `position: fixed` elements** are not measured by block, line and page rules.
- **Multi-column `body` or `display: contents` headings with text** end with exit 3: Paged.js can
  lose content. Paragraphs over inner columns can end so too.
- **Content the paginator could not place** (left of the page in `rtl`): later-printed copies are
  excluded (`rule/overflow-residue`), the rest declined (`env/target-outside-page`; an older stored
  snapshot's textless copy too); an in-flow block or ink beyond the page edge: exit 4. A legacy
  Snapshot 5–7 never ends with `env/content-not-printed`. Lost middles and wrapper parts pass for copies; an image
  or text-less SVG beside its printed wrapper goes undetected. Table rows there: exit 3; copied
  responsive figures: declined. Content positioned off the page elsewhere or beside a printed in-flow parent, an SVG under a positioned ancestor, or content its
  clipping ancestor cuts off is excluded (`rule/target-positioned-off-page`). A
  `clip-path` other than `inset()` or a rectangle clips everything under it.
- **A document set right-to-left as a whole** binds no evidence (exit 4) and, when longer than one
  page, ends with exit 3.
- **Oversized blocks split in two.** `layout/unbreakable-block-too-tall` sums three or more pieces,
  or two after Paged.js left a copy beside an earlier page; else only a first piece above
  page height is reported.
- **A fixed `height` or `min-height` near or above the page height** can end with exit 3
  (`geometry-cross-check-failed`), and one on `html` or `body` that hides pages does
  (`render-unstable`): remove it.
- **Nested tables.** Paged.js can stop at a third-level table: exit 3.
- **SVG text** with complex paint (`<use>` references, filters, masks, a stroke "halo" touching the
  viewport edge) and SVG roots with borders, padding, rounded clipping or rotating transforms are
  declined. One such label: exit 4.
- **Figures and tables** the checks cannot match between source and pages (several bodies, captions,
  split images, missing source addresses, irregular `colspan`, `rowspan` in a table header, scripts
  that change the DOM) are declined.

### The break cause of a page boundary

Widow, orphan and continuation-page checks decline the fragments beside a forced break
(also by a changed named page; `env/forced-break`, counted against coverage). A `display: none`
element with `page:` still forces one.

## Screen checks (Playwright)

- **Not rendered means not measured:** hidden and off-viewport elements, closed `<details>` bodies,
  content under `content-visibility: hidden`, effective opacity 0.
- **No clean claim** with non-axis-aligned transforms, masks, clip paths, shadow roots, frames, most
  animations, capture drift, a font timeout or a truncated inventory.
- **Overflow** is measured on HTML boxes, SVG text against its viewport; clipping by an HTML
  ancestor is still reported.
- **Small text and touch targets** are measured in CSS pixels, ignoring scaling.
- **Source locations** point to a verified build container at best, never a JSX line.

## Repair comparison

Only findings with a stable identity, which producer-bound runs record, can be confirmed as
repaired; with system or fallback fonts none can.

`compare` counts as shown: transparent or background-coloured text, an opacity just above 0,
`filter: opacity(0)`, a transparent mask, covered content and text cut off in a visible frame. As hidden, so no repair: a `clip-path` it cannot compute and an empty frameless box.

Release records: [maintainers](https://github.com/godarg/breaklint/tree/v0.13.0/maintainers).
