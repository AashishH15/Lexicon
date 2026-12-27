// Draw red underlines for grammar matches.

(function () {
  "use strict";

  const LAYER_ID = "lexicon-squiggle-layer";
  const STYLE_ID = "lexicon-squiggle-style";
  const MIRROR_ID = "lexicon-squiggle-mirror";

  const STYLE =
    `#${LAYER_ID}{position:fixed;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:2147483645;overflow:hidden}` +
    `#${LAYER_ID} .lexicon-squiggle{position:absolute;height:4px;background-image:url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='9' height='4'><path d='M0 3 Q 2.25 1 4.5 3 T 9 3' fill='none' stroke='%23e5484d' stroke-width='1.4'/></svg>");background-repeat:repeat-x;background-size:9px 4px}` +
    `#${LAYER_ID} .lexicon-squiggle-flash{animation:lexicon-squiggle-flash 900ms ease-in-out;transform-origin:center}` +
    `#${LAYER_ID} .lexicon-squiggle-flash::before{content:"";position:absolute;left:-2px;top:calc(3px - var(--lexicon-error-height, 16px));width:calc(100% + 4px);height:var(--lexicon-error-height, 16px);box-sizing:border-box;border:1px solid rgba(229,72,77,.56);border-radius:3px;background:rgba(229,72,77,.06);box-shadow:0 0 0 0 rgba(229,72,77,0);pointer-events:none;animation:lexicon-error-box-flash 900ms ease-in-out}` +
    "@keyframes lexicon-squiggle-flash{0%,100%{filter:drop-shadow(0 0 0 rgba(229,72,77,0));transform:scaleY(1)}25%,75%{filter:drop-shadow(0 0 1px rgba(229,72,77,.55));transform:scaleY(1.1)}50%{filter:drop-shadow(0 0 2px rgba(229,72,77,.72));transform:scaleY(1.18)}}" +
    "@keyframes lexicon-error-box-flash{0%,100%{opacity:0;box-shadow:0 0 0 0 rgba(229,72,77,0)}20%,80%{opacity:.58;box-shadow:0 0 0 1px rgba(229,72,77,.14)}50%{opacity:.7;box-shadow:0 0 2px 1px rgba(229,72,77,.18)}}" +
    `@media (prefers-reduced-motion:reduce){#${LAYER_ID} .lexicon-squiggle-flash{animation:none;filter:drop-shadow(0 0 1px rgba(229,72,77,.55))}#${LAYER_ID} .lexicon-squiggle-flash::before{animation:none;opacity:.58;box-shadow:0 0 0 1px rgba(229,72,77,.14)}}` +
    `#${MIRROR_ID},.lexicon-squiggle-mirror{position:absolute;visibility:hidden;white-space:pre-wrap;overflow:hidden;pointer-events:none}`;

  let state = null; // { field, ranges, text, spans?, mirror?, onActivate, onDeactivate }
  let boundField = null;
  let hitRegions = []; // { index, left, top, right, bottom, rect }
  let activeIndex = null;
  let listenersBound = false;

  function ensureLayer() {
    if (!document.getElementById(STYLE_ID)) {
      const style = document.createElement("style");
      style.id = STYLE_ID;
      style.textContent = STYLE;
      document.documentElement.appendChild(style);
    }
    let layer = document.getElementById(LAYER_ID);
    if (!layer) {
      layer = document.createElement("div");
      layer.id = LAYER_ID;
      document.documentElement.appendChild(layer);
    }
    return layer;
  }

  const INPUT_SYNC_EVENTS = ["scroll", "input", "keyup", "mouseup"];
  const CLIP_OVERFLOW_VALUES = new Set(["auto", "scroll", "hidden", "clip"]);

  function isMirroredField(field) {
    return Boolean(
      field && (field.tagName === "TEXTAREA" || field.tagName === "INPUT"),
    );
  }

  function mirroredKind(field) {
    if (field && field.tagName === "INPUT") return "input";
    if (field && field.tagName === "TEXTAREA") return "textarea";
    return "contenteditable";
  }

  function parseOverflowAxes(style) {
    const shorthand = String(style?.overflow || "visible").trim().split(/\s+/);
    const ox = String(style?.overflowX || shorthand[0] || "visible").toLowerCase();
    const oy = String(
      style?.overflowY || shorthand[1] || shorthand[0] || "visible",
    ).toLowerCase();
    return { ox, oy };
  }

  function hasBoxContainment(style) {
    return /\b(layout|paint|strict|content)\b/.test(
      String(style?.contain || ""),
    );
  }

  function createsFixedContainingBlock(style) {
    if (!style) return false;
    const isSet = (value) => Boolean(value && value !== "none");
    return (
      isSet(style.transform) ||
      isSet(style.filter) ||
      isSet(style.backdropFilter) ||
      isSet(style.perspective) ||
      hasBoxContainment(style) ||
      /\b(transform|filter|backdrop-filter|perspective|contain)\b/.test(
        String(style.willChange || ""),
      )
    );
  }

  function parentAcrossShadow(node) {
    if (!node) return null;
    if (node.assignedSlot) return node.assignedSlot;
    if (node.parentElement) return node.parentElement;
    const root =
      typeof node.getRootNode === "function"
        ? node.getRootNode()
        : node.parentNode;
    return root && root.host ? root.host : null;
  }

  function bodyPropagatesOverflow(doc) {
    const root = doc && doc.documentElement;
    if (!root || typeof getComputedStyle !== "function") return false;
    const rootStyle = getComputedStyle(root);
    if (!rootStyle) return false;
    const { ox, oy } = parseOverflowAxes(rootStyle);
    return ox === "visible" && oy === "visible" && !hasBoxContainment(rootStyle);
  }

  function clipRectForAncestor(el, style) {
    const { ox, oy } = parseOverflowAxes(style);
    const clipX = CLIP_OVERFLOW_VALUES.has(ox);
    const clipY = CLIP_OVERFLOW_VALUES.has(oy);
    if (!clipX && !clipY) return null;
    if (typeof el.getBoundingClientRect !== "function") return null;

    const rect = el.getBoundingClientRect();
    const bl = parseFloat(style.borderLeftWidth) || 0;
    const br = parseFloat(style.borderRightWidth) || 0;
    const bt = parseFloat(style.borderTopWidth) || 0;
    const bb = parseFloat(style.borderBottomWidth) || 0;
    const scaleX = el.offsetWidth > 0 && rect.width > 0 ? rect.width / el.offsetWidth : 1;
    const scaleY = el.offsetHeight > 0 && rect.height > 0 ? rect.height / el.offsetHeight : 1;

    let left = rect.left + bl * scaleX;
    let right = rect.right - br * scaleX;
    if (typeof el.clientWidth === "number") {
      if (style.direction === "rtl") {
        const outerWidth =
          typeof el.offsetWidth === "number"
            ? el.offsetWidth
            : el.clientWidth + bl + br;
        const scrollbarW = Math.max(0, outerWidth - bl - br - el.clientWidth);
        left = rect.left + (bl + scrollbarW) * scaleX;
        right = rect.right - br * scaleX;
      } else {
        right = rect.left + (bl + el.clientWidth) * scaleX;
      }
    }

    const top = rect.top + bt * scaleY;
    const bottom =
      typeof el.clientHeight === "number"
        ? rect.top + (bt + el.clientHeight) * scaleY
        : rect.bottom - bb * scaleY;

    return { clipX, clipY, left, top, right, bottom };
  }

  function viewportRect(doc) {
    if (typeof window === "undefined") return null;
    const root =
      (doc && doc.documentElement) ||
      (typeof document !== "undefined" ? document.documentElement : null);
    const hasW = Number.isFinite(window.innerWidth);
    const hasH = Number.isFinite(window.innerHeight);
    if (!hasW && !hasH) return null;
    const vw = hasW
      ? Number.isFinite(root?.clientWidth) && root.clientWidth > 0
        ? Math.min(window.innerWidth, root.clientWidth)
        : window.innerWidth
      : Infinity;
    const vh = hasH
      ? Number.isFinite(root?.clientHeight) && root.clientHeight > 0
        ? Math.min(window.innerHeight, root.clientHeight)
        : window.innerHeight
      : Infinity;
    return { left: hasW ? 0 : -Infinity, top: hasH ? 0 : -Infinity, right: vw, bottom: vh };
  }

  function inputClipRect(field) {
    if (!field || typeof field.getBoundingClientRect !== "function") return null;
    const rect = field.getBoundingClientRect();
    const computed =
      typeof getComputedStyle === "function" ? getComputedStyle(field) : null;
    const borderL = parseFloat(computed?.borderLeftWidth) || 0;
    const borderR = parseFloat(computed?.borderRightWidth) || 0;
    const borderT = parseFloat(computed?.borderTopWidth) || 0;
    const borderB = parseFloat(computed?.borderBottomWidth) || 0;
    const padL = parseFloat(computed?.paddingLeft) || 0;
    const padR = parseFloat(computed?.paddingRight) || 0;
    return {
      left: rect.left + borderL + padL,
      right: rect.right - borderR - padR,
      top: rect.top + borderT,
      bottom: rect.bottom - borderB,
    };
  }

  function textareaClipRect(field) {
    const rect = field.getBoundingClientRect();
    const computed =
      typeof getComputedStyle === "function" ? getComputedStyle(field) : null;
    const bl = parseFloat(computed?.borderLeftWidth) || 0;
    const br = parseFloat(computed?.borderRightWidth) || 0;
    const bt = parseFloat(computed?.borderTopWidth) || 0;
    const bb = parseFloat(computed?.borderBottomWidth) || 0;
    const scaleX = field.offsetWidth > 0 && rect.width > 0 ? rect.width / field.offsetWidth : 1;
    const scaleY = field.offsetHeight > 0 && rect.height > 0 ? rect.height / field.offsetHeight : 1;
    let left = rect.left + bl * scaleX;
    let right = rect.right - br * scaleX;
    if (typeof field.clientWidth === "number" && field.clientWidth > 0) {
      if (computed?.direction === "rtl") {
        const outerWidth =
          typeof field.offsetWidth === "number" && field.offsetWidth > 0
            ? field.offsetWidth
            : field.clientWidth + bl + br;
        const scrollbarW = Math.max(0, outerWidth - bl - br - field.clientWidth);
        left = rect.left + (bl + scrollbarW) * scaleX;
      } else {
        right = rect.left + (bl + field.clientWidth) * scaleX;
      }
    }
    const top = rect.top + bt * scaleY;
    const bottom =
      typeof field.clientHeight === "number" && field.clientHeight > 0
        ? rect.top + (bt + field.clientHeight) * scaleY
        : rect.bottom - bb * scaleY;
    return { left, top, right, bottom };
  }

  // Returns undefined when bounds cannot be measured, null when completely clipped.
  // Keeps own field bounds separate from ancestor scroll-container bounds so
  // compact textareas still underline visible wrapped text while overflow
  // ancestors never leave orphaned underlines pinned to their borders.
  function fieldVisibleClipRect(field) {
    if (!field || typeof field.getBoundingClientRect !== "function") {
      return undefined;
    }
    const kind = mirroredKind(field);
    const own =
      kind === "input"
        ? inputClipRect(field)
        : kind === "textarea"
          ? textareaClipRect(field)
          : field.getBoundingClientRect();
    let ancLeft = -Infinity;
    let ancTop = -Infinity;
    let ancRight = Infinity;
    let ancBottom = Infinity;
    let hasAncestorClip = false;
    const doc =
      field.ownerDocument || (typeof document !== "undefined" ? document : null);
    const vp = viewportRect(doc);
    if (vp) {
      ancLeft = Math.max(ancLeft, vp.left);
      ancTop = Math.max(ancTop, vp.top);
      ancRight = Math.min(ancRight, vp.right);
      ancBottom = Math.min(ancBottom, vp.bottom);
      hasAncestorClip = true;
    }

    if (typeof getComputedStyle === "function") {
      let currentPos = getComputedStyle(field)?.position || "static";
      let el = parentAcrossShadow(field);
      const seen = new Set();
      while (el && !seen.has(el) && el !== doc?.documentElement) {
        seen.add(el);
        const style = getComputedStyle(el);
        if (style) {
          if (currentPos === "fixed" && !createsFixedContainingBlock(style)) {
            el = parentAcrossShadow(el);
            continue;
          }
          const skipBodyClip =
            el === doc?.body &&
            bodyPropagatesOverflow(doc) &&
            !hasBoxContainment(style);
          const clip = skipBodyClip ? null : clipRectForAncestor(el, style);
          if (clip) {
            hasAncestorClip = true;
            if (clip.clipX) {
              ancLeft = Math.max(ancLeft, clip.left);
              ancRight = Math.min(ancRight, clip.right);
            }
            if (clip.clipY) {
              ancTop = Math.max(ancTop, clip.top);
              ancBottom = Math.min(ancBottom, clip.bottom);
            }
          }
          if (currentPos === "fixed") {
            currentPos = style.position || "static";
          } else if (style.position === "fixed") {
            currentPos = "fixed";
          }
        }
        el = parentAcrossShadow(el);
      }
    }

    const left = Math.max(own.left, ancLeft);
    const top = Math.max(own.top, ancTop);
    const right = Math.min(own.right, ancRight);
    const bottom = Math.min(own.bottom, ancBottom);
    if (right <= left || bottom <= top) return null;
    return {
      left,
      top,
      right,
      bottom,
      ancestor: hasAncestorClip
        ? { left: ancLeft, top: ancTop, right: ancRight, bottom: ancBottom }
        : null,
    };
  }

  function clipRectToBounds(rect, bounds) {
    if (!bounds) return rect;
    const left = Math.max(rect.left, bounds.left);
    const right = Math.min(rect.right, bounds.right);
    const top = Math.max(rect.top, bounds.top);
    const bottom = Math.min(rect.bottom, bounds.bottom);
    if (right <= left || bottom <= top) return null;
    return {
      left,
      top,
      right,
      bottom,
      width: right - left,
      height: bottom - top,
    };
  }

  function clipSquiggleRect(rect, clip) {
    if (clip === undefined) return rect;
    if (clip === null) return null;
    const lineTop = rect.bottom - 3;
    // Hide the underline once its baseline leaves an overflow ancestor or
    // viewport so partial vertical clipping never pins a line to a border.
    if (
      clip.ancestor &&
      (lineTop < clip.ancestor.top || lineTop > clip.ancestor.bottom)
    ) {
      return null;
    }
    if (rect.bottom - 3 < clip.top || rect.top >= clip.bottom) {
      return null;
    }
    return clipRectToBounds(rect, clip);
  }

  function addSquiggle(layer, rect, matchIndex, clipped = false) {
    const el = document.createElement("div");
    el.className = "lexicon-squiggle";
    el.style.left = `${rect.left}px`;
    el.style.top = `${rect.bottom - 3}px`;
    el.style.width = `${clipped ? rect.width : Math.max(2, rect.width)}px`;
    if (typeof el.style.setProperty === "function") {
      el.style.setProperty(
        "--lexicon-error-height",
        `${Math.max(1, Number(rect.height) || 1)}px`,
      );
    }
    layer.appendChild(el);

    if (typeof matchIndex === "number" && rect.width > 0 && rect.height > 0) {
      hitRegions.push({
        index: matchIndex,
        el,
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        rect: {
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
          width: rect.width,
          height: rect.height,
        },
      });
    }
  }

  // Origin of the hidden textarea mirror in document coordinates.
  // The mirror is absolutely positioned, but the field rect is
  // viewport relative, so page scroll must be added back. Without it
  // every squiggle drifts by the scroll amount and leaves the screen
  // on scrolled pages.
  function mirrorOrigin(field) {
    const rect = field.getBoundingClientRect();
    const scrollX =
      (typeof window !== "undefined" && window.scrollX) || 0;
    const scrollY =
      (typeof window !== "undefined" && window.scrollY) || 0;
    return {
      left: rect.left + scrollX - (field.scrollLeft || 0),
      top: rect.top + scrollY - (field.scrollTop || 0),
    };
  }

  function mergeRanges(ranges) {
    const sorted = [...ranges].sort((a, b) => a.start - b.start);
    const out = [];
    for (const r of sorted) {
      const last = out[out.length - 1];
      if (last && r.start <= last.end) {
        last.end = Math.max(last.end, r.end);
      } else {
        out.push({ start: r.start, end: r.end });
      }
    }
    return out;
  }

  function mirrorStyle(field, computed) {
    const isInput = field && field.tagName === "INPUT";
    const fontSize = parseFloat(computed.fontSize) || 12;
    const baseLineHeight =
      computed.lineHeight === "normal"
        ? `${Math.round(fontSize * 1.2)}px`
        : computed.lineHeight;
    const padT = parseFloat(computed.paddingTop) || 0;
    const padB = parseFloat(computed.paddingBottom) || 0;
    const innerHeight = Math.max(0, (field.clientHeight || 0) - padT - padB);
    const lineHeight =
      isInput && innerHeight > 0 ? `${innerHeight}px` : baseLineHeight;
    const borderL = parseFloat(computed.borderLeftWidth) || 0;
    const borderR = parseFloat(computed.borderRightWidth) || 0;
    const scrollbar = field.offsetWidth - field.clientWidth - borderL - borderR;
    const contentWidth = field.clientWidth - Math.max(0, scrollbar);
    const out = {
      fontSize: computed.fontSize,
      fontFamily: computed.fontFamily,
      fontStyle: computed.fontStyle,
      fontWeight: computed.fontWeight,
      letterSpacing: computed.letterSpacing,
      lineHeight,
      whiteSpace: isInput ? "pre" : computed.whiteSpace || "pre-wrap",
      overflowWrap: isInput ? "normal" : computed.overflowWrap || "break-word",
      wordBreak: isInput ? "normal" : computed.wordBreak || "normal",
      paddingTop: computed.paddingTop,
      paddingRight: computed.paddingRight,
      paddingBottom: computed.paddingBottom,
      paddingLeft: computed.paddingLeft,
      borderTopWidth: computed.borderTopWidth,
      borderRightWidth: computed.borderRightWidth,
      borderBottomWidth: computed.borderBottomWidth,
      borderLeftWidth: computed.borderLeftWidth,
      contentWidth,
    };
    if (isInput) {
      out.textAlign = computed.textAlign || "left";
      out.direction = computed.direction || "ltr";
      out.textTransform = computed.textTransform || "none";
      out.textIndent = computed.textIndent || "0px";
      out.wordSpacing = computed.wordSpacing || "normal";
      out.fontVariant = computed.fontVariant || "normal";
      out.fontStretch = computed.fontStretch || "normal";
      out.tabSize = computed.tabSize || "8";
    }
    return out;
  }

  function buildMirror(field, ranges, text, mirrorId = MIRROR_ID) {
    const computed = getComputedStyle(field);
    const style = mirrorStyle(field, computed);
    const mirror = document.createElement("div");
    mirror.id = mirrorId;
    mirror.className = "lexicon-squiggle-mirror";
    const mirrorCss = {
      left: "0px",
      top: "0px",
      width: `${style.contentWidth}px`,
      height: `${field.clientHeight}px`,
      fontSize: style.fontSize,
      fontFamily: style.fontFamily,
      fontStyle: style.fontStyle,
      fontWeight: style.fontWeight,
      letterSpacing: style.letterSpacing,
      lineHeight: style.lineHeight,
      paddingTop: style.paddingTop,
      paddingRight: style.paddingRight,
      paddingBottom: style.paddingBottom,
      paddingLeft: style.paddingLeft,
      borderTopWidth: style.borderTopWidth,
      borderRightWidth: style.borderRightWidth,
      borderBottomWidth: style.borderBottomWidth,
      borderLeftWidth: style.borderLeftWidth,
      boxSizing: "content-box",
      whiteSpace: style.whiteSpace,
      overflowWrap: style.overflowWrap,
      wordBreak: style.wordBreak,
    };
    if (field.tagName === "INPUT") {
      const fieldRect =
        typeof field.getBoundingClientRect === "function"
          ? field.getBoundingClientRect()
          : null;
      mirrorCss.boxSizing = "border-box";
      mirrorCss.borderStyle = "solid";
      mirrorCss.width = `${(fieldRect && fieldRect.width) || field.offsetWidth || style.contentWidth}px`;
      mirrorCss.height = `${(fieldRect && fieldRect.height) || field.offsetHeight || field.clientHeight}px`;
      mirrorCss.textAlign = style.textAlign;
      mirrorCss.direction = style.direction;
      mirrorCss.textTransform = style.textTransform;
      mirrorCss.textIndent = style.textIndent;
      mirrorCss.wordSpacing = style.wordSpacing;
      mirrorCss.fontVariant = style.fontVariant;
      mirrorCss.fontStretch = style.fontStretch;
      mirrorCss.tabSize = style.tabSize;
    }
    Object.assign(mirror.style, mirrorCss);

    const indexed = ranges
      .map((r, index) => ({ ...r, index }))
      .filter((r) => Number.isInteger(r.start) && Number.isInteger(r.end) && r.end > r.start)
      .sort((a, b) => a.start - b.start);

    const spans = [];
    let cursor = 0;
    for (const r of indexed) {
      if (r.start < cursor) continue;
      if (r.start > cursor) {
        mirror.appendChild(document.createTextNode(text.slice(cursor, r.start)));
      }
      const span = document.createElement("span");
      span.textContent = text.slice(r.start, r.end);
      mirror.appendChild(span);
      spans.push({ el: span, index: r.index });
      cursor = r.end;
    }
    if (cursor < text.length) {
      mirror.appendChild(document.createTextNode(text.slice(cursor)));
    }
    return { mirror, spans, style };
  }

  function positionTextarea(layer) {
    const { field, mirror, spans } = state;
    const origin = mirrorOrigin(field);
    mirror.style.left = `${origin.left}px`;
    mirror.style.top = `${origin.top}px`;
    const clip = fieldVisibleClipRect(field);
    if (clip === null) return;
    for (const item of spans) {
      const rawRect = item.el.getBoundingClientRect();
      const spanRect = clipSquiggleRect(rawRect, clip);
      if (!spanRect) continue;
      addSquiggle(layer, spanRect, item.index, Boolean(clip));
    }
  }

  function positionContenteditable(layer) {
    const clip = fieldVisibleClipRect(state.field);
    if (clip === null) return;
    state.ranges.forEach((r, index) => {
      if (!r || !r.startNode || !r.endNode) return;
      const range = document.createRange();
      try {
        range.setStart(r.startNode, r.startOffset);
        range.setEnd(r.endNode, r.endOffset);
      } catch {
        return;
      }
      for (const rect of range.getClientRects()) {
        const clipped = clipSquiggleRect(rect, clip);
        if (!clipped) continue;
        addSquiggle(layer, clipped, index, Boolean(clip));
      }
    });
  }

  function render() {
    if (!state) return;
    const layer = ensureLayer();
    layer.replaceChildren();
    hitRegions = [];
    if (state.kind === "textarea" || state.kind === "input") positionTextarea(layer);
    else positionContenteditable(layer);
  }

  let rafPending = false;
  function scheduleRender() {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => {
      rafPending = false;
      render();
    });
  }

  function findHit(x, y) {
    for (let i = hitRegions.length - 1; i >= 0; i--) {
      const h = hitRegions[i];
      if (x >= h.left && x <= h.right && y >= h.top && y <= h.bottom) {
        return h;
      }
    }
    return null;
  }

  function regionsForState(fieldState) {
    return fieldState === state ? hitRegions : fieldState?.hitRegions || [];
  }

  function cancelStateFlash(fieldState) {
    if (!fieldState) return;
    fieldState.flashToken = (fieldState.flashToken || 0) + 1;
    if (fieldState.flashTimer != null && typeof clearTimeout === "function") {
      clearTimeout(fieldState.flashTimer);
      fieldState.flashTimer = null;
    }
    for (const hit of regionsForState(fieldState)) {
      hit.el?.classList?.remove("lexicon-squiggle-flash");
    }
  }

  function flashStateMatch(fieldState, matchIndex) {
    if (!fieldState || !Number.isInteger(matchIndex)) return false;
    const token = (fieldState.flashToken || 0) + 1;
    fieldState.flashToken = token;
    if (fieldState.flashTimer != null && typeof clearTimeout === "function") {
      clearTimeout(fieldState.flashTimer);
      fieldState.flashTimer = null;
    }

    const apply = () => {
      for (const hit of regionsForState(fieldState)) {
        if (hit.index !== matchIndex || !hit.el?.classList) continue;
        hit.el.classList.remove("lexicon-squiggle-flash");
        void hit.el.offsetWidth;
        hit.el.classList.add("lexicon-squiggle-flash");
      }
    };
    const remove = () => {
      for (const hit of regionsForState(fieldState)) {
        if (hit.index === matchIndex) {
          hit.el?.classList?.remove("lexicon-squiggle-flash");
        }
      }
    };

    apply();
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => {
        if (fieldState.flashToken === token) apply();
      });
    }
    if (typeof setTimeout === "function") {
      fieldState.flashTimer = setTimeout(() => {
        if (fieldState.flashToken !== token) return;
        remove();
        fieldState.flashTimer = null;
      }, 1200);
      fieldState.flashTimer?.unref?.();
    }
    return true;
  }

  function activate(hit, pinned) {
    if (!state || !hit) return;
    activeIndex = hit.index;
    if (typeof state.onActivate === "function") {
      state.onActivate(hit.index, hit.rect, { pinned: Boolean(pinned) });
    }
  }

  // Closed shadow roots retarget document capture-phase pointer events to the
  // overlay host. Skip hit-testing so overlapping squiggles cannot hijack or
  // rebuild the active tooltip during hover or click.
  function isOverSuggestionUi(event) {
    const ui = globalThis.__lexiconSuggestions;
    if (!ui || typeof ui.isSuggestionUiFocus !== "function") {
      return false;
    }
    return Boolean(ui.isSuggestionUiFocus(event));
  }

  function onPointerMove(event) {
    if (!state || isOverSuggestionUi(event)) return;
    const hit = findHit(event.clientX, event.clientY);
    if (hit && activeIndex !== hit.index) activate(hit, false);
  }

  function onPointerDown(event) {
    if (!state || isOverSuggestionUi(event)) return;
    const hit = findHit(event.clientX, event.clientY);
    if (hit) activate(hit, true);
  }

  function bindHitListeners() {
    if (listenersBound) return;
    document.addEventListener("mousemove", onPointerMove, true);
    document.addEventListener("mousedown", onPointerDown, true);
    listenersBound = true;
  }

  function unbindHitListeners() {
    if (!listenersBound) return;
    document.removeEventListener("mousemove", onPointerMove, true);
    document.removeEventListener("mousedown", onPointerDown, true);
    listenersBound = false;
  }

  function bindReposition() {
    window.addEventListener("scroll", scheduleRender, {
      capture: true,
      passive: true,
    });
    window.addEventListener("resize", scheduleRender);
    if (isMirroredField(state.field)) {
      boundField = state.field;
      const events =
        state.field.tagName === "INPUT" ? INPUT_SYNC_EVENTS : ["scroll"];
      for (const type of events) {
        boundField.addEventListener(type, scheduleRender, { passive: true });
      }
    }
  }

  function unbindReposition() {
    window.removeEventListener("scroll", scheduleRender, { capture: true });
    window.removeEventListener("resize", scheduleRender);
    if (boundField) {
      const events =
        boundField.tagName === "INPUT" ? INPUT_SYNC_EVENTS : ["scroll"];
      for (const type of events) {
        boundField.removeEventListener(type, scheduleRender);
      }
      boundField = null;
    }
  }

  function applySquiggles(field, ranges, text, options) {
    clearSquiggles();
    if (!field || !ranges || ranges.length === 0 || text == null) return;
    const opts = options || {};
    if (isMirroredField(field)) {
      const { mirror, spans } = buildMirror(field, ranges, text);
      state = {
        kind: mirroredKind(field),
        field,
        ranges,
        text,
        mirror,
        spans,
        onActivate: opts.onActivate || null,
        onDeactivate: opts.onDeactivate || null,
        flashToken: 0,
        flashTimer: null,
      };
      document.documentElement.appendChild(mirror);
    } else {
      state = {
        kind: "contenteditable",
        field,
        ranges,
        text,
        onActivate: opts.onActivate || null,
        onDeactivate: opts.onDeactivate || null,
        flashToken: 0,
        flashTimer: null,
      };
    }
    bindReposition();
    bindHitListeners();
    render();
  }

  function clearSquiggles() {
    unbindReposition();
    unbindHitListeners();
    if (state && typeof state.onDeactivate === "function") {
      state.onDeactivate();
    }
    cancelStateFlash(state);
    activeIndex = null;
    hitRegions = [];
    const layer = document.getElementById(LAYER_ID);
    if (layer) layer.remove();
    const style = document.getElementById(STYLE_ID);
    if (style) style.remove();
    const mirror = document.getElementById(MIRROR_ID);
    if (mirror) mirror.remove();
    state = null;
  }

  const fieldStates = new Map();
  let fieldMirrorCounter = 0;
  let fieldRafPending = false;
  let fieldListenersBound = false;
  let fieldActiveState = null;

  function addFieldSquiggle(fieldState, layer, rect, matchIndex, clipped = false) {
    const el = document.createElement("div");
    el.className = "lexicon-squiggle";
    el.style.left = `${rect.left}px`;
    el.style.top = `${rect.bottom - 3}px`;
    el.style.width = `${clipped ? rect.width : Math.max(2, rect.width)}px`;
    if (typeof el.style.setProperty === "function") {
      el.style.setProperty(
        "--lexicon-error-height",
        `${Math.max(1, Number(rect.height) || 1)}px`,
      );
    }
    layer.appendChild(el);
    if (typeof matchIndex !== "number" || rect.width <= 0 || rect.height <= 0) {
      return;
    }
    fieldState.hitRegions.push({
      index: matchIndex,
      el,
      left: rect.left,
      top: rect.top,
      right: rect.right,
      bottom: rect.bottom,
      rect: {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
      },
    });
  }

  function positionFieldTextarea(layer, fieldState) {
    const { field, mirror, spans } = fieldState;
    const origin = mirrorOrigin(field);
    mirror.style.left = `${origin.left}px`;
    mirror.style.top = `${origin.top}px`;
    const clip = fieldVisibleClipRect(field);
    if (clip === null) return;
    for (const item of spans) {
      const rawRect = item.el.getBoundingClientRect();
      const spanRect = clipSquiggleRect(rawRect, clip);
      if (!spanRect) continue;
      addFieldSquiggle(fieldState, layer, spanRect, item.index, Boolean(clip));
    }
  }

  function positionFieldContenteditable(layer, fieldState) {
    const clip = fieldVisibleClipRect(fieldState.field);
    if (clip === null) return;
    fieldState.ranges.forEach((range, index) => {
      if (!range || !range.startNode || !range.endNode) return;
      const domRange = document.createRange();
      try {
        domRange.setStart(range.startNode, range.startOffset);
        domRange.setEnd(range.endNode, range.endOffset);
      } catch {
        return;
      }
      for (const rect of domRange.getClientRects()) {
        const clipped = clipSquiggleRect(rect, clip);
        if (!clipped) continue;
        addFieldSquiggle(fieldState, layer, clipped, index, Boolean(clip));
      }
    });
  }

  function renderFieldSquiggles() {
    if (fieldStates.size === 0) return;
    const layer = ensureLayer();
    layer.replaceChildren();
    for (const fieldState of fieldStates.values()) {
      fieldState.hitRegions = [];
      if (fieldState.kind === "textarea" || fieldState.kind === "input") {
        positionFieldTextarea(layer, fieldState);
      } else {
        positionFieldContenteditable(layer, fieldState);
      }
    }
  }

  function scheduleFieldRender() {
    if (fieldRafPending) return;
    fieldRafPending = true;
    requestAnimationFrame(() => {
      fieldRafPending = false;
      renderFieldSquiggles();
    });
  }

  function findFieldHit(fieldState, x, y) {
    for (let i = fieldState.hitRegions.length - 1; i >= 0; i--) {
      const hit = fieldState.hitRegions[i];
      if (x >= hit.left && x <= hit.right && y >= hit.top && y <= hit.bottom) {
        return hit;
      }
    }
    return null;
  }

  function deactivateFieldSquiggle() {
    if (!fieldActiveState) return;
    if (typeof fieldActiveState.onDeactivate === "function") {
      fieldActiveState.onDeactivate();
    }
    fieldActiveState = null;
  }

  function activateFieldSquiggle(fieldState, hit, pinned) {
    if (!hit) return;
    if (
      fieldActiveState &&
      (fieldActiveState !== fieldState ||
        fieldActiveState.activeIndex !== hit.index)
    ) {
      deactivateFieldSquiggle();
    }
    fieldActiveState = fieldState;
    fieldState.activeIndex = hit.index;
    if (typeof fieldState.onActivate === "function") {
      fieldState.onActivate(hit.index, hit.rect, { pinned: Boolean(pinned) });
    }
  }

  function onFieldPointerMove(event) {
    if (isOverSuggestionUi(event)) return;
    let selectedState = null;
    let selectedHit = null;
    const states = [...fieldStates.values()];
    for (let i = states.length - 1; i >= 0; i--) {
      const hit = findFieldHit(states[i], event.clientX, event.clientY);
      if (hit) {
        selectedState = states[i];
        selectedHit = hit;
        break;
      }
    }
    if (selectedState) activateFieldSquiggle(selectedState, selectedHit, false);
    else deactivateFieldSquiggle();
  }

  function onFieldPointerDown(event) {
    if (isOverSuggestionUi(event)) return;
    const states = [...fieldStates.values()];
    for (let i = states.length - 1; i >= 0; i--) {
      const hit = findFieldHit(states[i], event.clientX, event.clientY);
      if (hit) {
        activateFieldSquiggle(states[i], hit, true);
        return;
      }
    }
  }

  function bindFieldListeners(fieldState) {
    if (!fieldListenersBound) {
      window.addEventListener("scroll", scheduleFieldRender, {
        capture: true,
        passive: true,
      });
      window.addEventListener("resize", scheduleFieldRender);
      document.addEventListener("mousemove", onFieldPointerMove, true);
      document.addEventListener("mousedown", onFieldPointerDown, true);
      fieldListenersBound = true;
    }
    if (
      (fieldState.kind === "textarea" || fieldState.kind === "input") &&
      !fieldState.scrollHandler
    ) {
      fieldState.scrollHandler = scheduleFieldRender;
      fieldState.syncEvents =
        fieldState.kind === "input" ? INPUT_SYNC_EVENTS : ["scroll"];
      for (const type of fieldState.syncEvents) {
        fieldState.field.addEventListener(type, fieldState.scrollHandler, {
          passive: true,
        });
      }
    }
  }

  function unbindFieldListeners(fieldState) {
    if (fieldState && fieldState.scrollHandler) {
      const events = fieldState.syncEvents || ["scroll"];
      for (const type of events) {
        fieldState.field.removeEventListener(type, fieldState.scrollHandler);
      }
      fieldState.scrollHandler = null;
      fieldState.syncEvents = null;
    }
    if (fieldStates.size > 0 || !fieldListenersBound) return;
    window.removeEventListener("scroll", scheduleFieldRender, {
      capture: true,
    });
    window.removeEventListener("resize", scheduleFieldRender);
    document.removeEventListener("mousemove", onFieldPointerMove, true);
    document.removeEventListener("mousedown", onFieldPointerDown, true);
    fieldListenersBound = false;
    deactivateFieldSquiggle();
  }

  function clearFieldSquiggles(field) {
    const fieldState = fieldStates.get(field);
    if (!fieldState) return;
    if (fieldActiveState === fieldState) deactivateFieldSquiggle();
    cancelStateFlash(fieldState);
    if (fieldState.mirror) fieldState.mirror.remove();
    fieldStates.delete(field);
    unbindFieldListeners(fieldState);
    if (fieldStates.size === 0) {
      const layer = document.getElementById(LAYER_ID);
      if (layer) layer.remove();
      const style = document.getElementById(STYLE_ID);
      if (style) style.remove();
      return;
    }
    scheduleFieldRender();
  }

  function scrollStateMatch(fieldState, matchIndex, options = {}) {
    if (!fieldState || !Number.isInteger(matchIndex)) return false;
    const shouldFlash = Boolean(options?.flash);
    const field = fieldState.field;
    const range = fieldState.ranges[matchIndex];
    if (!range) return false;

    if (fieldState.kind === "textarea" || fieldState.kind === "input") {
      const mirrorSpan = fieldState.spans.find(
        (item) => item.index === matchIndex,
      );
      let mirrorMeasured = false;
      if (
        mirrorSpan?.el?.getBoundingClientRect &&
        typeof field.getBoundingClientRect === "function"
      ) {
        const spanRect = mirrorSpan.el.getBoundingClientRect();
        mirrorMeasured = true;
        if (fieldState.kind === "input") {
          const clip = inputClipRect(field);
          let deltaX = 0;
          if (clip) {
            if (spanRect.left < clip.left) {
              deltaX = spanRect.left - clip.left - 4;
            } else if (spanRect.right > clip.right) {
              deltaX = spanRect.right - clip.right + 4;
            }
          }
          if (deltaX && Number.isFinite(field.scrollLeft)) {
            field.scrollLeft = Math.max(0, field.scrollLeft + deltaX);
          }
        } else {
          const fieldRect = field.getBoundingClientRect();
          let delta = 0;
          if (spanRect.top < fieldRect.top) {
            delta = spanRect.top - fieldRect.top - 4;
          } else if (spanRect.bottom > fieldRect.bottom) {
            delta = spanRect.bottom - fieldRect.bottom + 4;
          }
          if (delta && Number.isFinite(field.scrollTop)) {
            field.scrollTop += delta;
          }
        }
      }

      // setSelectionRange is a fallback for browsers that do not expose the
      // hidden mirror's line box while the textarea is internally scrolled.
      if (
        !mirrorMeasured &&
        typeof field.setSelectionRange === "function" &&
        typeof field.value === "string"
      ) {
        const start = Math.max(
          0,
          Math.min(field.value.length, Number(range.start) || 0),
        );
        const end = Math.max(
          start,
          Math.min(field.value.length, Number(range.end) || start),
        );
        try {
          field.setSelectionRange(start, end);
        } catch {
          // Some managed fields reject programmatic selection changes.
        }
      }
      if (fieldStates.has(fieldState.field)) scheduleFieldRender();
      else scheduleRender();
      if (shouldFlash) flashStateMatch(fieldState, matchIndex);
      return true;
    }

    let target = range.startNode;
    if (target && target.nodeType !== 1) target = target.parentElement;
    try {
      if (typeof target?.scrollIntoView === "function") {
        target.scrollIntoView({ block: "center", inline: "nearest" });
      } else if (typeof field.scrollIntoView === "function") {
        field.scrollIntoView({ block: "center", inline: "nearest" });
      } else {
        return false;
      }
    } catch {
      if (typeof target?.scrollIntoView === "function") {
        target.scrollIntoView();
      } else if (typeof field.scrollIntoView === "function") {
        field.scrollIntoView();
      } else {
        return false;
      }
    }
    if (fieldStates.has(fieldState.field)) scheduleFieldRender();
    else scheduleRender();
    if (shouldFlash) flashStateMatch(fieldState, matchIndex);
    return true;
  }

  function scrollToMatch(field, matchIndex, options) {
    const fieldState =
      fieldStates.get(field) || (state && state.field === field ? state : null);
    return scrollStateMatch(fieldState, matchIndex, options);
  }

  function clearAllFieldSquiggles() {
    for (const field of [...fieldStates.keys()]) clearFieldSquiggles(field);
  }

  function applyFieldSquiggles(field, ranges, text, options) {
    clearFieldSquiggles(field);
    if (!field || !ranges || ranges.length === 0 || text == null) return;
    const opts = options || {};
    const kind = mirroredKind(field);
    const fieldState = {
      field,
      kind,
      ranges,
      text,
      mirror: null,
      spans: [],
      hitRegions: [],
      activeIndex: null,
      onActivate: opts.onActivate || null,
      onDeactivate: opts.onDeactivate || null,
      flashToken: 0,
      flashTimer: null,
      scrollHandler: null,
      syncEvents: null,
    };
    fieldStates.set(field, fieldState);
    if (kind === "textarea" || kind === "input") {
      const mirrorId = `${MIRROR_ID}-${fieldMirrorCounter++}`;
      const mirrorData = buildMirror(field, ranges, text, mirrorId);
      fieldState.mirror = mirrorData.mirror;
      fieldState.spans = mirrorData.spans;
      document.documentElement.appendChild(fieldState.mirror);
    }
    bindFieldListeners(fieldState);
    renderFieldSquiggles();
  }

  globalThis.__lexiconSquiggle = {
    applySquiggles,
    clearSquiggles,
    mergeRanges,
    applyFieldSquiggles,
    clearFieldSquiggles,
    clearAllFieldSquiggles,
    scrollToMatch,
  };
})();
