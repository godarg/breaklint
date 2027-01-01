# `artifact/local-uri`

| | |
|---|---|
| severity | warn |
| threshold | occurrences: 0 permitted |
| proof source | — |
| calibrated | **no** |

## What is checked

A `file:` URI, or a path on a Windows drive or network share, remains in the artefact.

## Why

**Downgraded from `error`.** An earlier version claimed proof class A, which demands a *geometric* invariant between two measured quantities; a URI scheme is not one, and a local reference can be intentional. Proof class C — a resolution invariant — describes what this rule would need, and no spike supports it. A proof class that exists only on paper is not a proof.

<!-- begin generated basis: artifact/local-uri -->
**Basis.** Follows from the file URI standard: only the machine an address belongs to can be relied on to resolve it. The standard does not forbid such addresses. **Limit.** Zero is breaklint's choice, as is treating drive and network paths alike; a local address can be intended. **Sources.** [RFC 8089, §3](https://www.rfc-editor.org/rfc/rfc8089.txt).
<!-- end generated basis: artifact/local-uri -->

## Limits and known false alarms

Reads `uriRefs`, which holds every URI-bearing attribute and every CSS `url()` from DOM and CSSOM **whether or not the browser fetched it**. Reading the loaded-resource list instead would miss a `srcset` candidate the browser never chose and a rule that never applied — precisely the references that survive to bite someone later.

`data:` URIs and relative paths are not local URIs. A path starting with `/` is not reported: it can
be a normal link on a web server. A relative link is not reported either, though in a PDF it leads to
where the document was printed.

## Calibration

`calibrated: false`. The threshold has not been fitted to a corpus of real documents with
human-checked truth; no such corpus exists for this project. Every finding says so, and the
report says so in `measurement.calibrated`. That is the honest state, not a defect — but it is
also why this rule ships with the severity it has.

<!-- begin generated model panel: artifact/local-uri -->
**Model panel** (0.12.0): not observed; no finding in the panel corpus. Not a calibration: [method](../model-panel.md).
<!-- end generated model panel: artifact/local-uri -->

## Remediation

<!-- begin generated remediation: artifact/local-uri -->
A resource points to a 'file:' URI, a path on a Windows drive ('C:') or on a Windows network share, inside the project or not. A path starting with '/' is not reported: it can be a normal link on a web server. For a link, use an absolute URL on the host the document is published from: a relative link in a PDF leads to where it was printed. For a file the page loads, use a relative URL or embed the asset directly (e.g. a data URI for a small image).
<!-- end generated remediation: artifact/local-uri -->

## Examples

### Firing case (trigger)

```html
<p>
  <a href="file:///example/project/notes.txt">Local document notes</a>
</p>
```

### Non-firing case (remedied)

```html
<p>
  <a href="https://example.org/notes.txt">Published document notes</a>
</p>
```

