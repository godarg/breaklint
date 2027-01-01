/**
 * References to the measuring primitives, captured before any author script can reach them.
 *
 * THE ATTACK THIS CLOSES. Every geometry number in the freeze signature and in the snapshot comes
 * from `getBoundingClientRect`, `getComputedStyle` and `querySelectorAll`, called inside the
 * document being measured. A document that assigns its own function to
 * `Element.prototype.getBoundingClientRect` therefore does not have to change its layout to change
 * the measurement — it can report whatever it likes, and a frozen, drifting page would certify as
 * stable. The tool would print a clean report about a document it never saw.
 *
 * THE FIX AND ITS LIMIT, stated together because the limit is the honest part. This script is
 * installed with `Page.addScriptToEvaluateOnNewDocument`, which CDP runs after the document object
 * exists and BEFORE any script the document itself contains. It copies the primitives onto
 * `window.__blPrimitives` and calls them with the original receivers. An author script that later
 * replaces the prototype method changes what the DOCUMENT sees; it does not change the reference
 * captured here.
 *
 * What this does NOT do is make the measurement out-of-process. A design review proposed exactly
 * that — take everything through CDP and touch nothing in the page — and it is not achievable:
 * the SVG ink passes (§5.0), the `getScreenCTM()` normalisation (§11.3 component 4) and the word
 * boxes (§9) all require execution inside the page. A claim of full isolation would be an
 * unmeasured promise, so the reachable half is taken and the rest is cross-examined instead: a
 * sample of box geometry is checked against CDP's `DOM.getBoxModel`, which is an oracle from a
 * DIFFERENT source than the thing it judges — the browser's own layout tree rather than a
 * scriptable API surface.
 *
 * ORDERING IS THE WHOLE PROPERTY. Installed after the first author script has run, this file is
 * worth nothing at all: it would faithfully capture the replacement. There is a live test that
 * makes that concrete rather than leaving it as a comment.
 */

/**
 * The script CDP evaluates on every new document, before the document's own scripts.
 *
 * `Function.prototype.call` is captured too, and used explicitly — a document that replaces
 * `call` itself could otherwise intercept every invocation below. There is no defence against a
 * document that replaces `Reflect`, `Object.getOwnPropertyDescriptor` and the prototype chain in
 * a worker before this runs, and none is claimed: this raises the cost of the attack, and the
 * raster comparison in `evidence.ts` remains the check that does not run in the page at all.
 */
const TEST_APPARATUS_CAPABILITY = "breaklint-static-test-capability";
const APPARATUS_CAPABILITY_MARKER = "__BREAKLINT_NODE_CAPABILITY__";

/**
 * The natural-space measurement, as the source of a factory over its captured dependencies, so that
 * the unit suite can run the SAME text over a fake canvas (tests/unit/natural-space.test.ts). It
 * answers the advance of one U+0020 in a CSS font shorthand, with a letter-spacing length added the
 * way the browser adds it to every character — or null, never a guess:
 *   - when `document.fonts` does not report the font loaded: asking a canvas for an unloaded font
 *     starts a font load after the measured state;
 *   - when the canvas rejected the shorthand: it then keeps the sentinel set just before;
 *   - when the letter-spacing cannot be applied, or reads back as another value;
 *   - when the width is not a positive finite number, or anything throws.
 */
export const SPACE_ADVANCE_FACTORY_SOURCE = `(deps) => (font, letterSpacing) => {
  try {
    if (!deps.loaded(font)) return null;
    const context = deps.context();
    if (!context) return null;
    deps.setFont(context, deps.sentinel);
    deps.setFont(context, font);
    if (deps.getFont(context) === deps.sentinel) return null;
    if (!deps.setLetterSpacing) { if (letterSpacing !== "0px") return null; }
    else {
      deps.setLetterSpacing(context, letterSpacing);
      if (deps.getLetterSpacing(context) !== letterSpacing) return null;
    }
    const width = deps.measureSpace(context);
    return typeof width === "number" && width > 0 && width < Infinity ? width : null;
  } catch (_) {
    return null;
  }
}`;

/**
 * What the glyphs of a text cover, measured on the same canvas and under the same conditions as the space
 * above: the advance, the glyphs' extent around the start of the baseline, and the ascent and descent of
 * the font. Null where the font is not loaded or not accepted, or an answer is not a number.
 */
export const TEXT_INK_FACTORY_SOURCE = `(deps) => (font, text) => {
  try {
    if (!deps.loaded(font, text)) return null;
    const context = deps.context();
    if (!context) return null;
    deps.setFont(context, deps.sentinel);
    deps.setFont(context, font);
    if (deps.getFont(context) === deps.sentinel) return null;
    if (deps.setLetterSpacing) deps.setLetterSpacing(context, "0px");
    const ink = deps.measure(context, text);
    for (const name of ["width", "left", "right", "ascent", "descent", "fontAscent", "fontDescent"]) {
      const value = ink[name];
      if (typeof value !== "number" || !(value > -Infinity && value < Infinity)) return null;
    }
    return ink;
  } catch (_) {
    return null;
  }
}`;

const PRIMITIVES_TEMPLATE = `(() => {
  const apparatusCapability = "${APPARATUS_CAPABILITY_MARKER}";
  const call = Function.prototype.call;
  const rectFn = Element.prototype.getBoundingClientRect;
  const rectsFn = Element.prototype.getClientRects;
  const styleFn = window.getComputedStyle;
  const qsaFn = Element.prototype.querySelectorAll;
  const docQsaFn = Document.prototype.querySelectorAll;
  const fragmentQsaFn = DocumentFragment.prototype.querySelectorAll;
  const getByIdFn = Document.prototype.getElementById;
  const sliceFn = Array.prototype.slice;
  const startsWithFn = String.prototype.startsWith;
  // Attribute access belongs here for the same reason geometry does. An audit found the break
  // collector calling 'el.getAttribute' and 'el.hasAttribute' directly while its own header claimed
  // everything went through captured references — a comment promising more than the code delivered.
  // Those two methods decide the break cause: a replaced 'getAttribute' returning "page" makes
  // every boundary look forced, which silences four layout rules on a whole document.
  const getAttrFn = Element.prototype.getAttribute;
  const setAttrFn = Element.prototype.setAttribute;
  const hasAttrFn = Element.prototype.hasAttribute;
  const closestFn = Element.prototype.closest;
  const textOf = Object.getOwnPropertyDescriptor(Node.prototype, "textContent").get;
  const textSet = Object.getOwnPropertyDescriptor(Node.prototype, "textContent").set;
  const nodeTypeOf = Object.getOwnPropertyDescriptor(Node.prototype, "nodeType").get;
  const parentOf = Object.getOwnPropertyDescriptor(Node.prototype, "parentNode").get;
  const nextOf = Object.getOwnPropertyDescriptor(Node.prototype, "nextSibling").get;
  const childrenOf = Object.getOwnPropertyDescriptor(Node.prototype, "childNodes").get;
  const createElementFn = Document.prototype.createElement;
  const appendChildFn = Node.prototype.appendChild;
  const removeChildFn = Node.prototype.removeChild;
  const addEventListenerFn = EventTarget.prototype.addEventListener;
  const definePropertyFn = Object.defineProperty;
  const freezeFn = Object.freeze;
  const randomValuesFn = Crypto.prototype.getRandomValues;
  const numberToStringFn = Number.prototype.toString;
  const padStartFn = String.prototype.padStart;
  const cssTextSet = Object.getOwnPropertyDescriptor(CSSStyleDeclaration.prototype, "cssText").set;
  const setPropertyFn = CSSStyleDeclaration.prototype.setProperty;
  const createRangeFn = Document.prototype.createRange;
  const rangeSelectNodeFn = Range.prototype.selectNodeContents;
  const rangeSetStartFn = Range.prototype.setStart;
  const rangeSetEndFn = Range.prototype.setEnd;
  const rangeRectsFn = Range.prototype.getClientRects;
  const imageDecodeFn = HTMLImageElement.prototype.decode;
  const descriptor = Object.getOwnPropertyDescriptor;
  const getter = (prototype, name) => {
    let at = prototype;
    while (at) {
      const found = descriptor(at, name);
      if (found && found.get) return found.get;
      at = Object.getPrototypeOf(at);
    }
    return null;
  };
  // Read for the SVG root identity, which is a signature over the markup. A document that
  // replaces outerHTML could otherwise hand the collector a different SVG than the one on the
  // page, and every finding in it would be attributed to markup nobody rendered. Taken through
  // the same walker as every other getter: reaching for .get on a descriptor that a document has
  // turned into a data property throws while the primitives are being installed, and then nothing
  // is measured at all.
  const outerHtmlGet = getter(Element.prototype, "outerHTML");
  const shadowRootGet = getter(Element.prototype, "shadowRoot");
  const localNameGet = getter(Element.prototype, "localName");
  // Whether an element is actually painted, answered by the browser rather than reassembled from
  // individual properties. checkVisibility covers display:none, visibility, content-visibility AND
  // opacity — including opacity INHERITED from an ancestor, which a computed-style read on the
  // element itself does not see: <g opacity="0"><text> reports opacity 1 on the child.
  const checkVisibilityFn = Element.prototype.checkVisibility;
  const rectXGet = getter(DOMRectReadOnly.prototype, "x");
  const rectYGet = getter(DOMRectReadOnly.prototype, "y");
  const rectWidthGet = getter(DOMRectReadOnly.prototype, "width");
  const rectHeightGet = getter(DOMRectReadOnly.prototype, "height");
  const rectTopGet = getter(DOMRectReadOnly.prototype, "top");
  const rectRightGet = getter(DOMRectReadOnly.prototype, "right");
  const rectBottomGet = getter(DOMRectReadOnly.prototype, "bottom");
  const rectLeftGet = getter(DOMRectReadOnly.prototype, "left");
  const rectValue = (value) => ({
    x: call.call(rectXGet, value), y: call.call(rectYGet, value),
    width: call.call(rectWidthGet, value), height: call.call(rectHeightGet, value),
    top: call.call(rectTopGet, value), right: call.call(rectRightGet, value),
    bottom: call.call(rectBottomGet, value), left: call.call(rectLeftGet, value),
  });
  const rectValues = (list) => {
    const raw = call.call(sliceFn, list), out = [];
    for (let index = 0; index < raw.length; index += 1) out[index] = rectValue(raw[index]);
    return out;
  };
  const styleGet = getter(HTMLElement.prototype, "style");
  const fontsGet = getter(Document.prototype, "fonts");
  const fontReadyGet = getter(FontFaceSet.prototype, "ready");
  const fontIteratorFn = FontFaceSet.prototype[Symbol.iterator];
  const fontIterator = call.call(fontIteratorFn, call.call(fontsGet, document));
  const fontIteratorNextFn = fontIterator.next;
  const fontStatusGet = getter(FontFace.prototype, "status");
  const fontFamilyGet = getter(FontFace.prototype, "family");
  const imageCurrentSrcGet = getter(HTMLImageElement.prototype, "currentSrc");
  const imageSrcGet = getter(HTMLImageElement.prototype, "src");
  const imageCompleteGet = getter(HTMLImageElement.prototype, "complete");
  const imageNaturalWidthGet = getter(HTMLImageElement.prototype, "naturalWidth");
  const imageNaturalHeightGet = getter(HTMLImageElement.prototype, "naturalHeight");
  const videoCurrentSrcGet = getter(HTMLMediaElement.prototype, "currentSrc");
  const videoSrcGet = getter(HTMLMediaElement.prototype, "src");
  const objectDataGet = getter(HTMLObjectElement.prototype, "data");
  const frameSrcGet = getter(HTMLIFrameElement.prototype, "src");
  const svgBBoxFn = SVGGraphicsElement.prototype.getBBox;
  const svgScreenCtmFn = SVGGraphicsElement.prototype.getScreenCTM;
  const svgTextStartFn = SVGTextContentElement.prototype.getStartPositionOfChar;
  const svgPointXGet = getter(SVGPoint.prototype, "x");
  const svgPointYGet = getter(SVGPoint.prototype, "y");
  const SVGGraphicsElementCtor = SVGGraphicsElement;
  const svgXGet = getter(SVGSVGElement.prototype, "x");
  const svgYGet = getter(SVGSVGElement.prototype, "y");
  const svgWidthGet = getter(SVGSVGElement.prototype, "width");
  const svgHeightGet = getter(SVGSVGElement.prototype, "height");
  const animatedLengthGet = getter(SVGAnimatedLength.prototype, "animVal");
  const lengthValueGet = getter(SVGLength.prototype, "value");
  const DOMPointCtor = DOMPoint;
  const matrixTransformFn = DOMPoint.prototype.matrixTransform;
  const canvasContextFn = HTMLCanvasElement.prototype.getContext;
  const canvasWidthGet = getter(HTMLCanvasElement.prototype, "width");
  const canvasHeightGet = getter(HTMLCanvasElement.prototype, "height");
  const drawImageFn = CanvasRenderingContext2D.prototype.drawImage;
  const imageDataFn = CanvasRenderingContext2D.prototype.getImageData;
  const imageDataGet = getter(ImageData.prototype, "data");
  // The natural space of a font, for type/excessive-word-spacing. A space rendered on the page is
  // no measure of it: in a justified line every space is stretched, and a space at a line end is
  // collapsed to almost nothing (0.02 px measured). The font's own advance is asked of a canvas
  // that is never inserted into the document, through references captured here like every other
  // measurement, and only for a font that is already loaded — asking for one that is not would
  // start a font load after the measured state (see the mark font below for what that costs).
  const setter = (prototype, name) => {
    let at = prototype;
    while (at) {
      const found = descriptor(at, name);
      if (found && found.set) return found.set;
      at = Object.getPrototypeOf(at);
    }
    return null;
  };
  // Taken from the document's own set rather than the FontFaceSet global, which not every
  // Chromium exposes (141 does not); before any document script has run the two are the same.
  const fontCheckFn = Object.getPrototypeOf(document.fonts).check;
  const measureTextFn = CanvasRenderingContext2D.prototype.measureText;
  const canvasFontGet = getter(CanvasRenderingContext2D.prototype, "font");
  const canvasWidthSet = setter(HTMLCanvasElement.prototype, "width");
  const canvasHeightSet = setter(HTMLCanvasElement.prototype, "height");
  const canvasFontSet = setter(CanvasRenderingContext2D.prototype, "font");
  const canvasWidthSet = setter(HTMLCanvasElement.prototype, "width"), canvasHeightSet = setter(HTMLCanvasElement.prototype, "height");
  const setTransformFn = CanvasRenderingContext2D.prototype.setTransform, fillTextFn = CanvasRenderingContext2D.prototype.fillText;
  const canvasLetterSpacingSet = setter(CanvasRenderingContext2D.prototype, "letterSpacing");
  const canvasLetterSpacingGet = getter(CanvasRenderingContext2D.prototype, "letterSpacing");
  const metricsWidthGet = getter(TextMetrics.prototype, "width");
  const metricsLeftGet = getter(TextMetrics.prototype, "actualBoundingBoxLeft");
  const metricsRightGet = getter(TextMetrics.prototype, "actualBoundingBoxRight");
  const metricsAscentGet = getter(TextMetrics.prototype, "actualBoundingBoxAscent");
  const metricsDescentGet = getter(TextMetrics.prototype, "actualBoundingBoxDescent");
  const metricsFontAscentGet = getter(TextMetrics.prototype, "fontBoundingBoxAscent");
  const metricsFontDescentGet = getter(TextMetrics.prototype, "fontBoundingBoxDescent");
  const SPACE_FONT_SENTINEL = "7px __breaklint_space_sentinel__";
  let spaceContext = null;
  const canvasText = () => {
    if (spaceContext === null) spaceContext = call.call(canvasContextFn, call.call(createElementFn, document, "canvas"), "2d");
    return spaceContext;
  };
  const styleSheetsGet = getter(Document.prototype, "styleSheets");
  const adoptedStyleSheetsGet = getter(Document.prototype, "adoptedStyleSheets");
  const sheetHrefGet = getter(StyleSheet.prototype, "href");
  const sheetRulesGet = getter(CSSStyleSheet.prototype, "cssRules");
  const ruleCssTextGet = getter(CSSRule.prototype, "cssText");
  const groupingRulesGet = typeof CSSGroupingRule === "undefined" ? null : getter(CSSGroupingRule.prototype, "cssRules");
  const mutationTypeGet = getter(MutationRecord.prototype, "type");
  const mutationAttributeNameGet = getter(MutationRecord.prototype, "attributeName");
  const animationsOfFn = Document.prototype.getAnimations, commitStylesFn = Animation.prototype.commitStyles;
  const animationEffectGet = getter(Animation.prototype, "effect"), animationStateGet = getter(Animation.prototype, "playState");
  const animationTime = Object.getOwnPropertyDescriptor(Animation.prototype, "currentTime");
  const computedTimingFn = AnimationEffect.prototype.getComputedTiming;
  const mutationRemovedNodesGet = getter(MutationRecord.prototype, "removedNodes");
  const mutationAddedNodesGet = getter(MutationRecord.prototype, "addedNodes");
  const takeRecordsFn = MutationObserver.prototype.takeRecords;
  let integrity = null;
  let keptCanvases = [];
  let footnotes = [];
  let collector = null;
  let pagedCapture = null;
  const capturePaged = (value) => {
      if (pagedCapture !== null || !value || typeof value.Previewer !== "function" ||
          typeof value.Handler !== "function" || typeof value.registerHandlers !== "function") {
        throw new Error("breaklint Paged.js apparatus export rejected");
      }
      pagedCapture = call.call(freezeFn, Object, {
        value,
        Previewer: value.Previewer,
        Handler: value.Handler,
        registerHandlers: value.registerHandlers,
      });
      // Registration is an apparatus capability too: an author handler installed in the interval
      // after bundle export but before Node setup can falsify transient Paged hook data. Keep the
      // captured original for Node-only registration and make the public entry fail closed.
      definePropertyFn(value, "registerHandlers", {
        value: () => { throw new Error("breaklint Paged.js handler registration rejected"); },
        writable: false,
        configurable: false,
        enumerable: true,
      });
  };
  const requireCapability = (candidate) => {
    if (candidate !== apparatusCapability) throw new Error("breaklint apparatus capability rejected");
  };

  Object.defineProperty(window, "__blPrimitives", {
    value: call.call(freezeFn, Object, {
      rect: (el) => rectValue(call.call(rectFn, el)),
      rects: (el) => rectValues(call.call(rectsFn, el)),
      style: (el, pseudo) => call.call(styleFn, window, el, pseudo),
      all: (root, selector) => {
        const fn = root === document ? docQsaFn : call.call(nodeTypeOf, root) === 11 ? fragmentQsaFn : qsaFn;
        return call.call(sliceFn, call.call(fn, root, selector));
      },
      byId: (id) => call.call(getByIdFn, document, id),
      startsWith: (value, prefix) => call.call(startsWithFn, String(value), prefix),
      attr: (el, name) => (el ? call.call(getAttrFn, el, name) : null),
      setAttr: (el, name, value) => call.call(setAttrFn, el, name, value),
      hasAttr: (el, name) => (el ? call.call(hasAttrFn, el, name) === true : false),
      closest: (el, selector) => (el ? call.call(closestFn, el, selector) : null),
      text: (node) => (node ? call.call(textOf, node) : ""),
      setText: (node, value) => call.call(textSet, node, value),
      nodeType: (node) => call.call(nodeTypeOf, node),
      parent: (node) => call.call(parentOf, node),
      next: (node) => call.call(nextOf, node),
      // Whether an element has a shadow tree: an open one, or most likely a closed one, which answers
      // null like none — a defined custom element without a child of its own. A closed tree on any
      // other element cannot be told from outside.
      shadowHost: (el) => {
        if (call.call(shadowRootGet, el) !== null) return true;
        return call.call(closestFn, el, ":defined") === el && call.call(sliceFn, call.call(childrenOf, el)).length === 0
          && /-/u.test(call.call(localNameGet, el));
      },
      children: (node) => (node ? call.call(sliceFn, call.call(childrenOf, node)) : []),
      create: (tag) => call.call(createElementFn, document, tag),
      append: (parent, child) => call.call(appendChildFn, parent, child),
      remove: (node) => { const parent = call.call(parentOf, node); return parent ? call.call(removeChildFn, parent, node) : null; },
      setCssText: (el, value) => call.call(cssTextSet, call.call(styleGet, el), value),
      setStyle: (el, name, value, priority) => call.call(setPropertyFn, call.call(styleGet, el), name, value, priority),
      on: (target, name, listener, options) => call.call(addEventListenerFn, target, name, listener, options),
      invoke0: (fn, receiver) => call.call(fn, receiver),
      installIntegrity: (capability, value) => {
        requireCapability(capability);
        if (integrity !== null) throw new Error("breaklint integrity apparatus installed twice");
        integrity = call.call(freezeFn, Object, value);
      },
      integrityArmLate: (capability) => { requireCapability(capability); return integrity.armLate(); },
      integrityMarkPaginationStart: (capability) => { requireCapability(capability); return integrity.markPaginationStart ? integrity.markPaginationStart() : false; },
      integrityRecordPreview: (capability, tree) => { requireCapability(capability); return integrity.recordPreview(tree); },
      integrityMarkOwn: (capability, node) => { requireCapability(capability); return integrity.markOwn(node); },
      integrityLoadLazy: (capability) => { requireCapability(capability); return integrity.loadLazy(); },
      integritySettleSource: (capability) => { requireCapability(capability); return integrity.settleSource(); },
      integrityWatchPrint: (capability) => { requireCapability(capability); return integrity.watchPrint(); },
      integrityPrintChanges: (capability) => { requireCapability(capability); return integrity.printChanges(); },
      integrityPreviewFigureTree: (capability) => { requireCapability(capability); return integrity.previewFigureTree(); },
      integrityStatus: (capability) => { requireCapability(capability); return integrity.status(); },
      installCollector: (capability, nonce, value) => {
        requireCapability(capability);
        if (collector !== null) throw new Error("breaklint collector installed twice");
        collector = call.call(freezeFn, Object, { nonce, value });
      },
      collectorResult: (capability, nonce) => {
        requireCapability(capability);
        if (!collector || collector.nonce !== nonce) throw new Error("breaklint collector identity rejected");
        return collector.value();
      },
      pagedSentinel: () => true,
      capturePaged: (value) => capturePaged(value),
      pagedApparatus: (capability) => {
        requireCapability(capability);
        if (!pagedCapture) throw new Error("breaklint Paged.js bundle was not captured");
        return pagedCapture;
      },
      registerPagedHandler: (capability, handler) => {
        requireCapability(capability);
        if (!pagedCapture || typeof handler !== "function") throw new Error("breaklint Paged.js handler rejected");
        return call.call(pagedCapture.registerHandlers, pagedCapture.value, handler);
      },
      lockPagination: (capability, target, name, value) => {
        requireCapability(capability);
        if (target !== pagedCapture?.Previewer?.prototype || name !== "preview") {
          throw new Error("breaklint pagination lock target rejected");
        }
        return call.call(definePropertyFn, Object, target, name, {
          value, writable: false, configurable: false, enumerable: false,
        });
      },
      lockPreviewer: (capability, target, name, value) => {
        requireCapability(capability);
        if (target !== pagedCapture?.value || name !== "Previewer" || value !== pagedCapture.Previewer) {
          throw new Error("breaklint Previewer lock target rejected");
        }
        return call.call(definePropertyFn, Object, target, name, {
          value, writable: false, configurable: false, enumerable: false,
        });
      },
      publishFreeze: (capability, value) => {
        requireCapability(capability);
        return call.call(definePropertyFn, Object, window, "__blFreezeParts", {
          value, writable: false, configurable: false, enumerable: false,
        });
      },
      publishOverlay: (capability, value) => {
        requireCapability(capability);
        return call.call(definePropertyFn, Object, window, "__blOverlayControl", {
          value, writable: false, configurable: false, enumerable: false,
        });
      },
      stashCanvases: (capability, elements) => { requireCapability(capability); keptCanvases = elements; return true; },
      stashedCanvases: (capability) => { requireCapability(capability); return keptCanvases; },
      // The notes Paged.js is about to lay out (src/paginate/footnotes.ts). Anyone may read them; only the apparatus writes.
      recordFootnotes: (capability, notes) => { requireCapability(capability); footnotes = notes; return true; },
      footnotes: () => { const out = []; for (const note of footnotes) out.push({ ...note }); return out; },
      mutationType: (record) => call.call(mutationTypeGet, record),
      mutationAttributeName: (record) => call.call(mutationAttributeNameGet, record),
      mutationRemovedCount: (record) => { const list = mutationRemovedNodesGet ? call.call(mutationRemovedNodesGet, record) : null; return list ? list.length : 0; },
      mutationRemovedNodes: (record) => { const list = mutationRemovedNodesGet ? call.call(mutationRemovedNodesGet, record) : null; return list ? call.call(sliceFn, list) : []; },
      mutationAddedNodes: (record) => { const list = mutationAddedNodesGet ? call.call(mutationAddedNodesGet, record) : null; return list ? call.call(sliceFn, list) : []; },
      mutationTakeRecords: (observer) => call.call(takeRecordsFn, observer),
      randomToken: () => {
        const words = new Uint32Array(4);
        call.call(randomValuesFn, window.crypto, words);
        let token = "";
        for (let index = 0; index < words.length; index += 1) {
          token += call.call(padStartFn, call.call(numberToStringFn, words[index], 16), 8, "0");
        }
        return token;
      },
      decodeImage: (image) => call.call(imageDecodeFn, image),
      imageUri: (image) => call.call(imageCurrentSrcGet, image) || call.call(imageSrcGet, image) || "",
      holdAnimationEnds: () => {
        for (const animation of call.call(animationsOfFn, document)) {
          try {
            const { fill, endTime } = call.call(computedTimingFn, call.call(animationEffectGet, animation));
            if ((fill !== "forwards" && fill !== "both") || !(endTime < Infinity) || call.call(animationStateGet, animation) === "paused") continue;
            const now = call.call(animationTime.get, animation);
            // Past the end: exactly at it, after a long delay, commitStyles() writes the beginning (Chrome 159).
            call.call(animationTime.set, animation, endTime + 1000);
            call.call(commitStylesFn, animation);
            call.call(animationTime.set, animation, now);
          } catch (_) { /* of a pseudo-element, or not displayed: there is no style attribute to hold it */ }
        }
      },
      imageComplete: (image) => call.call(imageCompleteGet, image) === true,
      fonts: () => call.call(fontsGet, document),
      fontsReady: (set) => call.call(fontReadyGet, set),
      fontFaces: (set) => {
        const out = [];
        const iterator = call.call(fontIteratorFn, set);
        while (true) {
          const item = call.call(fontIteratorNextFn, iterator);
          if (item.done) return out;
          out.push(item.value);
        }
      },
      fontStatus: (face) => call.call(fontStatusGet, face),
      fontFamily: (face) => call.call(fontFamilyGet, face),
      // first and last are two opposite corners of the local box, transformed. They are what the
      // freeze signature compares, and for that they are enough: it asks whether anything moved,
      // not where the box is.
      //
      // corners exists because the second question is not the first. Under a rotation the
      // axis-aligned screen box is NOT spanned by two opposite corners — for a box rotated 45
      // degrees the two transformed corners lie on a diagonal and the min/max over them is
      // smaller than the real extent in both axes. Anything that has to decide whether a box
      // lies inside another one needs all four.
      svgBounds: (el) => {
        const bb = call.call(svgBBoxFn, el);
        const matrix = call.call(svgScreenCtmFn, el);
        if (!matrix) return null;
        const point = (x, y) => call.call(matrixTransformFn, new DOMPointCtor(x, y), matrix);
        const topLeft = point(bb.x, bb.y);
        const bottomRight = point(bb.x + bb.width, bb.y + bb.height);
        return {
          bb,
          first: topLeft,
          last: bottomRight,
          corners: [
            topLeft,
            point(bb.x + bb.width, bb.y),
            bottomRight,
            point(bb.x, bb.y + bb.height),
          ],
        };
      },
      // Where the baseline of a character of an SVG text starts, in its own coordinates; null where it has none.
      svgTextStart: (el, index) => {
        try {
          const at = call.call(svgTextStartFn, el, index);
          return { x: call.call(svgPointXGet, at), y: call.call(svgPointYGet, at) };
        } catch (_) { return null; }
      },
      // The viewport an <svg> clips to, on the screen. The bounding rectangle is that for an outer SVG; for
      // one inside another SVG it is the box of its contents, which nothing in it can leave. There the
      // viewport is x, y, width and height in the coordinates of the parent. Null where it cannot be read, or
      // stands at an angle on the screen.
      svgViewport: (el) => {
        const parent = call.call(parentOf, el);
        if (!(parent instanceof SVGGraphicsElementCtor) || call.call(localNameGet, parent) === "foreignObject") return rectValue(call.call(rectFn, el));
        try {
          const matrix = call.call(svgScreenCtmFn, parent);
          if (!matrix) return null;
          const length = (get) => call.call(lengthValueGet, call.call(animatedLengthGet, call.call(get, el)));
          const x = length(svgXGet), y = length(svgYGet);
          const from = call.call(matrixTransformFn, new DOMPointCtor(x, y), matrix);
          const to = call.call(matrixTransformFn, new DOMPointCtor(x + length(svgWidthGet), y + length(svgHeightGet)), matrix);
          const turn = call.call(matrixTransformFn, new DOMPointCtor(x + length(svgWidthGet), y), matrix);
          const apart = (a, b) => a - b > 0.001 || b - a > 0.001;
          if (apart(turn.y, from.y) || apart(turn.x, to.x)) return null;
          const left = from.x < to.x ? from.x : to.x, top = from.y < to.y ? from.y : to.y;
          return { x: left, y: top, width: from.x + to.x - 2 * left, height: from.y + to.y - 2 * top };
        } catch (_) { return null; }
      },
      outerHtml: (el) => call.call(outerHtmlGet, el),
      painted: (el) => {
        if (typeof checkVisibilityFn !== "function") return null;
        return call.call(checkVisibilityFn, el, {
          checkOpacity: true, checkVisibilityCSS: true,
          opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true,
        }) === true;
      },
      // Whether an ancestor skips the content this element belongs to: content-visibility: hidden, which
      // also stands on the slot of a closed <details>, where no selector and no parent leads. True as
      // well for an element without a box, so the caller asks for the box first; null when the browser
      // cannot answer.
      skipped: (el) => {
        if (typeof checkVisibilityFn !== "function") return null;
        return call.call(checkVisibilityFn, el) !== true;
      },
      replaced: (el) => {
        const tag = el.tagName;
        if (tag === "IMG") return { source: call.call(imageCurrentSrcGet, el) || call.call(imageSrcGet, el) || "",
          naturalWidth: call.call(imageNaturalWidthGet, el), naturalHeight: call.call(imageNaturalHeightGet, el) };
        if (tag === "VIDEO") return { source: call.call(videoCurrentSrcGet, el) || call.call(videoSrcGet, el) || "",
          naturalWidth: 0, naturalHeight: 0 };
        if (tag === "OBJECT") return { source: call.call(objectDataGet, el) || "", naturalWidth: 0, naturalHeight: 0 };
        return { source: call.call(frameSrcGet, el) || "", naturalWidth: 0, naturalHeight: 0 };
      },
      // With \`copy\` the pixels are drawn over onto a canvas of our own: \`getContext("2d")\` on a canvas
      // without a context would give it one, and a script that wants WebGL later would get none.
      canvas: (el, maxPixels, copy) => {
        const width = call.call(canvasWidthGet, el), height = call.call(canvasHeightGet, el);
        if (typeof maxPixels === "number" && width * height > maxPixels) return { width, height, data: null };
        try {
          let source = el;
          if (copy === true && width * height > 0) {
            source = call.call(createElementFn, document, "canvas");
            call.call(canvasWidthSet, source, width);
            call.call(canvasHeightSet, source, height);
          }
          const context = call.call(canvasContextFn, source, "2d");
          if (source !== el) call.call(drawImageFn, context, el, 0, 0);
          const image = call.call(imageDataFn, context, 0, 0, width, height);
          return { width, height, data: call.call(imageDataGet, image) };
        } catch (_) {
          // Layout dimensions remain measurable even when the bitmap is tainted/unreadable.
          return { width, height, data: null };
        }
      },
      // The advance of one U+0020 in a CSS font shorthand; see SPACE_ADVANCE_FACTORY_SOURCE.
      spaceAdvance: (${SPACE_ADVANCE_FACTORY_SOURCE})({
        loaded: (font) => call.call(fontCheckFn, call.call(fontsGet, document), font, " ") === true,
        context: canvasText,
        setFont: (context, value) => call.call(canvasFontSet, context, value),
        getFont: (context) => call.call(canvasFontGet, context),
        setLetterSpacing: canvasLetterSpacingSet ? (context, value) => call.call(canvasLetterSpacingSet, context, value) : null,
        getLetterSpacing: (context) => call.call(canvasLetterSpacingGet, context),
        measureSpace: (context) => call.call(metricsWidthGet, call.call(measureTextFn, context, " ")),
        sentinel: SPACE_FONT_SENTINEL,
      }),
      // The glyphs of a text in a CSS font shorthand; see TEXT_INK_FACTORY_SOURCE.
      textInk: (${TEXT_INK_FACTORY_SOURCE})({
        loaded: (font, text) => call.call(fontCheckFn, call.call(fontsGet, document), font, text) === true,
        context: canvasText,
        setFont: (context, value) => call.call(canvasFontSet, context, value),
        getFont: (context) => call.call(canvasFontGet, context),
        setLetterSpacing: canvasLetterSpacingSet ? (context, value) => call.call(canvasLetterSpacingSet, context, value) : null,
        measure: (context, text) => {
          const metrics = call.call(measureTextFn, context, text);
          return { width: call.call(metricsWidthGet, metrics),
            left: call.call(metricsLeftGet, metrics), right: call.call(metricsRightGet, metrics),
            ascent: call.call(metricsAscentGet, metrics), descent: call.call(metricsDescentGet, metrics),
            fontAscent: call.call(metricsFontAscentGet, metrics), fontDescent: call.call(metricsFontDescentGet, metrics) };
        },
        sentinel: SPACE_FONT_SENTINEL,
      }),
      // Where a glyph paints: the left and right end of every row of a drawing 128 px to the em, as x and y from
      // the start of its baseline in pixels of the font's size. Drawn through a transform, so that a font with an
      // optical size keeps the letters of that size. Null where it cannot be drawn or paints nothing.
      glyphRows: (font, size, text) => {
        try {
          if (call.call(fontCheckFn, call.call(fontsGet, document), font, text) !== true) return null;
          const canvas = call.call(createElementFn, document, "canvas"), em = 128, side = em * 4, x0 = em, y0 = em * 2.5;
          call.call(canvasWidthSet, canvas, side); call.call(canvasHeightSet, canvas, side);
          const context = call.call(canvasContextFn, canvas, "2d"), times = em / size;
          call.call(setTransformFn, context, times, 0, 0, times, x0, y0);
          call.call(canvasFontSet, context, SPACE_FONT_SENTINEL); call.call(canvasFontSet, context, font);
          if (call.call(canvasFontGet, context) === SPACE_FONT_SENTINEL) return null;
          call.call(fillTextFn, context, text, 0, 0);
          const data = call.call(imageDataGet, call.call(imageDataFn, context, 0, 0, side, side)), points = [];
          for (let y = 0; y < side; y += 1) {
            let left = 0, right = side - 1;
            while (left < side && data[(y * side + left) * 4 + 3] < 128) left += 1;
            if (left === side) continue;
            while (data[(y * side + right) * 4 + 3] < 128) right -= 1;
            // Ink at the edge of the drawing goes on beyond it.
            if (left === 0 || right === side - 1 || y === 0 || y === side - 1) return null;
            const at = (y + 0.5 - y0) / times;
            points[points.length] = [(left - x0) / times, at]; points[points.length] = [(right + 1 - x0) / times, at];
          }
          return points.length > 0 ? points : null;
        } catch (_) { return null; }
      },
      styleSheets: () => {
        const regular = call.call(sliceFn, call.call(styleSheetsGet, document));
        const adopted = adoptedStyleSheetsGet ? call.call(sliceFn, call.call(adoptedStyleSheetsGet, document)) : [];
        return regular.concat(adopted);
      },
      sheetHref: (sheet) => call.call(sheetHrefGet, sheet),
      sheetRules: (sheet) => call.call(sliceFn, call.call(sheetRulesGet, sheet)),
      ruleCssText: (rule) => call.call(ruleCssTextGet, rule),
      nestedRules: (rule) => groupingRulesGet ? call.call(sliceFn, call.call(groupingRulesGet, rule)) : [],
      range: (node, start, end) => {
        const range = call.call(createRangeFn, document);
        if (typeof start === "number" && typeof end === "number") {
          call.call(rangeSetStartFn, range, node, start);
          call.call(rangeSetEndFn, range, node, end);
        } else {
          call.call(rangeSelectNodeFn, range, node);
        }
        return rectValues(call.call(rangeRectsFn, range));
      },
      installed: true,
    }),
    writable: false,
    configurable: false,
    enumerable: false,
  });

  // The evidence marks are set in a font of their own, and it is registered HERE — before the
  // document exists, in the same breath as the rest of the apparatus — rather than at overlay
  // time. Two measured reasons.
  //
  // Its job is to keep the marks out of the font subset the document's own text is embedded
  // with. Sharing that subset made the marked PDF carry a different font program from the
  // baseline (17 584 bytes against 15 508), which pdfjs rasterises differently: 1116 differing
  // pixels on the CI runner where poppler, with its own rasteriser, found none. The overlay check
  // read that as contamination and withheld the evidence for every document on Linux.
  //
  // And it goes in early because loading a font is a resource load, even from a data: URI. Added
  // at overlay time it registered as network activity AFTER the measured state, and the run
  // refused the document — correctly. The apparatus does not get an exemption from the rule it
  // enforces; it gets in line before the measurement starts.
  if (typeof FontFace === "function" && document.fonts && document.fonts.add) {
    try {
      const markFont = new FontFace(${JSON.stringify("__MARK_FAMILY__")}, ${JSON.stringify("__MARK_SRC__")});
      document.fonts.add(markFont);
      markFont.load();
    } catch (error) {
      // Not fatal here. A mark font that failed to arrive shows up as a measurably wrong advance
      // width in the overlay readback, which drops the binding rather than reporting a number
      // nobody can stand behind.
    }
  }
})()`;

import { MARK_FONT_FAMILY, MARK_FONT_SRC } from "../render/mark-font.ts";

/** Build the pristine-realm payload with a Node-held capability that never enters served HTML. */
export function primitivesSource(capability: string): string {
  if (!/^[a-f0-9]{32,128}$/u.test(capability) && capability !== TEST_APPARATUS_CAPABILITY) {
    throw new Error("invalid apparatus capability");
  }
  return assertSubstituted(
    PRIMITIVES_TEMPLATE.replace(APPARATUS_CAPABILITY_MARKER, capability)
      // Stringified HERE, not before: the src descriptor ends in `format("truetype")`, and
      // substituting it into an already-quoted literal put those quotes into the source
      // unescaped. The apparatus then failed to parse and every live case went red at once.
      .replace('"__MARK_FAMILY__"', JSON.stringify(MARK_FONT_FAMILY))
      .replace('"__MARK_SRC__"', JSON.stringify(MARK_FONT_SRC))
  );
}

/**
 * Both placeholders must be gone. A failed substitution does not fail loudly on its own: the
 * page would call `new FontFace` with the literal string `__MARK_SRC__`, that throws, and the
 * try/catch around the registration — which is there so a missing font degrades to a dropped
 * binding rather than a dead run — would swallow it. The marks would then quietly fall back into
 * the document's font and the whole defect this font exists to remove would be back, visible only
 * to the live suite. This is a one-line check against a failure mode that already happened once,
 * when an unescaped quote in the src descriptor turned every live case red at the same moment.
 */
function assertSubstituted(source: string): string {
  for (const placeholder of ["__MARK_FAMILY__", "__MARK_SRC__"]) {
    if (source.includes(placeholder)) {
      throw new Error(`apparatus payload still contains ${placeholder} — the mark font was not substituted`);
    }
  }
  return source;
}

/** Static payload for direct primitive tests. Production creates a fresh capability per page. */
export const PRIMITIVES_SOURCE = primitivesSource(TEST_APPARATUS_CAPABILITY);
export const TEST_PRIMITIVES_CAPABILITY = TEST_APPARATUS_CAPABILITY;

/**
 * Whether the primitives survived to measurement time.
 *
 * Checked rather than assumed: if the install failed, or a document managed to delete the binding,
 * every number after this point would come from whatever the document wanted. The measurement then
 * refuses. `installed: true` on a frozen, non-configurable property is not proof against a
 * determined attacker who ran before CDP — it is proof that the ordinary failure (the script never
 * ran, because the CDP session was not the one that loaded the document) is caught.
 */
export const PRIMITIVES_CHECK = `(() => {
  const p = window.__blPrimitives;
  if (!p || p.installed !== true) return { ok: false, reason: "the primitive references were never installed" };
  const d = Object.getOwnPropertyDescriptor(window, "__blPrimitives");
  if (!d || d.writable === true || d.configurable === true) {
    return { ok: false, reason: "the primitive references are replaceable, so they prove nothing" };
  }
  for (const name of ["fontsReady", "fontFaces", "fontStatus", "fontFamily", "imageUri", "svgBounds", "svgViewport", "svgTextStart", "textInk", "glyphRows",
    "outerHtml", "painted", "shadowHost", "byId", "replaced", "canvas", "spaceAdvance", "styleSheets", "sheetHref", "sheetRules", "ruleCssText", "nestedRules",
    "rects", "setAttr", "setText", "nodeType", "parent", "next", "create", "append", "remove", "setCssText",
    "setStyle", "on", "invoke0", "installIntegrity", "integrityArmLate", "integrityMarkPaginationStart", "integrityRecordPreview", "integrityMarkOwn", "integrityLoadLazy", "integritySettleSource", "integrityWatchPrint", "integrityPrintChanges", "imageComplete", "holdAnimationEnds", "integrityPreviewFigureTree",
    "integrityStatus", "installCollector", "collectorResult", "lockPagination", "lockPreviewer",
    "publishFreeze", "publishOverlay", "stashCanvases", "stashedCanvases", "recordFootnotes", "footnotes", "mutationType", "mutationAttributeName", "mutationRemovedCount", "mutationRemovedNodes", "mutationAddedNodes", "mutationTakeRecords", "randomToken", "startsWith"]) {
    if (typeof p[name] !== "function") return { ok: false, reason: "captured primitive missing: " + name };
  }
  return { ok: true, reason: "" };
})()`;

export interface PrimitivesStatus {
  ok: boolean;
  reason: string;
}
