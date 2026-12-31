/**
 * Paged.js footnotes (`float: footnote`), told by what the paginator did and not by how an address looks.
 *
 * WHAT PAGED.JS 0.4.3 DOES (chunker/parser.js, modules/paged-media/footnotes.js). Its parser gives every
 * element of the source a random `data-ref`, R, new in every run. A note it lays out is moved into the
 * footnote area of the page and gets `data-footnote-marker="R"` and `id="note-R"`, which replaces an id
 * of the author. In the note's old place stands a call, `<a data-footnote-call="R" data-ref="R"
 * href="#note-R">`. A note that does not fit is cut; the rest goes to the next page with the same
 * attributes and `data-split-from="R"`. So the link of every footnote differs between two runs of one
 * document, and the paired control run (contract §10.5) read that as a changed resource: exit 3.
 *
 * WHAT IS TAKEN OUT OF THAT COMPARISON: only the link of a call whose R the paginator itself drew for a
 * note it recorded, and only when call and note are found whole. R is recorded inside Paged.js, between
 * its parser and its layout, and an R the document brought along does not count. A link the author or a
 * script wrote has no recorded R, whatever it looks like; a call whose link no longer names its own note
 * is not whole. Both are compared as they stand, and one that differs between the runs still ends with
 * exit 3.
 *
 * WHAT IS REFUSED ON ITS OWN: a recorded note without its call, its place or all of its text. Paged.js
 * leaves a note out when its call stands on the last page and no room is left for it, and nothing else
 * in the run would notice.
 */

import type { InfraEvent } from "../core/types.ts";
import { PAGE_AREA_SELECTOR } from "./collector.ts";

/** Why a footnote is not whole. */
export const FOOTNOTE_FAULTS = ["text-lost", "clipped", "not-recognised"] as const;
export type FootnoteFault = (typeof FOOTNOTE_FAULTS)[number];

/** Where Paged.js puts the notes of a page. */
export const FOOTNOTE_AREA_SELECTOR = `${PAGE_AREA_SELECTOR} > .pagedjs_footnote_area`;

/** A note there, whole or a part of one. */
export const FOOTNOTE_NOTE_SELECTOR = `${FOOTNOTE_AREA_SELECTOR} [data-note="footnote"]`;

/** Whitespace, soft hyphens and the hyphen Paged.js sets at a cut never decide whether text is there. */
const TEXT_KEY = `(value) => (value || "").replace(/[\\s\\u00ad\\u2011]+/gu, "")`;

/** The text of a note without the notes inside it: Paged.js makes each of those a footnote of its own. */
const TEXT_OF = `(node) => P.children(node).map((child) => P.nodeType(child) === 3 ? P.text(child)
          : P.nodeType(child) !== 1 || P.attr(child, "data-note") === "footnote" ? "" : textOf(child)).join("")`;

/**
 * Two members of a Paged.js handler class. `beforeParsed` runs before the parser draws the references,
 * `afterParsed` after Paged.js has marked the notes and before it lays out anything.
 */
export function footnoteRecorderSource(capability: string): string {
  return `beforeParsed(content) {
        this.authoredRefs = P.all(content, "[data-ref]").map((el) => P.attr(el, "data-ref"));
      }
      afterParsed(parsed) {
        const NOTE = '[data-note="footnote"]', key = ${TEXT_KEY};
        const times = new Map();
        for (const el of P.all(parsed, "[data-ref]")) times.set(P.attr(el, "data-ref"), (times.get(P.attr(el, "data-ref")) || 0) + 1);
        const textOf = ${TEXT_OF};
        P.recordFootnotes(${JSON.stringify(capability)}, P.all(parsed, NOTE).map((note) => {
          const ref = P.attr(note, "data-ref"), unique = times.get(ref) === 1;
          return { ref, text: key(textOf(note)), unique, drawn: unique && !this.authoredRefs.includes(ref) };
        }));
      }`;
}

/**
 * A function expression: the calls that are whole, each with a name that is the same in every run, and
 * the faults of the notes that are not. `calls` maps the element, so no attribute can claim to be one.
 */
export const FOOTNOTE_PAIRS_SOURCE = `(P) => {
  const calls = new Map(), faults = [];
  const recorded = P.footnotes();
  if (recorded.length === 0) return { calls, faults };
  const key = ${TEXT_KEY}, textOf = ${TEXT_OF};
  const pages = P.all(document, ".pagedjs_page");
  const pageOf = (el) => pages.indexOf(P.closest(el, ".pagedjs_page"));
  const byRef = (selector, name) => {
    const groups = new Map();
    for (const el of P.all(document, selector)) {
      const ref = P.attr(el, name);
      if (groups.has(ref)) groups.get(ref).push(el); else groups.set(ref, [el]);
    }
    return (ref) => groups.get(ref) || [];
  };
  const callsOf = byRef("[data-footnote-call]", "data-footnote-call");
  const partsOf = byRef("[data-footnote-marker]", "data-footnote-marker");
  const notesOf = byRef('[data-note="footnote"]', "data-ref");
  const named = byRef('[id^="note-"]', "id");
  const textRects = (el, out) => {
    for (const child of P.children(el)) {
      if (P.nodeType(child) === 3) { if (key(P.text(child))) out.push(...P.range(child)); }
      else if (P.nodeType(child) === 1) textRects(child, out);
    }
    return out;
  };
  recorded.forEach(({ ref, text, unique, drawn }, index) => {
    if (!unique) return;
    const call = callsOf(ref), parts = partsOf(ref), id = "note-" + ref;
    const fault = () => {
      // A note Paged.js left where it stood, inside another one, is on the page and not a footnote.
      if (parts.length === 0 && notesOf(ref).length > 0) return "not-recognised";
      if (key(parts.map(textOf).join("")) !== text) return "text-lost";
      if (call.length !== 1 || call[0].tagName !== "A" || P.attr(call[0], "data-ref") !== ref ||
          P.attr(call[0], "href") !== "#" + id || P.closest(call[0], ${JSON.stringify(PAGE_AREA_SELECTOR)}) === null) return "not-recognised";
      if (parts.length === 0 || named(id).length !== parts.length) return "not-recognised";
      let page = pageOf(call[0]) - 1;
      for (let i = 0; i < parts.length; i += 1) {
        const part = parts[i], area = P.closest(part, ${JSON.stringify(FOOTNOTE_AREA_SELECTOR)});
        if (P.attr(part, "id") !== id || P.attr(part, "data-ref") !== ref || P.attr(part, "data-note") !== "footnote" ||
            area === null || pageOf(part) <= page || (i > 0 && P.attr(part, "data-split-from") !== ref)) return "not-recognised";
        page = pageOf(part);
        // The area cuts off what does not fit into it.
        const room = P.rect(area);
        for (const r of textRects(part, [])) {
          if (r.width > 0 && r.height > 0 && (r.x + r.width / 2 < room.left || r.x + r.width / 2 > room.right ||
              r.y + r.height / 2 < room.top || r.y + r.height / 2 > room.bottom)) return "clipped";
        }
      }
      return null;
    };
    const found = fault();
    if (found !== null) faults.push(found);
    else if (drawn) calls.set(call[0], "footnote " + index + " on page " + pageOf(call[0]) + " to " + parts.map(pageOf).join("+"));
  });
  return { calls, faults };
}`;

const FAULT_TEXT: Readonly<Record<FootnoteFault, string>> = {
  "text-lost": "Paged.js left out its text or part of it",
  "clipped": "its text does not fit into the footnote area of the page and is cut off there",
  "not-recognised": "its number and its text do not belong together the way Paged.js joins them",
};

/** The refusal for footnotes that are not whole, or null. */
export function footnoteEvent(faults: readonly FootnoteFault[]): InfraEvent | null {
  if (faults.length === 0) return null;
  const parts = FOOTNOTE_FAULTS.map((fault) => ({ fault, count: faults.filter((found) => found === fault).length })).filter(({ count }) => count > 0);
  return {
    kind: "source-layout-unsupported",
    detail: `the PDF does not carry every footnote whole: ${parts.map(({ fault, count }) => `${count} time${count === 1 ? "" : "s"} ${FAULT_TEXT[fault]}`).join("; ")}`,
    measured: { stage: "footnotes", ...Object.fromEntries(parts.map(({ fault, count }) => [fault, count])) },
  };
}
