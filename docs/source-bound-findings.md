# Source-bound findings and consumer integration

The package root is the supported JavaScript entry point. Node 22.13 or later can use ESM or
`require("breaklint")`; TypeScript declarations ship with the same package. Private source imports
are deliberately not exported. Document renderer peers remain optional for screen-only consumers.

## Separate contracts

| Contract | Version | Boundary |
|---|---:|---|
| Document report | 7 | Findings, per-document positive/declined evaluations, stated exit reasons, artifact/source/evidence identity; `environment.layoutSource` (`engine`, `version`) says what laid the document out; readers accept 4, 5, 6 and 7 |
| Measured snapshot | 9 | `meta.layoutSource`; per-fragment paint facts (`BlockRecord.paint`: decoration, ink elements; optional `BlockRecord.painted`: whether the browser paints the element itself, opacity included), optional placement facts (page direction; out-of-flow and author-clipped lines, blocks and SVGs; `BlockRecord.clippedAway`: the element's own `clip`, `clip-path` or `content-visibility` leaves nothing to see; `SvgTextTarget.clipped`: an element around the SVG cuts part of the text) and marks unprinted text runs `excluded` (`excludeReason` `not-rendered:<tag>` or `not-rendered:not-printed`), after table rows/cells, printed fragments and flow witnesses. Readers accept Snapshot 5, 6, 7, 8 and 9; missing inventories decline the enabled checks. Figure inventories can include legacy named anchors and authored caption order for cell-bound table bodies. |
| Configuration | 1 | Existing generated `breaklint/config.schema.json` |
| Producer record | `studio-producer-record-v1` | Host-launched producer, FD 3, captured bytes |
| Declared source manifest | 1 | Matching-byte declaration; never producer authority |
| Screen report | 2 | `profileKind: "screen"`, route/viewport/scenario geometry; readers accept Screen 1 and 2 |
| Screen options | 1 | Closed runtime validation and exported `SCREEN_OPTIONS_SCHEMA` |
| AI context pack | 3 | Bounded projection of one canonical report. `whatWasNotMeasured` also lists declines of the whole document, such as content that printed on no page; their `ruleId`, `candidateCount` and `floor` are `null` |
| Report comparison | 1 | Explicit continuity decisions between two reports |

A program that reads `environment.pagedjsVersion` of older reports reads
`environment.layoutSource.version` instead and checks that `layoutSource.engine` is `pagedjs`.

Report 3 consumers must migrate when adopting 0.5.0. A legacy report can be displayed as legacy;
it cannot acquire original-source or repaired-target claims. The old scalar finding measurement
remains, while `evaluations[].measurements` and `predicate` preserve compound rule decisions.

`runFindingId` is local to a run. `stableIdentity` explicitly states unique, ambiguous or unavailable.
A selector or generated source line is not a source map. Page-only and generated targets can have
useful measurements while their editable original remains unknown.

## Producer boundary

`checkProducedDocuments({ producer, options })` launches only the executable and arguments selected
by host code. Its `producer` carries `trust: "host-controlled-producer"`, `id`, `executable`, `argv`,
`codeFiles: [{id, path}]` and `producerOptions`. None of these may be taken from untrusted document
text. The API adds a unique run root/ID, captures registered code before/after and waits for the
producer process group to finish. A partial output, missing expected input, extra receipt data,
hash mismatch or unsuccessful process cannot silently reuse a previous run.

The producer writes one bounded UTF-8 JSON record to FD 3 and closes it. The record contains:

- `protocol`, current `runId`, matching `producerId`, and `complete: true`;
- complete `expected` and actual `reads`, each `{path, sha256, bytes, role}` where role is authoring,
  dependency or asset;
- `outputs`, each `{path, sha256, bytes, pieces}`;
- exact options and code inventory `{sha256, files, dependencies}`.

### Producer option validation

`checkProducedDocuments` validates a closed runtime invocation before it resolves configuration or
creates a producer process. The top-level input, `producer`, every `codeFiles` row, `options`,
`network`, and optional Git `revision` admit only their documented fields. `network.mode` is
`"offline"` with an empty allowlist or `"allowlist"` with a non-empty one; booleans remain
booleans. This prevents an unknown option or network mode from being ignored and prevents malformed
calls from starting a custom executable.

Malformed invocation shape or value type is programmer misuse and rejects with `TypeError`, before
any process starts. A well-shaped invocation whose configuration is semantically invalid still uses
the existing typed `{ ok: false, code, detail }` result, also before process creation. Receipt,
renderer, and acquisition failures use that same typed result; the public success/result shape does
not expose a capability or captured source bytes.

An imported manifest remains declarative. Its producer `id` and dependency digest inventory must
match the current FD3 record; the manifest's `producer.version` remains declared metadata because
the v1 host protocol has no host-bound producer-version field. The current host-controlled receipt
requires an empty dependency inventory, so a syntactically valid declared dependency cannot turn
into producer authority.

Captured blobs are stored by SHA-256 under the host-provided `blobs/` directory. A copy piece uses
`{kind:"copy", inputPath, inputStart, inputEnd, outputStart, outputEnd}` with half-open byte ranges.
A generated piece uses `{kind:"generated", outputStart, outputEnd}`. Copy edges are checked against
the captured bytes, including intermediate artifacts; generated bytes acquire no automatic original
source. Records are limited to 10 MiB, 2,000 inputs and 256 MiB captured content. Safe relative paths,
regular-file capture and symlink rejection apply before source data is consumed.

This verifies a host-controlled build, not a dishonest producer or compromised host. A separately
provided `DataSourceManifest` can verify a copy predicate but remains **declared**. An opaque
in-process producer capability is not serializable or reproducible by setting a JSON flag.

Finding source coordinates name `utf8-bytes-unicode-codepoints-v1`: offsets are half-open UTF-8
bytes; line/column presentation counts decoded Unicode code points. `finding.source` addresses the
captured input artifact. `originalSource.location` addresses the verified editable leaf only when
the copy chain and inventory prove it. The location includes a role, digest and byte count; unknown
and duplicate origins remain visible.

## Example host: a document generator

A host generator binds sources best when it preserves source pieces in its own build and
print-edition path, before chapter and block provenance is lost. The host chooses a fixed adapter
from its own project register; breaklint never infers executable commands from a manifest. A host
wrapper may stay advisory (exit 0) as long as it keeps the checker's actual exit 0–4 and an
explicit unavailable state, and publishes each fresh attempt before the child process starts, so
an older successful report is never mistaken for the current one.

Such a bridge can add an optional bounded ZIP delivery binding and then call `writeReportBundle`
on the final canonical report. Archive inspection captures bytes once and validates member
headers, names, CRC, actual decompression limits and the complete mapping without extracting
files. `local-package-bound` means matching local package bytes; `delivery-verified` additionally
requires matching readback of the attachment as delivered. Covered and omitted members remain
listed; it is not a purchase or download receipt. Private product bytes and seller metadata stay
outside the public package.

The retained `diagnostic-pdf` is the exact PDF selected from the measured acquisition. Its hash
binds the checked input; its `delivery: "not-asserted"` prevents a separately produced native PDF
from borrowing page addresses. A host's own native print renderer is a different artifact, and a
green diagnostic render does not establish that PDF's layout.

## Existing Playwright page

`checkPage` observes a caller-owned, already prepared page. It does not navigate, authenticate,
resize, scroll, change network policy or close it. Pass route state through the actual page and name
the scenario; the adapter records current route, viewport, browser and screenshot identity.
`trust: "host-controlled-page"` and `networkPolicy: "host-owned"` explicitly retain the caller's
authority. Document text cannot authorize new network access.

The `web-geometry-v2` semantics (`PublicScreenReport` schema 2; readers accept Screen 1 and 2 as `ReadableScreenReport`) cover
unexpected horizontal overflow (HTML boxes; content inside an `<svg>` is not measured by
`scrollWidth`), content cut by rectangular clipping ancestors, SVG text extending past the SVG
viewport that clips it (`web/svg-text-overflows-viewport`; with `overflow: visible` the rule does not
apply), and the opt-in advisories `web/sibling-overlap`, `web/small-text` and `web/small-touch-target`. When
`output.screenshot` is `"full-page"`, targets across the full document height are measured in
`css-document-pixels`; viewport screenshots measure the visible viewport in `css-viewport-pixels`.
Named allowed scroll containers and intentional overlays retain reasons, match counts, and optional
`scope: "scenario" | "suite"` metadata. Hidden/off-viewport nodes and content that is not rendered
(the body of a closed `<details>`, contents of `content-visibility: hidden`, and contents that
`content-visibility: auto` leaves unpainted in the capture) are exclusions, not positive repairs;
inert/ARIA alone do not hide geometry. CSS Color 4 solid colors (`oklch()`, `oklab()`, `lab()`, `lch()`,
`hwb()`, `color(...)`) are parsed for alpha visibility; semi-transparent opacity (`0 < opacity < 1`),
`filter`, and `backdrop-filter` do not disqualify geometry rules, while an effective opacity of 0
(`opacity` and `filter: opacity()` multiplied along the ancestors) and SVG shapes without paint are
excluded as `target/not-visible`, text shortened by `text-overflow` or a line clamp as
`target/declared-truncation`. Shadow roots and frames that show content are not checked and prevent a clean claim (`screen-subtree-unsampled`), as do non-axis-aligned transforms, masks,
clip-paths, active animations (other than of shadows, box colours or background position),
capture drift (reported via `capture.driftDetails` after the bounded stabilization loop), font timeout,
and truncated inventory.

An example host reuses its existing authenticated end-to-end navigation, scenario fixtures and
viewports; its own overflow assertions keep running beside breaklint's diagnostics. A scenario
suite and reporter that enumerate the expected states before navigation keep missing, skipped or
aborted attempts visible. This is frontend evidence, not a backend correctness, operational-state
or usability claim.

A host production build records sorted source/config/lock file hashes. A generated build ID is compiled
into `<meta name="breaklint-build">`; sources are checked again after the build. Completed builds
record the compiled output inventory as a separate receipt: output-receipt version 1
(`.next/BUILD_ID` for Next.js) or framework-agnostic output-receipt version 2 (`buildId`, optional
`buildMarkerPath`, `files`, `filesSha256` for static, Vite, Astro, or custom builds). The fixed
`host-build-container` adapter
requires both `receiptPath` and `buildOutputReceiptPath`, and verifies current source bytes,
compiled output bytes, the page ID and the output ID the page renders
(`compiledOutputAttribute`; without it the binding stays `declared`; a version-2 receipt needs
`buildMarkerPath` for the page to be able to render its output ID) before/after capture. Preparing a build invalidates previous
receipts; only a successful, unchanged build creates completed receipts. Symlinked sources, receipt
paths and build outputs cannot obtain a verified binding.
The result is `verified-container-only`, method `build-bound-component-container`, for the named
component file. Editing source while an older build runs invalidates that association. JSX line
positions and component causes are not inferred.

## Evidence, repair and limits

`writeReportBundle(report, {outDir, evidenceDir})` writes canonical JSON, bounded untrusted AI context
and an offline HTML view. Current PNG/PDF bytes must match the report before links are emitted. A
crop/outline uses the same verified full-surface asset and names its coordinate system. Corrupt or
missing evidence remains visibly unavailable. The view neither runs scripts nor loads remote assets.

`compareReports(before, after, {revision:{repositoryRoot}})` returns new, persisting, resolved,
unmatchable and not-sufficiently-measured. Resolution needs the same provable logical target and a
positive compatible measurement of all parts, not merely no new finding. Actual Git ancestry is
checked for different commits; matching opaque revision labels are insufficient. See
[revision comparison](revision-comparison.md) for the closed identity and embedded-font boundary.

The comparison API still requires compatible checker versions and measurement contracts.
A separately bound 0.9.0/0.10.0 experiment on identical input bytes can show changed behavior;
it is not an API-compatible proof that a source repair resolved a target.

System/fallback font identity cannot currently prove a repair. Public-corpus renderer failures remain
explicit infrastructure/nonmeasurement, and rules remain uncalibrated. Additional chapters of the
same template do not establish independent corpus breadth. A short agent exercise does not measure
human time savings or a two-week field effect. No accepted-findings suppression, automatic repair,
universal crawler, native PDF source reconstruction or external trust-root service is introduced.
