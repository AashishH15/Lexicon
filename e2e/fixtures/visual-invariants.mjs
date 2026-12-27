// Browser-injectable WCAG AA contrast, overflow, and clipping auditor.
// Zero dependencies; works inside both Playwright (Chromium) and Firefox WebdriverIO.

export const AUDIT_LAYOUT_AND_CONTRAST_FN = `(doc, win, options) => {
  const opts = options || {};
  const minTextRatio = opts.minTextRatio ?? 4.5;
  const minLargeTextRatio = opts.minLargeTextRatio ?? 3.0;
  const minUiRatio = opts.minUiRatio ?? 3.0;
  const rootFallbackBg = opts.rootFallbackBg || [255, 255, 255, 1];
  const clipRoot = opts.clipSelector ? doc.querySelector(opts.clipSelector) : doc.documentElement;
  const skipSelectors = opts.skipSelectors || [];

  function clamp01(n) {
    return Math.max(0, Math.min(1, n));
  }

  function parseColor(raw) {
    if (!raw) return null;
    const s = String(raw).trim().toLowerCase();
    if (s === "transparent") return [0, 0, 0, 0];
    let m = s.match(/^rgba?\\(\\s*([\\d.]+)[,\\s]+([\\d.]+)[,\\s]+([\\d.]+)(?:\\s*[,/]\\s*([\\d.]+%?))?\\s*\\)$/);
    if (m) {
      let a = m[4] === undefined ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
      return [Number(m[1]), Number(m[2]), Number(m[3]), clamp01(a)];
    }
    m = s.match(/^color\\(\\s*srgb\\s+([\\d.]+)\\s+([\\d.]+)\\s+([\\d.]+)(?:\\s*\\/\\s*([\\d.]+%?))?\\s*\\)$/);
    if (m) {
      let a = m[4] === undefined ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
      return [Number(m[1]) * 255, Number(m[2]) * 255, Number(m[3]) * 255, clamp01(a)];
    }
    return null;
  }

  function blend(fg, bg) {
    const a = fg[3] + bg[3] * (1 - fg[3]);
    if (a <= 0) return [0, 0, 0, 0];
    return [
      (fg[0] * fg[3] + bg[0] * bg[3] * (1 - fg[3])) / a,
      (fg[1] * fg[3] + bg[1] * bg[3] * (1 - fg[3])) / a,
      (fg[2] * fg[3] + bg[2] * bg[3] * (1 - fg[3])) / a,
      a,
    ];
  }

  function luminance(rgb) {
    const ch = (v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * ch(rgb[0]) + 0.7152 * ch(rgb[1]) + 0.0722 * ch(rgb[2]);
  }

  function ratio(a, b) {
    const l1 = luminance(a);
    const l2 = luminance(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }

  function fmt(rgb) {
    return "rgb(" + Math.round(rgb[0]) + ", " + Math.round(rgb[1]) + ", " + Math.round(rgb[2]) + ")";
  }

  function describe(el) {
    const tag = el.tagName.toLowerCase();
    const id = el.id ? "#" + el.id : "";
    const cls = typeof el.className === "string" && el.className.trim()
      ? "." + el.className.trim().split(/\\s+/).slice(0, 2).join(".")
      : "";
    return tag + id + cls;
  }

  function ancestorsOf(el) {
    const list = [];
    let cur = el;
    while (cur && cur.nodeType === 1) {
      list.push(cur);
      cur = cur.parentElement;
    }
    return list;
  }

  function isSkippedByRule(el) {
    for (const node of ancestorsOf(el)) {
      if (node.hidden || node.hasAttribute("inert")) return "hidden-or-inert";
      if (node.getAttribute("aria-hidden") === "true") return "aria-hidden";
      if (node.getAttribute("aria-disabled") === "true") return "aria-disabled";
      if (node.disabled === true) return "disabled";
      if (node.getAttribute("data-decorative") === "true") return "decorative";
      const cls = node.classList;
      if (cls && (cls.contains("sr-only") || cls.contains("footer-dot"))) return "decorative";
      for (const sel of skipSelectors) {
        if (node.matches && node.matches(sel)) return "skip-selector:" + sel;
      }
      const cs = win.getComputedStyle(node);
      if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) === 0) {
        return "not-visible";
      }
    }
    return null;
  }

  function effectiveBg(el, includeSelf) {
    const chain = ancestorsOf(el);
    if (!includeSelf) chain.shift();
    chain.reverse();
    let acc = rootFallbackBg;
    let sawImageBg = false;
    for (const node of chain) {
      const cs = win.getComputedStyle(node);
      const op = clamp01(parseFloat(cs.opacity) || 0);
      const bg = parseColor(cs.backgroundColor);
      if (bg && bg[3] > 0) {
        acc = blend([bg[0], bg[1], bg[2], bg[3] * op], acc);
      } else if (cs.backgroundImage && cs.backgroundImage !== "none") {
        sawImageBg = true;
      }
    }
    return { color: acc, sawImageBg };
  }

  function effectiveOpacity(el) {
    let op = 1;
    for (const node of ancestorsOf(el)) {
      const val = parseFloat(win.getComputedStyle(node).opacity);
      if (!Number.isNaN(val)) op *= clamp01(val);
    }
    return op;
  }

  function hasDirectText(el) {
    for (const child of el.childNodes) {
      if (child.nodeType === 3 && child.nodeValue && child.nodeValue.trim().length > 0) {
        return child.nodeValue.trim();
      }
    }
    return "";
  }

  function isLargeText(cs) {
    const size = parseFloat(cs.fontSize) || 14;
    const weight = parseInt(cs.fontWeight, 10) || 400;
    return size >= 24 || (size >= 18.66 && weight >= 700);
  }

  function inScrollableAncestor(el, stopAt) {
    let cur = el.parentElement;
    while (cur && cur !== stopAt && cur.nodeType === 1) {
      const ox = win.getComputedStyle(cur).overflowX;
      if (ox === "auto" || ox === "scroll" || ox === "hidden" || ox === "clip") return true;
      cur = cur.parentElement;
    }
    return false;
  }

  const contrastFailures = [];
  const uiContrastFailures = [];
  const overflowFailures = [];
  const skipped = [];

  if (!opts.skipDocumentOverflow) {
    const docEl = doc.documentElement;
    if (docEl.scrollWidth > docEl.clientWidth + 1) {
      overflowFailures.push({
        selector: "documentElement",
        reason: "horizontal-overflow",
        scrollWidth: docEl.scrollWidth,
        clientWidth: docEl.clientWidth,
      });
    }
  }

  const scope = clipRoot || doc.body;
  const clipRect = clipRoot ? clipRoot.getBoundingClientRect() : null;
  const elements = scope.querySelectorAll("*");

  for (const el of elements) {
    const tag = el.tagName.toLowerCase();
    if (tag === "script" || tag === "style" || tag === "noscript" || tag === "option" || tag === "optgroup") continue;
    const skipReason = isSkippedByRule(el);
    if (skipReason) {
      continue;
    }
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    const cs = win.getComputedStyle(el);

    // 1. Text contrast for elements with direct text nodes
    const text = hasDirectText(el);
    if (text && tag !== "title") {
      const bgInfo = effectiveBg(el, true);
      if (bgInfo.sawImageBg && bgInfo.color === rootFallbackBg) {
        skipped.push({ selector: describe(el), reason: "background-image" });
      } else {
        const fgRaw = parseColor(cs.color);
        if (fgRaw) {
          const op = effectiveOpacity(el);
          const fg = blend([fgRaw[0], fgRaw[1], fgRaw[2], fgRaw[3] * op], bgInfo.color);
          const cr = ratio(fg, bgInfo.color);
          const large = isLargeText(cs);
          const required = large ? minLargeTextRatio : minTextRatio;
          if (cr + 0.01 < required) {
            contrastFailures.push({
              selector: describe(el),
              text: text.slice(0, 40),
              ratio: Number(cr.toFixed(2)),
              required,
              fg: fmt(fg),
              bg: fmt(bgInfo.color),
              fontSize: cs.fontSize,
              fontWeight: cs.fontWeight,
            });
          }
        }
      }
    }

    // 2. Non-text UI contrast (controls & icon-only buttons)
    const isInputControl = (tag === "input" && el.type !== "hidden" && el.type !== "range") || tag === "select" || tag === "textarea";
    const isButtonLike = tag === "button" || el.getAttribute("role") === "button" || el.getAttribute("role") === "switch";
    if (isInputControl || isButtonLike) {
      const outerBg = effectiveBg(el, false).color;
      const selfBgRaw = parseColor(cs.backgroundColor);
      const selfBg = selfBgRaw && selfBgRaw[3] > 0 ? blend(selfBgRaw, outerBg) : outerBg;
      const fillRatio = ratio(selfBg, outerBg);
      const borderWidth = Math.max(
        parseFloat(cs.borderTopWidth) || 0,
        parseFloat(cs.borderRightWidth) || 0,
        parseFloat(cs.borderBottomWidth) || 0,
        parseFloat(cs.borderLeftWidth) || 0,
      );
      const borderStyle = cs.borderTopStyle;
      const borderColor = borderWidth >= 1 && borderStyle !== "none" ? parseColor(cs.borderTopColor) : null;
      const borderRatio = borderColor && borderColor[3] > 0 ? ratio(blend(borderColor, outerBg), outerBg) : 0;
      const hasSvg = Boolean(el.querySelector("svg"));
      const hasText = (el.textContent || "").trim().length > 0;

      if (isInputControl && el.type !== "checkbox" && el.type !== "radio") {
        // Input/select/textarea need either border or fill contrast >= 3.0.
        if (Math.max(fillRatio, borderRatio) + 0.01 < minUiRatio) {
          uiContrastFailures.push({
            selector: describe(el),
            kind: "input-boundary",
            fillRatio: Number(fillRatio.toFixed(2)),
            borderRatio: Number(borderRatio.toFixed(2)),
            required: minUiRatio,
            bg: fmt(selfBg),
            outerBg: fmt(outerBg),
            border: borderColor ? fmt(borderColor) : "none",
          });
        }
      } else if (isButtonLike && !hasText && hasSvg) {
        const fgRaw = parseColor(cs.color);
        const op = effectiveOpacity(el);
        const iconFg = fgRaw ? blend([fgRaw[0], fgRaw[1], fgRaw[2], fgRaw[3] * op], selfBg) : null;
        const iconRatio = iconFg ? ratio(iconFg, selfBg) : 0;
        if (iconRatio + 0.01 < minUiRatio) {
          uiContrastFailures.push({
            selector: describe(el),
            kind: "icon-button",
            ratio: Number(iconRatio.toFixed(2)),
            required: minUiRatio,
            fg: iconFg ? fmt(iconFg) : "none",
            bg: fmt(selfBg),
          });
        }
      }
    }

    // 3. Horizontal clipping inside clipRoot for interactive controls
    if (opts.checkHorizontalClip && clipRect && (isInputControl || isButtonLike || tag === "a")) {
      if (!inScrollableAncestor(el, clipRoot)) {
        if (r.right > clipRect.right + 1.5 || r.left < clipRect.left - 1.5) {
          overflowFailures.push({
            selector: describe(el),
            reason: "clipped-horizontally",
            elLeft: Math.round(r.left),
            elRight: Math.round(r.right),
            rootLeft: Math.round(clipRect.left),
            rootRight: Math.round(clipRect.right),
          });
        }
      }
    }
  }

  return {
    contrastFailures,
    uiContrastFailures,
    overflowFailures,
    skippedCount: skipped.length,
  };
}`;
