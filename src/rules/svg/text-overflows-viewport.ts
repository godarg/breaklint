import { defineRule } from "../../core/rule.ts";
import { declined, exceedsRounding, makeFinding, num, targetEvaluation } from "../shared.ts";
import { SNAPSHOT_ROUNDING_PX, SVG_INK_RESOLUTION_PX } from "../../core/enums.ts";
import type { Box } from "../../core/types.ts";

/**
 * svg/text-overflows-viewport — a `<text>` sits outside the SVG's viewport and is clipped away.
 *
 * The second of the two rules that carry `error`, and for the same kind of reason as the first:
 * two directly measured boxes and a structural boundary. What lies outside the viewport is not
 * drawn. There is no threshold to choose.
 *
 * Both boxes are CTM-normalised before they are compared. `getBBox()` returns *local*
 * coordinates; measured on a transformed group, local (60, 0) is absolute (284.57, 70.78) — an
 * error of 235.46 px. Comparing a local box against an absolute viewport is not an approximation,
 * it is a different measurement.
 *
 * `getBBox()` is the box of the font, with room below the baseline that "TOTAL" leaves empty. Where
 * that box leaves the viewport and the collector knows what the glyphs cover, the glyphs decide.
 *
 * The exemption matters as much as the rule: with `overflow: visible` on the SVG, the text *is*
 * drawn, and the rule declines rather than reports.
 */
export const textOverflowsViewport = defineRule(
  {
    id: "svg/text-overflows-viewport",
    severity: "error",
    proofSource: "A",
    calibrated: false,
    experimental: false,
    unit: "px",
    defaultOptions: { maxOvershootPx: 0 },
    summary: "A text element lies outside the viewport of its SVG and is not drawn.",
    // The collector emits `env/svg-too-many-text-targets` at SVG level, `env/svg-ctm-unavailable`
    // per target and `env/svg-overflow-visible` for a viewport that does not clip. The first two
    // in the list come from externally supplied snapshot projections rather than from a real run
    // — M3-0 executes this rule over receipt-bound records — and dropping them made that suite
    // fail with exactly the undeclared-decline crash this list exists to prevent.
    declines: [
      "env/svg-not-inline",
      "env/svg-no-text",
      "env/svg-overflow-visible",
      "env/svg-too-many-text-targets",
      "env/svg-ctm-unavailable",
      "env/svg-viewport-geometry-unsupported",
      "env/svg-painted-bounds-unsupported",
      "env/target-outside-page",
    ],
    remediation: {
      advice:
        "Text rendered inside an SVG extends outside the SVG viewport bounds and is clipped. Enlarge the 'viewBox', or the 'width' or 'height' of an SVG that has none (with a 'viewBox', enlarging both only scales the drawing), or move the <text> with 'x', 'y' or 'text-anchor'. 'overflow: visible' on every SVG around the text also clears the finding, but it does not move the text: no viewport then clips it, the target becomes non-applicable and this rule stops measuring it. That fits only where the overflow is intended.",
      // One pair per suggestion: tests/fixtures/advice, judged by tests/live/advice-pairs.test.ts.
      tested: true,
    },
  },
  (snapshot, ctx) => {
    const findings = [];
    const notMeasured = [];
    const evaluations = [];
    let candidates = 0;
    let measured = 0;

    for (const svg of snapshot.svg) {
      const targets = svg.texts.length;
      const potentialTargets = Math.max(
        targets + svg.unreadableTargets + svg.unsupportedTargets,
        svg.textTargetCount - svg.notRenderedTargets,
        svg.measurable ? 0 : 1,
      );

      // What cuts this SVG's text: its own viewport and those of the SVGs around it, as far as they
      // clip. A snapshot before this was recorded knows only the SVG itself.
      const clip = svg.clipScreen !== undefined ? svg.clipScreen : /\bvisible\b/u.test(svg.overflow) ? null : svg.viewportScreen;
      const overflowVisible = clip === null;
      // Text that did not render is explicitly outside this rule's observable target set. Keep
      // the unknown count visible so removing/hiding text cannot resemble a visible repair.
      if (svg.notRenderedTargets > 0) {
        evaluations.push(targetEvaluation({
          ruleId: "svg/text-overflows-viewport", keyType: "svg-text", nodeKey: svg.nodeKey, sid: null,
          occurrenceKey: "unaddressable-rest:not-rendered", targetCount: svg.notRenderedTargets,
          status: "excluded", countsTowardCoverage: false, reason: "rule/svg-target-not-rendered",
          measurements: [
            { name: "svg-overflow-visible", value: overflowVisible, unit: null, operator: "=", threshold: true },
            { name: "svg-text-rendered", value: false, unit: null, operator: "=", threshold: true },
          ], connective: "all", violated: null,
        }));
      }
      // With overflow visible here and around it no viewport clips the text, so this rule's
      // question does not arise. Decide that before asking whether target paint or viewport
      // geometry was measurable: neither can change this non-applicability fact.
      if (overflowVisible) {
        if (potentialTargets > 0) {
          candidates += potentialTargets;
          notMeasured.push(
            declined({
              scope: "svg",
              ruleId: "svg/text-overflows-viewport",
              reason: "env/svg-overflow-visible",
              count: potentialTargets,
            }),
          );
          for (const [textIndex, text] of svg.texts.entries()) evaluations.push(targetEvaluation({ ruleId: "svg/text-overflows-viewport", keyType: "svg-text", nodeKey: svg.nodeKey, sid: text.sourceAddressKey ?? null, occurrenceKey: `${svg.nodeKey}:${textIndex}`, boxScreen: text.boxScreen, status: "not-applicable", reason: "env/svg-overflow-visible", measurements: [
            { name: "svg-overflow-visible", value: true, unit: null, operator: "=", threshold: true },
            { name: "svg-text-rendered", value: true, unit: null, operator: "=", threshold: true },
          ], connective: "all", violated: null }));
          const unaddressable = potentialTargets - svg.texts.length;
          if (unaddressable > 0) evaluations.push(targetEvaluation({ ruleId: "svg/text-overflows-viewport", keyType: "svg-text", nodeKey: svg.nodeKey, sid: null, occurrenceKey: "unaddressable-rest:overflow-visible", targetCount: unaddressable, status: "not-applicable", reason: "env/svg-overflow-visible", measurements: [
            { name: "svg-overflow-visible", value: true, unit: null, operator: "=", threshold: true },
            { name: "svg-text-rendered", value: true, unit: null, operator: "=", threshold: true },
          ], connective: "all", violated: null }));
        }
        continue;
      }

      // A whole SVG is unmeasurable when the target limit is exceeded or its viewport cannot be
      // represented by the collected rectangle. Paint-complex and unreadable targets remain
      // per-target declines, because throwing away thirty-nine sound boxes over one difficult
      // target would lose useful evidence without making the run any safer.
      if (!svg.measurable) {
        const unjudged = potentialTargets;
        candidates += unjudged;
        notMeasured.push(
          declined({
            scope: "svg",
            ruleId: "svg/text-overflows-viewport",
            reason: svg.reason ?? "env/svg-not-inline",
            count: unjudged,
          }),
        );
        evaluations.push(targetEvaluation({ ruleId: "svg/text-overflows-viewport", keyType: "svg-text", nodeKey: svg.nodeKey, sid: null, occurrenceKey: "unaddressable-rest:whole-svg", targetCount: unjudged, status: "not-measured", reason: svg.reason ?? "env/svg-not-inline" }));
        continue;
      }

      // Laid out but unreadable: a measurement this rule owed and did not deliver. It counts, and
      // it is the reason exit 4 exists. Targets the browser never laid out are not here at all —
      // they are `notRenderedTargets`, and a `<text>` in `<defs>` is not a target of a rule about
      // what the viewport clips away.
      if (svg.unreadableTargets > 0) {
        candidates += svg.unreadableTargets;
        notMeasured.push(
          declined({
            scope: "svgText",
            ruleId: "svg/text-overflows-viewport",
            reason: "env/svg-ctm-unavailable",
            count: svg.unreadableTargets,
          }),
        );
        evaluations.push(targetEvaluation({ ruleId: "svg/text-overflows-viewport", keyType: "svg-text", nodeKey: svg.nodeKey, sid: null, occurrenceKey: "unaddressable-rest:ctm", targetCount: svg.unreadableTargets, status: "not-measured", reason: "env/svg-ctm-unavailable" }));
      }

      // `getBBox()` deliberately excludes several ways SVG changes painted geometry. The
      // collector counts those targets separately (including text instantiated through `<use>`),
      // so they cannot disappear from this error rule's coverage or be judged against a box that
      // describes different ink.
      if (svg.unsupportedTargets > 0) {
        candidates += svg.unsupportedTargets;
        notMeasured.push(
          declined({
            scope: "svgText",
            ruleId: "svg/text-overflows-viewport",
            reason: "env/svg-painted-bounds-unsupported",
            count: svg.unsupportedTargets,
          }),
        );
        evaluations.push(targetEvaluation({ ruleId: "svg/text-overflows-viewport", keyType: "svg-text", nodeKey: svg.nodeKey, sid: null, occurrenceKey: "unaddressable-rest:painted-bounds", targetCount: svg.unsupportedTargets, status: "not-measured", reason: "env/svg-painted-bounds-unsupported" }));
      }

      if (targets === 0) continue;
      candidates += targets;
      // The collector sets `textTargetsCapped` together with `measurable: false`, so a real run
      // never reaches this branch. It stays because the rule also runs over externally supplied
      // snapshot projections (M3-0), where the two fields can disagree — and a capped SVG that
      // arrives marked measurable would otherwise be measured silently on whatever subset of its
      // targets came with it.
      if (svg.textTargetsCapped) {
        notMeasured.push(
          declined({
            scope: "svgText",
            ruleId: "svg/text-overflows-viewport",
            reason: "env/svg-too-many-text-targets",
            count: targets,
          }),
        );
        for (const [textIndex, text] of svg.texts.entries()) evaluations.push(targetEvaluation({ ruleId: "svg/text-overflows-viewport", keyType: "svg-text", nodeKey: svg.nodeKey, sid: text.sourceAddressKey ?? null, occurrenceKey: `${svg.nodeKey}:${textIndex}`, boxScreen: text.boxScreen, status: "not-measured", reason: "env/svg-too-many-text-targets" }));
        continue;
      }
      measured += targets;

      const vp = clip;
      const permitted = num(ctx.options.maxOvershootPx, 0);
      for (const [textIndex, text] of svg.texts.entries()) {
        const b = text.boxScreen;
        // In the two decimals the snapshot holds: the sums of doubles below carry further digits.
        const beyond = (box: Box) => Number(Math.max(
          vp.x - box.x,
          vp.y - box.y,
          box.x + box.width - (vp.x + vp.width),
          box.y + box.height - (vp.y + vp.height),
        ).toFixed(2));
        const fontOvershoot = beyond(b);
        const fontLeaves = exceedsRounding(fontOvershoot, permitted, 2);
        const inkOvershoot = fontLeaves && text.inkScreen !== undefined ? beyond(text.inkScreen) : null;
        const overshoot = inkOvershoot ?? fontOvershoot;
        const violated = fontLeaves && (inkOvershoot === null || inkOvershoot > permitted + SVG_INK_RESOLUTION_PX);
        evaluations.push(targetEvaluation({ ruleId: "svg/text-overflows-viewport", keyType: "svg-text", nodeKey: svg.nodeKey, sid: text.sourceAddressKey ?? null, occurrenceKey: `${svg.nodeKey}:${textIndex}`, boxScreen: b, status: "measured", measurements: [
          { name: "viewport-overshoot", value: fontOvershoot, unit: "px", operator: ">", threshold: permitted + SNAPSHOT_ROUNDING_PX },
          ...(inkOvershoot === null ? [] : [{ name: "ink-overshoot", value: inkOvershoot, unit: "px" as const, operator: ">" as const, threshold: permitted + SVG_INK_RESOLUTION_PX }]),
        ], ...(inkOvershoot === null ? {} : { connective: "all" as const }), violated }));
        // The two boxes come from different APIs — the viewport from getBoundingClientRect, the
        // target from CTM-transformed getBBox corners — and the collector stores both rounded to
        // two decimals. Each value therefore carries up to 0.005 px of rounding, and a difference
        // of two of them up to 0.01. SNAPSHOT_ROUNDING_PX is that granularity, read off the
        // collector rather than chosen: it is what the stored numbers cannot resolve, not a
        // tolerance somebody picked, and it does not make the threshold configurable.
        //
        // Measured on the sharpest constructible case — textLength set to the full width of the
        // viewBox, so the box ends on the edge by construction — the difference came out at
        // exactly 0, so this guard changes no verdict in the corpus. It is here because "0.01 px
        // outside" is not a statement this data can support.
        if (!violated) continue;

        findings.push(
          makeFinding({
            ctx,
            ruleId: "svg/text-overflows-viewport",
            severity: "error",
            message:
              `This text extends ${overshoot.toFixed(2)} px beyond the ${/\bvisible\b/u.test(svg.overflow) ? "viewport of an SVG around its own" : "SVG viewport"} and is not ` +
              `drawn. Coordinates are normalised through getScreenCTM().`,
            page: svg.page,
            keyType: "svg-text",
            key: text.svgTextKey,
            nodeKey: svg.nodeKey,
            sid: text.sourceAddressKey ?? null,
            boxScreen: b,
            source: text.sourceAddressKey ? snapshot.source.map[text.sourceAddressKey] ?? null : null,
            value: overshoot,
            threshold: permitted,
            unit: "px",
            proofSource: "A",
            // Two identical labels without an `id` share one content-derived identity. Which of
            // them is meant is not a well-formed question; the finding says the group is larger
            // than one instead of inventing a distinction from their order.
            ambiguity: text.ambiguityGroupSize > 1
              ? { groupSize: text.ambiguityGroupSize, resolvable: false }
              : null,
          }),
        );
      }
    }
    return { findings, candidates, measured, notMeasured, evaluations };
  },
);
