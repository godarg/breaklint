# `type/straight-quotes`

| | |
|---|---|
| severity | warn |
| threshold | occurrences: 0 permitted |
| proof source | — |
| calibrated | **no** |

## What is checked

A straight quotation mark or apostrophe appears in typeset prose.

## Why

A warning and nothing stronger: the same characters are legitimate as the inch mark and the arc minute.

<!-- begin generated basis: type/straight-quotes -->
**Basis.** Typographic convention. No official rule against straight quotes found, and no controlled reader experiment found. **Limit.** Zero is our choice. **Sources.** [Butterick](https://practicaltypography.com/straight-and-curly-quotes.html); [Amtliches Regelwerk 2024, §79 and §80 (use, not shape)](https://www.rechtschreibrat.com/media/dummy_files/rfdr_amtliches-regelwerk_2024.pdf).
<!-- end generated basis: type/straight-quotes -->

## Limits and known false alarms

A digit immediately before the character exempts it. A program quotation inside `code` is excluded structurally, and so is text whose `lang` differs from the document's locale (by default its `<html lang>`, else `de-DE`; see [configuration](../configuration.md#locale)).

Text that is not printed is excluded with the evaluation reason `text-not-rendered` and is not a
candidate: text inside `script`, `style`, `noscript`, `template`, `title` and SVG `desc`/`metadata`
(also in a snapshot an older version stored), and a run placed in document order on text its
block did not print (`display: none`, `visibility: hidden`, `opacity: 0`). Of two identical runs
only the hidden one is excluded. A run the page does not hold at all, such as a footnote the
paginator moved or text a script replaced, is measured. Running headers count as printed.

Configuration may add ancestor tag names with `excludeTags`, for example
`{"rules":{"type/straight-quotes":{"excludeTags":["samp"]}}}`. These are HTML tag names, not CSS
selectors; they are lower-cased and deduplicated before the rule runs.

Under the default locale `auto`, only German and English documents are checked: a root `lang` naming another language (Hebrew, for instance, types gershayim as `"`) is not judged, and `documents[].locale.note` says so. An explicit `--locale` checks any language with this rule's convention.

## Calibration

`calibrated: false`. The threshold has not been fitted to a corpus of real documents with
human-checked truth; no such corpus exists for this project. Every finding says so, and the
report says so in `measurement.calibrated`. That is the honest state, not a defect — but it is
also why this rule ships with the severity it has.

<!-- begin generated model panel: type/straight-quotes -->
**Model panel** (0.12.0): too few findings to judge; 2 of 3 confirmed (too few to judge), median impact 1 of 3. Not a calibration: [method](../model-panel.md).
<!-- end generated model panel: type/straight-quotes -->

## Remediation

<!-- begin generated remediation: type/straight-quotes -->
Straight typewriter quotation marks (' or ") appear in running prose. Replace them with the curly pair for the language checked — '&bdquo;'/'&ldquo;' for German, '&ldquo;'/'&rdquo;' for English; the report's 'documents[].locale.resolved' names it (by default the root <html lang>, else 'de-DE') — or use the <q> tag with a matching CSS 'quotes' value. Where the straight mark is deliberate, put it inside <code>, <pre>, <kbd>, <samp> or <var> — this rule never measures those — or name further container tags in its 'excludeTags' option.
<!-- end generated remediation: type/straight-quotes -->

## Examples

### Firing case (trigger)

```html
<p lang="de">Der Autor schrieb: "Dies ist ein wichtiger Punkt."</p>
```

### Non-firing case (remedied)

```html
<p lang="de">Der Autor schrieb: &bdquo;Dies ist ein wichtiger Punkt.&ldquo;</p>
```

