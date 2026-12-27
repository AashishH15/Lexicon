// Suggestion badge and panel UI.

(function () {
  "use strict";

  const statusApi =
    globalThis.__lexiconLexStatus || {
      LEX_STATUS: {
        IDLE: "idle",
        CHECKING: "checking",
        DISABLED: "disabled",
        NO_CONNECTION: "no-connection",
        ISSUES: "issues",
        ALL_CLEAR: "all-clear",
        ERROR: "error",
      },
      metaFor: (status) => ({
        icon: `lex-${status}.svg`,
        label: "Lex status",
        ariaLabel: `Lex status: ${status}`,
      }),
      resolveLexStatus: ({
        checking = false,
        matches = [],
        offline = false,
        disabled = false,
        aiBusy = false,
        error = "",
      } = {}) =>
        error
          ? "error"
          : offline
            ? "no-connection"
            : disabled
              ? "disabled"
              : checking || aiBusy
                ? "checking"
                : matches.length
                  ? "issues"
                  : "all-clear",
      messageFor: (status) => status,
      iconUrl: (status) => `icons/lex-${status}.svg`,
    };

  const BADGE_SIZE = 26;
  const BADGE_COUNT_OVERHANG = 4; // Matches .issue-count right/bottom overhang.
  const SINGLE_LINE_RIGHT_INSET = 6; // Keeps count overhang inside the right border.
  const RESIZE_CLEARANCE = 20; // Free corner kept for the native resize grip.
  const CLIP_OVERFLOW_VALUES = new Set(["auto", "scroll", "hidden", "clip"]);
  const PANEL_WIDTH = 320;
  const PANEL_MAX_HEIGHT = 360;
  const PANEL_GAP = 8;
  const PANEL_DRAG_KEEP_X = 80; // Least panel width kept inside the window.
  const PANEL_DRAG_KEEP_Y = 48; // Least panel height kept inside the window.
  const TOOLTIP_WIDTH = 288;
  const TOOLTIP_GAP = 6;
  const TOOLTIP_MARGIN = 8;
  const DEFAULT_TOOLTIP_HEIGHT = 120;
  const AI_TRIGGER_WIDTH = 76;
  const AI_TRIGGER_GAP = 5;
  const HOVER_BRIDGE = 4;
  const TOOLTIP_HIDE_DELAY_MS = 200;
  const TONE_TOOLS = [
    "Express in English",
    "Rewrite",
    "Concise",
    "Summary",
    "Key Points",
    "List",
    "Friendly",
    "Professional",
    "Academic",
    "Formal",
    "Casual",
    "Playful",
    "Empathetic",
    "Persuasive",
    "Humorous",
  ];

  const MULTILINE_TONE_TOOLS = new Set([
    "Summary",
    "Key Points",
    "List",
    "Table",
  ]);

  function toolsForField(fieldKind) {
    if (fieldKind !== "input") return TONE_TOOLS;
    return TONE_TOOLS.filter((tool) => !MULTILINE_TONE_TOOLS.has(tool));
  }

  // Tone order for Express results. Match shared/expressParser.js.
  const EXPRESS_TONE_ORDER = [
    "auto",
    "professional",
    "casual",
    "friendly",
    "formal",
    "concise",
  ];

  // Shape an Express result for the tone picker. Never throw.
  // Returns badge text, tone chips, preview text, and the active tone.
  function expressToneModel(parsed, activeTone) {
    try {
      const tones =
        parsed && typeof parsed.tones === "object" && parsed.tones !== null
          ? parsed.tones
          : {};
      const detected =
        parsed && typeof parsed.detectedLanguage === "string"
          ? parsed.detectedLanguage.trim()
          : "";
      const usable = EXPRESS_TONE_ORDER.some((key) =>
        String(tones[key] || "").trim(),
      );
      const tone = EXPRESS_TONE_ORDER.includes(activeTone)
        ? activeTone
        : "auto";
      const label = (key) => key.charAt(0).toUpperCase() + key.slice(1);
      return {
        usable,
        badge:
          detected && detected.toLowerCase() !== "unknown"
            ? `${detected} -> English`
            : "",
        tones: EXPRESS_TONE_ORDER.map((key) => ({
          key,
          label: label(key),
          text: String(tones[key] || ""),
        })),
        preview: String(tones[tone] || ""),
        activeTone: tone,
      };
    } catch (e) {
      return {
        usable: false,
        badge: "",
        tones: [],
        preview: "",
        activeTone: "auto",
      };
    }
  }

  const STYLE =
    `.badge{position:fixed;width:${BADGE_SIZE}px;height:${BADGE_SIZE}px;pointer-events:auto;` +
    "border-radius:7px;background:transparent;color:#ffffff;font:600 12px/1 -apple-system,BlinkMacSystemFont,\"Segoe UI\",Helvetica,Arial,sans-serif;" +
    "display:flex;align-items:center;justify-content:center;cursor:pointer;box-shadow:none;user-select:none;z-index:2}" +
    `.badge-group{position:fixed;width:${BADGE_SIZE}px;height:${BADGE_SIZE}px;pointer-events:auto;z-index:2}` +
    `.badge-group::before,.badge-group::after{content:"";position:absolute;top:0;height:${BADGE_SIZE}px;` +
    `width:${AI_TRIGGER_GAP + HOVER_BRIDGE}px;pointer-events:auto}` +
    `.badge-group::before{left:-${AI_TRIGGER_GAP + HOVER_BRIDGE}px}` +
    `.badge-group::after{right:-${AI_TRIGGER_GAP + HOVER_BRIDGE}px}` +
    `.badge-group .ai-trigger{position:absolute;right:${BADGE_SIZE + AI_TRIGGER_GAP}px;top:0;width:${AI_TRIGGER_WIDTH}px;` +
    "height:26px;border:1px solid #d8d7d3;border-radius:13px;background:#ffffff;color:#1f6c9f;" +
    "display:flex;align-items:center;justify-content:center;gap:5px;font:600 11px/1 -apple-system,BlinkMacSystemFont,\"Segoe UI\",Helvetica,Arial,sans-serif;" +
    "box-shadow:0 2px 8px rgba(0,0,0,0.18);cursor:pointer;opacity:0;pointer-events:none;" +
    "transform:translateX(4px);transition:opacity .12s ease,transform .12s ease;white-space:nowrap}" +
    ".badge-group:hover .ai-trigger,.badge-group:focus-within .ai-trigger{opacity:1;pointer-events:auto;transform:translateX(0)}" +
    ".badge-group .ai-trigger:hover{background:#edf3fa}" +
    ".badge-group .magic-icon{display:inline-flex;width:15px;height:15px;align-items:center;justify-content:center}" +
    ".badge-group .magic-icon svg{display:block;width:15px;height:15px;fill:currentColor}" +
    ".badge .status-icon{display:block;width:100%;height:100%;border-radius:7px;object-fit:contain;filter:drop-shadow(0 1px 1.5px rgba(0,0,0,0.18));pointer-events:none}" +
    ".badge.checking .status-icon{animation:lex-status-pulse 1.25s ease-in-out infinite}" +
    ".badge .issue-count{position:absolute;right:-4px;bottom:-4px;min-width:14px;height:14px;padding:0 3px;border:1px solid #ffffff;border-radius:7px;background:#9f2f2d;color:#ffffff;font:700 9px/12px -apple-system,BlinkMacSystemFont,\"Segoe UI\",Helvetica,Arial,sans-serif;text-align:center}" +
    "@keyframes lex-status-pulse{0%,100%{opacity:.78;transform:scale(.96)}50%{opacity:1;transform:scale(1)}}" +
    "@media (prefers-reduced-motion:reduce){.badge.checking .status-icon{animation:none}}" +
    `.panel{position:fixed;width:${PANEL_WIDTH}px;max-height:${PANEL_MAX_HEIGHT}px;pointer-events:auto;` +
    "display:flex;flex-direction:column;background:#ffffff;border:1px solid #e0ded9;border-radius:8px;box-shadow:0 12px 32px rgba(0,0,0,0.22);" +
    "font:13px/1.45 -apple-system,BlinkMacSystemFont,\"Segoe UI\",Helvetica,Arial,sans-serif;color:#111111;overflow:hidden;z-index:3}" +
    `.panel[hidden]{display:none}` +
    ".panel .head{display:flex;align-items:center;justify-content:space-between;padding:8px 12px;border-bottom:1px solid #eaeaea;font-weight:600}" +
    ".panel .head{gap:6px}" +
    ".panel .drag-handle{flex:none;display:inline-flex;align-items:center;justify-content:center;width:44px;height:24px;margin:0 auto;cursor:grab;border-radius:4px;color:#3f3e3b;" +
    "touch-action:none;user-select:none}" +
    ".panel .drag-handle:hover{color:#111111;background:#ebeae6}" +
    ".panel .drag-icon{display:inline-flex;width:28px;height:18px;align-items:center;justify-content:center}" +
    ".panel .drag-icon svg{display:block;width:28px;height:18px;fill:currentColor}" +
    ".panel .drag-handle.dragging{cursor:grabbing}" +
    ".panel .close{border:none;background:none;color:#5f5e5b;font:inherit;cursor:pointer;padding:0 2px}" +
    ".panel .close-icon{display:inline-flex;width:14px;height:14px;align-items:center;justify-content:center}" +
    ".panel .close-icon svg{display:block;width:14px;height:14px;fill:currentColor}" +
    ".panel .list{overflow-y:auto;padding:6px}" +
    ".panel .empty{margin:0;padding:10px 9px;color:#5f5e5b}" +
    ".panel .row{display:flex;align-items:flex-start;gap:8px;padding:9px 10px;margin-bottom:6px;border:1px solid #dbb961;border-radius:8px;background:#ffffff;cursor:pointer}" +
    ".panel .row:hover{background:#f7f6f3}" +
    ".panel .row.active{outline:1px solid #1f6c9f;outline-offset:-1px}" +
    ".panel .row.lexicon-row-flash{animation:lexicon-row-flash 1200ms ease-in-out}" +
    "@keyframes lexicon-row-flash{0%,100%{box-shadow:0 0 0 0 rgba(229,72,77,0);background:#ffffff}25%,75%{box-shadow:0 0 0 3px rgba(229,72,77,.2);background:#f8dfd7}50%{box-shadow:0 0 0 4px rgba(229,72,77,.32);background:#f2c7c3}}" +
    "@media (prefers-reduced-motion:reduce){.panel .row.lexicon-row-flash{animation:none;box-shadow:0 0 0 3px rgba(229,72,77,.24)}}" +
    ".panel .row .text{flex:1;min-width:0}" +
    ".panel .row .message{margin:0 0 2px}" +
    ".panel .row .suggestion{margin:0;color:#5f5e5b;font-size:12px}" +
    ".panel .suggestion-box{margin:6px 0 0;padding:6px 8px;border-radius:6px;background:#f7f6f3;font-size:12px}" +
    ".panel .strike{color:#9f2f2d;text-decoration:line-through}" +
    ".panel .arrow{color:#5f5e5b;margin:0 4px}" +
    ".panel .fix{color:#346538;font-weight:600}" +
    ".panel .row.deep{border-color:#8fb8dd;background:#eef4fa}" +
    ".panel .row.deep:hover{background:#e2edf7}" +
    ".panel .deep-invite{margin:4px 3px 2px;padding:8px 9px;border:1px dashed #b9b7b0;border-radius:6px;background:#ffffff}" +
    ".panel .deep-invite p{margin:0 0 6px;font-size:12px;color:#5f5e5b}" +
    ".panel .deep-run{border:1px solid #1f6c9f;border-radius:6px;background:#1f6c9f;color:#ffffff;font:inherit;font-weight:600;padding:5px 10px;cursor:pointer}" +
    ".panel .deep-run:hover{filter:brightness(1.08)}" +
    ".panel .actions{flex:none;display:flex;flex-direction:column;gap:4px}" +
    ".panel .apply{border:1px solid #111111;border-radius:6px;background:#111111;color:#ffffff;font:inherit;font-weight:600;padding:4px 10px;cursor:pointer}" +
    ".panel .apply:hover{background:#2e2e2b}" +
    ".panel .dismiss{border:1px solid #d8d7d3;border-radius:6px;background:transparent;color:#111111;font:inherit;font-weight:500;padding:4px 10px;cursor:pointer}" +
    ".panel .dismiss:hover{background:#ebeae6}" +
    ".panel .dictionary{border:1px solid #d8d7d3;border-radius:6px;background:transparent;color:#5f5e5b;font:inherit;font-weight:500;padding:4px 10px;cursor:pointer;white-space:nowrap}" +
    ".panel .dictionary:hover{background:#ebeae6;color:#111111}" +
    ".panel .ai{border-top:1px solid #eaeaea;padding:8px;background:#efeee9}" +
    ".panel .ai-title{margin:0 0 5px;font-size:11px;font-weight:600;color:#5f5e5b}" +
    ".panel .ai-controls{display:flex;gap:5px}" +
    ".panel .ai select{min-width:0;flex:1;padding:5px 6px;border:1px solid #d8d7d3;border-radius:5px;background:#ffffff;color:#111111;font:12px/1.3 -apple-system,BlinkMacSystemFont,\"Segoe UI\",Helvetica,Arial,sans-serif}" +
    ".panel .ai-run,.panel .ai-replace{border:1px solid #1f6c9f;border-radius:5px;background:#1f6c9f;color:#ffffff;font:600 12px/1.3 -apple-system,BlinkMacSystemFont,\"Segoe UI\",Helvetica,Arial,sans-serif;padding:5px 8px;cursor:pointer}" +
    ".panel .ai-run:disabled,.panel .ai-replace:disabled{opacity:.55;cursor:default}" +
    ".panel .ai-result{margin-top:6px;padding:6px;border-radius:5px;background:#ffffff;color:#111111;font-size:12px;white-space:pre-wrap;word-break:break-word;max-height:100px;overflow-y:auto}" +
    ".panel .list,.panel .ai-result{scrollbar-width:thin;scrollbar-color:#b9b7b0 transparent}" +
    ".panel .list::-webkit-scrollbar,.panel .ai-result::-webkit-scrollbar{width:6px;height:6px}" +
    ".panel .list::-webkit-scrollbar-track,.panel .ai-result::-webkit-scrollbar-track{background:transparent}" +
    ".panel .list::-webkit-scrollbar-thumb,.panel .ai-result::-webkit-scrollbar-thumb{background:#b9b7b0;border-radius:6px}" +
    ".panel .list::-webkit-scrollbar-thumb:hover,.panel .ai-result::-webkit-scrollbar-thumb:hover{background:#9f9d96}" +
    ".panel .ai-error{margin:6px 0 0;color:#9f2f2d;font-size:11px}" +
    ".panel .ai-lang{margin:6px 0 0;font-size:11px;color:#5f5e5b}" +
    ".panel .ai-tones{display:flex;flex-wrap:wrap;gap:4px;margin-top:6px}" +
    ".panel .ai-tone{border:1px solid #d8d7d3;border-radius:5px;background:transparent;color:#111111;font:inherit;font-size:11px;padding:3px 7px;cursor:pointer}" +
    ".panel .ai-tone.active{border-color:#1f6c9f;background:#1f6c9f;color:#ffffff}" +
    `.tooltip{position:fixed;width:${TOOLTIP_WIDTH}px;box-sizing:border-box;padding:12px;pointer-events:auto;` +
    "background:#ffffff;border:1px solid #eaeaea;border-radius:8px;box-shadow:0 2px 8px rgba(0,0,0,0.04);" +
    "font:14px/1.45 -apple-system,BlinkMacSystemFont,\"Segoe UI\",Helvetica,Arial,sans-serif;color:#111111;z-index:4}" +
    `.tooltip[hidden]{display:none}` +
    ".tooltip .message{margin:0}" +
    ".tooltip .chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}" +
    ".tooltip .chip{border:1px solid #eaeaea;border-radius:4px;background:#edf3ec;color:#346538;" +
    "font:12px/1.3 -apple-system,BlinkMacSystemFont,\"Segoe UI\",Helvetica,Arial,sans-serif;padding:4px 8px;cursor:pointer}" +
    ".tooltip .chip:hover{transform:scale(1.05)}" +
    ".tooltip .actions{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}" +
    ".tooltip .dismiss,.tooltip .dictionary{border:1px solid #eaeaea;border-radius:4px;background:transparent;color:#111111;" +
    "font:12px/1.3 -apple-system,BlinkMacSystemFont,\"Segoe UI\",Helvetica,Arial,sans-serif;padding:4px 8px;cursor:pointer}" +
    ".tooltip .dismiss:hover,.tooltip .dictionary:hover{background:#f3f2ef}" +
    ".tooltip .none{margin:8px 0 0;font:10px/1.3 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;" +
    "text-transform:uppercase;letter-spacing:0.08em;color:#5f5e5b}";

  let state = null; // { field, matches, onApply, host, root, badgeEl, panelEl, tooltipEl, panelOpen, ... }
  let tooltipPinned = false;
  let tooltipOutsideBound = false;
  let tooltipHideTimer = null;
  let fieldTooltipHideTimer = null;

  function cancelTooltipHideTimer() {
    if (tooltipHideTimer) {
      clearTimeout(tooltipHideTimer);
      tooltipHideTimer = null;
    }
  }

  function cancelFieldTooltipHideTimer() {
    if (fieldTooltipHideTimer) {
      clearTimeout(fieldTooltipHideTimer);
      fieldTooltipHideTimer = null;
    }
  }

  function scheduleHideMatchTooltip() {
    if (tooltipPinned) return;
    cancelTooltipHideTimer();
    tooltipHideTimer = setTimeout(() => {
      tooltipHideTimer = null;
      hideMatchTooltip();
    }, TOOLTIP_HIDE_DELAY_MS);
  }

  function scheduleHideFieldMatchTooltip(field) {
    const target = field ? fieldStates.get(field) : fieldTooltipState;
    if (!target || target.tooltipPinned) return;
    cancelFieldTooltipHideTimer();
    fieldTooltipHideTimer = setTimeout(() => {
      fieldTooltipHideTimer = null;
      fieldHideMatchTooltip(target);
    }, TOOLTIP_HIDE_DELAY_MS);
  }

  function bindTooltipHoverHandlers(tip, { isPinned, scheduleHide, cancelHide }) {
    tip.onmouseenter = () => {
      cancelHide();
    };
    tip.onmouseleave = () => {
      if (!isPinned()) scheduleHide();
    };
  }

  function isInsideTooltipOrBadge(event, root, host, tip, badge) {
    const path =
      typeof event.composedPath === "function" ? event.composedPath() : [];
    if (path.includes(tip) || (badge && path.includes(badge))) return true;
    if (!host || (event.target !== host && !path.includes(host))) {
      return false;
    }
    // Closed shadow roots stop composedPath() and retarget event.target at
    // the host. Query the retained root to separate tooltip clicks from
    // clicks on other overlay elements inside the same host.
    if (
      root &&
      typeof root.elementFromPoint === "function" &&
      Number.isFinite(event.clientX) &&
      Number.isFinite(event.clientY)
    ) {
      const hit = root.elementFromPoint(event.clientX, event.clientY);
      if (!hit) return false;
      return Boolean(
        hit === tip ||
          tip.contains?.(hit) ||
          (badge && (hit === badge || badge.contains?.(hit))),
      );
    }
    return false;
  }

  function onTooltipOutside(event) {
    if (!state || !tooltipPinned || !state.tooltipEl || state.tooltipEl.hidden) {
      return;
    }
    if (
      isInsideTooltipOrBadge(
        event,
        state.root,
        state.host,
        state.tooltipEl,
        state.badgeEl,
      )
    ) {
      return;
    }
    hideMatchTooltip();
  }

  function bindTooltipOutside() {
    if (tooltipOutsideBound) return;
    document.addEventListener("mousedown", onTooltipOutside, true);
    tooltipOutsideBound = true;
  }

  function unbindTooltipOutside() {
    if (!tooltipOutsideBound) return;
    document.removeEventListener("mousedown", onTooltipOutside, true);
    tooltipOutsideBound = false;
  }

  function ensureHost() {
    if (state) return { host: state.host, root: state.root };
    const host = document.createElement("div");
    host.style.position = "relative";
    host.style.zIndex = "2147483646";
    // Keep the wrapper transparent to pointer events so host-page div rules
    // cannot intercept squiggle hits; interactive children opt back in.
    host.style.pointerEvents = "none";
    const root = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = STYLE;
    root.appendChild(style);
    document.documentElement.appendChild(host);
    return { host, root };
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

  // Per CSS Overflow Level 3, body overflow propagates to the viewport when
  // html leaves both axes visible without box containment.
  function bodyPropagatesOverflow(doc) {
    const root = doc && doc.documentElement;
    if (!root || typeof window.getComputedStyle !== "function") return false;
    const rootStyle = window.getComputedStyle(root);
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
    const root =
      (doc && doc.documentElement) ||
      (typeof document !== "undefined" ? document.documentElement : null);
    const vw =
      Number.isFinite(root?.clientWidth) && root.clientWidth > 0
        ? Math.min(window.innerWidth, root.clientWidth)
        : window.innerWidth;
    const vh =
      Number.isFinite(root?.clientHeight) && root.clientHeight > 0
        ? Math.min(window.innerHeight, root.clientHeight)
        : window.innerHeight;
    return { left: 0, top: 0, right: vw, bottom: vh };
  }

  function visibleFieldInfo(field) {
    if (
      !field ||
      field.isConnected === false ||
      typeof field.getBoundingClientRect !== "function"
    ) {
      return null;
    }
    const doc =
      field.ownerDocument || (typeof document !== "undefined" ? document : null);
    const fieldRect = field.getBoundingClientRect();
    const vp = viewportRect(doc);
    let left = Math.max(fieldRect.left, vp.left);
    let top = Math.max(fieldRect.top, vp.top);
    let right = Math.min(fieldRect.right, vp.right);
    let bottom = Math.min(fieldRect.bottom, vp.bottom);
    let clippedRight = false;
    let clippedBottom = false;
    const clipTargets = [field];
    const shadowScrollers = [];

    if (
      typeof window !== "undefined" &&
      typeof window.getComputedStyle === "function"
    ) {
      let currentPos = window.getComputedStyle(field)?.position || "static";
      let el = parentAcrossShadow(field);
      const seen = new Set();
      while (el && !seen.has(el) && el !== doc?.documentElement) {
        seen.add(el);
        const style = window.getComputedStyle(el);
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
            clipTargets.push(el);
            if (clip.clipX) {
              left = Math.max(left, clip.left);
              if (clip.right < fieldRect.right) clippedRight = true;
              right = Math.min(right, clip.right);
            }
            if (clip.clipY) {
              top = Math.max(top, clip.top);
              if (clip.bottom < fieldRect.bottom) clippedBottom = true;
              bottom = Math.min(bottom, clip.bottom);
            }
            const root = typeof el.getRootNode === "function" ? el.getRootNode() : null;
            // Scroll events are non-composed and do not cross Shadow DOM roots.
            if (root && root !== doc && root.host) {
              shadowScrollers.push(el);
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

    // Keep clipTargets and shadowScrollers even when fully clipped out so
    // scroll/resize recovery listeners remain attached.
    const visibleRect =
      right <= left || bottom <= top
        ? null
        : {
            left,
            top,
            right,
            bottom,
            width: right - left,
            height: bottom - top,
          };
    return {
      fieldRect,
      visibleRect,
      clippedRight,
      clippedBottom,
      clipTargets,
      shadowScrollers,
    };
  }

  function fieldInViewport(field) {
    const info = visibleFieldInfo(field);
    return Boolean(info && info.visibleRect);
  }

  // True when the field shows a native resize grip in its corner.
  // Textareas carry one by default; other elements need an explicit
  // resize value. Never throw; unknown engines keep corner placement.
  function fieldAllowsResize(field) {
    try {
      if (
        typeof window === "undefined" ||
        typeof window.getComputedStyle !== "function"
      ) {
        return false;
      }
      const resize = window.getComputedStyle(field).resize || "";
      if (
        resize === "both" ||
        resize === "vertical" ||
        resize === "horizontal"
      ) {
        return true;
      }
      return field?.tagName === "TEXTAREA" && resize !== "none";
    } catch {
      return false;
    }
  }

  function badgePosition(field, precomputedInfo) {
    const info =
      precomputedInfo === undefined ? visibleFieldInfo(field) : precomputedInfo;
    if (!info || !info.visibleRect) return null;
    const { fieldRect, visibleRect, clippedRight, clippedBottom } = info;
    const fieldWidth = Number.isFinite(fieldRect.width)
      ? fieldRect.width
      : fieldRect.right - fieldRect.left;
    const fieldHeight = Number.isFinite(fieldRect.height)
      ? fieldRect.height
      : fieldRect.bottom - fieldRect.top;
    // Hide when clipping shrinks the visible slice below badge size while
    // keeping naturally compact unclipped fields visible.
    if (
      (visibleRect.width < BADGE_SIZE && visibleRect.width < fieldWidth) ||
      (visibleRect.height < BADGE_SIZE && visibleRect.height < fieldHeight)
    ) {
      return null;
    }
    const vp = viewportRect(field?.ownerDocument);
    const maxRight = Math.min(
      visibleRect.right - (clippedRight ? BADGE_COUNT_OVERHANG : 0),
      vp.right - 8,
    );
    const maxBottom = Math.min(
      visibleRect.bottom - (clippedBottom ? BADGE_COUNT_OVERHANG : 0),
      vp.bottom - 8,
    );
    const clearance = fieldAllowsResize(field) ? RESIZE_CLEARANCE : 0;
    const isSingleLineInput = field?.tagName === "INPUT";
    const targetLeft = isSingleLineInput
      ? fieldRect.right - BADGE_SIZE - SINGLE_LINE_RIGHT_INSET
      : fieldRect.right - BADGE_SIZE - clearance;
    const targetTop = isSingleLineInput
      ? fieldRect.top + (fieldHeight - BADGE_SIZE) / 2
      : fieldRect.bottom - BADGE_SIZE;
    return {
      left: Math.max(
        visibleRect.left,
        Math.min(targetLeft, maxRight - BADGE_SIZE),
      ),
      top: Math.max(
        visibleRect.top,
        Math.min(targetTop, maxBottom - BADGE_SIZE),
      ),
    };
  }

  // Place the panel next to the badge. Prefer above the badge.
  function panelPosition(badge, panelHeight, fieldRect) {
    const height = Math.min(
      panelHeight || PANEL_MAX_HEIGHT,
      PANEL_MAX_HEIGHT,
    );
    let left = badge.left + BADGE_SIZE - PANEL_WIDTH;
    left = Math.max(8, Math.min(left, window.innerWidth - PANEL_WIDTH - 8));

    let top = badge.top - PANEL_GAP - height;
    let bottom = window.innerHeight - badge.top + PANEL_GAP;
    if (top < 8) {
      top = badge.top + BADGE_SIZE + PANEL_GAP;
      bottom = null;
      if (top + height > window.innerHeight - 8) {
        top = Math.max(8, window.innerHeight - 8 - height);
      }
    }

    // For short fields, move the panel so it does not cover the text or crowd the top border.
    if (fieldRect && fieldRect.height < PANEL_MAX_HEIGHT) {
      const overlapsField =
        top < fieldRect.bottom && top + height > fieldRect.top - PANEL_GAP;
      if (overlapsField) {
        const aboveField = fieldRect.top - PANEL_GAP - height;
        if (aboveField >= 8) {
          top = aboveField;
          bottom = window.innerHeight - fieldRect.top + PANEL_GAP;
        } else {
          const rightOfField = fieldRect.right + PANEL_GAP;
          const leftOfField = fieldRect.left - PANEL_GAP - PANEL_WIDTH;
          if (rightOfField + PANEL_WIDTH <= window.innerWidth - 8) {
            left = rightOfField;
            bottom = null;
          } else if (leftOfField >= 8) {
            left = leftOfField;
            bottom = null;
          }
        }
      }
    }
    return { left, top, bottom };
  }

  function measureTooltipHeight(tip) {
    if (!tip) return 0;
    const rect =
      typeof tip.getBoundingClientRect === "function"
        ? tip.getBoundingClientRect()
        : null;
    const rectHeight = Number(rect?.height) || 0;
    const offsetHeight = Number(tip.offsetHeight) || 0;
    return Math.ceil(Math.max(rectHeight, offsetHeight));
  }

  function tooltipPosition(anchorRect, tooltipHeight) {
    const height =
      Number.isFinite(tooltipHeight) && tooltipHeight > 0
        ? tooltipHeight
        : DEFAULT_TOOLTIP_HEIGHT;
    let left = anchorRect.left;
    left = Math.max(
      TOOLTIP_MARGIN,
      Math.min(left, window.innerWidth - TOOLTIP_WIDTH - TOOLTIP_MARGIN),
    );
    const belowTop = anchorRect.bottom + TOOLTIP_GAP;
    const maxBottom = window.innerHeight - TOOLTIP_MARGIN;
    if (belowTop + height <= maxBottom) {
      return { left, top: belowTop, maxHeight: null };
    }
    const aboveTop = anchorRect.top - TOOLTIP_GAP - height;
    if (aboveTop >= TOOLTIP_MARGIN) {
      return { left, top: aboveTop, maxHeight: null };
    }
    // Neither side fits at full height. Pick the taller side and cap height so
    // the tooltip stays in the viewport without overlapping the anchor.
    const spaceAbove = Math.max(0, anchorRect.top - TOOLTIP_GAP - TOOLTIP_MARGIN);
    const spaceBelow = Math.max(0, maxBottom - belowTop);
    if (spaceAbove >= spaceBelow) {
      return { left, top: TOOLTIP_MARGIN, maxHeight: spaceAbove };
    }
    return { left, top: belowTop, maxHeight: spaceBelow };
  }

  function tooltipPlacementKey(rect) {
    return {
      left: rect.left,
      top: rect.top,
      right: rect.right,
      bottom: rect.bottom,
      width: window.innerWidth,
      height: window.innerHeight,
    };
  }

  function sameTooltipPlacement(a, b) {
    return Boolean(
      a &&
        b &&
        a.left === b.left &&
        a.top === b.top &&
        a.right === b.right &&
        a.bottom === b.bottom &&
        a.width === b.width &&
        a.height === b.height,
    );
  }

  function placeTooltip(tip, rect) {
    const left = Math.max(
      TOOLTIP_MARGIN,
      Math.min(rect.left, window.innerWidth - TOOLTIP_WIDTH - TOOLTIP_MARGIN),
    );
    // Reset stale edge positioning and height caps before measuring so a prior
    // tooltip cannot squeeze or clip the measured height.
    tip.style.left = `${left}px`;
    tip.style.top = "0px";
    tip.style.maxHeight = "";
    tip.style.overflowY = "";
    const pos = tooltipPosition(rect, measureTooltipHeight(tip));
    tip.style.left = `${pos.left}px`;
    tip.style.top = `${pos.top}px`;
    tip.style.maxHeight = pos.maxHeight != null ? `${pos.maxHeight}px` : "";
    tip.style.overflowY = pos.maxHeight != null ? "auto" : "";
  }

  function syncObservedTargets(observer, observedSet, nextTargets) {
    if (!observer) return;
    const nextSet = new Set(nextTargets);
    for (const el of [...observedSet]) {
      if (!nextSet.has(el)) {
        observer.unobserve(el);
        observedSet.delete(el);
      }
    }
    for (const el of nextSet) {
      if (!observedSet.has(el)) {
        observer.observe(el);
        observedSet.add(el);
      }
    }
  }

  function syncShadowScrollListeners(activeSet, nextTargets, handler) {
    const nextSet = new Set(nextTargets);
    for (const el of [...activeSet]) {
      if (!nextSet.has(el)) {
        if (typeof el.removeEventListener === "function") {
          el.removeEventListener("scroll", handler);
        }
        activeSet.delete(el);
      }
    }
    for (const el of nextSet) {
      if (!activeSet.has(el)) {
        if (typeof el.addEventListener === "function") {
          el.addEventListener("scroll", handler, { passive: true });
        }
        activeSet.add(el);
      }
    }
  }

  let legacyResizeObserver = null;
  const legacyObservedElements = new Set();
  const legacyShadowScrollers = new Set();
  let legacyRafPending = false;
  let legacyRafId = null;

  function schedulePosition() {
    if (typeof requestAnimationFrame !== "function") {
      position();
      return;
    }
    if (legacyRafPending) return;
    legacyRafPending = true;
    const id = requestAnimationFrame(() => {
      legacyRafPending = false;
      legacyRafId = null;
      position();
    });
    if (legacyRafPending && id !== undefined) legacyRafId = id;
  }

  function position() {
    if (!state) return;
    const info = visibleFieldInfo(state.field);
    syncObservedTargets(
      legacyResizeObserver,
      legacyObservedElements,
      info ? info.clipTargets : [state.field],
    );
    syncShadowScrollListeners(
      legacyShadowScrollers,
      info ? info.shadowScrollers : [],
      schedulePosition,
    );
    const badge = badgePosition(state.field, info);
    if (!info || !info.visibleRect || !badge) {
      state.badgeEl.style.display = "none";
      state.panelEl.hidden = true;
      hideMatchTooltip();
      return;
    }
    state.badgeEl.style.display = "flex";
    state.badgeEl.style.left = `${badge.left}px`;
    state.badgeEl.style.top = `${badge.top}px`;
    if (state.panelOpen) {
      state.panelEl.style.maxHeight = `${Math.max(
        80,
        Math.min(PANEL_MAX_HEIGHT, window.innerHeight - 16),
      )}px`;
      state.panelEl.hidden = false;
      const panel = panelPosition(
        badge,
        state.panelEl.offsetHeight,
        info.visibleRect,
      );
      state.panelEl.style.left = `${panel.left}px`;
      if (Number.isFinite(panel.bottom)) {
        state.panelEl.style.top = "auto";
        state.panelEl.style.bottom = `${panel.bottom}px`;
      } else {
        state.panelEl.style.bottom = "auto";
        state.panelEl.style.top = `${panel.top}px`;
      }
    }
  }

  function bindReposition() {
    window.addEventListener("scroll", schedulePosition, {
      capture: true,
      passive: true,
    });
    window.addEventListener("resize", schedulePosition, { passive: true });
    if (!legacyResizeObserver && typeof ResizeObserver === "function") {
      legacyResizeObserver = new ResizeObserver(schedulePosition);
    }
  }

  function unbindReposition() {
    window.removeEventListener("scroll", schedulePosition, { capture: true });
    window.removeEventListener("resize", schedulePosition);
    if (legacyRafId !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(legacyRafId);
    }
    legacyRafPending = false;
    legacyRafId = null;
    syncShadowScrollListeners(legacyShadowScrollers, [], schedulePosition);
    if (legacyResizeObserver) {
      legacyResizeObserver.disconnect();
      legacyResizeObserver = null;
      legacyObservedElements.clear();
    }
  }

  function statusForState(current) {
    const error = String(current?.error || "");
    const aiError = String(current?.aiError || "");
    const operationError = error || aiError;
    return statusApi.resolveLexStatus({
      checking: Boolean(current?.checking),
      matches: Array.isArray(current?.matches) ? current.matches : null,
      offline:
        Boolean(current?.offline) || operationError === "backend_unreachable",
      disabled: Boolean(current?.disabled),
      aiBusy: Boolean(current?.aiBusy),
      error:
        operationError && operationError !== "backend_unreachable"
          ? operationError
          : "",
    });
  }

  function statusIcon(status, className = "status-icon") {
    const image = document.createElement("img");
    image.className = className;
    image.src = statusApi.iconUrl(status);
    image.alt = "";
    image.setAttribute("aria-hidden", "true");
    image.setAttribute("draggable", "false");
    return image;
  }

  function bindBadgeActivation(badge, onActivate) {
    badge.setAttribute("role", "button");
    badge.setAttribute("tabindex", "0");
    badge.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      onActivate();
    });
    badge.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      event.stopPropagation();
      onActivate();
    });
  }

  function setBadgeState(badge, current) {
    const status = statusForState(current);
    const count =
      status === "issues" && Array.isArray(current.matches)
        ? current.matches.length
        : 0;
    badge.classList.remove(
      "clean",
      "offline",
      "checking",
      "issues",
      "all-clear",
      "disabled",
      "no-connection",
      "error",
    );
    badge.classList.add(status);
    badge.replaceChildren(statusIcon(status));
    if (count > 0) {
      const countEl = document.createElement("span");
      countEl.className = "issue-count";
      countEl.textContent = String(count);
      countEl.setAttribute("aria-hidden", "true");
      badge.appendChild(countEl);
    }
    if (badge.dataset) badge.dataset.lexStatus = status;
    badge.title = statusApi.messageFor(status, {
      issueCount: count,
      aiBusy: Boolean(current.aiBusy),
      selected: Boolean(current.aiBusy),
    });
    badge.setAttribute("aria-busy", status === "checking" ? "true" : "false");
    badge.setAttribute(
      "aria-label",
      status === "issues"
        ? `Lex found ${count} ${count === 1 ? "issue" : "issues"}.`
        : statusApi.metaFor(status).ariaLabel,
    );
  }

  function updateBadge() {
    if (state?.badgeEl) setBadgeState(state.badgeEl, state);
  }

  function bindMatchRowActivation(row, onActivate) {
    row.setAttribute("role", "button");
    row.setAttribute("tabindex", "0");
    row.addEventListener("click", (event) => {
      if (event.target?.closest?.("button")) return;
      onActivate();
    });
    row.addEventListener("keydown", (event) => {
      if (event.target?.closest?.("button")) return;
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      onActivate();
    });
  }

  function panelList(panel) {
    if (!panel) return null;
    return (
      panel.querySelector?.(".list") ||
      panel.children?.[1] ||
      null
    );
  }

  function setActiveMatchRow(panelState, index) {
    panelState.activeMatchIndex = index;
    const list = panelList(panelState.panelEl);
    for (const row of list?.children || []) {
      row.classList?.remove("active");
    }
    const row = list?.children?.[index] || null;
    row?.classList?.add("active");
    return row;
  }

  function flashPanelRow(panelState, row) {
    if (!row) return;
    const token = (panelState.rowFlashToken || 0) + 1;
    panelState.rowFlashToken = token;
    if (
      panelState.rowFlashTimer != null &&
      typeof clearTimeout === "function"
    ) {
      clearTimeout(panelState.rowFlashTimer);
      panelState.rowFlashTimer = null;
    }
    row.classList?.remove("lexicon-row-flash");
    void row.offsetWidth;
    row.classList?.add("lexicon-row-flash");
    if (typeof setTimeout === "function") {
      panelState.rowFlashTimer = setTimeout(() => {
        if (panelState.rowFlashToken !== token) return;
        row.classList?.remove("lexicon-row-flash");
        panelState.rowFlashTimer = null;
      }, 1200);
      panelState.rowFlashTimer?.unref?.();
    }
  }

  function cancelPanelRowFlash(panelState) {
    if (!panelState) return;
    panelState.rowFlashToken = (panelState.rowFlashToken || 0) + 1;
    if (
      panelState.rowFlashTimer != null &&
      typeof clearTimeout === "function"
    ) {
      clearTimeout(panelState.rowFlashTimer);
      panelState.rowFlashTimer = null;
    }
    for (const row of panelList(panelState.panelEl)?.children || []) {
      row.classList?.remove("lexicon-row-flash");
    }
  }

  function scrollPanelMatch(panelState, index, { flash = true } = {}) {
    if (!panelState?.panelOpen || !Number.isInteger(index)) return false;
    const row = setActiveMatchRow(panelState, index);
    if (!row) return false;
    try {
      row.scrollIntoView?.({
        behavior: "smooth",
        block: "nearest",
      });
    } catch {
      row.scrollIntoView?.();
    }
    if (flash) flashPanelRow(panelState, row);
    return true;
  }

  function scrollFieldMatchIntoView(field, index) {
    return scrollPanelMatch(fieldStates.get(field), index);
  }

  function scrollMatchIntoView(field, index) {
    const panelState = state && state.field === field ? state : null;
    return scrollPanelMatch(panelState, index);
  }

  function renderPanel() {
    const panel = state.panelEl;
    panel.replaceChildren();

    const head = document.createElement("div");
    head.className = "head";
    const title = document.createElement("span");
    title.textContent = "Lexicon";
    head.appendChild(title);
    const close = document.createElement("button");
    close.className = "close";
    close.appendChild(closeIcon());
    close.setAttribute("aria-label", "Close");
    close.addEventListener("click", () => {
      state.panelOpen = false;
      state.panelEl.hidden = true;
    });
    head.appendChild(close);
    panel.appendChild(head);

    const list = document.createElement("div");
    list.className = "list";
    if (state.checking) {
      const empty = document.createElement("p");
      empty.className = "empty";
      empty.textContent = "I’m checking…";
      list.appendChild(empty);
    } else if (state.offline) {
      const empty = document.createElement("p");
      empty.className = "empty";
      empty.textContent = "I can’t reach the local engine. Open Lexicon to reconnect.";
      list.appendChild(empty);
    } else if (state.disabled) {
      const empty = document.createElement("p");
      empty.className = "empty";
      empty.textContent = "I’m paused.";
      list.appendChild(empty);
    } else if (state.error) {
      const empty = document.createElement("p");
      empty.className = "empty";
      empty.textContent = "Something went wrong. Try proofreading again.";
      list.appendChild(empty);
    } else if (state.matches.length === 0) {
      const empty = document.createElement("p");
      empty.className = "empty";
      empty.textContent = "All clear. I found no issues.";
      list.appendChild(empty);
    } else {
      for (let i = 0; i < state.matches.length; i++) {
        const match = state.matches[i];
        const row = document.createElement("div");
        row.className =
          state.activeMatchIndex === i ? "row active" : "row";
        bindMatchRowActivation(row, () => {
          setActiveMatchRow(state, i);
          if (typeof state.onFocusMatch === "function") {
            state.onFocusMatch(i);
          }
        });

        const text = document.createElement("div");
        text.className = "text";
        const message = document.createElement("p");
        message.className = "message";
        message.textContent = match.message;
        const suggestion = document.createElement("p");
        suggestion.className = "suggestion";
        suggestion.textContent = match.replacements[0]
          ? `Suggestion: ${match.replacements[0]}`
          : "No automatic fix — you can dismiss this.";
        text.appendChild(message);
        text.appendChild(suggestion);

        row.appendChild(text);
        const actions = document.createElement("div");
        actions.className = "actions";
        if (match.replacements[0]) {
          const apply = document.createElement("button");
          apply.className = "apply";
          apply.textContent = "Apply";
          apply.addEventListener("click", () => state.onApply(i));
          actions.appendChild(apply);
        }
        const dismiss = document.createElement("button");
        dismiss.className = "dismiss";
        dismiss.textContent = "Dismiss";
        dismiss.addEventListener("click", () => {
          if (typeof state.onDismiss === "function") state.onDismiss(i);
        });
        actions.appendChild(dismiss);
        const dictionary = document.createElement("button");
        dictionary.className = "dictionary";
        dictionary.type = "button";
        dictionary.textContent = "Add to Dictionary";
        dictionary.addEventListener("click", async () => {
          dictionary.disabled = true;
          const result = await Promise.resolve(
            state.onAddToDictionary(match),
          ).catch(() => false);
          if (result === false) dictionary.disabled = false;
        });
        actions.appendChild(dictionary);
        row.appendChild(actions);
        list.appendChild(row);
      }
    }
    panel.appendChild(list);
  }

  function openPanel() {
    hideMatchTooltip();
    state.panelOpen = true;
    state.panelEl.hidden = false;
    position();
  }

  function togglePanel() {
    if (state.panelOpen) {
      state.panelOpen = false;
      state.panelEl.hidden = true;
    } else {
      openPanel();
    }
  }

  function hideMatchTooltip() {
    cancelTooltipHideTimer();
    tooltipPinned = false;
    unbindTooltipOutside();
    if (!state || !state.tooltipEl) return;
    state.tooltipEl.hidden = true;
    state.tooltipEl.replaceChildren();
    state.tooltipMatch = null;
    state.tooltipPlacement = null;
  }

  function showMatchTooltip(match, rect, options) {
    if (!state || !match || !rect) return;
    const opts = options || {};
    const pinned = Boolean(opts.pinned);
    if (state.tooltipMatch === match && !state.tooltipEl.hidden) {
      cancelTooltipHideTimer();
      if (pinned && !tooltipPinned) {
        tooltipPinned = true;
        bindTooltipOutside();
      }
      const nextPlacement = tooltipPlacementKey(rect);
      if (!sameTooltipPlacement(state.tooltipPlacement, nextPlacement)) {
        placeTooltip(state.tooltipEl, rect);
        state.tooltipPlacement = nextPlacement;
      }
      return;
    }
    cancelTooltipHideTimer();
    tooltipPinned = pinned;
    state.tooltipMatch = match;

    const tip = state.tooltipEl;
    tip.replaceChildren();
    tip.scrollTop = 0;
    tip.hidden = false;

    const message = document.createElement("p");
    message.className = "message";
    message.textContent = match.message || "Issue found.";
    tip.appendChild(message);

    const replacements = (match.replacements || []).slice(0, 4);
    if (replacements.length > 0) {
      const chips = document.createElement("div");
      chips.className = "chips";
      for (const replacement of replacements) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "chip";
        chip.textContent = replacement;
        chip.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          hideMatchTooltip();
          if (typeof opts.onApply === "function") opts.onApply(replacement);
          else if (typeof state.onApplyReplacement === "function") {
            state.onApplyReplacement(match, replacement);
          }
        });
        chips.appendChild(chip);
      }
      tip.appendChild(chips);
    } else {
      const none = document.createElement("p");
      none.className = "none";
      none.textContent = "No automatic fix available";
      tip.appendChild(none);
    }

    const tipActions = document.createElement("div");
    tipActions.className = "actions";
    const dismiss = document.createElement("button");
    dismiss.type = "button";
    dismiss.className = "dismiss";
    dismiss.textContent = "Dismiss";
    dismiss.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      hideMatchTooltip();
      if (typeof opts.onDismiss === "function") opts.onDismiss();
      else if (typeof state.onDismissMatch === "function") {
        state.onDismissMatch(match);
      }
    });
    tipActions.appendChild(dismiss);
    if (typeof opts.onAddToDictionary === "function") {
      const dictionary = document.createElement("button");
      dictionary.type = "button";
      dictionary.className = "dictionary";
      dictionary.textContent = "Add to Dictionary";
      dictionary.addEventListener("click", async (event) => {
        event.preventDefault();
        event.stopPropagation();
        dictionary.disabled = true;
        const result = await Promise.resolve(
          opts.onAddToDictionary(match),
        ).catch(() => false);
        if (result === false) dictionary.disabled = false;
        else hideMatchTooltip();
      });
      tipActions.appendChild(dictionary);
    }
    tip.appendChild(tipActions);

    bindTooltipHoverHandlers(tip, {
      isPinned: () => tooltipPinned,
      scheduleHide: scheduleHideMatchTooltip,
      cancelHide: cancelTooltipHideTimer,
    });

    placeTooltip(tip, rect);
    state.tooltipPlacement = tooltipPlacementKey(rect);

    if (pinned) bindTooltipOutside();
    else unbindTooltipOutside();
  }

  function show(field, matches, options) {
    const opts = options || {};
    const keepOpen = Boolean(state && state.field === field && state.panelOpen);
    hide();
    const { host, root } = ensureHost();
    state = {
      field,
      matches: matches || [],
      checking: Boolean(opts.checking),
      offline: Boolean(opts.offline),
      disabled: Boolean(opts.disabled),
      error: String(opts.error || ""),
      aiBusy: Boolean(opts.aiBusy),
      aiError: String(opts.aiError || ""),
      onApply: opts.onApply || (() => { }),
      onDismiss: opts.onDismiss || (() => { }),
      onApplyReplacement: opts.onApplyReplacement || null,
      onDismissMatch: opts.onDismissMatch || null,
      onFocusMatch: opts.onFocusMatch || null,
      onAddToDictionary: opts.onAddToDictionary || (() => false),
      host,
      root,
      panelOpen: keepOpen,
      tooltipMatch: null,
      tooltipPlacement: null,
      activeMatchIndex: null,
      rowFlashToken: 0,
      rowFlashTimer: null,
    };

    const badge = document.createElement("div");
    badge.className = "badge";
    bindBadgeActivation(badge, togglePanel);
    root.appendChild(badge);
    state.badgeEl = badge;

    const panel = document.createElement("div");
    panel.className = "panel";
    panel.hidden = !keepOpen;
    root.appendChild(panel);
    state.panelEl = panel;

    const tooltip = document.createElement("div");
    tooltip.className = "tooltip";
    tooltip.hidden = true;
    root.appendChild(tooltip);
    state.tooltipEl = tooltip;

    updateBadge();
    renderPanel();
    bindReposition();
    position();
  }

  function update(matches) {
    if (!state) return;
    state.matches = matches || [];
    state.activeMatchIndex = null;
    state.checking = false;
    state.disabled = false;
    state.error = "";
    state.aiBusy = false;
    state.aiError = "";
    hideMatchTooltip();
    updateBadge();
    renderPanel();
    position();
  }

  function setChecking() {
    if (!state) return;
    state.checking = true;
    state.error = "";
    state.matches = [];
    state.activeMatchIndex = null;
    hideMatchTooltip();
    updateBadge();
    renderPanel();
    position();
  }

  function hide() {
    unbindReposition();
    hideMatchTooltip();
    unbindTooltipOutside();
    if (state) {
      cancelPanelRowFlash(state);
      state.host.remove();
      state = null;
    }
  }

  const fieldStates = new Map();
  let fieldHost = null;
  let fieldRoot = null;
  let fieldRepositionBound = false;
  let fieldTooltipState = null;
  let fieldTooltipOutsideBound = false;
  let fieldResizeObserver = null;
  const fieldObservedElements = new Set();
  const fieldShadowScrollers = new Set();
  let fieldRafPending = false;
  let fieldRafId = null;

  function ensureFieldHost() {
    if (fieldHost) return;
    fieldHost = document.createElement("div");
    fieldHost.style.position = "relative";
    fieldHost.style.zIndex = "2147483646";
    // Keep the wrapper transparent to pointer events so host-page div rules
    // cannot intercept squiggle hits; interactive children opt back in.
    fieldHost.style.pointerEvents = "none";
    fieldRoot = fieldHost.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = STYLE;
    fieldRoot.appendChild(style);
    document.documentElement.appendChild(fieldHost);
  }

  function syncFieldObservers() {
    const targets = [];
    const scrollers = [];
    for (const current of fieldStates.values()) {
      for (const el of current.clipTargets || [current.field]) {
        targets.push(el);
      }
      for (const el of current.shadowScrollers || []) {
        scrollers.push(el);
      }
    }
    syncObservedTargets(fieldResizeObserver, fieldObservedElements, targets);
    syncShadowScrollListeners(
      fieldShadowScrollers,
      scrollers,
      schedulePositionFields,
    );
  }

  function fieldPosition(state, skipObserverSync = false) {
    if (!state) return;
    const info = visibleFieldInfo(state.field);
    state.clipTargets = info ? info.clipTargets : [state.field];
    state.shadowScrollers = info ? info.shadowScrollers : [];
    if (!skipObserverSync) syncFieldObservers();
    const badge = badgePosition(state.field, info);
    if (!info || !info.visibleRect || !badge) {
      state.badgeGroupEl.style.display = "none";
      state.badgeEl.style.display = "none";
      state.panelEl.hidden = true;
      state.aiPanelEl.hidden = true;
      if (fieldTooltipState === state) fieldHideMatchTooltip(state);
      return;
    }
    state.badgeGroupEl.style.display = "block";
    state.badgeEl.style.display = "flex";
    state.badgeGroupEl.style.left = `${badge.left}px`;
    state.badgeGroupEl.style.top = `${badge.top}px`;
    state.badgeEl.style.left = `${badge.left}px`;
    state.badgeEl.style.top = `${badge.top}px`;
    const triggerOnLeft =
      badge.left - AI_TRIGGER_WIDTH - AI_TRIGGER_GAP >= 8;
    state.aiTriggerEl.style.left = triggerOnLeft
      ? `-${AI_TRIGGER_WIDTH + AI_TRIGGER_GAP}px`
      : `${BADGE_SIZE + AI_TRIGGER_GAP}px`;
    state.aiTriggerEl.style.right = "auto";
    if (state.panelOpen) {
      fieldPositionPanel(
        state.panelEl,
        badge,
        info.visibleRect,
        state.dragOffset,
      );
    } else {
      state.panelEl.hidden = true;
    }
    if (state.aiPanelOpen) {
      fieldPositionPanel(
        state.aiPanelEl,
        badge,
        info.visibleRect,
        state.dragOffset,
      );
    } else {
      state.aiPanelEl.hidden = true;
    }
  }

  function fieldPositionPanel(panel, badge, fieldRect, offset) {
    panel.style.maxHeight = `${Math.max(
      80,
      Math.min(PANEL_MAX_HEIGHT, window.innerHeight - 16),
    )}px`;
    panel.hidden = false;
    const position = panelPosition(badge, panel.offsetHeight, fieldRect);
    const dx = Number(offset?.x) || 0;
    const dy = Number(offset?.y) || 0;
    if (!dx && !dy) {
      panel.style.left = `${position.left}px`;
      if (Number.isFinite(position.bottom)) {
        panel.style.top = "auto";
        panel.style.bottom = `${position.bottom}px`;
      } else {
        panel.style.bottom = "auto";
        panel.style.top = `${position.top}px`;
      }
      return;
    }
    // A dragged panel keeps its user offset from the computed spot.
    // Resolve bottom anchoring to top coordinates, shift, then clamp
    // so the head stays reachable inside the window.
    let top;
    if (Number.isFinite(position.bottom)) {
      top =
        window.innerHeight -
        position.bottom -
        (panel.offsetHeight || 0) +
        dy;
    } else {
      top = position.top + dy;
    }
    const left = Math.max(
      8,
      Math.min(position.left + dx, window.innerWidth - PANEL_DRAG_KEEP_X),
    );
    panel.style.left = `${left}px`;
    panel.style.bottom = "auto";
    panel.style.top = `${Math.max(
      8,
      Math.min(top, window.innerHeight - PANEL_DRAG_KEEP_Y),
    )}px`;
  }

  // Drag the badge panel by its head grip. Pointer capture keeps the
  // drag alive outside the panel. The grip is pointer-only; keyboard
  // users work with the panel where it opens.
  function bindPanelDrag(state, handle) {
    handle.addEventListener("pointerdown", (event) => {
      if (event.button !== undefined && event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      const startX = event.clientX;
      const startY = event.clientY;
      const base = state.dragOffset || { x: 0, y: 0 };
      handle.classList.add("dragging");
      try {
        handle.setPointerCapture?.(event.pointerId);
      } catch {
        // Older engines track the pointer without capture.
      }
      const onMove = (moveEvent) => {
        moveEvent.preventDefault?.();
        state.dragOffset = {
          x: base.x + moveEvent.clientX - startX,
          y: base.y + moveEvent.clientY - startY,
        };
        fieldPosition(state);
      };
      const onUp = () => {
        handle.classList.remove("dragging");
        handle.removeEventListener("pointermove", onMove);
        handle.removeEventListener("pointerup", onUp);
        handle.removeEventListener("pointercancel", onUp);
      };
      handle.addEventListener("pointermove", onMove);
      handle.addEventListener("pointerup", onUp);
      handle.addEventListener("pointercancel", onUp);
    });
  }

  function positionFields() {
    if (fieldStates.size === 0) return;
    for (const state of fieldStates.values()) fieldPosition(state, true);
    syncFieldObservers();
  }

  function schedulePositionFields() {
    if (typeof requestAnimationFrame !== "function") {
      positionFields();
      return;
    }
    if (fieldRafPending) return;
    fieldRafPending = true;
    const id = requestAnimationFrame(() => {
      fieldRafPending = false;
      fieldRafId = null;
      positionFields();
    });
    if (fieldRafPending && id !== undefined) fieldRafId = id;
  }

  function bindFieldReposition(state) {
    if (!fieldRepositionBound) {
      window.addEventListener("scroll", schedulePositionFields, {
        capture: true,
        passive: true,
      });
      window.addEventListener("resize", schedulePositionFields, {
        passive: true,
      });
      if (!fieldResizeObserver && typeof ResizeObserver === "function") {
        fieldResizeObserver = new ResizeObserver(schedulePositionFields);
      }
      fieldRepositionBound = true;
    }
    if (
      (state.field.tagName === "TEXTAREA" || state.field.tagName === "INPUT") &&
      !state.scrollHandler
    ) {
      state.scrollHandler = schedulePositionFields;
      state.field.addEventListener("scroll", state.scrollHandler, {
        passive: true,
      });
    }
  }

  function unbindFieldReposition(state) {
    if (state && state.scrollHandler) {
      state.field.removeEventListener("scroll", state.scrollHandler);
      state.scrollHandler = null;
    }
    if (fieldStates.size > 0 || !fieldRepositionBound) return;
    window.removeEventListener("scroll", schedulePositionFields, {
      capture: true,
    });
    window.removeEventListener("resize", schedulePositionFields);
    if (fieldRafId !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(fieldRafId);
    }
    fieldRafPending = false;
    fieldRafId = null;
    syncShadowScrollListeners(
      fieldShadowScrollers,
      [],
      schedulePositionFields,
    );
    if (fieldResizeObserver) {
      fieldResizeObserver.disconnect();
      fieldResizeObserver = null;
      fieldObservedElements.clear();
    }
    fieldRepositionBound = false;
  }

  function fieldUpdateBadge(state) {
    if (state?.badgeEl) setBadgeState(state.badgeEl, state);
  }

  function fieldRenderPanel(state) {
    const panel = state.panelEl;
    panel.replaceChildren();

    const head = document.createElement("div");
    head.className = "head";
    const title = document.createElement("span");
    title.textContent = "Lexicon";
    head.appendChild(title);
    const grip = document.createElement("span");
    grip.className = "drag-handle";
    grip.setAttribute("title", "Drag to move panel");
    grip.setAttribute("aria-hidden", "true");
    grip.appendChild(dotsSixIcon());
    head.appendChild(grip);
    bindPanelDrag(state, grip);
    const close = document.createElement("button");
    close.className = "close";
    close.appendChild(closeIcon());
    close.setAttribute("aria-label", "Close");
    close.addEventListener("click", () => {
      state.panelOpen = false;
      state.panelEl.hidden = true;
    });
    head.appendChild(close);
    panel.appendChild(head);

    const list = document.createElement("div");
    list.className = "list";
    if (state.checking) {
      const empty = document.createElement("p");
      empty.className = "empty";
      empty.textContent = state.deepRunning
        ? "Running a deeper clarity check…"
        : "I’m checking…";
      list.appendChild(empty);
    } else if (state.offline) {
      const empty = document.createElement("p");
      empty.className = "empty";
      empty.textContent = "I can’t reach the local engine. Open Lexicon to reconnect.";
      list.appendChild(empty);
    } else if (state.disabled) {
      const empty = document.createElement("p");
      empty.className = "empty";
      empty.textContent = "I’m paused.";
      list.appendChild(empty);
    } else if (state.error) {
      const empty = document.createElement("p");
      empty.className = "empty";
      empty.textContent = state.deepError || "Something went wrong. Try proofreading again.";
      list.appendChild(empty);
      if (state.deepError && typeof state.onDeepProofread === "function") {
        const retry = document.createElement("div");
        retry.className = "deep-invite";
        const run = document.createElement("button");
        run.className = "deep-run";
        run.type = "button";
        run.textContent = "Try again";
        run.addEventListener("click", () => state.onDeepProofread());
        retry.appendChild(run);
        list.appendChild(retry);
      }
    } else if (state.matches.length === 0) {
      const empty = document.createElement("p");
      empty.className = "empty";
      empty.textContent = state.deepEmptyNote
        ? "Deep proofread found nothing more."
        : "All clear. I found no issues.";
      list.appendChild(empty);
      if (state.deepOffer === "invite" && typeof state.onDeepProofread === "function") {
        const invite = document.createElement("div");
        invite.className = "deep-invite";
        const copy = document.createElement("p");
        copy.textContent = "Want a second opinion on clarity and flow?";
        invite.appendChild(copy);
        const run = document.createElement("button");
        run.className = "deep-run";
        run.type = "button";
        run.textContent = "Run Deep Proofread";
        run.addEventListener("click", () => state.onDeepProofread());
        invite.appendChild(run);
        list.appendChild(invite);
      }
    } else {
      for (let i = 0; i < state.matches.length; i++) {
        const match = state.matches[i];
        const row = document.createElement("div");
        row.className =
          (state.activeMatchIndex === i ? "row active" : "row") +
          (match && match.deep ? " deep" : "");
        bindMatchRowActivation(row, () => {
          setActiveMatchRow(state, i);
          if (typeof state.onFocusMatch === "function") {
            state.onFocusMatch(i);
          }
        });

        const text = document.createElement("div");
        text.className = "text";
        const message = document.createElement("p");
        message.className = "message";
        message.textContent = match.message;
        text.appendChild(message);
        if (match.replacements[0]) {
          text.appendChild(suggestionBox(match));
        } else {
          const suggestion = document.createElement("p");
          suggestion.className = "suggestion";
          suggestion.textContent = "No automatic fix — you can dismiss this.";
          text.appendChild(suggestion);
        }
        row.appendChild(text);

        const actions = document.createElement("div");
        actions.className = "actions";
        if (match.replacements[0]) {
          const apply = document.createElement("button");
          apply.className = "apply";
          apply.textContent = "Apply";
          apply.addEventListener("click", () => state.onApply(i));
          actions.appendChild(apply);
        }
        const dismiss = document.createElement("button");
        dismiss.className = "dismiss";
        dismiss.textContent = "Dismiss";
        dismiss.addEventListener("click", () => state.onDismiss(i));
        actions.appendChild(dismiss);
        const dictionary = document.createElement("button");
        dictionary.className = "dictionary";
        dictionary.type = "button";
        dictionary.textContent = "Add to Dictionary";
        dictionary.addEventListener("click", async () => {
          dictionary.disabled = true;
          const result = await Promise.resolve(
            state.onAddToDictionary(match),
          ).catch(() => false);
          if (result === false) dictionary.disabled = false;
        });
        actions.appendChild(dictionary);
        row.appendChild(actions);
        list.appendChild(row);
      }
    }
    panel.appendChild(list);
  }

  function phosphorIcon(className, path) {
    const icon = document.createElement("span");
    icon.className = className;
    icon.setAttribute("aria-hidden", "true");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 256 256");
    svg.setAttribute("focusable", "false");
    const pathEl = document.createElementNS("http://www.w3.org/2000/svg", "path");
    pathEl.setAttribute("d", path);
    svg.appendChild(pathEl);
    icon.appendChild(svg);
    return icon;
  }

  function closeIcon() {
    return phosphorIcon(
      "close-icon",
      "M208.49,191.51a12,12,0,0,1-17,17L128,145,64.49,208.49a12,12,0,0,1-17-17L111,128,47.51,64.49a12,12,0,0,1,17-17L128,111l63.51-63.52a12,12,0,0,1,17,17L145,128Z",
    );
  }

  // Diff-style suggestion box: struck original, arrow, green fix.
  // Falls back to the fix alone when the original text is unknown.
  function suggestionBox(match) {
    const box = document.createElement("div");
    box.className = "suggestion-box";
    const original = match && match.original != null ? String(match.original) : "";
    const fix = match && match.replacements[0] != null ? String(match.replacements[0]) : "";
    if (original && original !== fix) {
      const strike = document.createElement("span");
      strike.className = "strike";
      strike.textContent = original;
      box.appendChild(strike);
      const arrow = document.createElement("span");
      arrow.className = "arrow";
      arrow.textContent = "→";
      box.appendChild(arrow);
    }
    const fixEl = document.createElement("span");
    fixEl.className = "fix";
    fixEl.textContent = fix;
    box.appendChild(fixEl);
    return box;
  }

  function magicWandIcon() {
    return phosphorIcon(
      "magic-icon",
      "M252,152a12,12,0,0,1-12,12H228v12a12,12,0,0,1-24,0V164H192a12,12,0,0,1,0-24h12V128a12,12,0,0,1,24,0v12h12A12,12,0,0,1,252,152ZM56,76H68V88a12,12,0,0,0,24,0V76h12a12,12,0,1,0,0-24H92V40a12,12,0,0,0-24,0V52H56a12,12,0,0,0,0,24ZM184,188h-4v-4a12,12,0,0,0-24,0v4h-4a12,12,0,0,0,0,24h4v4a12,12,0,0,0,24,0v-4h4a12,12,0,0,0,0-24ZM222.14,82.83,82.82,222.14a20,20,0,0,1-28.28,0L33.85,201.46a20,20,0,0,1,0-28.29L173.17,33.86a20,20,0,0,1,28.28,0l20.69,20.68A20,20,0,0,1,222.14,82.83ZM159,112,144,97,53.65,187.31l15,15Zm43.31-43.31-15-15L161,80l15,15Z",
    );
  }

  // Phosphor DotsSix, bold weight, matching the icon set used
  // across the app. Filled by CSS like the other panel icons.
  function dotsSixIcon() {
    return phosphorIcon(
      "drag-icon",
      "M76,92A16,16,0,1,1,60,76,16,16,0,0,1,76,92Zm52-16a16,16,0,1,0,16,16A16,16,0,0,0,128,76Zm68,32a16,16,0,1,0-16-16A16,16,0,0,0,196,108ZM60,148a16,16,0,1,0,16,16A16,16,0,0,0,60,148Zm68,0a16,16,0,1,0,16,16A16,16,0,0,0,128,148Zm68,0a16,16,0,1,0,16,16A16,16,0,0,0,196,148Z",
    );
  }

  function fieldRenderAiPanel(state) {
    if (!state.aiPanelEl || typeof state.onTransform !== "function") return;
    const panel = state.aiPanelEl;
    panel.replaceChildren();

    const head = document.createElement("div");
    head.className = "head";
    const heading = document.createElement("span");
    heading.textContent = state.aiExpress ? "Express in English" : "Tone";
    head.appendChild(heading);
    const close = document.createElement("button");
    close.className = "close";
    close.type = "button";
    close.appendChild(closeIcon());
    close.setAttribute(
      "aria-label",
      state.aiExpress ? "Close Express in English" : "Close Tone",
    );
    close.addEventListener("click", () => {
      state.aiPanelOpen = false;
      panel.hidden = true;
    });
    head.appendChild(close);
    panel.appendChild(head);

    const ai = document.createElement("div");
    ai.className = "ai";

    const controls = document.createElement("div");
    controls.className = "ai-controls";
    const select = document.createElement("select");
    select.setAttribute("aria-label", "AI tool");
    const tools = toolsForField(state.fieldKind);
    for (const tool of tools) {
      const option = document.createElement("option");
      option.value = tool;
      option.textContent = tool;
      select.appendChild(option);
    }
    select.value = tools.includes(state.aiTool)
      ? state.aiTool
      : tools.includes("Friendly")
        ? "Friendly"
        : tools[0] || "";
    select.addEventListener("change", () => {
      state.aiTool = select.value;
    });
    controls.appendChild(select);

    const run = document.createElement("button");
    run.className = "ai-run";
    run.type = "button";
    run.textContent = state.aiBusy ? "Working…" : "Run";
    run.disabled = Boolean(
      state.aiBusy || state.checking || state.offline || state.disabled,
    );
    run.addEventListener("click", () => {
      const tool = select.value;
      state.aiTool = tool;
      state.aiBusy = true;
      state.error = "";
      state.aiError = "";
      state.aiExpress = null;
      fieldUpdateBadge(state);
      fieldRenderAiPanel(state);
      fieldPosition(state);
      Promise.resolve()
        .then(() => state.onTransform(tool))
        .then((result) => {
          if (!result || result.ok === false) {
            state.aiError = result?.error || "AI tool failed.";
            state.aiResult = null;
            fieldUpdateBadge(state);
            return;
          }
          // Express answers with five tones. Offer a picker and mirror
          // the active tone into the shared replace flow below.
          if (result.express) {
            const model = expressToneModel(result, "auto");
            if (!model.usable) {
              state.aiError =
                "The model returned no usable English. Try again.";
              state.aiResult = null;
              state.aiExpress = null;
              fieldUpdateBadge(state);
              return;
            }
            state.aiExpress = {
              detectedLanguage: result.detectedLanguage || "",
              tones: result.tones,
              tone: model.activeTone,
            };
            state.aiResult = {
              text: model.preview,
              sourceText: result.sourceText || "",
              selectedText: result.selectedText || "",
              selection: result.selection || null,
            };
            fieldUpdateBadge(state);
            return;
          }
          const text = typeof result === "string" ? result : result.text;
          if (typeof text !== "string" || !text.trim()) {
            state.aiError = "AI tool returned no text.";
            state.aiResult = null;
            fieldUpdateBadge(state);
            return;
          }
          state.aiResult = {
            text,
            tool,
            sourceText: result.sourceText || "",
            selectedText: result.selectedText || "",
            selection: result.selection || null,
          };
          fieldUpdateBadge(state);
        })
        .catch((error) => {
          state.aiError = error?.message || "AI tool failed.";
          state.aiResult = null;
          fieldUpdateBadge(state);
        })
        .finally(() => {
          state.aiBusy = false;
          fieldUpdateBadge(state);
          fieldRenderAiPanel(state);
          fieldPosition(state);
        });
    });
    controls.appendChild(run);
    ai.appendChild(controls);

    if (state.aiExpress) {
      const model = expressToneModel(
        {
          detectedLanguage: state.aiExpress.detectedLanguage,
          tones: state.aiExpress.tones,
        },
        state.aiExpress.tone,
      );
      if (model.badge) {
        const lang = document.createElement("p");
        lang.className = "ai-lang";
        lang.textContent = model.badge;
        ai.appendChild(lang);
      }
      const tonesRow = document.createElement("div");
      tonesRow.className = "ai-tones";
      tonesRow.setAttribute("role", "group");
      tonesRow.setAttribute("aria-label", "English tone");
      for (const tone of model.tones) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className =
          "ai-tone" + (tone.key === model.activeTone ? " active" : "");
        chip.textContent = tone.label;
        chip.setAttribute(
          "aria-pressed",
          tone.key === model.activeTone ? "true" : "false",
        );
        chip.addEventListener("click", () => {
          state.aiExpress.tone = tone.key;
          if (state.aiResult) {
            state.aiResult.text = tone.text;
          }
          fieldUpdateBadge(state);
          fieldRenderAiPanel(state);
          fieldPosition(state);
        });
        tonesRow.appendChild(chip);
      }
      ai.appendChild(tonesRow);
    }

    if (state.aiResult) {
      const result = document.createElement("div");
      result.className = "ai-result";
      result.textContent = state.aiResult.text;
      ai.appendChild(result);

      const replace = document.createElement("button");
      replace.className = "ai-replace";
      replace.type = "button";
      replace.textContent = "Replace selection";
      replace.disabled = Boolean(state.aiBusy);
      replace.addEventListener("click", () => {
        const pending = state.aiResult;
        if (!pending) return;
        state.aiBusy = true;
        state.error = "";
        state.aiError = "";
        fieldUpdateBadge(state);
        fieldRenderAiPanel(state);
        fieldPosition(state);
        Promise.resolve()
          .then(() =>
            state.onApplyTransform(
              pending.text,
              pending.sourceText,
              pending.selection,
              pending.selectedText,
              pending.tool,
            ),
          )
          .then((response) => {
            if (response === false || response?.ok === false) {
              state.aiError = response?.error || "The field changed.";
            } else {
              state.aiResult = null;
              state.aiExpress = null;
            }
            fieldUpdateBadge(state);
          })
          .catch((error) => {
            state.aiError = error?.message || "The field could not be updated.";
            fieldUpdateBadge(state);
          })
          .finally(() => {
            state.aiBusy = false;
            fieldUpdateBadge(state);
            fieldRenderAiPanel(state);
            fieldPosition(state);
          });
      });
      ai.appendChild(replace);
    }

    if (state.aiError) {
      const error = document.createElement("p");
      error.className = "ai-error";
      error.textContent = state.aiError;
      ai.appendChild(error);
    }
    panel.appendChild(ai);
  }

  function fieldHideOtherPanels(selected) {
    for (const state of fieldStates.values()) {
      if (state === selected) continue;
      state.panelOpen = false;
      state.panelEl.hidden = true;
      state.aiPanelOpen = false;
      state.aiPanelEl.hidden = true;
    }
  }

  function fieldOpenPanel(state) {
    fieldHideOtherPanels(state);
    fieldHideMatchTooltip();
    state.aiPanelOpen = false;
    state.aiPanelEl.hidden = true;
    state.panelOpen = true;
    state.panelEl.hidden = false;
    fieldPosition(state);
  }

  function fieldOpenAiPanel(state) {
    fieldHideOtherPanels(state);
    fieldHideMatchTooltip();
    state.panelOpen = false;
    state.panelEl.hidden = true;
    state.aiPanelOpen = true;
    state.aiPanelEl.hidden = false;
    fieldRenderAiPanel(state);
    fieldPosition(state);
  }

  function fieldTogglePanel(state) {
    if (state.panelOpen) {
      state.panelOpen = false;
      state.panelEl.hidden = true;
    } else {
      fieldOpenPanel(state);
    }
  }

  function fieldToggleAiPanel(state) {
    if (state.aiPanelOpen) {
      state.aiPanelOpen = false;
      state.aiPanelEl.hidden = true;
    } else {
      fieldOpenAiPanel(state);
    }
  }

  function fieldOnTooltipOutside(event) {
    const state = fieldTooltipState;
    if (!state || !state.tooltipEl || state.tooltipEl.hidden) return;
    if (
      isInsideTooltipOrBadge(
        event,
        fieldRoot,
        fieldHost,
        state.tooltipEl,
        state.badgeEl,
      )
    ) {
      return;
    }
    fieldHideMatchTooltip(state);
  }

  function fieldBindTooltipOutside() {
    if (fieldTooltipOutsideBound) return;
    document.addEventListener("mousedown", fieldOnTooltipOutside, true);
    fieldTooltipOutsideBound = true;
  }

  function fieldUnbindTooltipOutside() {
    if (!fieldTooltipOutsideBound) return;
    document.removeEventListener("mousedown", fieldOnTooltipOutside, true);
    fieldTooltipOutsideBound = false;
  }

  function fieldHideMatchTooltip(state) {
    const target = state || fieldTooltipState;
    if (!target) return;
    cancelFieldTooltipHideTimer();
    if (fieldTooltipState === target) fieldTooltipState = null;
    target.tooltipPinned = false;
    target.tooltipEl.hidden = true;
    target.tooltipEl.replaceChildren();
    target.tooltipMatch = null;
    target.tooltipPlacement = null;
    if (!fieldTooltipState) fieldUnbindTooltipOutside();
  }

  function fieldShowMatchTooltip(field, match, rect, options) {
    const state = fieldStates.get(field);
    if (!state || !match || !rect) return;
    const opts = options || {};
    if (fieldTooltipState && fieldTooltipState !== state) {
      fieldHideMatchTooltip(fieldTooltipState);
    }
    const pinned = Boolean(opts.pinned);
    if (state.tooltipMatch === match && !state.tooltipEl.hidden) {
      cancelFieldTooltipHideTimer();
      fieldTooltipState = state;
      if (pinned && !state.tooltipPinned) {
        state.tooltipPinned = true;
        fieldBindTooltipOutside();
      }
      const nextPlacement = tooltipPlacementKey(rect);
      if (!sameTooltipPlacement(state.tooltipPlacement, nextPlacement)) {
        placeTooltip(state.tooltipEl, rect);
        state.tooltipPlacement = nextPlacement;
      }
      return;
    }
    cancelFieldTooltipHideTimer();
    state.tooltipPinned = pinned;
    state.tooltipMatch = match;
    fieldTooltipState = state;

    const tip = state.tooltipEl;
    tip.replaceChildren();
    tip.scrollTop = 0;
    tip.hidden = false;

    const message = document.createElement("p");
    message.className = "message";
    message.textContent = match.message || "Issue found.";
    tip.appendChild(message);

    const replacements = (match.replacements || []).slice(0, 4);
    if (replacements.length > 0) {
      const chips = document.createElement("div");
      chips.className = "chips";
      for (const replacement of replacements) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "chip";
        chip.textContent = replacement;
        chip.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          fieldHideMatchTooltip(state);
          if (typeof opts.onApply === "function") opts.onApply(replacement);
          else if (typeof state.onApplyReplacement === "function") {
            state.onApplyReplacement(match, replacement);
          }
        });
        chips.appendChild(chip);
      }
      tip.appendChild(chips);
    } else {
      const none = document.createElement("p");
      none.className = "none";
      none.textContent = "No automatic fix available";
      tip.appendChild(none);
    }

    const tipActions = document.createElement("div");
    tipActions.className = "actions";
    const dismiss = document.createElement("button");
    dismiss.type = "button";
    dismiss.className = "dismiss";
    dismiss.textContent = "Dismiss";
    dismiss.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      fieldHideMatchTooltip(state);
      if (typeof opts.onDismiss === "function") opts.onDismiss();
      else if (typeof state.onDismissMatch === "function") {
        state.onDismissMatch(match);
      }
    });
    tipActions.appendChild(dismiss);
    if (typeof opts.onAddToDictionary === "function") {
      const dictionary = document.createElement("button");
      dictionary.type = "button";
      dictionary.className = "dictionary";
      dictionary.textContent = "Add to Dictionary";
      dictionary.addEventListener("click", async (event) => {
        event.preventDefault();
        event.stopPropagation();
        dictionary.disabled = true;
        const result = await Promise.resolve(
          opts.onAddToDictionary(match),
        ).catch(() => false);
        if (result === false) dictionary.disabled = false;
        else fieldHideMatchTooltip(state);
      });
      tipActions.appendChild(dictionary);
    }
    tip.appendChild(tipActions);

    bindTooltipHoverHandlers(tip, {
      isPinned: () => Boolean(state.tooltipPinned),
      scheduleHide: () => scheduleHideFieldMatchTooltip(field),
      cancelHide: cancelFieldTooltipHideTimer,
    });
    placeTooltip(tip, rect);
    state.tooltipPlacement = tooltipPlacementKey(rect);
    if (pinned) fieldBindTooltipOutside();
    else fieldUnbindTooltipOutside();
  }

  function fieldShow(field, matches, options) {
    if (!field) return null;
    const opts = options || {};
    let state = fieldStates.get(field);
    const keepOpen = Boolean(state && state.panelOpen);
    const keepAiOpen = Boolean(state && state.aiPanelOpen);
    if (!state) {
      ensureFieldHost();
      state = {
        field,
        fieldKind: opts.fieldKind || "",
        matches: matches || [],
        checking: Boolean(opts.checking),
        offline: Boolean(opts.offline),
        disabled: Boolean(opts.disabled),
        onApply: opts.onApply || (() => { }),
        onDismiss: opts.onDismiss || (() => { }),
        onApplyReplacement: opts.onApplyReplacement || null,
        onDismissMatch: opts.onDismissMatch || null,
        onFocusMatch: opts.onFocusMatch || null,
        onAddToDictionary: opts.onAddToDictionary || (() => false),
        onTransform: opts.onTransform || null,
        onApplyTransform: opts.onApplyTransform || null,
        onDeepProofread: opts.onDeepProofread || null,
        deepOffer: opts.deepOffer || "none",
        deepRunning: Boolean(opts.deepRunning),
        deepEmptyNote: Boolean(opts.deepEmptyNote),
        dragOffset: null,
        aiTool: "Express in English",
        aiBusy: Boolean(opts.aiBusy),
        aiResult: null,
        error: String(opts.error || ""),
        aiError: String(opts.aiError || ""),
        deepError: String(opts.deepError || ""),
        host: fieldHost,
        panelOpen: false,
        aiPanelOpen: false,
        tooltipMatch: null,
        tooltipPlacement: null,
        activeMatchIndex: null,
        rowFlashToken: 0,
        rowFlashTimer: null,
        scrollHandler: null,
      };
      fieldStates.set(field, state);

      const badgeGroup = document.createElement("div");
      badgeGroup.className = "badge-group";
      fieldRoot.appendChild(badgeGroup);
      state.badgeGroupEl = badgeGroup;

      const badge = document.createElement("div");
      badge.className = "badge";
      bindBadgeActivation(badge, () => fieldTogglePanel(state));
      badgeGroup.appendChild(badge);
      state.badgeEl = badge;

      const aiTrigger = document.createElement("button");
      aiTrigger.className = "ai-trigger";
      aiTrigger.type = "button";
      aiTrigger.setAttribute("aria-label", "Open Tone actions");
      aiTrigger.appendChild(magicWandIcon());
      const toneLabel = document.createElement("span");
      toneLabel.textContent = "Tone";
      aiTrigger.appendChild(toneLabel);
      aiTrigger.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        fieldToggleAiPanel(state);
      });
      badgeGroup.appendChild(aiTrigger);
      state.aiTriggerEl = aiTrigger;

      const panel = document.createElement("div");
      panel.className = "panel";
      panel.hidden = true;
      fieldRoot.appendChild(panel);
      state.panelEl = panel;

      const aiPanel = document.createElement("div");
      aiPanel.className = "panel ai-panel";
      aiPanel.hidden = true;
      fieldRoot.appendChild(aiPanel);
      state.aiPanelEl = aiPanel;

      const tooltip = document.createElement("div");
      tooltip.className = "tooltip";
      tooltip.hidden = true;
      fieldRoot.appendChild(tooltip);
      state.tooltipEl = tooltip;
    } else {
      cancelPanelRowFlash(state);
      state.activeMatchIndex = null;
      state.matches = matches || [];
      state.checking = Boolean(opts.checking);
      state.offline = Boolean(opts.offline);
      state.disabled = Boolean(opts.disabled);
      if (opts.error !== undefined) {
        state.error = String(opts.error || "");
      } else if (opts.checking || opts.offline || opts.disabled) {
        state.error = "";
      }
      if (opts.deepError !== undefined) {
        state.deepError = String(opts.deepError || "");
      } else if (
        opts.error !== undefined ||
        opts.checking ||
        opts.offline ||
        opts.disabled
      ) {
        state.deepError = "";
      }
      if (opts.fieldKind !== undefined) {
        state.fieldKind = opts.fieldKind;
      }
      if (opts.aiBusy !== undefined) state.aiBusy = Boolean(opts.aiBusy);
      if (opts.aiError !== undefined) {
        state.aiError = String(opts.aiError || "");
      } else if (opts.checking || opts.offline || opts.disabled) {
        state.aiError = "";
      }
      if (opts.checking || opts.offline || opts.disabled) {
        state.aiBusy = false;
      }
      if (opts.onApply) state.onApply = opts.onApply;
      if (opts.onDismiss) state.onDismiss = opts.onDismiss;
      if (opts.onApplyReplacement) {
        state.onApplyReplacement = opts.onApplyReplacement;
      }
      if (opts.onDismissMatch) state.onDismissMatch = opts.onDismissMatch;
      if (opts.onFocusMatch) state.onFocusMatch = opts.onFocusMatch;
      if (opts.onAddToDictionary) {
        state.onAddToDictionary = opts.onAddToDictionary;
      }
      if (opts.onTransform) state.onTransform = opts.onTransform;
      if (opts.onApplyTransform) {
        state.onApplyTransform = opts.onApplyTransform;
      }
      if (opts.onDeepProofread) {
        state.onDeepProofread = opts.onDeepProofread;
      }
      state.deepOffer = opts.deepOffer || "none";
      state.deepRunning = Boolean(opts.deepRunning);
      state.deepEmptyNote = Boolean(opts.deepEmptyNote);
      if (opts.fieldKind !== undefined) {
        state.fieldKind = opts.fieldKind;
      }
      if (opts.aiBusy !== undefined) state.aiBusy = Boolean(opts.aiBusy);
      if (opts.aiError !== undefined) state.aiError = String(opts.aiError || "");
      state.panelOpen = keepOpen;
      state.aiPanelOpen = keepAiOpen;
    }
    fieldUpdateBadge(state);
    fieldRenderPanel(state);
    fieldRenderAiPanel(state);
    bindFieldReposition(state);
    fieldPosition(state);
    return state;
  }

  function fieldUpdate(field, matches, options) {
    const state = fieldStates.get(field);
    if (!state) return fieldShow(field, matches, options);
    const opts = options || {};
    cancelPanelRowFlash(state);
    state.activeMatchIndex = null;
    state.matches = matches || [];
    state.checking = false;
    state.offline = Boolean(opts.offline);
    state.disabled = Boolean(opts.disabled);
    state.error = String(opts.error || "");
    if (opts.aiBusy !== undefined) state.aiBusy = Boolean(opts.aiBusy);
    state.aiError = String(opts.aiError || "");
    if (opts.onTransform) state.onTransform = opts.onTransform;
    if (opts.onApplyTransform) state.onApplyTransform = opts.onApplyTransform;
    fieldHideMatchTooltip(state);
    fieldUpdateBadge(state);
    fieldRenderPanel(state);
    fieldRenderAiPanel(state);
    fieldPosition(state);
    return state;
  }

  function fieldSetChecking(field) {
    const state = fieldStates.get(field);
    if (!state) return fieldShow(field, [], { checking: true });
    cancelPanelRowFlash(state);
    state.activeMatchIndex = null;
    state.checking = true;
    state.offline = false;
    state.aiBusy = false;
    state.error = "";
    state.aiError = "";
    state.matches = [];
    fieldHideMatchTooltip(state);
    fieldUpdateBadge(state);
    fieldRenderPanel(state);
    fieldRenderAiPanel(state);
    fieldPosition(state);
    return state;
  }

  function fieldRemove(field) {
    const state = fieldStates.get(field);
    if (!state) return;
    fieldHideMatchTooltip(state);
    cancelPanelRowFlash(state);
    state.badgeGroupEl.remove();
    state.panelEl.remove();
    state.aiPanelEl.remove();
    state.tooltipEl.remove();
    fieldStates.delete(field);
    unbindFieldReposition(state);
    if (fieldStates.size > 0) {
      syncFieldObservers();
    } else {
      fieldUnbindTooltipOutside();
      if (fieldHost) fieldHost.remove();
      fieldHost = null;
      fieldRoot = null;
    }
  }

  function fieldHide(field) {
    if (field) {
      fieldRemove(field);
      return;
    }
    for (const current of [...fieldStates.keys()]) fieldRemove(current);
  }

  function isSuggestionUiFocus(event) {
    const hosts = [];
    if (fieldHost) hosts.push(fieldHost);
    if (state && state.host) hosts.push(state.host);
    if (hosts.length === 0) return false;
    if (event && hosts.includes(event.target)) return true;
    const path =
      event && typeof event.composedPath === "function"
        ? event.composedPath()
        : [];
    return hosts.some((host) => path.includes(host));
  }

  globalThis.__lexiconSuggestions = {
    show,
    update,
    setChecking,
    hide,
    showMatchTooltip,
    hideMatchTooltip,
    scheduleHideMatchTooltip,
    expressToneModel,
    fieldInViewport,
    badgePosition,
    panelPosition,
    tooltipPosition,
    scrollMatchIntoView,
    state: () => state,
    showField: fieldShow,
    updateField: fieldUpdate,
    setCheckingField: fieldSetChecking,
    hideField: fieldHide,
    scrollFieldMatchIntoView,
    showFieldMatchTooltip: fieldShowMatchTooltip,
    hideFieldMatchTooltip: fieldHideMatchTooltip,
    scheduleHideFieldMatchTooltip,
    fieldState: (field) => fieldStates.get(field) || null,
    fieldStates: () => [...fieldStates.values()],
    isSuggestionUiFocus,
  };
})();
