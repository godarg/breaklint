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
 * Its author's id and every other address are then compared element by element (measure/snapshot.ts).
 *
 * WHAT IS REFUSED ON ITS OWN: a recorded note without its call, its place, all of its text, or
 * something of it that showed in the text and does not show in the footnote area. Paged.js leaves a note
 * out when its call stands on the last page and no room is left for it; it throws the second of two
 * notes with one reference away; the area cuts off a long address; and a rule such as `p a::after` no
 * longer reaches a note that has left its paragraph. Nothing else in the run would notice. So the note is
 * looked at twice with the same eyes: where it stands in the text, right before Paged.js moves it, and on
 * the finished pages. What its author hides in both places is no loss.
 *
 * NOT SEEN: backgrounds and borders, text inside an SVG, and where generated text ends in an element
 * that is a block.
 */

import type { InfraEvent } from "../core/types.ts";
import { FOOTNOTE_AREA_SELECTOR, PAGE_AREA_SELECTOR } from "./collector.ts";

/** Why a footnote is not whole. */
export const FOOTNOTE_FAULTS = ["text-lost", "clipped", "not-visible", "not-recognised"] as const;
export type FootnoteFault = (typeof FOOTNOTE_FAULTS)[number];

/** What the apparatus knows of a note before Paged.js moves it. */
export interface FootnoteRecord {
  /** The reference of Paged.js. */
  ref: string;
  /** Its text without blanks. */
  text: string;
  /** No other element has the reference. */
  unique: boolean;
  /** Paged.js drew the reference; the document did not bring it along. */
  drawn: boolean;
  /** One digit per character of `text`, 1 where it shows in its place in the text. Absent: all of it is taken to show. */
  visible?: string;
  /** What else shows there: images, table cells, generated text, by element. */
  boxes?: string;
}

/** Whitespace, soft hyphens and the hyphen Paged.js sets at a cut never decide whether text is there. */
const TEXT_KEY = `(value) => (value || "").replace(/[\\s\\u00ad\\u2011]+/gu, "")`;

/** The text of a note without the notes inside it: Paged.js makes each of those a footnote of its own. */
const TEXT_OF = `(node) => P.children(node).map((child) => P.nodeType(child) === 3 ? P.text(child)
          : P.nodeType(child) !== 1 || P.attr(child, "data-note") === "footnote" ? "" : textOf(child)).join("")`;

/**
 * A function expression: what shows of a note, given its parts and the footnote area each lies in, or
 * null while it stands in the text. `digits` has one character per character of its text: 1 shows, 0 is
 * hidden, c is cut off. The area and every element between it and the text cut off; a box may stick out by
 * the pixels Paged.js loses in rounding, one across and two down. Where a clip cannot be computed here,
 * the text counts as cut off, and as shown while it stands in the text.
 */
const SHOWN_SOURCE = `(parts, areaOf) => {
  const number = (value, fallback) => { const n = parseFloat(value); return Number.isFinite(n) ? n : fallback; };
  const EVERYWHERE = { x: -Infinity, y: -Infinity, right: Infinity, bottom: Infinity };
  const NOWHERE = { x: Infinity, y: Infinity, right: -Infinity, bottom: -Infinity };
  const placed = areaOf === null, shown = new Set(), cut = new Set();
  let digits = "";
  // The line box of a font can be far taller than its letters: beyond one em it is an empty rim.
  const inside = (r, clip, em) => {
    const rim = em > 0 ? Math.max(0, (r.height - em) / 2) : 0;
    return r.x >= clip.x - 1 && r.x + r.width <= clip.right + 1 && r.y + rim >= clip.y - 2 && r.y + r.height - rim <= clip.bottom + 2;
  };
  const within = (el, s, clip) => {
    if (s.display === "inline" || s.display === "contents") return clip;
    const positioned = s.position === "absolute" || s.position === "fixed";
    const shape = s.clipPath || "none", rect = positioned ? s.clip || "auto" : "auto";
    // The usual ways to leave a text to screen readers show nothing, here as there.
    if (/^inset\\((50|100)%\\)$/u.test(shape) || /^rect\\((\\S+), \\1, \\1, \\1\\)$/u.test(rect)) return NOWHERE;
    if (!placed && (shape !== "none" || rect !== "auto")) return NOWHERE;
    const cuts = (value) => (value || "visible") !== "visible" || /paint|strict|content/u.test(s.contain || "");
    const x = cuts(s.overflowX), y = cuts(s.overflowY);
    if (!x && !y) return clip;
    const b = P.rect(el), edge = (side) => number(s["border" + side + "Width"], 0);
    return { x: x ? Math.max(clip.x, b.x + edge("Left")) : clip.x, right: x ? Math.min(clip.right, b.x + b.width - edge("Right")) : clip.right,
      y: y ? Math.max(clip.y, b.y + edge("Top")) : clip.y, bottom: y ? Math.min(clip.bottom, b.y + b.height - edge("Bottom")) : clip.bottom };
  };
  const letters = (node, clip, seen, em) => {
    const value = P.text(node) || "", length = key(value).length;
    const rects = (from, to) => P.range(node, from, to).filter((r) => r.width > 0 && r.height > 0);
    const all = seen && length > 0 ? rects() : [];
    if (all.length === 0) return "0".repeat(length);
    if (all.every((r) => inside(r, clip, em))) return "1".repeat(length);
    // A character without a box of its own, such as an accent, goes with the one before it.
    let own = "", last = "c";
    for (let i = 0; i < value.length; i += 1) {
      if (!key(value[i])) continue;
      const boxes = rects(i, i + 1);
      if (boxes.length > 0) last = boxes.every((r) => inside(r, clip, em)) ? "1" : "c";
      own += last;
    }
    // In the text, only what shows nothing at all is hidden on purpose. What its author cuts short there counts
    // whole, so the note has to show all of it.
    return placed ? (own.includes("1") ? "1" : "0").repeat(length) : own;
  };
  // What is not displayed answers with no box at all, so it needs no test of its own.
  const look = (el, outer, hidden) => {
    const s = P.style(el, null), ref = P.attr(el, "data-ref"), tag = el.tagName.toUpperCase(), em = number(s.fontSize, 0);
    const gone = hidden || number(s.opacity, 1) <= 0 || (s.display !== "contents" && P.skipped(el) === true);
    const seen = !gone && s.visibility !== "hidden" && s.visibility !== "collapse";
    // In the text, a positioned element may escape what cuts off its parent, and then it shows.
    const clip = within(el, s, placed && (s.position === "absolute" || s.position === "fixed") ? EVERYWHERE : outer);
    const box = (name, height) => {
      const rects = seen ? P.rects(el) : [];
      if (rects.length > 0) (rects.every((r) => inside(r, outer, height)) ? shown : cut).add(name);
    };
    if (/^(IMG|SVG|CANVAS|VIDEO|IFRAME|OBJECT|EMBED|TD|TH)$/u.test(tag)) box(ref + " " + tag, 0);
    for (const pseudo of ["::before", "::after"]) {
      const made = P.style(el, pseudo) || {}, content = (made.content || "none").trim();
      if (/^(none|normal|""|'')$/u.test(content) || made.display === "none" || made.visibility === "hidden") continue;
      box(ref + " " + pseudo + " " + content, em);
    }
    if (tag === "SVG") { digits += "0".repeat(key(textOf(el)).length); return; }
    const skipped = s.contentVisibility === "hidden";
    for (const child of P.children(el)) {
      if (P.nodeType(child) === 3) digits += letters(child, clip, seen && !skipped, em);
      else if (P.nodeType(child) === 1 && P.attr(child, "data-note") !== "footnote") look(child, clip, gone || skipped);
    }
  };
  for (const part of parts) {
    let clip = EVERYWHERE;
    if (!placed) {
      const area = areaOf(part), b = P.rect(area), chain = [];
      clip = { x: b.left, y: b.top, right: b.right, bottom: b.bottom };
      for (let at = P.parent(part); at && at !== area; at = P.parent(at)) chain.unshift(at);
      for (const el of chain) clip = within(el, P.style(el, null), clip);
    }
    look(part, clip, false);
  }
  return { digits, shown: [...shown].filter((name) => !cut.has(name)), cut };
}`;

/**
 * Members of a Paged.js handler class. `beforeParsed` runs before the parser draws the references,
 * `afterParsed` after Paged.js has marked the notes and before it lays out anything. Paged.js moves a
 * note in its own `renderNode` hook, so the hook that looks at it in the text goes before that one.
 */
export function footnoteRecorderSource(capability: string): string {
  return `constructor(chunker, polisher, caller) {
        super(chunker, polisher, caller);
        this.placedFootnotes = new Map();
        chunker.hooks.renderNode.hooks.unshift((node, source) => { this.seeFootnotes(node, source); });
      }
      beforeParsed(content) {
        this.authoredRefs = P.all(content, "[data-ref]").map((el) => P.attr(el, "data-ref"));
      }
      afterParsed(parsed) {
        const NOTE = '[data-note="footnote"]', key = ${TEXT_KEY};
        const times = new Map();
        for (const el of P.all(parsed, "[data-ref]")) times.set(P.attr(el, "data-ref"), (times.get(P.attr(el, "data-ref")) || 0) + 1);
        const textOf = ${TEXT_OF};
        const notes = P.all(parsed, NOTE).map((note) => {
          const ref = P.attr(note, "data-ref"), unique = times.get(ref) === 1;
          return { ref, text: key(textOf(note)), unique, drawn: unique && !this.authoredRefs.includes(ref) };
        });
        for (const note of notes) this.placedFootnotes.set(note.ref, note);
        P.recordFootnotes(${JSON.stringify(capability)}, notes);
      }
      seeFootnotes(node, source) {
        if (this.placedFootnotes.size === 0 || P.nodeType(node) !== 1) return;
        const NOTE = '[data-note="footnote"]', key = ${TEXT_KEY};
        const textOf = ${TEXT_OF};
        const see = ${SHOWN_SOURCE};
        for (const note of P.closest(node, NOTE) === node ? [node, ...P.all(node, NOTE)] : P.all(node, NOTE)) {
          const record = this.placedFootnotes.get(P.attr(note, "data-ref"));
          if (!record) continue;
          let seen = see([note], null);
          // Paged.js places a block empty and fills it in the footnote area: a whole copy answers for it.
          // It stands there for this one look and asks for no file.
          if (note === node && source && P.children(note).length === 0 && P.children(source).length > 0) {
            const copy = source.cloneNode(true);
            for (const el of P.all(copy, "[src],[srcset],[data],[poster]")) for (const name of ["src", "srcset", "data", "poster"]) el.removeAttribute(name);
            P.append(P.parent(note), copy);
            seen = see([copy], null);
            P.remove(copy);
          }
          if (seen.digits.length !== record.text.length) continue;
          record.visible = seen.digits;
          record.boxes = seen.shown.join("\\u0000");
        }
      }`;
}

/**
 * A function expression: the calls and notes that are whole, each with a name that is the same in every
 * run, and the faults of those that are not. `names` maps the element, so no attribute can claim to be one.
 */
export const FOOTNOTE_PAIRS_SOURCE = `(P) => {
  const names = new Map(), faults = [];
  const recorded = P.footnotes();
  if (recorded.length === 0) return { names, faults };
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
  const areaOf = (el) => P.closest(el, ${JSON.stringify(FOOTNOTE_AREA_SELECTOR)});
  const see = ${SHOWN_SOURCE};
  recorded.forEach(({ ref, text, unique, drawn, visible, boxes }, index) => {
    const call = callsOf(ref), parts = partsOf(ref), id = "note-" + ref;
    const fault = () => {
      // Paged.js keeps one note per reference and page. Which of two is gone cannot be told by it.
      if (!unique) return "not-recognised";
      // A note Paged.js left where it stood, inside another one, is on the page and not a footnote.
      if (parts.length === 0 && notesOf(ref).length > 0) return "not-recognised";
      if (key(parts.map(textOf).join("")) !== text) return "text-lost";
      if (call.length !== 1 || call[0].tagName !== "A" || P.attr(call[0], "data-ref") !== ref ||
          P.attr(call[0], "href") !== "#" + id || P.closest(call[0], ${JSON.stringify(PAGE_AREA_SELECTOR)}) === null) return "not-recognised";
      if (parts.length === 0 || named(id).length !== parts.length || notesOf(ref).length !== parts.length) return "not-recognised";
      let page = pageOf(call[0]) - 1;
      for (let i = 0; i < parts.length; i += 1) {
        const part = parts[i];
        if (P.attr(part, "id") !== id || P.attr(part, "data-ref") !== ref || P.attr(part, "data-note") !== "footnote" ||
            areaOf(part) === null || pageOf(part) <= page || P.attr(part, "data-split-from") !== (i > 0 ? ref : null)) return "not-recognised";
        page = pageOf(part);
      }
      const now = see(parts, areaOf), had = (boxes || "").split("\\u0000").filter(Boolean);
      let lost = null;
      for (let i = 0; i < text.length; i += 1) {
        if ((visible === undefined || visible[i] === "1") && now.digits[i] !== "1") { if (now.digits[i] === "c") return "clipped"; lost = "not-visible"; }
      }
      for (const name of had) if (!now.shown.includes(name)) { if (now.cut.has(name)) return "clipped"; lost = "not-visible"; }
      return lost;
    };
    const found = fault();
    if (found !== null) faults.push(found);
    else if (drawn) for (const el of [call[0], ...parts]) names.set(el, "footnote " + index);
  });
  return { names, faults };
}`;

const FAULT_TEXT: Readonly<Record<FootnoteFault, string>> = {
  "text-lost": "Paged.js left out its text or part of it",
  "clipped": "its content does not fit into the footnote area of the page and is cut off there",
  "not-visible": "something of it shows in the text and not in the footnote area",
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
