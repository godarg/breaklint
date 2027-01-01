# `type/spaced-hyphen`

| | |
|---|---|
| severity | warn |
| threshold | occurrences: 0 permitted |
| proof source | — |
| calibrated | **no** |

## What is checked

A hyphen stands between spaces where the convention asks for a dash.

## Why

Permanently a warning. The German orthography ruleset (§77, §81) distinguishes hyphen from dash by **function**, and a minus sign in `x - y = 0` is neither — about that case the ruleset says nothing at all.

<!-- begin generated basis: type/spaced-hyphen -->
**Basis.** German: the official spelling rules keep hyphen (§81) and dash (§77) apart. English: typographic convention. No controlled reader experiment found. **Limit.** Zero follows from the rules for German, mathematics and similar uses aside; for English it is breaklint's choice. **Sources.** [Amtliches Regelwerk 2024, §77 and §81](https://www.rechtschreibrat.com/media/dummy_files/rfdr_amtliches-regelwerk_2024.pdf); [GPO Style Manual, rule 8.64](https://www.govinfo.gov/content/pkg/GPO-STYLEMANUAL-2016/pdf/GPO-STYLEMANUAL-2016.pdf); [Butterick](https://practicaltypography.com/hyphens-and-dashes.html).
<!-- end generated basis: type/spaced-hyphen -->

## Limits and known false alarms

Mathematical use is excluded by a ±12-character neighbourhood test. **That window is chosen and unmeasured**; no corpus of real prose stands behind it. `code`, `pre`, MathML and any run whose `lang` differs from the document's locale (by default its `<html lang>`, else `de-DE`; see [configuration](../configuration.md#locale)) are structurally excluded, on the ancestor chain.

Text that is not printed is excluded with the evaluation reason `text-not-rendered` and is not a
candidate: text inside `script`, `style`, `noscript`, `template`, `title` and SVG `desc`/`metadata`
(also in a snapshot an older version stored), and a run placed in document order on text its
block did not print (`display: none`, `visibility: hidden`, `opacity: 0`). Of two identical runs
only the hidden one is excluded. A run the page does not hold at all, such as a footnote the
paginator moved or text a script replaced, is measured. Running headers count as printed.

Configuration may add ancestor tag names with `excludeTags`, for example
`{"rules":{"type/spaced-hyphen":{"excludeTags":["samp"]}}}`. These are HTML tag names, not CSS
selectors; they are lower-cased and deduplicated before the rule runs.

Under the default locale `auto`, only German and English documents are checked: a root `lang` naming another language (Hebrew, for instance, types gershayim as `"`) is not judged, and `documents[].locale.note` says so. An explicit `--locale` checks any language with this rule's convention.

## Calibration

`calibrated: false`. The threshold has not been fitted to a corpus of real documents with
human-checked truth; no such corpus exists for this project. Every finding says so, and the
report says so in `measurement.calibrated`. That is the honest state, not a defect — but it is
also why this rule ships with the severity it has.

<!-- begin generated model panel: type/spaced-hyphen -->
**Model panel** (0.12.0): not observed; no finding in the panel corpus. Not a calibration: [method](../model-panel.md).
<!-- end generated model panel: type/spaced-hyphen -->

## Remediation

<!-- begin generated remediation: type/spaced-hyphen -->
A hyphen surrounded by whitespace (' - ') is used where a typographic dash is customary. Replace ' - ' with an en-dash (' &ndash; ' or ' – ') or an unspaced em-dash ('&mdash;' or '—').
<!-- end generated remediation: type/spaced-hyphen -->

## Examples

### Firing case (trigger)

```html
<p lang="de">Die Reise von Berlin - Paris dauerte mehrere Stunden.</p>
```

### Non-firing case (remedied)

```html
<p lang="de">Die Reise von Berlin &ndash; Paris dauerte mehrere Stunden.</p>
```

