/**
 * What the PDF reader hands to its consumers: every glyph of a document as columns of typed arrays,
 * not one object per glyph, which a long document could not hold in memory. Types only.
 */
export interface GlyphTable {
  /** CSS pixels. */
  pages: { width: number; height: number }[];
  /** Number of glyphs; the length of the per-glyph columns. */
  glyphs: number;
  /** UTF-16 units as pdf.js decodes them, not normalised. */
  raw: Uint16Array;
  /** Per glyph, its first unit in `raw`; one entry more than there are glyphs. */
  rawStart: Uint32Array;
  page: Uint16Array;
  /** Four values per glyph (x, y, width, height): CSS pixels, origin at the page's top left. */
  box: Float32Array;
  baseline: Float32Array;
  fontSize: Float32Array;
  /** The share of the glyph's box inside the clip and the page. */
  visible: Float32Array;
  /** Bits: 1 line-end hyphen, 2 unreadable, 4 vertical, 8 rotated, 16 artifact, 32 list label. */
  flags: Uint8Array;
  /** Filled only when the caller asks for the PDF's structure. */
  structure?: {
    tagged: boolean;
    owners: string[];
    /** Per glyph, an index into `owners`; -1 for none. */
    owner: Int32Array;
    /** Four values per glyph, as `box`. */
    clip: Float32Array;
    painted: {
      page: Uint16Array;
      box: Float32Array;
      /** 0 path, 1 image, 2 shading. */
      kind: Uint8Array;
      owner: Int32Array;
    };
  };
}
