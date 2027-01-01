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
 * WHAT IS REFUSED ON ITS OWN: a recorded note without its call, its place, its number, all of its text
 * once, a number that is that of another note, or something of it that showed in the text and does not show in the footnote area. Paged.js leaves
 * a note out when its call stands on the last page and no room is left for it, or prints it twice; it
 * throws the second of two notes with one reference away; the area cuts off a long address, and the number
 * of a note with `list-style-position: outside`; and a rule such as `p a::after` no longer reaches a note
 * that has left its paragraph. Nothing else in the run would notice. So the note is looked at twice with
 * the same eyes: where it stands in the text, right before Paged.js moves it, and on the finished pages.
 * What its author hides in both places is no loss.
 *
 * NOT SEEN: backgrounds and borders; text inside an SVG; where generated text ends in an element that is a
 * block; what a mask, a filter other than `opacity(0)`, a cover, a tiny size or a colour close to the one below it hides;
 * form fields; and a number its author took away with another `display`, gave the colour of the paper, or made
 * with `::before` and hung outside the area.
 */

import type { InfraEvent } from "../core/types.ts";
import { FOOTNOTE_AREA_SELECTOR, PAGE_AREA_SELECTOR } from "./collector.ts";

/** Why a footnote is not whole. */
export const FOOTNOTE_FAULTS = ["text-lost", "text-twice", "clipped", "number-clipped", "number-unmeasured", "number-wrong", "not-visible", "not-recognised"] as const;
export type FootnoteFault = (typeof FOOTNOTE_FAULTS)[number];

/** The elements of footnotes that can carry a number or a bullet; `NoteMarker.at` counts them. */
export const MARKER_HOLDER_SELECTOR = "[data-footnote-marker], [data-footnote-marker] *";

/** A list item of a whole note, and the room its number or bullet has. The box itself the page cannot tell. */
export interface NoteMarker {
  note: number;
  at: number;
  edge: { x: number; y: number; right: number; bottom: number };
  /** Font size of the number, 0 where its box says nothing of its letters. */
  em: number;
  vertical: boolean;
  /** A filled bullet the browser draws: an empty pixel belongs to its box on either side. The line of a circle fills it. */
  symbol: boolean;
}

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
  /** The id it had, which Paged.js replaces. */
  id?: string | null;
  /** One digit per character of `text`, 1 where it shows in its place in the text. Absent: all of it is taken to show. */
  visible?: string;
  /** What else shows there whole: images, table cells, generated text, by element. */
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
 * hidden, c is cut off while some of its text node shows, n where nothing of the node does.
 *
 * The rules are geometry, not a list of properties. In the area, the page, the area and every element
 * between the page and the note cut off (`edge`); in both places every element inside the note does
 * (`clip`). A box may stick out by the pixels Paged.js loses in rounding, one across and two down. Where
 * a clip cannot be computed here, the text counts as cut off, and as shown while it stands in the text.
 */
const SHOWN_SOURCE = `(parts, areaOf) => {
  const number = (value, fallback) => { const n = parseFloat(value); return Number.isFinite(n) ? n : fallback; };
  const EVERYWHERE = { x: -Infinity, y: -Infinity, right: Infinity, bottom: Infinity };
  const NOWHERE = { x: Infinity, y: Infinity, right: -Infinity, bottom: -Infinity };
  const meet = (a, b) => ({ x: Math.max(a.x, b.x), y: Math.max(a.y, b.y), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) });
  const box = (r) => ({ x: r.x, y: r.y, right: r.x + r.width, bottom: r.y + r.height });
  const placed = areaOf === null, whole = new Set(), framed = new Set(), cut = new Set(), gone = new Set(), markers = [];
  let digits = "", edge = EVERYWHERE, page = null;
  const inside = (b, clip) => b.x >= clip.x - 1 && b.right <= clip.right + 1 && b.y >= clip.y - 2 && b.bottom <= clip.bottom + 2;
  // The line box of a font can be far taller than its letters: across the line, beyond one em it is an empty rim.
  const letterBox = (r, font) => {
    const b = box(r), rim = font.em > 0 ? Math.max(0, ((font.vertical ? r.width : r.height) - font.em) / 2) : 0;
    return font.vertical ? { ...b, x: b.x + rim, right: b.right - rim } : { ...b, y: b.y + rim, bottom: b.bottom - rim };
  };
  // Turned or scaled text has another box than its font gives it, so it gets no rim. Moving it, or turning it
  // upside down, keeps the box.
  const turned = (s) => {
    const m = /^matrix\\((.*)\\)$/u.exec(s.transform || "none"), at = m ? m[1].split(",").map(Number) : null;
    const same = at !== null && Math.abs(Math.abs(at[0]) - 1) < 1e-6 && Math.abs(at[0] - at[3]) < 1e-6 && Math.abs(at[1]) + Math.abs(at[2]) < 1e-6;
    return !(same || (s.transform || "none") === "none") || !/^(none|0deg|180deg)$/u.test(s.rotate || "none") || !/^(none|1)$/u.test(s.scale || "none") || (s.offsetPath || "none") !== "none";
  };
  const positioned = (s) => s.position === "absolute" || s.position === "fixed";
  // The usual ways to leave a text to screen readers show nothing, here as there. Not one beyond the right edge: in
  // the PDF it makes the whole page smaller and pushes text off it.
  const veiled = (el, s) => {
    if (number(s.opacity, 1) <= 0 || /opacity\\(0\\)/u.test(s.filter || "") || /^inset\\((50|100)%\\)$/u.test(s.clipPath || "")) return true;
    if (!positioned(s)) return false;
    if (/^rect\\((\\S+), \\1, \\1, \\1\\)$/u.test(s.clip || "")) return true;
    const b = page && s.display !== "contents" ? box(P.rect(el)) : null;
    return b !== null && b.right > b.x && (b.right <= page.x || b.bottom <= page.y);
  };
  const within = (el, s, clip) => {
    if (s.display === "contents") return clip;
    if (!placed && ((s.clipPath || "none") !== "none" || (positioned(s) && (s.clip || "auto") !== "auto"))) return NOWHERE;
    if (s.display === "inline") return clip;
    const cuts = (value) => (value || "visible") !== "visible" || /paint|strict|content/u.test(s.contain || "");
    const x = cuts(s.overflowX), y = cuts(s.overflowY);
    if (!x && !y) return clip;
    const b = box(P.rect(el)), border = (side) => number(s["border" + side + "Width"], 0);
    return meet(clip, { x: x ? b.x + border("Left") : -Infinity, right: x ? b.right - border("Right") : Infinity,
      y: y ? b.y + border("Top") : -Infinity, bottom: y ? b.bottom - border("Bottom") : Infinity });
  };
  // What the letters stand on: a colour, or null where a picture or a mixture leaves it open.
  const ground = (s, under) => {
    const color = s.backgroundColor || "rgba(0, 0, 0, 0)";
    if ((s.backgroundImage || "none") !== "none") return null;
    return /^rgb\\(/u.test(color) ? color : /^rgba\\(.*, 0\\)$/u.test(color) ? under : null;
  };
  const drowned = (s, under) => {
    const color = s.WebkitTextFillColor || s.color || "";
    return (s.backgroundClip || "border-box") !== "text" && (/^rgba\\(.*, 0\\)$/u.test(color) || color === under);
  };
  const letters = (node, clip, font, seen, sunk) => {
    const value = P.text(node) || "", length = key(value).length;
    const rects = (from, to) => P.range(node, from, to).filter((r) => r.width > 0 && r.height > 0);
    const fits = (r) => { const b = letterBox(r, font); return inside(b, clip) && inside(b, edge); };
    const all = seen && !sunk && length > 0 ? rects() : [];
    if (all.length === 0) return "0".repeat(length);
    if (all.every(fits)) return "1".repeat(length);
    // A character without a box of its own, such as an accent, goes with the one before it.
    let own = "", last = "c";
    for (let i = 0; i < value.length; i += 1) {
      if (!key(value[i])) continue;
      const boxes = rects(i, i + 1);
      if (boxes.length > 0) last = boxes.every(fits) ? "1" : "c";
      own += last;
    }
    // In the text, only what shows nothing at all is hidden on purpose. What its author cuts short there counts
    // whole, so the note has to show all of it.
    if (!own.includes("1")) return (placed ? "0" : "n").repeat(length);
    return placed ? "1".repeat(length) : own;
  };
  // What is not displayed answers with no box at all, so it needs no test of its own.
  const look = (el, at) => {
    const s = P.style(el, null), ref = P.attr(el, "data-ref"), tag = el.tagName.toUpperCase(), zoom = at.zoom * number(s.zoom, 1), turn = at.turn || turned(s);
    const font = { em: turn ? 0 : number(s.fontSize, 0) * zoom, vertical: /^(vertical|sideways)/u.test(s.writingMode || "") };
    const hidden = at.hidden || veiled(el, s) || (s.display !== "contents" && P.skipped(el) === true);
    const seen = !hidden && s.visibility !== "hidden" && s.visibility !== "collapse", under = ground(s, at.under);
    // In the text, a positioned element may escape what cuts off its parent, and then it shows.
    const outer = placed && positioned(s) ? EVERYWHERE : at.clip, clip = within(el, s, outer);
    // What an element of the note leaves of a picture is the author's crop: that much has to lie inside the edge.
    const thing = (name, font) => {
      const all = (seen ? P.rects(el) : []).map((r) => letterBox(r, font)), left = all.map((b) => meet(b, outer)).filter((b) => b.right > b.x && b.bottom > b.y);
      if (all.length === 0) return;
      const shows = left.some((b) => { const m = meet(b, edge); return m.right > m.x && m.bottom > m.y; });
      (!shows ? gone : !left.every((b) => inside(b, edge)) ? cut : all.every((b) => inside(b, outer)) ? whole : framed).add(name);
    };
    if (/^(IMG|SVG|CANVAS|VIDEO|IFRAME|OBJECT|EMBED|TD|TH)$/u.test(tag)) thing(ref + " " + tag, { em: 0 });
    for (const pseudo of ["::before", "::after"]) {
      const made = P.style(el, pseudo) || {}, content = (made.content || "none").trim();
      if (/^(none|normal|""|'')$/u.test(content) || made.display === "none" || made.visibility === "hidden") continue;
      thing(ref + " " + pseudo + " " + content, font);
    }
    // The number of a note and the numbers and bullets of a list in it have a box only the browser's own tree knows.
    if (!placed && seen && s.display === "list-item") {
      const m = P.style(el, "::marker") || {}, symbol = /^(disc|square)$/u.test(s.listStyleType || "") && (s.listStyleImage || "none") === "none" && /^(normal|none)$/u.test(m.content || "normal");
      markers.push({ el, edge: meet(clip, edge), em: turn ? 0 : number(m.fontSize, 0) * zoom, vertical: font.vertical, symbol });
    }
    if (tag === "SVG") { digits += "0".repeat(key(textOf(el)).length); return; }
    const skipped = s.contentVisibility === "hidden", sunk = drowned(s, under);
    for (const child of P.children(el)) {
      if (P.nodeType(child) === 3) digits += letters(child, clip, font, seen && !skipped, sunk);
      else if (P.nodeType(child) === 1 && P.attr(child, "data-note") !== "footnote") look(child, { clip, zoom, turn, under, hidden: hidden || skipped });
    }
  };
  for (const part of parts) {
    const chain = [], sheet = P.closest(part, ".pagedjs_page"), area = placed ? null : areaOf(part);
    for (let el = P.parent(part); el && P.nodeType(el) === 1; el = P.parent(el)) chain.unshift(el);
    page = sheet ? box(P.rect(sheet)) : null;
    edge = placed ? EVERYWHERE : meet(page || EVERYWHERE, box(P.rect(area)));
    let on = false, zoom = 1, turn = false, under = "rgb(255, 255, 255)", hidden = false;
    for (const el of chain) {
      const s = P.style(el, null);
      on = on || el === sheet; zoom *= number(s.zoom, 1); turn = turn || turned(s); under = ground(s, under);
      if (!placed && on) { edge = within(el, s, edge); hidden = hidden || veiled(el, s); }
    }
    look(part, { clip: EVERYWHERE, zoom, turn, under, hidden });
  }
  return { digits, whole, framed, cut, gone, markers };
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
          return { ref, text: key(textOf(note)), unique, drawn: unique && !this.authoredRefs.includes(ref), id: P.attr(note, "id") };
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
          record.boxes = [...seen.whole].filter((name) => !seen.framed.has(name) && !seen.gone.has(name)).join("\\u0000");
        }
      }`;
}

/**
 * A function expression: the calls and notes that are whole, each with a name that is the same in every
 * run, and the faults of those that are not. `names` and `calls` hold the elements, so no attribute can claim
 * to be one. The link of a call is the paginator's; a note can be a link of its author.
 */
export const FOOTNOTE_PAIRS_SOURCE = `(P) => {
  const names = new Map(), calls = new Set(), faults = [], markers = [];
  const recorded = P.footnotes();
  if (recorded.length === 0) return { names, calls, faults, markers };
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
  let allCalls = null;
  const holders = new Map(P.all(document, ${JSON.stringify(MARKER_HOLDER_SELECTOR)}).map((el, at) => [el, at]));
  recorded.forEach(({ ref, text, unique, drawn, visible, boxes }, index) => {
    const call = callsOf(ref), parts = partsOf(ref), id = "note-" + ref;
    const fault = () => {
      // Paged.js keeps one note per reference and page. Which of two is gone cannot be told by it.
      if (!unique) return "not-recognised";
      // A note Paged.js left where it stood, inside another one, is on the page and not a footnote.
      if (parts.length === 0 && notesOf(ref).length > 0) return "not-recognised";
      const printed = parts.map((part) => key(textOf(part))), joined = printed.join("");
      if (joined !== text) return joined.length > text.length && printed.every((part) => text.includes(part.split(text).join(""))) ? "text-twice" : "text-lost";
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
      const now = see(parts, areaOf), had = (boxes || "").split("\\u0000").filter(Boolean), before = (i) => visible === undefined || visible[i] === "1";
      // Cut off is cut off, whatever showed in the text. Only what shows nothing here may have been hidden by its
      // author, and only a note that showed something in the text can tell.
      const told = had.length > 0 || visible === undefined || visible.includes("1");
      if (now.cut.size > 0 || (!told && now.gone.size > 0)) return "clipped";
      let lost = null;
      for (let i = 0; i < text.length; i += 1) {
        if (now.digits[i] === "c" || (now.digits[i] === "n" && (before(i) || !told))) return "clipped";
        if (now.digits[i] === "0" && before(i)) lost = "not-visible";
      }
      for (const name of had) {
        if (now.framed.has(name) || now.gone.has(name)) return "clipped";
        if (!now.whole.has(name)) lost = "not-visible";
      }
      // Paged.js sets the notes behind the text of the page, where counter(footnote) has run on to the last call.
      const counted = (pseudo) => /\\bcounters?\\(footnote[,)]/u.test((P.style(parts[0], pseudo) || {}).content || "");
      if (lost === null && ((P.style(parts[0], null).display === "list-item" && counted("::marker")) || counted("::before"))) {
        allCalls = allCalls || P.all(document, "[data-footnote-call]").map((el) => ({ el, page: pageOf(el) }));
        const on = pageOf(parts[0]);
        if (allCalls.filter((item) => item.page <= on).at(-1)?.el !== call[0]) return "number-wrong";
      }
      if (lost === null) for (const { el, ...marker } of now.markers) markers.push({ note: index, at: holders.get(el), ...marker });
      return lost;
    };
    const found = fault();
    if (found !== null) faults.push(found);
    // A note with a wrong number is whole otherwise, and its link is still the paginator's.
    if (drawn && (found === null || found === "number-wrong")) { calls.add(call[0]); for (const el of [call[0], ...parts]) names.set(el, "footnote " + index); }
  });
  return { names, calls, faults, markers };
}`;

/** Where the browser drew the number of each marker: its corners, null for one without a number, undefined where it does not say. */
export type MarkerBox = { x: number; y: number; width: number; height: number } | null | undefined;

/** One fault for every note of which a number or bullet is cut off, or cannot be measured. */
export function markerFaults(markers: readonly NoteMarker[], boxes: readonly MarkerBox[]): FootnoteFault[] {
  const faults = new Map<number, FootnoteFault>();
  markers.forEach(({ note, edge, em, vertical, symbol }, index) => {
    const box = boxes[index];
    if (box === null || faults.get(note) === "number-clipped") return;
    if (box === undefined) { faults.set(note, "number-unmeasured"); return; }
    const rim = em > 0 ? Math.max(0, ((vertical ? box.width : box.height) - em) / 2) : 0, along = symbol ? 1 : 0, [across, down] = vertical ? [rim, along] : [along, rim];
    const out = box.x + across < edge.x - 1 || box.x + box.width - across > edge.right + 1 || box.y + down < edge.y - 2 || box.y + box.height - down > edge.bottom + 2;
    if (out) faults.set(note, "number-clipped");
  });
  return [...faults.values()];
}

const FAULT_TEXT: Readonly<Record<FootnoteFault, string>> = {
  "text-lost": "Paged.js left out its text or part of it",
  "text-twice": "Paged.js printed its text or part of it twice",
  "clipped": "its content does not fit into the footnote area of the page and is cut off there",
  "number-clipped": "its number, or one in a list in it, stands outside the footnote area and is cut off",
  "number-unmeasured": "the browser did not say where its number stands",
  "number-wrong": "its number is that of the last footnote called on the page",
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
