# Reports and output formats

A breaklint run produces one canonical record, the JSON report. Every other format is a
projection of it for a particular reader.

## Choosing a format

`--format` selects one format per run; `--out <file>` writes it to a file instead of stdout and
replaces an earlier report there; `--out /dev/stdout` prints only the report. Exit 2, unchanged, if
that file is a document, the configuration, a local file it recognised as used by a document (best
effort), or a non-empty HTML file that is not a breaklint report (update with `--format html`). When a
document's files are unknown, only an empty file or an earlier breaklint output is replaced.

| Format | For | Contains |
|---|---|---|
| `json` | scripts, archives, agents | the complete record: verdict, stated exit reasons, every finding, coverage per rule, declined candidates, events, configuration |
| `console` (default) | a terminal | verdict, why the exit code, counts, findings with measured value and threshold, up to three next checks, one fix hint per rule |
| `html` | a reviewer, a build artifact, A4 print | the same facts as a self-contained offline page (see below) |
| `markdown` | pull-request comments, job summaries | counts per rule, each finding's message, one remediation per rule with its tested status; at most 60 000 characters, uncut with `formatReport`'s `{ uncapped: true }` |
| `agent` | a coding agent's context | plain text: header, why the exit code, gating findings first, one line per finding or per group sharing rule and source location, fix hints, a `next:` line; about 10 KB at most |
| `github` | GitHub Actions | `::error` / `::warning` annotations per finding at its source location, after a `::notice` with the totals |
| `sarif` | code-scanning dashboards | findings as SARIF results; `helpUri` links the rule page of the released version |
| `junit` | test dashboards | test cases with a failure per finding |

Every other format is lossy: it drops what its consumer cannot represent, such as coverage floors or
declined candidates. Console, Markdown and `agent` count experimental findings per rule instead of
listing them, and list gating findings first, errors before warnings. Capped Markdown says so;
GitHub shows ten errors and ten warnings per step.

A live run also writes evidence to `--out-dir` (default `./breaklint-report`): one PNG per page and
the checked PDF. The JSON report records each evidence file's byte length and SHA-256. Each
record's `overlayCheck.rasterDiffPx` counts the pixels only the evidence overlay explains; any
removes the overlay. Optional `unattributedDiffPx` is that count before the rasteriser's own noise
was excused, `baselineSelfDiffPx` that noise: the unmarked PDF rasterised twice. All three are -1
when pages are not comparable.

## Why this exit code

`summary.exitReasons` lists every cause of the exit code, strongest verdict first. Each entry has a
`code` (`infrastructure/<kind>`, `coverage/below-floor`, `gate/error`, …), `verdict`, `exitCode`,
`ruleId`, `document`, `count`, `detail` and a `hint`. Errors behind an exit 4 decide exit 1 once
coverage is restored. `summary.gateTriggeredBy` names the gating severity whatever verdict decided:
an exit 3 or 4 report with a gating error says `error`; a legacy Report 5 said `null`. Since 0.12.0
evaluations stand only in `documents[].evaluations`. Report 7 names the paginator in
`environment.layoutSource`, no longer in `pagedjsVersion`. Every human format prints one
`why exit N:` line; all but `github` add a `first gating finding` line, or `most severe finding` when nothing gates.

Exit 4 also names missing content: `coverage/image-not-loaded` (CSS and SVG images, posters),
`coverage/local-data-blocked` (data a script reads, `<iframe>` pages) and
`coverage/canvas-content-lost`. Exit 3 is `infrastructure/source-acquisition-failed` for a missing
stylesheet or script, `infrastructure/render-unstable` also when the PDF has another number of pages
than were measured, and `infrastructure/pagination-aborted` with a count of missing blocks when
Paged.js stopped before the end. `infrastructure/document-not-attempted` marks a document behind one
that stopped the run: check it again.

`coverage/requested-rule-not-measured` names a rule you
[asked for by name](configuration.md#resolution-and-profiles) that could judge none of its places;
its coverage row says `requested: true`. `targetPainted: false` marks an evaluation whose target is
known to be hidden on its page.

## What every human-readable format shows first

Before any detail, console, HTML and Markdown state the verdict, what it did to the build gate, the
number of errors, warnings and informational findings, and whether the measured coverage met the
configured floors.

| Verdict | Heading | Exit |
|---|---|---:|
| `clean` | `Clean run` | 0 |
| `findings` | `Findings block this run` | 1 |
| `infrastructure` | `Checker failed` | 3 |
| `insufficient-coverage` | `Not enough was measured` | 4 |

Findings beside an infrastructure or coverage failure are labelled partial: a complete run might
find more. An infrastructure run is always `Not trustworthy`, its counters partial, never
`Coverage met`. A run in which no rule measured a candidate is `insufficient-coverage` and its
summary says `Not established`, even though each zero-candidate rule is `ok: true` in the JSON. A
rule with a real shortfall shows `Below required floor`, a requested one `Requested rule not
measured`.

**Next checks.** Up to three suggestions: an infrastructure or coverage failure first, then coverage
shortfalls, then rule groups by severity and rule id, experimental groups last. When a finding gates,
one slot is always its rule group.

**Findings by rule** counts every finding without merging identities.
**Declined candidates** lists, by document, rule and scope, why candidates were not measured; the
counts sum `documents[].notMeasured[].count`. Entries without a rule are labelled `no rule`.
Declines stay visible when coverage meets its floor.

Overflow-column copies of printed content are `excluded` (`rule/overflow-residue`); other content
beside the page is declined (`env/target-outside-page`); an in-flow block or ink beyond the page
edge: exit 4 (`env/content-not-printed`). Lost text can go [unnoticed](known-limits.md).

## One finding

HTML cards show each finding in this order:

```text
severity and experimental status
rule and page
complete explanation
document and measured source, if known
measured value and threshold
calibration and proof source
evidence status and ambiguity
```

An unknown source stays unknown. Evidence is a link only when its path has the relative
page-artifact form breaklint writes; any other reference is shown as text.

Every rule declares remediation advice. `remediation.tested` is `true` where small before/after
documents in the repository show each suggestion removing its finding. For the rest the report says
once, under the Findings heading, how many findings have untested advice, and marks each box. Run
breaklint again after any change.

## The HTML report

- **Offline and inert.** Inline CSS only: no scripts, external fonts, stylesheets, telemetry or
  network-loaded assets. Its Content Security Policy allows only the inline stylesheet and
  same-directory or `data:` images. Paths pass through the same redaction as every other reporter.
- **Readable on any screen.** Findings never use a table or horizontal scrolling. Coverage is one
  aligned table per document that becomes a two-line grid per row on narrow screens. Body text is
  16 CSS px.
- **Accessible.** Landmarks, a skip link, linked contents, a visible focus outline, the system's light
  or dark theme and reduced motion.
- **Printable.** Print uses the light palette on A4 with 12 mm margins. A finding splits only
  between its parts, and a part that starts a new page is labelled with its finding number and
  rule. Every page carries "Page N of M"; every page from the second carries a running head with
  the verdict, exit code and run id. Chrome before 131 prints no page numbers.

It uses system fonts, so rendering differs across systems.

## Context packs, bundles and comparisons

Four subcommands and their API functions work on finished reports. They accept a canonical
document report (readers accept Report 4, 5, 6 and 7); `context` and `bundle` also accept
the separate screen-report profile (readers accept Screen 1 and 2). They never acquire
documents, start a browser, or turn report strings into commands.

```sh
breaklint render report.json --format sarif --out report.sarif
breaklint context report.json --out context.json
breaklint bundle report.json --out-dir review --evidence-dir breaklint-report
breaklint compare before.json after.json --out comparison.json
```

```ts
import { createContextPack, formatReport, renderReport, writeReportBundle } from "breaklint";

const sarif = formatReport(report, "sarif");
const context = createContextPack(report, { maxFindings: 40 });
const html = renderReport(report, { theme: "dark" });
const bundle = writeReportBundle(report, {
  outDir: "./breaklint-report",
  evidenceDir: "./run/evidence",
});
```

**`render`** projects a saved document report into any `--format` without measuring again;
`formatReport(report, format)` is the same call.
`json` writes the same report re-serialised, with paths under the home directory shown as `~`;
it is not migrated. A screen report, or one missing a field the reporters print, is refused.

**`context`** writes a bounded projection for an AI agent or another reader. It names the run,
whether its finding selection is complete and why entries were omitted, carries an untrusted-data
notice and a fixed vocabulary of operations (`inspect-source`, `inspect-evidence`,
`recheck-after-repair`), and keeps at most 30 typed diagnostics plus an omitted count. It contains
no shell commands and no document-controlled executable parameters; host-local path tokens are
withheld. `whatWasNotMeasured` lists every decline, those of the whole document with `ruleId: null`.
For each matched target it keeps the report's status, reason, measurements and violation value.
`--max-findings` and `--max-text` bound its size; a value above the limit is reduced, and the CLI
says so on stderr.

**`bundle`** writes `report.json` (unchanged, canonical), `context.json`, `bundle.json` and
`report.html` into a new or empty directory. `writeReportBundle()` updates a used directory in
place; with `overwrite: false` it throws a `TypeError` and writes nothing. A PNG or PDF
from `--evidence-dir` becomes a link only when it is a regular file below that directory and its
byte length and SHA-256 match the report's record; anything else is shown as unavailable.
`bundle.json` lists every copied file with its digest. Without `--evidence-dir` no evidence is
copied, and the CLI says so. A report from an older schema is shown as legacy and receives no
new source or repair claim.

**`compare`** matches the findings of two document reports and writes a comparison in which each
result is `new`, `persisting`, `resolved`, `unmatchable` or `not-sufficiently-measured`. A finding
can be matched only when it carries a stable identity, which producer-bound runs
(`checkProducedDocuments`) record; findings of a plain CLI run compare as `unmatchable`. `resolved`
needs the same target measured again and visible, no lost content in either document, and the rule's
coverage floor met in both reports. `new` needs an earlier run that could have shown the finding.
Across two commits pass `--repository <dir>` so the ancestry can be read; without it nothing is
confirmed as `resolved` or `new`. A comparison passed to `context` or `bundle` with `--comparison` is
kept unchanged. [`revision-comparison.md`](revision-comparison.md) describes the matching in detail.

### Exit codes of the subcommands

| Exit | Meaning |
|---:|---|
| 0 | the output was written completely |
| 1 | `compare --fail-on-new` only: at least one finding is new, and every other one is known to be old |
| 2 | invalid invocation or input: unknown option, a file that is not a breaklint report of a readable version or contradicts itself, an output that would overwrite an input or an HTML file not written by breaklint, a non-empty bundle directory, a missing or unknown `render --format` |
| 3 | the output could not be written, or the after report of `compare` is `infrastructure` |
| 4 | `compare` only: the after report is `insufficient-coverage`, or findings exist and none can be matched: no stable identity, or no document of the same comparison scope; with `--fail-on-new` also: a finding cannot be classified as new or old |

A before report that ended `infrastructure` or `insufficient-coverage` produces a warning on stderr
and does not change the exit code. A file written with `--out` is confirmed on stdout with its
absolute path, home shown as `~/…`.

## Screen reports

`checkPage()` produces a screen report: a separate profile with its own schema, in CSS
coordinates (`css-viewport-pixels` for viewport captures, `css-document-pixels` for full-page
captures) and without page or PDF claims. The HTML renderer, `context` and `bundle` accept it.
[`screen-checks.md`](screen-checks.md) describes the checks.

See also [configuration](configuration.md), the [agent contract](agent-contract.md) and
[known limits](known-limits.md).
