# Evidence record for the breaklint rules

30 December 2026. Machine-readable version: `rule-evidence.json` (with every query, access time and checksum). What `src/rules/evidence-basis.ts` shows to users is taken from it. All sources were opened; "abstract only" is marked. No source text is quoted, everything is paraphrased.

## Overview

| Rule | Basis | Second basis | Reader experiment found? |
|---|---|---|---|
| layout/widow | norm or specification | typographic convention | no |
| layout/orphan | norm or specification | typographic convention | no |
| layout/heading-at-page-bottom | typographic convention | – | no |
| layout/hyphen-across-page | typographic convention | norm or specification | no |
| layout/half-empty-page | norm or specification | typographic convention | no |
| layout/orphaned-continuation-page | typographic convention | norm or specification | no |
| layout/empty-box-fragment | typographic convention | – | no |
| layout/table-column-drift | norm or specification | typographic convention | no |
| layout/table-header-not-repeated | norm or specification | experiment (transferred from phone screens) | indirect only |
| layout/unbreakable-block-too-tall | norm or specification | – | no |
| figure/caption-separated | typographic convention | experiment (transferred from learning material) | indirect only |
| figure/dangling-reference | norm or specification | – | no |
| svg/text-overflows-viewport | norm or specification | – | no |
| type/excessive-word-spacing | experiment | typographic convention | yes |
| type/short-last-line | typographic convention | norm or specification | no |
| type/spaced-hyphen | norm or specification | typographic convention | no |
| type/straight-quotes | typographic convention | – | no |
| artifact/local-uri | norm or specification | – | no |
| (check) lost text | norm or specification | – | indirect only |
| (check) small print size | experiment | norm or specification | yes |

Main basis: 11 × norm or specification, 7 × typographic convention, 2 × experiment.

## Corrections to earlier statements

- The rule about dropping widows and orphans is in section 4.4 (Unforced Breaks) of CSS Fragmentation 3, not 4.3 (Forced Breaks). Wrong number in docs/rules/layout-widow.md:16, docs/rules/layout-orphan.md:16 and src/rules/layout/widow.ts:12 of 0.12.1.
- In the German rules of 2024 the note that separates hyphen and dash stands in paragraph 77 (dash); paragraph 81 defines the hyphen; paragraph 78 is about ellipsis. An earlier internal note places it 'before section 78', which is easy to misread.
- The 15 % limit of type/short-last-line is no longer without a source: Verna (2026) recommends the same value. He argues against absolute limits, which speaks against the extra 2 em condition.
- The U.S. GPO manual allows a paragraph to start on the last line of a page (rule 2.7) but discourages short lines at the top (rule 2.6). This supports treating orphan findings as weaker than widow findings.
- 'No experiment on widows found' should be worded 'no controlled experiment found': Wheildon's newspaper reader research is reported second hand to have covered widows.

## Per rule

### layout/widow

**Basis:** norm or specification; second: typographic convention. The check compares lines with the author's own CSS widows value, which CSS defines. The idea behind that value is a printing convention, not a measured reader effect.

**Limit used by the rule:** The threshold is the CSS value of the element. No source supports 2 as an optimum.

**Suggested text for users:** Specification: the CSS 'widows' value of the block. The reason behind it is a printing convention; no controlled reader experiment found.

- W3C, CSS Fragmentation Module Level 3, Candidate Recommendation, 4 December 2018. <https://www.w3.org/TR/css-break-3/>
  - Measured or stated: Specification text, section 4.4: a break inside a paragraph is allowed only if at least orphans lines stay before it and widows lines follow it; both default to 2.
  - Result: The rule is the first one dropped when there are too few break points; this is a permitted relaxation.
  - Applies here: direct (defines the property the check reads)
  - Does not show: It does not say that a short fragment harms readers, nor why the default is 2.
- U.S. Government Publishing Office (2016). Style Manual, rules 2.6, 2.7, 2.14, 8.64, 13.38. <https://www.govinfo.gov/content/pkg/GPO-STYLEMANUAL-2016/pdf/GPO-STYLEMANUAL-2016.pdf>
  - Measured or stated: Style rule 2.6 for federal printing.
  - Result: Short last lines at the top of a page should be avoided if possible, but are permitted if needed for even page depth.
  - Applies here: direct (states the convention)
  - Does not show: It gives no reader data and defines a widow by line width, not by line count.
- Mittelbach, F. (2018). Managing forlorn paragraph lines (a.k.a. widows and orphans) in LaTeX. TUGboat 39(3), 246 ff. <https://tug.org/TUGboat/tb39-3/tb123mitt-widows.pdf>
  - Measured or stated: Review of the convention and of TeX parameters.
  - Result: Calls single first or last lines at a break bad practice in the trade; TeX penalises both with 150 by default, many journals forbid them with 10000.
  - Applies here: direct (states the convention)
  - Does not show: It asserts distraction without citing an experiment.
- Chernoff, M. (2022). Automatically removing widows and orphans with lua-widow-control. TUGboat 43(1). DOI 10.47397/tb/43-1/tb133chernoff-widows. <https://www.tug.org/TUGboat/tb43-1/tb133chernoff-widows.pdf>
  - Measured or stated: Description of an automatic fix, with a historical note.
  - Result: Cites a printers' manual of 1683 that already discourages starting a page with the end of a paragraph.
  - Applies here: direct (states the convention)
  - Does not show: It claims harder reading without data.
- Butterick, M. Practical Typography, page 'Widow and orphan control'. <https://practicaltypography.com/widow-and-orphan-control.html>
  - Measured or stated: Advice of one practitioner.
  - Result: Uses the control only where a visible problem exists, because the blank lines at the page foot can be worse.
  - Applies here: direct (counter-position)
  - Does not show: It is one opinion, not a test.
- Mittelbach, F. (2018). A General LuaTeX Framework for Globally Optimized Pagination. Computational Intelligence (submitted manuscript opened). DOI 10.1111/coin.12165. <https://www.latex-project.org/publications/2018-01-FMi-CI-Journal-28454894_as_submitted.pdf>
  - Measured or stated: Share of columns with bad breaks when standard LaTeX paginates novels; the paper also lists aesthetic rules (text after a heading, no widows or orphans, no break at a hyphenated line).
  - Sample: a few novels, results in its Table 1; no readers
  - Result: 4 % to 16 % of columns needed manual attention, up to 40 % without flexible paragraph spacing.
  - Applies here: partial (states the convention and shows how often it is broken)
  - Does not show: It measures layouts, not readers, and LaTeX, not a browser or Paged.js.

Lead, not evidence: Wheildon, C. (1984/1990). Communicating or just making pretty shapes. Newspaper Advertising Bureau of Australia; later 'Type and Layout'. NOT OPENED. Found only second hand: a web search summary says that no readers in this newspaper reader research reported being bothered by widows. The design of the research is disputed in https://alexpoole.info/blog/fighting-bad-typography-research/ (opened). Say 'no controlled experiment found', not 'nobody has ever looked at it'.

No experiment found (crossref, epmc, openalex, web search). Searches: “typographic widows and orphans readability experiment”; “paragraph split across page reading comprehension”; “page break page turn reading eye movements”; “Hurenkinder Schusterjungen Lesbarkeit Untersuchung”; “sentence interrupted by page turn regressions eye tracking book reading”; “paging versus scrolling text segmentation page boundary comprehension experiment”; “widow orphan lines paragraph typesetting quality readers preference”; “Wheildon Type and Layout comprehension newspaper readers typography study”; “Lund knowledge construction in typography legibility research Wheildon”; “empirical study effect of widows and orphans (typography) on reading speed or comprehension experiment page break paragraph”; “Colin Wheildon "Communicating or just making pretty shapes" widows jumps readers percentage comprehension study pdf”.

### layout/orphan

**Basis:** norm or specification; second: typographic convention. Same as layout/widow, with the CSS orphans value. The convention behind it is weaker than for widows: an official style manual permits it.

**Limit used by the rule:** The threshold is the CSS value of the element. No source supports 2 as an optimum.

**Suggested text for users:** Specification: the CSS 'orphans' value of the block. The convention behind it is contested; no controlled reader experiment found.

- W3C, CSS Fragmentation Module Level 3, Candidate Recommendation, 4 December 2018. <https://www.w3.org/TR/css-break-3/>
  - Measured or stated: Specification text, section 4.4: a break inside a paragraph is allowed only if at least orphans lines stay before it and widows lines follow it; both default to 2.
  - Result: The rule is the first one dropped when there are too few break points; this is a permitted relaxation.
  - Applies here: direct (defines the property the check reads)
  - Does not show: It does not say that a short fragment harms readers, nor why the default is 2.
- U.S. Government Publishing Office (2016). Style Manual, rules 2.6, 2.7, 2.14, 8.64, 13.38. <https://www.govinfo.gov/content/pkg/GPO-STYLEMANUAL-2016/pdf/GPO-STYLEMANUAL-2016.pdf>
  - Measured or stated: Style rule 2.7 for federal printing.
  - Result: A paragraph may start on the last line of a page whenever necessary.
  - Applies here: direct (contradicts treating every orphan as a fault)
  - Does not show: It gives no reader data and speaks of one publisher.
- Mittelbach, F. (2018). Managing forlorn paragraph lines (a.k.a. widows and orphans) in LaTeX. TUGboat 39(3), 246 ff. <https://tug.org/TUGboat/tb39-3/tb123mitt-widows.pdf>
  - Measured or stated: Review of the convention and of TeX parameters.
  - Result: TeX penalises a single first line at the page foot with 150 by default (clubpenalty).
  - Applies here: direct (states the convention)
  - Does not show: It asserts distraction without citing an experiment.
- Chernoff, M. (2022). Automatically removing widows and orphans with lua-widow-control. TUGboat 43(1). DOI 10.47397/tb/43-1/tb133chernoff-widows. <https://www.tug.org/TUGboat/tb43-1/tb133chernoff-widows.pdf>
  - Measured or stated: Description of an automatic fix.
  - Result: Says orphans hurt legibility less than widows and that many authors ignore them.
  - Applies here: direct (convention, weaker case)
  - Does not show: It is an opinion without data.
- Butterick, M. Practical Typography, page 'Widow and orphan control'. <https://practicaltypography.com/widow-and-orphan-control.html>
  - Measured or stated: Advice of one practitioner.
  - Result: Calls widows more distracting than orphans.
  - Applies here: direct (convention, weaker case)
  - Does not show: It is one opinion, not a test.

No experiment found (crossref, epmc, openalex, web search). Searches: “typographic widows and orphans readability experiment”; “paragraph split across page reading comprehension”; “page break page turn reading eye movements”; “Hurenkinder Schusterjungen Lesbarkeit Untersuchung”; “sentence interrupted by page turn regressions eye tracking book reading”; “paging versus scrolling text segmentation page boundary comprehension experiment”; “widow orphan lines paragraph typesetting quality readers preference”; “Wheildon Type and Layout comprehension newspaper readers typography study”; “Lund knowledge construction in typography legibility research Wheildon”; “empirical study effect of widows and orphans (typography) on reading speed or comprehension experiment page break paragraph”; “Colin Wheildon "Communicating or just making pretty shapes" widows jumps readers percentage comprehension study pdf”.

### layout/heading-at-page-bottom

**Basis:** typographic convention. Typesetting software and guides encode it. I found no CSS or official clause that demands it and no experiment on headings at the page foot.

**Limit used by the rule:** The limit of 2 heading line heights is chosen. LaTeX effectively asks for two text lines after a heading, which is similar in spirit but measured in text lines.

**Suggested text for users:** Typographic convention. No reader experiment found for headings at the foot of a page.

- LaTeX Project, ltsect.dtx (LaTeX kernel, sectioning commands, @xsect and @afterheading), develop branch. <https://raw.githubusercontent.com/latex3/latex2e/develop/base/ltsect.dtx>
  - Measured or stated: Kernel code of the LaTeX sectioning commands.
  - Result: No page break directly after a displayed heading, and the penalty after the first text line is raised to 10000, so at least two text lines normally follow.
  - Applies here: direct (encodes the convention)
  - Does not show: It shows a default in software, not an effect on readers.
- Mittelbach, F. (2018). A General LuaTeX Framework for Globally Optimized Pagination. Computational Intelligence (submitted manuscript opened). DOI 10.1111/coin.12165. <https://www.latex-project.org/publications/2018-01-FMi-CI-Journal-28454894_as_submitted.pdf>
  - Measured or stated: Share of columns with bad breaks when standard LaTeX paginates novels; the paper also lists aesthetic rules (text after a heading, no widows or orphans, no break at a hyphenated line).
  - Sample: a few novels, results in its Table 1; no readers
  - Result: 4 % to 16 % of columns needed manual attention, up to 40 % without flexible paragraph spacing.
  - Applies here: partial (states the convention and shows how often it is broken)
  - Does not show: It measures layouts, not readers, and LaTeX, not a browser or Paged.js.
- Butterick, M. Practical Typography, pages 'Headings' and 'Keep lines together'. <https://practicaltypography.com/headings.html>
  - Measured or stated: Advice of one practitioner.
  - Result: Use the keep-lines-together and keep-with-next options for headings.
  - Applies here: direct (states the convention)
  - Does not show: It is one opinion, not a test.
- Hartley, J., & Trueman, M. (1983). The effects of headings in text on recall, search and retrieval. British Journal of Educational Psychology. DOI 10.1111/j.2044-8279.1983.tb02551.x. **Abstract only.** <https://doi.org/10.1111/j.2044-8279.1983.tb02551.x>
  - Measured or stated: Recall, search and retrieval with and without headings (abstract only).
  - Sample: nine experiments; participant numbers not in the abstract
  - Result: Headings helped all three tasks; placing them in the margin or in the text made no difference. No effect sizes in the abstract.
  - Applies here: indirect
  - Does not show: It did not test a heading separated from its text by a page break.

No experiment found (crossref, epmc, openalex, web search). Searches: “heading separated from text at bottom of page reading”; “headings effect on reading search recall experiment typographic signals”; “headings position page navigation text experiment”; “orphaned heading bottom of page keep with next”; “section headings location of information in long text page layout searching”; “official style guide government "heading" "bottom of a page" "at least two lines" ...”.

### layout/hyphen-across-page

**Basis:** typographic convention; second: norm or specification. TeX penalises it and CSS Text 4 offers a control for it, but the CSS default allows it. No experiment on a word split over a page turn was found.

**Limit used by the rule:** Zero occurrences is a chosen limit; CSS and TeX both permit the case.

**Suggested text for users:** Typographic convention. CSS lets authors forbid it but allows it by default; no reader experiment found.

- W3C, CSS Text Module Level 4, Working Draft (as served 2026-12-30), sections 5.4 and 6.3.5. <https://www.w3.org/TR/css-text-4/>
  - Measured or stated: Specification text, section 6.3.5: hyphenate-limit-last can forbid a hyphen in the last line before a page or spread break.
  - Result: The initial value is none, so such hyphens are allowed unless the author objects.
  - Applies here: partial (recognises the case, does not forbid it)
  - Does not show: It does not call the case an error.
- LaTeX Project, ltplain.dtx (LaTeX kernel, plain TeX parameter values), develop branch. <https://raw.githubusercontent.com/latex3/latex2e/develop/base/ltplain.dtx>
  - Measured or stated: Default parameters in the LaTeX kernel.
  - Result: A page break after a hyphenated line costs 100, less than the 150 for a widow or orphan.
  - Applies here: direct (encodes the convention)
  - Does not show: It shows a default in software, not an effect on readers.
- Chernoff, M. (2022). Automatically removing widows and orphans with lua-widow-control. TUGboat 43(1). DOI 10.47397/tb/43-1/tb133chernoff-widows. <https://www.tug.org/TUGboat/tb43-1/tb133chernoff-widows.pdf>
  - Measured or stated: Description of an automatic fix.
  - Result: Treats a word broken over two pages as at least as disruptive as a widow.
  - Applies here: direct (states the convention)
  - Does not show: It is an opinion without data.
- Hartley, J., & Burnhill, P. (1971). Experiments with Unjustified Text. Visible Language 5(3), 265-278. <https://journals.uc.edu/index.php/vl/article/download/5109/3973>
  - Measured or stated: Words read in six minutes and comprehension, unjustified text without hyphens against about 33 % hyphenated lines.
  - Sample: 42 psychology students in the reported table (experiment 2)
  - Result: 1588 against 1551 words, comprehension 5.14 against 5.19; no significant differences. Side by side, 24 preferred no hyphens, 10 preferred hyphens, 8 had no preference (significant).
  - Applies here: indirect (hyphens at line ends, not page ends)
  - Does not show: It did not test a split over a page break.
- Rat fuer deutsche Rechtschreibung (2024). Amtliches Regelwerk der deutschen Rechtschreibung, paragraphs 77, 79, 80, 81 and 84. <https://www.rechtschreibrat.com/media/dummy_files/rfdr_amtliches-regelwerk_2024.pdf>
  - Measured or stated: Official German rules, paragraph 84.
  - Result: Governs where words may be divided at a line end; single vowel letters at the start or end of a word are not split off. I found nothing about page ends.
  - Applies here: indirect
  - Does not show: It does not forbid a division at a page end.

No experiment found (crossref, epmc, openalex). Searches: “hyphenated word across page boundary reading”; “end-of-line hyphenation reading speed experiment”; “hyphenation eye movements reading line-final hyphenated words”; “Silbentrennung Zeilenende Lesen Blickbewegungen Experiment”.

### layout/half-empty-page

**Basis:** norm or specification; second: typographic convention. CSS recommends that browsers fill pages about equally. This is only a recommendation without a number. No experiment on partly empty pages was found.

**Limit used by the rule:** 0.60 net fill and 0.50 top gap are chosen; no source gives any number.

**Suggested text for users:** Recommendation in CSS, without a limit. The limits here are chosen; no reader experiment found.

- W3C, CSS Fragmentation Module Level 3, Candidate Recommendation, 4 December 2018. <https://www.w3.org/TR/css-break-3/>
  - Measured or stated: Specification text, section 4.5: browsers are recommended to break as seldom as possible and to fill all pages that do not end in a forced break about equally.
  - Result: A recommendation to browsers, described there as sometimes contradictory; no number is given.
  - Applies here: partial (names the aim, not a limit)
  - Does not show: It does not define when a page counts as too empty and does not bind authors.
- W3C, CSS 2 Specification, chapter 13 Paged media, section 13.3. <https://www.w3.org/TR/CSS2/page.html>
  - Measured or stated: Specification text, section 13.3.5, older wording of the same recommendation.
  - Result: Pages that do not end in a forced break should have about the same height.
  - Applies here: partial (names the aim, not a limit)
  - Does not show: It does not define when a page is too empty.
- Mittelbach, F. (2018). A General LuaTeX Framework for Globally Optimized Pagination. Computational Intelligence (submitted manuscript opened). DOI 10.1111/coin.12165. <https://www.latex-project.org/publications/2018-01-FMi-CI-Journal-28454894_as_submitted.pdf>
  - Measured or stated: Share of columns with bad breaks when standard LaTeX paginates novels; the paper also lists aesthetic rules (text after a heading, no widows or orphans, no break at a hyphenated line).
  - Sample: a few novels, results in its Table 1; no readers
  - Result: 4 % to 16 % of columns needed manual attention, up to 40 % without flexible paragraph spacing.
  - Applies here: partial (states the convention and shows how often it is broken)
  - Does not show: It measures layouts, not readers, and LaTeX, not a browser or Paged.js.
- U.S. Government Publishing Office (2016). Style Manual, rules 2.6, 2.7, 2.14, 8.64, 13.38. <https://www.govinfo.gov/content/pkg/GPO-STYLEMANUAL-2016/pdf/GPO-STYLEMANUAL-2016.pdf>
  - Measured or stated: Style rule 2.7 for federal printing.
  - Result: If a short page is necessary, the facing page should have about the same depth.
  - Applies here: partial (accepts short pages)
  - Does not show: It does not treat a short page as an error.

No experiment found (crossref, epmc, openalex). Searches: “white space page layout reading comprehension experiment”; “partially empty page document layout aesthetics evaluation”; “global optimization pagination page breaking widows orphans algorithm”; “white space margins reading comprehension satisfaction Chaparro”; “blank space document page perceived quality professional appearance experiment”.

### layout/orphaned-continuation-page

**Basis:** typographic convention; second: norm or specification. No source names a page that holds only the tail of a block. The case follows from the general aim of evenly filled pages.

**Limit used by the rule:** 0.50 net fill is chosen; no source gives any number.

**Suggested text for users:** Typographic convention, derived from evenly filled pages. No reader experiment found.

- W3C, CSS Fragmentation Module Level 3, Candidate Recommendation, 4 December 2018. <https://www.w3.org/TR/css-break-3/>
  - Measured or stated: Specification text, section 4.5: browsers are recommended to break as seldom as possible and to fill all pages that do not end in a forced break about equally.
  - Result: A recommendation to browsers, described there as sometimes contradictory; no number is given.
  - Applies here: partial (names the aim, not a limit)
  - Does not show: It does not define when a page counts as too empty and does not bind authors.
- Mittelbach, F. (2018). A General LuaTeX Framework for Globally Optimized Pagination. Computational Intelligence (submitted manuscript opened). DOI 10.1111/coin.12165. <https://www.latex-project.org/publications/2018-01-FMi-CI-Journal-28454894_as_submitted.pdf>
  - Measured or stated: Share of columns with bad breaks when standard LaTeX paginates novels; the paper also lists aesthetic rules (text after a heading, no widows or orphans, no break at a hyphenated line).
  - Sample: a few novels, results in its Table 1; no readers
  - Result: 4 % to 16 % of columns needed manual attention, up to 40 % without flexible paragraph spacing.
  - Applies here: partial (states the convention and shows how often it is broken)
  - Does not show: It measures layouts, not readers, and LaTeX, not a browser or Paged.js.

No experiment found (crossref, epmc, openalex). Searches: “white space page layout reading comprehension experiment”; “partially empty page document layout aesthetics evaluation”; “global optimization pagination page breaking widows orphans algorithm”; “white space margins reading comprehension satisfaction Chaparro”; “blank space document page perceived quality professional appearance experiment”; “last page almost empty trailing lines document pagination quality”.

### layout/empty-box-fragment

**Basis:** typographic convention. I found no written source that names this fault. CSS even defines how such fragments are drawn. The rule rests on the judgement of this project.

**Limit used by the rule:** No numeric limit.

**Suggested text for users:** Convention of this project. No written source and no experiment found.

- W3C, CSS Fragmentation Module Level 3, Candidate Recommendation, 4 December 2018. <https://www.w3.org/TR/css-break-3/>
  - Measured or stated: Specification text, section 5.4: how borders and backgrounds are drawn when a box is split.
  - Result: With the default value slice, each piece keeps its share of border and background; nothing demands that a piece contains text.
  - Applies here: indirect (explains the mechanism)
  - Does not show: It does not call an empty piece a fault.
- W3C, CSS Fragmentation Module Level 3, Candidate Recommendation, 4 December 2018. <https://www.w3.org/TR/css-break-3/>
  - Measured or stated: Specification text, section 4.5: browsers are recommended to break as seldom as possible and to fill all pages that do not end in a forced break about equally.
  - Result: A recommendation to browsers, described there as sometimes contradictory; no number is given.
  - Applies here: partial (names the aim, not a limit)
  - Does not show: It does not define when a page counts as too empty and does not bind authors.

No experiment found (crossref, epmc, openalex). Searches: “box-decoration-break fragmented box border page break”; “empty box fragment border page break quotation box split typesetting”.

### layout/table-column-drift

**Basis:** norm or specification; second: typographic convention. CSS gives a table one set of column widths; different edges on the next page depart from that model. This is my inference: I found no clause that states it for continued pages.

**Limit used by the rule:** 2 px is chosen; no source gives a tolerance.

**Suggested text for users:** Follows from the CSS table model (one set of column widths). No reader experiment found.

- W3C, CSS 2 Specification, chapter 17 Tables, section 17.5.2. <https://www.w3.org/TR/CSS2/tables.html>
  - Measured or stated: Specification text, section 17.5.2.1: how column widths are determined.
  - Result: In fixed layout each column gets one width for the table, taken from column elements or the first row.
  - Applies here: partial (inferred for continued pages)
  - Does not show: It does not discuss tables that continue on another page.
- W3C, CSS Fragmentation Module Level 3, Candidate Recommendation, 4 December 2018. <https://www.w3.org/TR/css-break-3/>
  - Measured or stated: Specification text, section 5.1: intrinsic sizes are computed and kept across the entire element.
  - Result: Splitting should not by itself change intrinsic sizes; pages of different width are handled separately.
  - Applies here: partial (inferred for table columns)
  - Does not show: It does not mention table columns.

No experiment found (crossref, epmc, openalex). Searches: “column alignment tables reading accuracy experiment”; “graph and table perception alignment columns numeric lookup error”; “misaligned columns table legibility layout tabular data reading speed”; “table split across pages column widths differ continuation”.

### layout/table-header-not-repeated

**Basis:** norm or specification; second: experiment (transferred from phone screens). A drafting norm and the CSS draft both require repeated header rows. An experiment on phones points the same way but did not test paper.

**Limit used by the rule:** The CSS draft limits the duty: the header must avoid breaks inside and take at most a quarter of the page height. A finding outside these conditions is not covered by it.

**Suggested text for users:** Norm: column headings are to be repeated on every page. Supported by a phone-screen experiment, not tested on paper.

- ISO/IEC Directives, Part 2, Fifth edition, 2004, clauses 6.6.5.4, 6.6.6.5 and 6.6.7.4 (copy in the JTC 1/SC 34 document archive; superseded edition). <https://open-std.org/Jtc1/sc34old/repository/0649.pdf>
  - Measured or stated: Clause 6.6.6.5 on tables continued over several pages.
  - Result: Column headings and unit statements shall be repeated on all pages after the first.
  - Applies here: direct
  - Does not show: It binds authors of ISO and IEC standards; this is the 2004 edition, the current one could not be opened.
- W3C CSS Working Group, CSS Table Module Level 3, Editor's Draft (as served 2026-12-30), section 6.2. <https://drafts.csswg.org/css-tables-3/>
  - Measured or stated: Draft specification, section 6.2.
  - Result: Browsers must repeat header rows on each page under the stated conditions.
  - Applies here: direct (binds browsers; draft)
  - Does not show: It is a draft and does not bind authors or a JavaScript paginator.
- U.S. Government Publishing Office (2016). Style Manual, rules 2.6, 2.7, 2.14, 8.64, 13.38. <https://www.govinfo.gov/content/pkg/GPO-STYLEMANUAL-2016/pdf/GPO-STYLEMANUAL-2016.pdf>
  - Measured or stated: Style rules 2.14 and 13.38.
  - Result: Headings and notes above a continued table are repeated.
  - Applies here: partial (table title and notes; column heads not named there)
  - Does not show: It does not state the rule for column heads in the passages I read.
- Tensmeyer, C., Bylinskii, Z., Cai, T., Miller, D., Nenkova, A., et al. (2023). Web Table Formatting Affects Readability on Mobile Devices. Proceedings of the ACM Web Conference 2023, 1334-1344. DOI 10.1145/3543507.3583506. **Abstract only.** <https://doi.org/10.1145/3543507.3583506>
  - Measured or stated: Task time when answering questions about tables in different formats (abstract only).
  - Sample: 590 crowdworkers, over 14,000 trials, 28 tables
  - Result: Frozen headers and smaller cell padding led to faster completion; stripes and row lines did not. No effect size in the abstract.
  - Applies here: indirect (scrolling on phones, not printed pages)
  - Does not show: It does not show how much a missing header on a printed page costs.

No experiment on the exact case found (crossref, epmc, openalex, web search). Searches: “table header visible scrolling reading task time experiment frozen headers”; “table design readability user study row lines header typography”; “long tables across pages repeated column headings usability”; “Hartley tables spacing layout tabular materials design experiment”; “memory load column labels not visible table lookup scrolling spreadsheets header”; “experiment repeated table header on each page multi-page table reading errors usability study print”; “ISO/IEC Directives Part 2 "column headings" "repeated on all pages after the first" table continued”.

### layout/unbreakable-block-too-tall

**Basis:** norm or specification. Arithmetic on the CSS promise: a block told not to break cannot keep that promise if it is taller than the page.

**Limit used by the rule:** The page height; not a chosen number.

**Suggested text for users:** Follows from the CSS specification: the block cannot fit on any page.

- W3C, CSS Fragmentation Module Level 3, Candidate Recommendation, 4 December 2018. <https://www.w3.org/TR/css-break-3/>
  - Measured or stated: Specification text, section 4.4.
  - Result: If no allowed break point is left, the ban on breaking inside is dropped, and content may even be sliced to avoid losing it off the page edge.
  - Applies here: direct
  - Does not show: It does not say that the forced split is harmful to readers; it shows only that the request cannot be met.
- U.S. Nuclear Regulatory Commission (1982). Guidelines for the Preparation of Emergency Operating Procedures, NUREG-0899, section 5.5.2. <https://www.nrc.gov/docs/ML1025/ML102560007.pdf>
  - Measured or stated: Guideline for emergency operating procedures.
  - Result: Each action step should be wholly contained on a single page.
  - Applies here: indirect (one safety-critical field)
  - Does not show: It does not apply to ordinary documents and reports no test.

No experiment found (crossref, epmc, openalex, web search). Searches: “layout overflow content clipped print pagination HTML”; “unbreakable block larger than page pagination algorithm overflow”; “NUREG-0899 emergency operating procedures action step "wholly contained on a page" ...”.

### figure/caption-separated

**Basis:** typographic convention; second: experiment (transferred from learning material). A norm places the title directly at the figure, but I found no clause on page breaks. Learning experiments support nearness in general; none tested a page turn.

**Limit used by the rule:** 0 pages distance is chosen.

**Suggested text for users:** Typographic convention. Learning studies support keeping text near its figure; none tested a page break.

- ISO/IEC Directives, Part 2, Fifth edition, 2004, clauses 6.6.5.4, 6.6.6.5 and 6.6.7.4 (copy in the JTC 1/SC 34 document archive; superseded edition). <https://open-std.org/Jtc1/sc34old/repository/0649.pdf>
  - Measured or stated: Clause 6.6.5.4 on figure titles.
  - Result: The designation and title stand centred below the figure.
  - Applies here: partial (implies the same page)
  - Does not show: It does not mention page breaks between figure and title.
- Schroeder, N. L., & Cenkci, A. T. (2018). Spatial Contiguity and Spatial Split-Attention Effects in Multimedia Learning Environments: a Meta-Analysis. Educational Psychology Review, 30(3), 679-701. DOI 10.1007/s10648-018-9435-9. **Abstract only.** <https://doi.org/10.1007/s10648-018-9435-9>
  - Measured or stated: Learning outcome with text integrated into a picture against separated text (abstract only).
  - Sample: meta-analysis, 58 comparisons, n = 2426
  - Result: g = 0.63, p < .001 in favour of integration.
  - Applies here: indirect (labels within a diagram, not captions across pages)
  - Does not show: It must not be quoted as the effect of a caption on the next page.
- Beege, M., Wirzberger, M., Nebel, S., Schneider, S., Schmidt, N., & Rey, G. D. (2019). Spatial Continuity Effect vs. Spatial Contiguity Failure. Frontiers in Education, 4, 86. DOI 10.3389/feduc.2019.00086. <https://www.frontiersin.org/articles/10.3389/feduc.2019.00086/full>
  - Measured or stated: Learning with labels at high, medium or low distance from a picture.
  - Sample: two experiments, N = 98 and N = 85 students
  - Result: Medium distance gave the best transfer; in experiment 2 also the best retention.
  - Applies here: indirect (counter-evidence to nearer is always better)
  - Does not show: It did not test a page turn.
- Mittelbach, F. (2018). A General LuaTeX Framework for Globally Optimized Pagination. Computational Intelligence (submitted manuscript opened). DOI 10.1111/coin.12165. <https://www.latex-project.org/publications/2018-01-FMi-CI-Journal-28454894_as_submitted.pdf>
  - Measured or stated: Discussion of placement rules.
  - Result: Figures should stand near their mention so that readers need not flip pages.
  - Applies here: partial (states the convention for figure and mention)
  - Does not show: It does not discuss the caption and gives no reader data.

No experiment on the exact case found (crossref, epmc, openalex). Searches: “spatial contiguity effect meta-analysis”; “split attention figure caption separate page reading”; “figure caption placement eye tracking scientific text illustration”; “text and picture on different pages page turning learning experiment”; “figure on separate page from text textbook split-source”.

### figure/dangling-reference

**Basis:** norm or specification. HTML defines how a link target is found. If no element has the name, the link leads nowhere.

**Limit used by the rule:** 0 missing targets; follows from the definition.

**Suggested text for users:** Follows from the HTML specification: the link has no target.

- WHATWG, HTML Living Standard, section 7.4.6.4 Scrolling to a fragment (as served 2026-12-30). <https://html.spec.whatwg.org/multipage/browsing-the-web.html>
  - Measured or stated: Specification text, section 7.4.6.4.
  - Result: The target is the first element with a matching ID, otherwise an a element with a matching name; if neither exists, there is no target.
  - Applies here: direct
  - Does not show: It does not say whether the printed number is right or whether a missing target confuses readers.
- ISO/IEC Directives, Part 2, Fifth edition, 2004, clauses 6.6.5.4, 6.6.6.5 and 6.6.7.4 (copy in the JTC 1/SC 34 document archive; superseded edition). <https://open-std.org/Jtc1/sc34old/repository/0649.pdf>
  - Measured or stated: Clause 6.6.7.4.
  - Result: Every figure and table shall normally be referred to in the text.
  - Applies here: indirect
  - Does not show: It concerns missing mentions, not broken links.

No experiment found (crossref, epmc, openalex). Searches: “broken cross references figures error detection document”; “link rot broken internal links documents prevalence”; “missing label undefined reference LaTeX documents errors empirical”.

### svg/text-overflows-viewport

**Basis:** norm or specification. SVG defines that an embedded drawing is clipped to its viewport by default. Text outside is not drawn.

**Limit used by the rule:** 0 px; follows from the definition.

**Suggested text for users:** Follows from the SVG specification: text outside the viewport is not drawn.

- W3C, Scalable Vector Graphics (SVG) 2, chapter 3 Rendering Model, section 3.11. <https://www.w3.org/TR/SVG2/render.html>
  - Measured or stated: Specification text, section 3.11.
  - Result: With overflow hidden a clip of exactly the viewport size applies; browser default styles set hidden for embedded svg elements.
  - Applies here: direct
  - Does not show: It does not say how often labels are cut in real documents or how much readers miss.

No experiment found (crossref, epmc, openalex). Searches: “clipped labels truncated text charts visualization errors detection”; “chart text truncation out of bounds chart defects dataset”; “SVG text label overflow viewport clipping automatic label placement chart detection”.

### type/excessive-word-spacing

**Basis:** experiment; second: typographic convention. Several experiments found slower or poorer reading when justification was done by widening word gaps. None of them varied the size of the gap.

**Limit used by the rule:** 3.0 times is not supported by any experiment. In TeX terms, with a space that may stretch by half its width, double width is badness 800 and three times is 6400 (my arithmetic); TeX normally accepts up to 200, which is 1.63 times.

**Suggested text for users:** Experiment: loose word gaps slowed reading in several studies. The limit of 3 times is our choice; no study gives one.

- Trollip, S. R., & Sales, G. C. (1986). Readability of Computer-Generated Fill-Justified Text. Human Factors, 28(2), 159-163. DOI 10.1177/001872088602800204. **Abstract only.** <https://doi.org/10.1177/001872088602800204>
  - Measured or stated: Reading time and comprehension, text justified by extra whole spaces against ragged right (abstract only).
  - Sample: two studies; sizes not in the abstract
  - Result: Significantly longer reading time with justified text in both; no difference in comprehension. Figures of about 10 % to 13 % come from an earlier internal study that read the full text on a third-party site; I did not recheck them.
  - Applies here: direct for the direction
  - Does not show: It does not show from which gap width on reading slows; it used old monospaced-style printing.
- Campbell, A. J., Marchetti, F. M., & Mewhort, D. J. K. (1981). Reading speed and text production: A note on right-justification techniques. Ergonomics, 24(8), 633-640. DOI 10.1080/00140138108924885. **Abstract only.** <https://doi.org/10.1080/00140138108924885>
  - Measured or stated: Reading time for ragged text, justification by whole blanks, and justification spread between and within words (abstract only).
  - Sample: not in the abstract
  - Result: The evenly spread version was read faster than both others.
  - Applies here: direct for the cause (uneven blanks)
  - Does not show: It does not give a limit, and no size of effect is in the abstract.
- Gregory, M., & Poulton, E. C. (1970). Even versus Uneven Right-hand Margins and the Rate of Comprehension in Reading. Ergonomics. DOI 10.1080/00140137008931157. **Abstract only.** <https://doi.org/10.1080/00140137008931157>
  - Measured or stated: Comprehension rate, justified against ragged (abstract only).
  - Sample: 86 readers with seven-word lines; 32 poor readers with twelve-word lines
  - Result: Poorer readers did significantly worse with justified short lines (p <= .02); no difference for good readers or for longer lines. The authors blame irregular spacing in short lines.
  - Applies here: direct for narrow columns
  - Does not show: It does not show harm for good readers or at normal line length.
- Veytsman, B., & Akhmadeeva, L. (2017). To justify or not to justify? Why bad typography may be harmful for your readers. TUGboat 38(2), 171-172. <https://tug.org/TUGboat/tb38-2/tb119veytsman-justify.pdf>
  - Measured or stated: Reading speed, unhyphenated loosely justified against ragged text.
  - Sample: 20 patients after a stroke
  - Result: 32.3 words per minute slower on average, p = .01; no clear difference in comprehension.
  - Applies here: direct for the direction
  - Does not show: It is one small clinical sample and says little about healthy readers.
- Akhmadeeva, L., Gizatullin, R., & Veytsman, B. (2016). Are justification and hyphenation good or bad for the reader? First results. TUGboat 37(2), 148-151. <https://tug.org/TUGboat/tb37-2/tb116akhmadeeva.pdf>
  - Measured or stated: Reading speed and tests, hyphenated justified against ragged text.
  - Sample: 300 healthy students, Russian text
  - Result: Justified text about 7 words per minute faster; slightly worse delayed test.
  - Applies here: counter-evidence (well-set justification does no harm to speed)
  - Does not show: It mixes justification with hyphenation and does not measure gap width.
- Moys, J.-L., Loveland, P., & Dyson, M. C. (2018). eInk versus paper: exploring the effects of medium and typographic quality on recall and reading speed. Visible Language 52(3), 74-95. <https://journals.uc.edu/index.php/vl/article/download/4634/3495>
  - Measured or stated: Reading time and recall, a fluent setting against a deliberately poor one (justified, tighter letters, wider line spacing), on paper and eInk.
  - Sample: 40 people, four groups
  - Result: 206.8 against 186.4 seconds, about 11 % slower with the poor setting (F(1,36) = 5.44, p = .025). Recall was mixed: on paper it was better with the poor setting (6.8 against 3.9 of 10).
  - Applies here: partial (word gaps changed together with letter and line spacing)
  - Does not show: It cannot say how much of the slowdown comes from word gaps.
- Wang, M., et al. (2024). Column setting and text justification influence return-sweep eye movement behavior during Chinese multi-line reading. Cognitive Research: Principles and Implications. DOI 10.1186/s41235-024-00559-5. **Abstract only.** <https://doi.org/10.1186/s41235-024-00559-5>
  - Measured or stated: Eye movements, justified against left-aligned Chinese text (abstract only).
  - Sample: not in the abstract
  - Result: Little influence on total reading time.
  - Applies here: counter-evidence (weak: Chinese has no word gaps)
  - Does not show: It says nothing about word gaps in alphabetic text.
- European Commission (2009). Guideline on the readability of the labelling and package leaflet of medicinal products for human use, Revision 1, chapter 1, section A. <https://health.ec.europa.eu/system/files/2016-11/2009_01_12_readability_guideline_final_en_0.pdf>
  - Measured or stated: Official guideline for medicine leaflets.
  - Result: Justified text should in principle not be used.
  - Applies here: partial (norm for one document type)
  - Does not show: It bans justification as such and gives no gap limit.
- Eijkhout, V. (2019). TeX by Topic, revision 1.5, chapters 19 and 27. <https://raw.githubusercontent.com/VictorEijkhout/tex-by-topic/main/TeXbyTopic.pdf>
  - Measured or stated: TeX documentation, sections 19.1 and 19.2.
  - Result: Badness is 100 times the cube of the stretch ratio; badness 800 means double-width spaces; default tolerance is 200.
  - Applies here: partial (engineering convention for a limit)
  - Does not show: It is not evidence from readers.

### type/short-last-line

**Basis:** typographic convention; second: norm or specification. Typesetters avoid very short last lines and CSS now names the case, but without a number. No experiment was found.

**Limit used by the rule:** 15 % of the line width is published practice: Verna uses it as default and reports that a professional compositor uses the same value. The additional limit of 2 em is chosen; Verna argues against absolute widths.

**Suggested text for users:** Typographic convention; 15 % matches published typesetting practice. No reader experiment found.

- Verna, D. (2026). Quantum boundaries for last line adjustments. TUGboat 47(2), 267 ff. DOI 10.47397/tb/47-2/tb146verna-lastline. <https://tug.org/TUGboat/tb47-2/tb146verna-lastline.pdf>
  - Measured or stated: Line-breaking algorithm with a limit for short last lines; practice of one author and one compositor.
  - Sample: one author, one professional compositor; no readers
  - Result: Recommends 15 % of the paragraph width and rejects limits in characters or absolute width.
  - Applies here: direct (states the convention and the number)
  - Does not show: It argues from experience; no reader was tested.
- W3C, CSS Text Module Level 4, Working Draft (as served 2026-12-30), sections 5.4 and 6.3.5. <https://www.w3.org/TR/css-text-4/>
  - Measured or stated: Draft specification, section 5.4: avoid-short-last-line and pretty.
  - Result: Browsers should avoid excessively short last lines, but not at the price of a very uneven line before.
  - Applies here: partial (names the case, no number)
  - Does not show: It does not define what is too short.

No experiment found (crossref, epmc, openalex). Searches: “short last line of paragraph typography runt reading”; “last line of paragraph length line breaking algorithm TeX”; “runt line widow single word last line paragraph readers perception experiment”.

### type/spaced-hyphen

**Basis:** norm or specification; second: typographic convention. The official German rules separate the two marks: a hyphen touches letters, a dash does not and is longer. For English I found style guides, not a norm.

**Limit used by the rule:** 0 occurrences; for German it follows from the rule, apart from mathematics and similar uses.

**Suggested text for users:** German: official spelling rules, paragraphs 77 and 81. English: typographic convention.

- Rat fuer deutsche Rechtschreibung (2024). Amtliches Regelwerk der deutschen Rechtschreibung, paragraphs 77, 79, 80, 81 and 84. <https://www.rechtschreibrat.com/media/dummy_files/rfdr_amtliches-regelwerk_2024.pdf>
  - Measured or stated: Official German rules, note in paragraph 77 and paragraph 81.
  - Result: Hyphen and dash must not be confused; the hyphen always touches letters, the dash is longer.
  - Applies here: direct (German)
  - Does not show: It does not cover minus signs, lists or English text.
- U.S. Government Publishing Office (2016). Style Manual, rules 2.6, 2.7, 2.14, 8.64, 13.38. <https://www.govinfo.gov/content/pkg/GPO-STYLEMANUAL-2016/pdf/GPO-STYLEMANUAL-2016.pdf>
  - Measured or stated: Style rule 8.64.
  - Result: Uses an em dash without spaces for a sudden break in thought.
  - Applies here: direct (English, one publisher)
  - Does not show: It does not forbid a spaced hyphen in so many words in the passages I read.
- Butterick, M. Practical Typography, page 'Hyphens and dashes'. <https://practicaltypography.com/hyphens-and-dashes.html>
  - Measured or stated: Advice of one practitioner.
  - Result: Hyphens and dashes are not interchangeable.
  - Applies here: direct (English convention)
  - Does not show: It is one opinion, not a test.

No experiment found (crossref, epmc, openalex). Searches: “hyphen versus dash punctuation reading experiment”; “dash punctuation eye movements reading”.

### type/straight-quotes

**Basis:** typographic convention. Typography guides ask for curved marks. The German rules print curved marks in their examples, but I found no clause on the shape or against straight marks.

**Limit used by the rule:** 0 occurrences is chosen.

**Suggested text for users:** Typographic convention. No reader experiment and no official rule against straight quotes found.

- Butterick, M. Practical Typography, page 'Straight and curly quotes'. <https://practicaltypography.com/straight-and-curly-quotes.html>
  - Measured or stated: Advice of one practitioner.
  - Result: Always use curved quotes; straight ones are a typewriter habit.
  - Applies here: direct (states the convention)
  - Does not show: It is one opinion, not a test.
- Rat fuer deutsche Rechtschreibung (2024). Amtliches Regelwerk der deutschen Rechtschreibung, paragraphs 77, 79, 80, 81 and 84. <https://www.rechtschreibrat.com/media/dummy_files/rfdr_amtliches-regelwerk_2024.pdf>
  - Measured or stated: Official German rules, paragraphs 79 and 80.
  - Result: Define the use of quotation marks and apostrophe; examples show curved low and high marks.
  - Applies here: partial (usage, not shape)
  - Does not show: It does not call straight marks wrong in the passages I read.
- Witchel, H. J., et al. (2020). Spelling Errors and Shouting Capitalization Lead to Additive Penalties to Trustworthiness of Online Health Information. Journal of Medical Internet Research, 22(6), e15171. DOI 10.2196/15171. **Abstract only.** <https://doi.org/10.2196/15171>
  - Measured or stated: Trust in short health texts with misspellings or shouted capitals (abstract only).
  - Sample: 301 people, 36 short texts
  - Result: 8.86 points less trust on a 0 to 100 scale for five misspellings.
  - Applies here: indirect (different kind of error)
  - Does not show: It did not test quotation marks and must not be used as proof for this rule.

No experiment found (crossref, epmc, openalex). Searches: “straight quotes curly quotes apostrophe readability typography”; “quotation marks typographic correctness perception credibility”; “typographical errors trustworthiness perceived credibility text experiment”; “typewriter quotes versus typographic quotes reader noticing”.

### artifact/local-uri

**Basis:** norm or specification. The file URI standard says such an address can be resolved reliably only on the machine it belongs to. It does not forbid it.

**Limit used by the rule:** 0 occurrences is chosen; a local address can be intended.

**Suggested text for users:** Follows from the file URI standard: the address works only on the machine that made it.

- Kerwin, M. (2017). The "file" URI Scheme. RFC 8089, IETF, section 3. DOI 10.17487/RFC8089. <https://www.rfc-editor.org/rfc/rfc8089.txt>
  - Measured or stated: Standard text, section 3.
  - Result: A file URI can be dependably resolved only if it is local to the machine that reads it.
  - Applies here: direct (explains why it breaks elsewhere)
  - Does not show: It does not prohibit such addresses in documents.
- Adhatarao, S., & Lauradoux, C. (2021). Exploitation and Sanitization of Hidden Data in PDF Files: Do Security Agencies Sanitize Their PDF Files? ACM IH&MMSec 2021. DOI 10.1145/3437880.3460405. <https://arxiv.org/pdf/2103.02707>
  - Measured or stated: Hidden data in published PDF files, among them paths of embedded images.
  - Sample: 39,664 PDF files from 75 security agencies in 47 countries
  - Result: Paths and user names were found in embedded image data; 65 % of the sanitised files still held sensitive information.
  - Applies here: indirect (metadata, not links)
  - Does not show: It gives no rate for local paths in links or in HTML that I could find.

No experiment found (crossref, epmc, openalex). Searches: “file path disclosure metadata documents leakage local paths PDF”; “hidden information leaks metadata published PDF documents”.

### (check) lost text

**Basis:** norm or specification. CSS lets browsers break almost anywhere so that content is not lost at the page edge. Missing text is a loss of content, not a matter of taste.

**Limit used by the rule:** 0 lost words; any tolerance would be a measuring limit, not a reader limit.

**Suggested text for users:** Missing content. No limit from research is needed; the check has its own measuring limits.

- W3C, CSS Fragmentation Module Level 3, Candidate Recommendation, 4 December 2018. <https://www.w3.org/TR/css-break-3/>
  - Measured or stated: Specification text, section 4.4.
  - Result: As a last resort a browser may break anywhere, and even slice a box, to avoid losing content off the page edge.
  - Applies here: direct (shows the intent of the specification)
  - Does not show: It allows this; it does not oblige a JavaScript paginator and gives no test method.
- Deng, N. (2026). Measuring and Repairing Document Conversion Errors in the Michigan Child Welfare Policy Manual. SocArXiv preprint, version 2, marked by its author as under revision. DOI 10.31235/osf.io/te6qy_v2. **Abstract only.** <https://doi.org/10.31235/osf.io/te6qy_v2>
  - Measured or stated: Loss and invention of text by document converters, with numbered marker words (abstract only, preprint under revision).
  - Sample: 31 documents, 328 pages, four converters
  - Result: No converter was adequate for every property; one invented 43 headings. The abstract as served was cut off, so further numbers are missing.
  - Applies here: indirect (PDF to text, the opposite direction)
  - Does not show: It does not measure loss when HTML is printed.
- Jain, G. (2026). PDFa11yMut: Mutation-Based Evaluation of Automated PDF Accessibility Validators. arXiv 2611.21628. DOI 10.48550/arXiv.2611.21628. <https://arxiv.org/pdf/2611.21628>
  - Measured or stated: Detection of planted structure faults by three PDF validators (preprint).
  - Sample: 23 faulty versions of five clean PDFs
  - Result: 4, 5 and 5 of 23 found; a clean result can hide real faults.
  - Applies here: indirect (supports planted-fault tests)
  - Does not show: It tested structure tags, not missing text.

No experiment on the exact case found (crossref, epmc, openalex). Searches: “PDF text extraction missing text HTML to PDF conversion fidelity”; “missing content conversion errors document rendering detection”; “omission errors missing text reader detection comprehension”; “missing text omissions automated comparison source document rendered PDF verification”.

### (check) small print size

**Basis:** experiment; second: norm or specification. Vision research gives the size below which reading slows. Two official rules set minimum sizes for food labels and medicine leaflets.

**Limit used by the rule:** x-height 1.4 mm at 40 cm distance (research) or 1.2 mm (food law). With Times New Roman (x-height 0.447 of the size, read from the font file) 9 pt gives 1.42 mm; 1.2 mm is about 7.6 pt.

**Suggested text for users:** Experiment: below an x-height of about 1.4 mm at 40 cm, reading slows for people with normal vision.

- Legge, G. E., & Bigelow, C. A. (2011). Does print size matter for reading? A review of findings from vision science and typography. Journal of Vision, 11(5), 8. DOI 10.1167/11.5.8. **Abstract only.** <https://doi.org/10.1167/11.5.8>
  - Measured or stated: Review: range of print sizes that allow maximum reading speed (abstract only in this job).
  - Sample: review; sample sizes not in the abstract
  - Result: x-height from about 0.2 to 2 degrees; at 40 cm this is 1.4 mm to 14 mm.
  - Applies here: direct (normal vision, 40 cm)
  - Does not show: It is not a limit for people with low vision, for headings, or for every reader.
- Regulation (EU) No 1169/2011 on food information to consumers, Article 13(2) and (3), text as retained in UK law. <https://www.legislation.gov.uk/eur/2011/1169/article/13>
  - Measured or stated: Article 13, paragraphs 2 and 3.
  - Result: x-height at least 1.2 mm; at least 0.9 mm on packs whose largest side is under 80 cm2.
  - Applies here: direct (norm for food labels)
  - Does not show: It does not apply to other documents.
- European Commission (2009). Guideline on the readability of the labelling and package leaflet of medicinal products for human use, Revision 1, chapter 1, section A. <https://health.ec.europa.eu/system/files/2016-11/2009_01_12_readability_guideline_final_en_0.pdf>
  - Measured or stated: Section A.1 of the guideline.
  - Result: At least 9 pt in Times New Roman with 3 mm between lines.
  - Applies here: direct (norm for medicine leaflets)
  - Does not show: It does not apply to other documents.
- Degani, A. (1992). On the typography of flight-deck documentation. NASA CR-177605. <https://ntrs.nasa.gov/citations/19930010781>
  - Measured or stated: Review of older legibility research for cockpit documents.
  - Result: x-height not below 0.10 inch (2.54 mm) for important cockpit documents.
  - Applies here: indirect (poor light, greater distance)
  - Does not show: It is stricter than ordinary print needs and is a recommendation.
- Chubaty, A., Sadowski, C. A., & Carrie, A. G. (2009). Typeface legibility of patient information leaflets intended for community-dwelling seniors. Age and Ageing. DOI 10.1093/ageing/afp065. **Abstract only.** <https://doi.org/10.1093/ageing/afp065>
  - Measured or stated: Type size in health leaflets for older people (abstract only).
  - Sample: 388 leaflets, Edmonton, Canada
  - Result: Only one third used the recommended minimum of 12 pt.
  - Applies here: indirect (practice, not legibility)
  - Does not show: It did not test reading.
- Butterick, M. Practical Typography, page 'Point size'. <https://practicaltypography.com/point-size.html>
  - Measured or stated: Advice of one practitioner.
  - Result: 10 to 12 pt for printed body text.
  - Applies here: partial (convention)
  - Does not show: It is one opinion, not a test.

## Error rates of layout checkers

For comparison with breaklint's own figures. None of these tools checks page breaks.

- Walsh, T. A., Kapfhammer, G. M., & McMinn, P. (2017). Automated layout failure detection for responsive web pages without an explicit oracle. ISSTA 2017. DOI 10.1145/3092703.3092712. <https://eprints.whiterose.ac.uk/116989/10/c50-3.pdf>
  - Measured or stated: Reports of a layout checker for web pages, classified by hand.
  - Sample: 26 real web pages
  - Result: Sum of its Table 1b (my addition): 328 reports, of which 197 real, 48 false, 83 without visible effect. That is 60 % visible faults. 147 of the 197 are the same single fault; 33 distinct faults in total.
  - Applies here: indirect (screen layouts)
  - Does not show: It says nothing about print or about faults the tool missed.
- Panchekha, P., Geller, A. T., Ernst, M. D., Tatlock, Z., & Kamil, S. (2018). Verifying that web pages have accessible layout. PLDI 2018. DOI 10.1145/3192366.3192407. **Abstract only.** <https://doi.org/10.1145/3192366.3192407>
  - Measured or stated: Errors and false warnings of a layout verifier (abstract only).
  - Sample: 62 web pages, 14 rules
  - Result: 64 distinct errors, 13 false warnings.
  - Applies here: indirect (screen layouts)
  - Does not show: It says nothing about page breaks.
- Zhang, L., Liu, A., Liu, Y., & Zhou, X. (2026). DiffSpot: Can VLMs Spot Fine-Grained Visual Differences in Web Interfaces? arXiv 2605.29615. DOI 10.48550/arXiv.2605.29615. <https://arxiv.org/pdf/2605.29615>
  - Measured or stated: Detection of single planted CSS changes by 13 vision models.
  - Sample: 4,400 page pairs, 500 of them without a change
  - Result: The best model found 40.7 % of the changes at 98.4 % specificity.
  - Applies here: indirect (judges, not rule checkers)
  - Does not show: It did not test page breaks or the models used for this project now.
- Jain, G. (2026). PDFa11yMut: Mutation-Based Evaluation of Automated PDF Accessibility Validators. arXiv 2611.21628. DOI 10.48550/arXiv.2611.21628. <https://arxiv.org/pdf/2611.21628>
  - Measured or stated: Detection of planted faults by three PDF validators.
  - Sample: 23 faulty versions of five PDFs
  - Result: 4 to 5 of 23 found.
  - Applies here: indirect
  - Does not show: It tested structure tags, not layout.
- Sadowski, C. Static Analysis. Chapter 20 in: Software Engineering at Google (online edition). <https://abseil.io/resources/swe-book/html/ch20.html>
  - Measured or stated: Practice at Google for code checkers.
  - Sample: one company
  - Result: A check should have fewer than 10 % findings that users do not act on.
  - Applies here: indirect (code, not layout)
  - Does not show: It is a company rule, not an experiment.

## Limits of this record

- Indexes used: Crossref, OpenAlex, Europe PMC (includes PubMed records), ERIC for two abstracts, plus web search. For each query only the titles of the first eight hits per index were looked at. Not finding a study is no proof that none exists; print-era literature in German, French and books is thinly covered.
- The PubMed E-utilities and the arXiv API were not used because their robots.txt forbids it. Semantic Scholar's search answered 'too many requests' and was not used for searching. OpenAlex stopped answering near the end (daily free budget used); four late queries ran on Crossref only.
- Abstract only: Campbell 1981, Chubaty 2009, Deng 2026, Gregory 1970, Hartley 1983, Legge 2011, Panchekha 2018, Schroeder 2018, Tensmeyer 2023, Trollip 1986, Wang 2024, Witchel 2020.
- Not opened although relevant: Wheildon's reader research (no official copy found); the FAU legibility review by Koenig 2015 (bot check on the server); the current ISO/IEC Directives Part 2 (access refused; 2004 edition used); DIN 1450 and DIN 5008 (paid). EUR-Lex was not reachable by script, so the food regulation was read as retained in UK law.
- Full texts of Trollip & Sales, Legge & Bigelow and Knuth & Plass were read in an earlier internal study. They were not reopened here, because only third-party copies or pages with a bot check were available. Knuth & Plass is therefore not cited.
- Longer documents were searched for the relevant passages, not read from cover to cover.
