import { defineRule } from "../../core/rule.ts";
import { resourceKey } from "../../core/fingerprint.ts";
import { makeFinding, targetEvaluation } from "../shared.ts";

/**
 * artifact/local-uri — a reference that only resolves on the machine that built the document.
 *
 * A warning, and the downgrade is deliberate. An earlier version claimed proof class A, which
 * demands a *geometric* invariant between two measured quantities. A URI scheme is not a
 * geometric quantity, and a local reference can be intentional. Proof class C — a resolution
 * invariant — describes exactly what this rule would need, and no spike supports it. A proof
 * class that exists only on paper is not a proof, so the rule warns.
 *
 * What it reads matters more than what it decides. It reads `uriRefs`, which holds every
 * URI-bearing attribute and every CSS `url()` from the DOM and the CSSOM — *whether or not the
 * browser fetched it*. Reading the list of requested resources instead would miss a `srcset`
 * candidate the browser never chose and a rule that never applied, and those are precisely the
 * references that survive to bite someone later.
 */
export const localUri = defineRule(
  {
    id: "artifact/local-uri",
    severity: "warn",
    proofSource: null,
    calibrated: false,
    experimental: false,
    unit: "occurrences",
    defaultOptions: { maxOccurrences: 0 },
    summary: "A file: URI or a Windows drive or network path remains in the artefact.",
    declines: [],
    remediation: {
      advice:
        "A resource points to a 'file:' URI, a path on a Windows drive ('C:') or on a Windows network share, inside the project or not. A path starting with '/' is not reported: it can be a normal link on a web server. For a link, use an absolute URL on the host the document is published from: a relative link in a PDF leads to where it was printed. For a file the page loads, use a relative URL or embed the asset directly (e.g. a data URI for a small image).",
      // One pair per suggestion: tests/fixtures/advice, judged by tests/live/advice-pairs.test.ts.
      tested: true,
    },
  },
  (snapshot, ctx) => {
    const findings = [];
    const evaluations = [];
    let candidates = 0;
    let measured = 0;

    const permitted = Number(ctx.options.maxOccurrences ?? 0);
    let seen = 0;
    for (const [refIndex, ref] of snapshot.uriRefs.entries()) {
      candidates += 1;
      measured += 1;

      const scheme = ref.scheme.toLowerCase();
      // Before the scheme: a URL parser reads the drive letter as a scheme and finds none in a share.
      const raw = ref.rawValue.trim();
      const isNetworkShare = /^\\\\[^\\/]+[\\/]/u.test(raw) || (scheme === "file" && /^file:\/\/[^/]/u.test(ref.resolvedUri));
      const isWindowsPath = isNetworkShare || /^[A-Za-z]:[\\/]/u.test(raw);
      // A data: URI carries its own content; a relative path travels with the document. A path that
      // starts with one slash can be a normal link on a web server.
      if (!isWindowsPath && (scheme === "data" || scheme === "")) {
        evaluations.push(targetEvaluation({ ruleId: "artifact/local-uri", keyType: "resource", nodeKey: ref.nodeKey, sid: null, occurrenceKey: String(refIndex), status: "measured", measurements: [{ name: "is-local-uri", value: false, unit: null, operator: "=", threshold: true }, { name: "local-uri-occurrence-index", value: seen, unit: "occurrences", operator: ">", threshold: permitted }], connective: "all", violated: false }));
        continue;
      }
      const local = scheme === "file" || isWindowsPath;
      if (local) seen += 1;
      evaluations.push(targetEvaluation({ ruleId: "artifact/local-uri", keyType: "resource", nodeKey: ref.nodeKey, sid: null, occurrenceKey: String(refIndex), status: "measured", measurements: [{ name: "is-local-uri", value: local, unit: null, operator: "=", threshold: true }, { name: "local-uri-occurrence-index", value: seen, unit: "occurrences", operator: ">", threshold: permitted }], connective: "all", violated: local && seen > permitted }));
      if (!local || seen <= permitted) continue;

      findings.push(
        makeFinding({
          ctx,
          ruleId: "artifact/local-uri",
          severity: "warn",
          message:
            `occurrences: ${seen} (permitted: ${permitted}). ${ref.attribute}="${ref.rawValue}" resolves only on ` +
            (isNetworkShare ? `the network that has this share` : `the machine that produced this document`) +
            (ref.requested ? "." : " and was never fetched, so no load error revealed it.") +
            ` Heuristic: a local reference can be deliberate.`,
          page: 1,
          keyType: "resource",
          key: resourceKey(ref.resolvedUri),
          nodeKey: ref.nodeKey,
          sid: null,
          source: null,
          value: seen,
          threshold: permitted,
          unit: "occurrences",
        }),
      );
    }
    return { findings, candidates, measured, notMeasured: [], evaluations };
  },
);
