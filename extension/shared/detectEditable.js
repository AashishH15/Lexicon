// Detect editable fields and extract/replace text.
// Prefer the focused field. Fall back to known selectors when needed.

(function () {
  "use strict";

  // Most fields to track in one frame. Each one costs a grammar check.
  const MAX_FIELDS = 50;
  // Minimum geometry and length for single-line text inputs so the 26px
  // badge fits cleanly and short code/OTP/card fields stay excluded.
  const MIN_INPUT_WIDTH = 200;
  const MIN_INPUT_HEIGHT = 26;
  const MIN_INPUT_MAX_LENGTH = 20;

  const EXCLUDED_INPUT_ROLES = new Set(["searchbox", "combobox", "spinbutton"]);
  const EXCLUDED_ARIA_AUTOCOMPLETE = new Set(["list", "both"]);
  const EXCLUDED_INPUT_MODES = new Set([
    "numeric",
    "decimal",
    "tel",
    "email",
    "url",
    "search",
  ]);
  const AUTOCOMPLETE_PREFIX_HINTS = new Set([
    "billing",
    "shipping",
    "home",
    "work",
    "mobile",
    "fax",
    "pager",
  ]);
  const SENSITIVE_AUTOCOMPLETE_EXACT = new Set([
    "current-password",
    "new-password",
    "one-time-code",
    "username",
    "email",
    "webauthn",
    "postal-code",
    "street-address",
    "url",
    "impp",
    "name",
    "given-name",
    "additional-name",
    "family-name",
  ]);
  const SENSITIVE_AUTOCOMPLETE_PREFIX =
    /^(?:cc-|tel(?:-|$)|bday(?:-|$)|address-(?:line|level)\d|transaction-)/;
  const SENSITIVE_INPUT_ATTR_RE =
    /\b(?:password|passwd|pwd|passcode|passphrase|otp|totp|mfa|2fa|two\s+factor|pin(?:\s+code)?|cvv2?|cvc|csc|ssn|social\s+security|tax\s+id|ein|iban|routing(?:\s+number)?|account\s+number|acct\s*num(?:ber)?|bank\s+account|bankaccount|swift\s*code|sort\s*code|last\s*4|card\s+number|cardnumber|card\s*exp(?:iry|iration)?|credit\s+card|creditcard|debit\s+card|debitcard|card\s*holder|expiry|expiration|cc\s+(?:num|number|exp|csc|cvv|cvc)|ccnum|ccexp|cccvv|cccvc|cccsc|token|secret|bearer|jwt|csrf|nonce|oauth|webhook|api\s*key|access\s+key|secret\s+key|private\s+key|signing\s+key|encryption\s+key|license\s+key|recovery\s+key|ssh\s+key|client\s+secret|seed\s+phrase|mnemonic|session\s+id|auth\s+code|verification\s+code|verify\s+code|recovery\s+code|backup\s+code|security\s+code|captcha|recaptcha|hcaptcha|turnstile|search|query|url|uri|domain|host\s*name|endpoint|slug|permalink|redirect|callback|login|sign\s*in|user\s*name|user\s+id|userid|e\s*mail|coupon|promo|discount\s+code|voucher|gift\s+card|referral\s+code|invite\s+code|zip|postal)\b/;
  const SENSITIVE_NAME_ID_ONLY_RE = /\bpw\b/;
  const STRICT_SECRET_LABEL_RE =
    /\b(?:password|passwd|pwd|passcode|passphrase|otp|totp|mfa|2fa|two\s+factor|pin(?:\s+code)?|cvv2?|cvc|csc|ssn|social\s+security|tax\s+id|ein|iban|routing(?:\s+number)?|account\s+number|acct\s*num(?:ber)?|bank\s+account|swift\s*code|sort\s*code|last\s*4|card\s+number|card\s*exp(?:iry|iration)?|credit\s+card|debit\s+card|card\s*holder|cc\s+(?:num|number|exp|csc|cvv|cvc)|api\s*key|access\s+key|secret\s+key|private\s+key|signing\s+key|encryption\s+key|license\s+key|recovery\s+key|ssh\s+key|client\s+secret|seed\s+phrase|mnemonic|auth\s+code|verification\s+code|verify\s+code|recovery\s+code|backup\s+code|security\s+code|secret|token|bearer|jwt|captcha|recaptcha|hcaptcha|turnstile|one\s+time\s+code|user\s*name|e\s*mail)\b/;
  // Excludes generic words (email, username, url, search, query, endpoint) so
  // multiline prose fields stay editable while secret-entry fields stay blocked.
  const MULTILINE_SECRET_RE =
    /\b(?:password|passwd|pwd|passcode|passphrase|otp|totp|mfa|2fa|two\s+factor|pin(?:\s+code)?|cvv2?|cvc|csc|ssn|social\s+security|tax\s+id|ein|iban|routing(?:\s+number)?|account\s+number|acct\s*num(?:ber)?|bank\s+account|bankaccount|swift\s*code|sort\s*code|card\s+number|cardnumber|credit\s+card|creditcard|debit\s+card|debitcard|card\s*holder|cc\s+(?:num|number|exp|csc|cvv|cvc)|ccnum|ccexp|cccvv|cccvc|cccsc|api\s*key|access\s*key|secret\s*key|private\s*key|signing\s+key|encryption\s+key|license\s+key|recovery\s+key|ssh\s*key|client\s*secret|seed\s*phrase|recovery\s*phrase|mnemonic|bearer|jwt|token|secret|auth\s*code|verification\s+code|verify\s+code|recovery\s+code|backup\s*code|security\s+code|one\s*time\s*code|captcha|recaptcha|hcaptcha|turnstile)\b/;
  const BENIGN_EMAIL_PHRASE_RE = /\be\s*mail\s+(?:subject|title|heading)\b/g;

  // Remember any input ever observed as type="password" so "show password"
  // toggles cannot trick the extension into proofreading revealed secrets.
  const seenPasswordInputs = new WeakSet();

  const BLOCK_TAGS = new Set([
    "ADDRESS", "ARTICLE", "ASIDE", "BLOCKQUOTE", "DD", "DIV", "DL", "DT",
    "FIELDSET", "FIGCAPTION", "FIGURE", "FOOTER", "FORM", "H1", "H2", "H3",
    "H4", "H5", "H6", "HEADER", "HR", "LI", "MAIN", "NAV", "OL", "P",
    "PRE", "SECTION", "TABLE", "UL",
  ]);

  // Site selectors used when focus is not on an editor.
  const SITE_SELECTORS = {
    "mail.google.com": [
      "div[aria-label='Message Body'][contenteditable='true']",
      ".Am.Al.editable",
    ],
    "*.slack.com": [
      "div[role='textbox'][contenteditable='true']",
      "div.ql-editor",
    ],
    "discord.com": [
      "div[role='textbox'][contenteditable='true']",
      "textarea[aria-label^='Message']",
    ],
  };

  const GENERIC_SELECTORS = [
    "textarea",
    "div[role='textbox'][contenteditable='true']",
    "[contenteditable='true']",
    "div.public-DraftEditor-content[contenteditable='true']",
    "[data-lexical-editor='true'][contenteditable='true']",
    "div.ql-editor[contenteditable='true']",
    // Keep single-line inputs after multi-line editors so they never crowd
    // them out under MAX_FIELDS.
    "input[type='text' i]",
    "input:not([type])",
  ];

  function siteForHost(host) {
    if (host === "mail.google.com") return "mail.google.com";
    if (host === "discord.com") return "discord.com";
    if (host === "slack.com" || host.endsWith(".slack.com")) return "*.slack.com";
    return null;
  }

  function selectorsForHost(host) {
    const site = siteForHost(host);
    const siteSelectors = site ? SITE_SELECTORS[site] || [] : [];
    return [...siteSelectors, ...GENERIC_SELECTORS];
  }

  function isVisible(el) {
    return Boolean(el && el.getClientRects && el.getClientRects().length > 0);
  }

  function isHelperTextarea(el) {
    if (!el || el.tagName !== "TEXTAREA") return false;
    if (
      String(el.getAttribute?.("aria-hidden") || "")
        .trim()
        .toLowerCase() === "true"
    ) {
      return true;
    }
    if (
      el.hasAttribute?.("data-cangjie-input") ||
      el.hasAttribute?.("data-cangjie-dockey")
    ) {
      return true;
    }
    const className = String(el.className || "");
    if (
      /\b(inputarea|ace_text-input|monaco-mouse-cursor-text)\b/i.test(className)
    ) {
      return true;
    }
    if (typeof el.getBoundingClientRect === "function") {
      const rect = el.getBoundingClientRect();
      const width = rect.width ?? (rect.right - rect.left);
      const height = rect.height ?? (rect.bottom - rect.top);
      if (rect && width > 0 && height > 0 && width <= 2 && height <= 2) {
        return true;
      }
    }
    return false;
  }

  function isTextControlField(field) {
    return Boolean(
      field && (field.tagName === "TEXTAREA" || field.tagName === "INPUT"),
    );
  }

  function isTextControlKind(kind) {
    return kind === "textarea" || kind === "input";
  }

  function rawInputType(el) {
    if (!el || typeof el.getAttribute !== "function") return null;
    const raw = el.getAttribute("type");
    return raw === null ? null : String(raw).trim().toLowerCase();
  }

  function isPasswordInput(el) {
    if (!el || el.tagName !== "INPUT") return false;
    if (rawInputType(el) === "password") return true;
    return (
      el.type !== undefined &&
      String(el.type).trim().toLowerCase() === "password"
    );
  }

  function recordPasswordInput(el, force = false) {
    if (!el || el.tagName !== "INPUT") return false;
    if (force || isPasswordInput(el)) {
      seenPasswordInputs.add(el);
      return true;
    }
    return false;
  }

  function markPasswordInputs(root, seen = new WeakSet(), recurseShadow = true) {
    if (!root || root.nodeType === 3 || seen.has(root)) return 0;
    seen.add(root);
    let count = 0;
    if (root.tagName === "INPUT" && recordPasswordInput(root)) {
      count += 1;
    }
    if (recurseShadow && root.shadowRoot) {
      count += markPasswordInputs(root.shadowRoot, seen, true);
    }
    if (typeof root.querySelectorAll === "function") {
      let list;
      try {
        list = root.querySelectorAll("input[type='password' i]");
      } catch {
        list = [];
      }
      for (const input of list) {
        if (recordPasswordInput(input, true)) count += 1;
      }
      if (recurseShadow) {
        let elements;
        try {
          elements = root.querySelectorAll("*");
        } catch {
          elements = [];
        }
        for (const el of elements) {
          if (el && el.shadowRoot) {
            count += markPasswordInputs(el.shadowRoot, seen, true);
          }
        }
      }
    }
    return count;
  }

  function normalizeAttrText(value) {
    return String(value || "")
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
      .replace(/([a-zA-Z])([0-9])/g, "$1 $2")
      .replace(/[_.\-\[\]/\\]+/g, " ")
      .toLowerCase()
      .trim();
  }

  function scrubBenignEmailPhrases(normalized) {
    return normalized.replace(BENIGN_EMAIL_PHRASE_RE, " ").trim();
  }

  function hasSensitiveAutocomplete(el) {
    const raw = el.getAttribute?.("autocomplete");
    if (!raw) return false;
    const tokens = String(raw).trim().toLowerCase().split(/\s+/);
    for (const token of tokens) {
      if (!token || AUTOCOMPLETE_PREFIX_HINTS.has(token)) continue;
      if (token.startsWith("section-")) continue;
      if (
        SENSITIVE_AUTOCOMPLETE_EXACT.has(token) ||
        SENSITIVE_AUTOCOMPLETE_PREFIX.test(token)
      ) {
        return true;
      }
    }
    return false;
  }

  function isSensitiveLabelText(rawText, pattern = STRICT_SECRET_LABEL_RE) {
    const normalized = scrubBenignEmailPhrases(normalizeAttrText(rawText || ""));
    if (!normalized) return false;
    return pattern.test(normalized);
  }

  function hasSensitiveLabelledBy(el, pattern = STRICT_SECRET_LABEL_RE) {
    const raw = el.getAttribute?.("aria-labelledby");
    if (!raw) return false;
    const doc =
      el.ownerDocument || (typeof document !== "undefined" ? document : null);
    if (!doc || typeof doc.getElementById !== "function") return false;
    const root = typeof el.getRootNode === "function" ? el.getRootNode() : doc;
    for (const id of String(raw).trim().split(/\s+/)) {
      if (!id) continue;
      const target =
        (root &&
          typeof root.getElementById === "function" &&
          root.getElementById(id)) ||
        doc.getElementById(id);
      if (target && isSensitiveLabelText(target.textContent || "", pattern)) {
        return true;
      }
    }
    return false;
  }

  function findMatchingForLabels(el) {
    const id = String(
      el?.getAttribute?.("id") ?? (typeof el?.id === "string" ? el.id : ""),
    ).trim();
    if (!id) return [];
    const doc =
      el.ownerDocument || (typeof document !== "undefined" ? document : null);
    const root =
      (typeof el.getRootNode === "function" ? el.getRootNode() : null) || doc;
    const matches = [];
    const seen = new Set();
    for (const scope of [root, doc]) {
      if (!scope || typeof scope.querySelectorAll !== "function") continue;
      let labels;
      try {
        labels = scope.querySelectorAll("label[for]");
      } catch {
        continue;
      }
      for (const label of labels) {
        if (!label || seen.has(label)) continue;
        if (String(label.getAttribute?.("for") ?? "").trim() === id) {
          seen.add(label);
          matches.push(label);
        }
      }
    }
    return matches;
  }

  function hasSensitiveLabel(el, pattern = STRICT_SECRET_LABEL_RE) {
    let foundLabel = false;
    const labels = el.labels;
    if (labels && typeof labels[Symbol.iterator] === "function") {
      for (const label of labels) {
        foundLabel = true;
        if (isSensitiveLabelText(label?.textContent || "", pattern)) {
          return true;
        }
      }
    }
    if (!foundLabel) {
      const wrapping = el.closest?.("label");
      if (wrapping && isSensitiveLabelText(wrapping.textContent || "", pattern)) {
        return true;
      }
      for (const label of findMatchingForLabels(el)) {
        if (isSensitiveLabelText(label?.textContent || "", pattern)) {
          return true;
        }
      }
    }
    return hasSensitiveLabelledBy(el, pattern);
  }

  function findEnclosingForm(el) {
    if (el.form) return el.form;
    const isFormControl = el.tagName === "INPUT" || el.tagName === "TEXTAREA";
    const rawFormAttr = isFormControl ? el.getAttribute?.("form") : null;
    const formAttr =
      rawFormAttr !== null && rawFormAttr !== undefined
        ? String(rawFormAttr)
        : "";
    if (formAttr) {
      const root =
        typeof el.getRootNode === "function"
          ? el.getRootNode()
          : el.ownerDocument || null;
      if (root && typeof root.getElementById === "function") {
        const target = root.getElementById(formAttr);
        return target && target.tagName === "FORM" ? target : null;
      }
      return null;
    }
    const closestForm = el.closest?.("form");
    if (closestForm) return closestForm;
    // Cross open shadow boundaries without scanning sibling forms.
    let node =
      el.parentElement ||
      (typeof el.getRootNode === "function" ? el.getRootNode()?.host : null) ||
      null;
    while (node) {
      if (node.tagName === "FORM") return node;
      node =
        node.parentElement ||
        (typeof node.getRootNode === "function"
          ? node.getRootNode()?.host
          : null) ||
        null;
    }
    return null;
  }

  function isCountableContentEditable(node) {
    if (!node || node.nodeType !== 1) return false;
    if (
      String(node.getAttribute?.("aria-hidden") || "")
        .trim()
        .toLowerCase() === "true"
    ) {
      return false;
    }
    const ceAttr = node.getAttribute?.("contenteditable");
    if (ceAttr === null || ceAttr === undefined) return false;
    const value = String(ceAttr).toLowerCase();
    return (
      (value === "" || value === "true" || value === "plaintext-only") &&
      !node.parentElement?.isContentEditable
    );
  }

  function isSmallAuthForm(el) {
    const form = findEnclosingForm(el);
    const ownRoot = typeof el.getRootNode === "function" ? el.getRootNode() : null;
    // Fall back to a formless open shadow root, never the whole Document.
    const container =
      form || (ownRoot && ownRoot.host && ownRoot !== el.ownerDocument ? ownRoot : null);
    if (!container) return false;

    const seenControls = new Set();
    const seenRoots = new WeakSet();
    let hasPassword = false;
    let visibleCount = 0;

    function visitControl(ctrl) {
      if (!ctrl || ctrl.nodeType !== 1 || seenControls.has(ctrl)) return;
      seenControls.add(ctrl);
      if (ctrl.tagName === "INPUT") {
        if (seenPasswordInputs.has(ctrl) || isPasswordInput(ctrl)) {
          hasPassword = true;
        }
        const raw = rawInputType(ctrl);
        const propType =
          ctrl.type !== undefined ? String(ctrl.type).trim().toLowerCase() : "";
        const effective = raw !== null ? raw : propType || "text";
        if (
          effective === "text" ||
          effective === "" ||
          effective === "password" ||
          effective === "email"
        ) {
          visibleCount += 1;
        }
        return;
      }
      if (ctrl.tagName === "TEXTAREA") {
        if (!isHelperTextarea(ctrl)) visibleCount += 1;
        return;
      }
      if (isCountableContentEditable(ctrl)) {
        visibleCount += 1;
      }
    }

    function scanRoot(root) {
      if (!root || seenRoots.has(root) || visibleCount > 3) return;
      seenRoots.add(root);
      if (typeof root.querySelectorAll !== "function") return;
      for (const selector of ["input", "textarea", "[contenteditable]"]) {
        if (visibleCount > 3) return;
        let list;
        try {
          list = root.querySelectorAll(selector);
        } catch {
          continue;
        }
        for (const ctrl of list) {
          visitControl(ctrl);
          if (visibleCount > 3) return;
        }
      }
      let elements;
      try {
        elements = root.querySelectorAll("*");
      } catch {
        return;
      }
      for (const node of elements) {
        if (node && node.shadowRoot) {
          scanRoot(node.shadowRoot);
          if (visibleCount > 3) return;
        }
      }
    }

    if (form) {
      // Guard against <input name="elements"> clobbering form.elements.
      const elements = form.elements;
      if (
        elements &&
        !elements.nodeType &&
        typeof elements[Symbol.iterator] === "function"
      ) {
        for (const ctrl of elements) {
          visitControl(ctrl);
          if (visibleCount > 3) return false;
        }
      }
      const rawFormId = form.getAttribute?.("id");
      const formId =
        rawFormId !== null && rawFormId !== undefined ? String(rawFormId) : "";
      const formRoot =
        (typeof form.getRootNode === "function" ? form.getRootNode() : null) ||
        form.ownerDocument ||
        null;
      if (formId && formRoot && typeof formRoot.querySelectorAll === "function") {
        let external;
        try {
          external = formRoot.querySelectorAll("[form]");
        } catch {
          external = [];
        }
        for (const ctrl of external) {
          if (
            !ctrl ||
            (ctrl.tagName !== "INPUT" && ctrl.tagName !== "TEXTAREA")
          ) {
            continue;
          }
          const rawCtrlForm = ctrl.getAttribute?.("form");
          if (
            rawCtrlForm !== null &&
            rawCtrlForm !== undefined &&
            String(rawCtrlForm) === formId
          ) {
            visitControl(ctrl);
            if (visibleCount > 3) return false;
          }
        }
      }
    }

    scanRoot(container);
    if (!form) {
      let currentRoot = container;
      while (!hasPassword && visibleCount <= 3) {
        const host = currentRoot.host;
        const nextRoot =
          host && typeof host.getRootNode === "function"
            ? host.getRootNode()
            : null;
        if (
          !nextRoot ||
          !nextRoot.host ||
          nextRoot === el.ownerDocument ||
          seenRoots.has(nextRoot)
        ) {
          break;
        }
        currentRoot = nextRoot;
        scanRoot(currentRoot);
      }
    }
    visitControl(el);
    return hasPassword && visibleCount <= 3;
  }

  function hasShortMaxLength(el) {
    if (el.hasAttribute?.("maxlength")) {
      const raw = el.getAttribute("maxlength");
      const parsed = raw !== null && raw.trim() !== "" ? Number(raw) : NaN;
      if (
        Number.isInteger(parsed) &&
        parsed >= 0 &&
        parsed < MIN_INPUT_MAX_LENGTH
      ) {
        return true;
      }
    }
    const prop = el.maxLength;
    return (
      Number.isInteger(prop) && prop >= 0 && prop < MIN_INPUT_MAX_LENGTH
    );
  }

  function isInputSizeEligible(el) {
    if (!el || el.tagName !== "INPUT") return false;
    if (typeof el.getBoundingClientRect !== "function") return true;
    const rect = el.getBoundingClientRect();
    if (!rect) return true;
    const width = rect.width ?? (rect.right - rect.left);
    const height = rect.height ?? (rect.bottom - rect.top);
    // Keep zero-sized inputs eligible so hidden drawers can still be observed.
    if (width === 0 && height === 0) return true;
    return width >= MIN_INPUT_WIDTH && height >= MIN_INPUT_HEIGHT;
  }

  function isExcludedInput(el) {
    if (!el || el.tagName !== "INPUT") return true;
    if (recordPasswordInput(el) || seenPasswordInputs.has(el)) return true;
    if (el.disabled || el.readOnly) return true;
    if (
      String(el.getAttribute?.("aria-hidden") || "")
        .trim()
        .toLowerCase() === "true"
    ) {
      return true;
    }
    if (
      String(el.getAttribute?.("aria-disabled") || "")
        .trim()
        .toLowerCase() === "true"
    ) {
      return true;
    }
    if (el.hasAttribute?.("list")) return true;
    const raw = rawInputType(el);
    if (raw !== null && raw !== "text") return true;
    if (
      el.type !== undefined &&
      String(el.type).trim().toLowerCase() !== "text"
    ) {
      return true;
    }
    const role = String(el.getAttribute?.("role") || "")
      .trim()
      .toLowerCase();
    if (EXCLUDED_INPUT_ROLES.has(role)) return true;
    const ariaAc = String(el.getAttribute?.("aria-autocomplete") || "")
      .trim()
      .toLowerCase();
    if (EXCLUDED_ARIA_AUTOCOMPLETE.has(ariaAc)) return true;
    const inputMode = String(el.getAttribute?.("inputmode") || "")
      .trim()
      .toLowerCase();
    if (EXCLUDED_INPUT_MODES.has(inputMode)) return true;
    if (hasSensitiveAutocomplete(el)) return true;
    const nameAttr =
      el.getAttribute?.("name") ?? (typeof el.name === "string" ? el.name : "");
    const idAttr =
      el.getAttribute?.("id") ?? (typeof el.id === "string" ? el.id : "");
    const ariaLabelAttr = el.getAttribute?.("aria-label") || "";
    const placeholderAttr =
      el.getAttribute?.("placeholder") ??
      (typeof el.placeholder === "string" ? el.placeholder : "");
    const nameNorm = normalizeAttrText(nameAttr);
    const idNorm = normalizeAttrText(idAttr);
    if (
      SENSITIVE_NAME_ID_ONLY_RE.test(nameNorm) ||
      SENSITIVE_NAME_ID_ONLY_RE.test(idNorm)
    ) {
      return true;
    }
    for (const value of [
      nameNorm,
      idNorm,
      normalizeAttrText(ariaLabelAttr),
      normalizeAttrText(placeholderAttr),
    ]) {
      const scrubbed = value ? scrubBenignEmailPhrases(value) : "";
      if (scrubbed && SENSITIVE_INPUT_ATTR_RE.test(scrubbed)) return true;
    }
    if (hasSensitiveLabel(el)) return true;
    if (isSmallAuthForm(el)) return true;
    if (hasShortMaxLength(el)) return true;
    return !isInputSizeEligible(el);
  }

  function hasExcludedMultilineAttrs(el) {
    if (
      String(el.getAttribute?.("aria-disabled") || "")
        .trim()
        .toLowerCase() === "true"
    ) {
      return true;
    }
    if (hasSensitiveAutocomplete(el)) return true;
    const nameAttr =
      el.getAttribute?.("name") ?? (typeof el.name === "string" ? el.name : "");
    const idAttr =
      el.getAttribute?.("id") ?? (typeof el.id === "string" ? el.id : "");
    const ariaLabelAttr = el.getAttribute?.("aria-label") || "";
    const placeholderAttr =
      el.getAttribute?.("placeholder") ??
      (typeof el.placeholder === "string" ? el.placeholder : "");
    const nameNorm = normalizeAttrText(nameAttr);
    const idNorm = normalizeAttrText(idAttr);
    if (
      SENSITIVE_NAME_ID_ONLY_RE.test(nameNorm) ||
      SENSITIVE_NAME_ID_ONLY_RE.test(idNorm)
    ) {
      return true;
    }
    for (const value of [
      nameNorm,
      idNorm,
      normalizeAttrText(ariaLabelAttr),
      normalizeAttrText(placeholderAttr),
    ]) {
      if (value && MULTILINE_SECRET_RE.test(value)) return true;
    }
    return hasSensitiveLabel(el, MULTILINE_SECRET_RE);
  }

  function isEditableElement(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.tagName === "INPUT") return !isExcludedInput(el);
    if (
      String(el.getAttribute?.("aria-hidden") || "")
        .trim()
        .toLowerCase() === "true"
    ) {
      return false;
    }
    if (el.disabled || el.readOnly) return false;
    if (el.tagName === "TEXTAREA") {
      return (
        !isHelperTextarea(el) &&
        !hasExcludedMultilineAttrs(el) &&
        !isSmallAuthForm(el)
      );
    }
    const attribute = el.getAttribute("contenteditable");
    // Use the editable root, not a focused child.
    const editableContent =
      (attribute !== null && attribute.toLowerCase() !== "false") ||
      Boolean(
        el.isContentEditable &&
          (!el.parentElement || !el.parentElement.isContentEditable),
      );
    return (
      editableContent && !hasExcludedMultilineAttrs(el) && !isSmallAuthForm(el)
    );
  }

  // Follow focus into open shadow roots.
  function deepActiveElement(doc) {
    let el = doc.activeElement;
    while (el && el.shadowRoot && el.shadowRoot.activeElement) {
      el = el.shadowRoot.activeElement;
    }
    return el;
  }

  // Walk up from the focused node to the editable root.
  function editableFromNode(node) {
    let el = node;
    if (el && el.nodeType === 3) el = el.parentElement;
    while (el && el.nodeType === 1) {
      if (isEditableElement(el)) return el;
      if (el.shadowRoot) {
        const nested = findEditableDescendant(el);
        if (nested) return nested;
      }
      el = el.parentElement || (el.getRootNode && el.getRootNode().host) || null;
    }
    return null;
  }

  function findEditableDescendant(root) {
    if (!root || root.nodeType !== 1) return null;
    const stack = [root];
    while (stack.length) {
      const el = stack.pop();
      if (!el || el.nodeType !== 1) continue;
      if (isEditableElement(el) && isVisible(el)) return el;
      if (el.shadowRoot && el.shadowRoot.children) {
        for (const child of el.shadowRoot.children) stack.push(child);
      }
      if (el.children) {
        for (const child of el.children) stack.push(child);
      }
    }
    return null;
  }

  function queryFirstVisible(root, selectors) {
    for (const selector of selectors) {
      let list;
      try {
        list = root.querySelectorAll(selector);
      } catch {
        continue;
      }
      for (const el of list) {
        if (!isEditableElement(el)) continue;
        if (isVisible(el)) return el;
      }
    }
    return null;
  }

  // Return at most MAX_FIELDS fields: the focused field, then visible fields,
  // then hidden fields. A page can hold many hidden fields before a visible one.
  function detectEditableFields(doc, options) {
    const fields = [];
    const hiddenFields = [];
    const seenFields = new Set();
    const seenRoots = new Set();
    const visibleOnly = !options || options.visibleOnly !== false;
    const selectors = selectorsForHost(
      (doc.location && doc.location.hostname) || "",
    );

    function addField(field, isFocused = false) {
      if (!field || seenFields.has(field)) return;
      if (!isEditableElement(field)) return;
      const visible = isVisible(field);
      if (visibleOnly && !visible) return;
      seenFields.add(field);
      if (visible || isFocused) fields.push(field);
      else if (hiddenFields.length < MAX_FIELDS) hiddenFields.push(field);
    }

    function scanRoot(root) {
      if (!root || seenRoots.has(root)) return;
      seenRoots.add(root);
      // Skip "*" here because scanRoot already recurses into shadow roots
      // only when fewer than MAX_FIELDS have been collected.
      markPasswordInputs(root, new WeakSet(), false);
      for (const selector of selectors) {
        if (fields.length >= MAX_FIELDS) return;
        let list;
        try {
          list = root.querySelectorAll(selector);
        } catch {
          continue;
        }
        for (const field of list) {
          addField(field);
          if (fields.length >= MAX_FIELDS) return;
        }
      }
      let elements;
      try {
        elements = root.querySelectorAll("*");
      } catch {
        return;
      }
      for (const element of elements) {
        if (element.shadowRoot) scanRoot(element.shadowRoot);
        if (fields.length >= MAX_FIELDS) return;
      }
    }

    const active = deepActiveElement(doc);
    if (active && active !== doc.body) {
      addField(editableFromNode(active), true);
      addField(findEditableDescendant(active), true);
    }
    scanRoot(doc);
    return fields.concat(hiddenFields).slice(0, MAX_FIELDS);
  }

  function detectEditableField(doc) {
    return detectEditableFields(doc)[0] || null;
  }

  function normalizeText(text) {
    return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  }

  function normalizeInputText(text) {
    return normalizeText(text).replace(/\n+/g, " ");
  }

  // Map text nodes to character offsets. Line breaks have no node.
  function textSegments(root) {
    const segments = [];
    let text = "";

    function pushBreak() {
      if (text.endsWith("\n")) return;
      segments.push({ node: null, start: text.length, end: text.length + 1 });
      text += "\n";
    }

    function walk(node) {
      for (const child of node.childNodes) {
        if (child.nodeType === 3) {
          if (!child.data) continue;
          segments.push({
            node: child,
            start: text.length,
            end: text.length + child.data.length,
          });
          text += child.data;
        } else if (child.nodeType === 1) {
          if (child.tagName === "BR") {
            pushBreak();
            continue;
          }
          if (child.getAttribute("contenteditable") === "false") continue;
          const block = BLOCK_TAGS.has(child.tagName);
          if (block && text.length > 0 && !text.endsWith("\n")) pushBreak();
          walk(child);
        }
      }
    }

    walk(root);
    return { text, segments };
  }

  function normalizeSegments(text, segments) {
    let out = "";
    const outSegments = [];
    for (const seg of segments) {
      const raw = text.slice(seg.start, seg.end);
      const norm = normalizeText(raw);
      if (norm.length === 0) continue;
      outSegments.push({
        node: seg.node,
        start: out.length,
        end: out.length + norm.length,
      });
      out += norm;
    }
    return { text: out, segments: outSegments };
  }

  function extractEditableText(field) {
    if (field.tagName === "TEXTAREA") {
      return { kind: "textarea", text: normalizeText(field.value), segments: null };
    }
    if (field.tagName === "INPUT") {
      return { kind: "input", text: normalizeText(field.value), segments: null };
    }
    const { text, segments } = textSegments(field);
    return { kind: "contenteditable", ...normalizeSegments(text, segments) };
  }

  function isNodeInside(root, node) {
    if (!root || !node) return false;
    if (root === node) return true;
    if (typeof root.contains === "function") return root.contains(node);
    let current = node;
    while (current) {
      if (current === root) return true;
      current = current.parentNode;
    }
    return false;
  }

  function selectionBoundaryOffset(field, node, offset, segments, text) {
    for (const segment of segments || []) {
      if (segment.node !== node) continue;
      const length = segment.end - segment.start;
      return segment.start + Math.max(0, Math.min(length, offset));
    }

    if (!isNodeInside(field, node)) return null;
    try {
      const range = field.ownerDocument.createRange();
      range.selectNodeContents(field);
      range.setEnd(node, offset);
      const prefix = normalizeText(range.toString());
      return Math.max(0, Math.min(text.length, prefix.length));
    } catch {
      return null;
    }
  }

  // Return the current non-empty selection as offsets in the normalized field
  // text. Textarea selectionStart/selectionEnd remain available after the
  // browser popup takes focus; contenteditable selections are mapped from the
  // document Selection range.
  function getSelection(field) {
    if (!field) return null;
    const extracted = extractEditableText(field);

    if (isTextControlField(field)) {
      const rawStart = Number(field.selectionStart);
      const rawEnd = Number(field.selectionEnd);
      if (
        !Number.isInteger(rawStart) ||
        !Number.isInteger(rawEnd) ||
        rawStart === rawEnd
      ) {
        return null;
      }
      const start = normalizeText(
        field.value.slice(0, Math.min(rawStart, rawEnd)),
      ).length;
      const end = normalizeText(
        field.value.slice(0, Math.max(rawStart, rawEnd)),
      ).length;
      if (end <= start) return null;
      return {
        start,
        end,
        text: extracted.text.slice(start, end),
      };
    }

    const doc = field.ownerDocument;
    const view = doc && doc.defaultView;
    const selection =
      (view && view.getSelection && view.getSelection()) ||
      (doc && doc.getSelection && doc.getSelection());
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
      return null;
    }
    const range = selection.getRangeAt(0);
    if (
      !isNodeInside(field, range.startContainer) ||
      !isNodeInside(field, range.endContainer)
    ) {
      return null;
    }
    const start = selectionBoundaryOffset(
      field,
      range.startContainer,
      range.startOffset,
      extracted.segments,
      extracted.text,
    );
    const end = selectionBoundaryOffset(
      field,
      range.endContainer,
      range.endOffset,
      extracted.segments,
      extracted.text,
    );
    if (!Number.isInteger(start) || !Number.isInteger(end)) return null;
    const first = Math.min(start, end);
    const last = Math.max(start, end);
    if (last <= first) return null;
    return {
      start: first,
      end: last,
      text: extracted.text.slice(first, last),
    };
  }

  // Rebuild contenteditable children as block elements.
  // Do not use this on framework editors.
  function replaceContentBlocks(field, text) {
    const doc = field.ownerDocument;
    const first = field.firstElementChild;
    const blockTag = first && first.tagName === "P" ? "P" : "DIV";
    const blocks = [];
    for (const line of normalizeText(text).split("\n")) {
      const block = doc.createElement(blockTag);
      if (line === "") {
        block.appendChild(doc.createElement("BR"));
      } else {
        block.textContent = line;
      }
      blocks.push(block);
    }
    field.replaceChildren(...blocks);
  }

  function isSlateEditor(field) {
    if (!field || field.nodeType !== 1) return false;
    if (field.getAttribute("data-slate-editor") === "true") return true;
    return Boolean(field.closest && field.closest('[data-slate-editor="true"]'));
  }

  function isDraftEditor(field) {
    if (!field || field.nodeType !== 1) return false;
    if (field.classList && field.classList.contains("public-DraftEditor-content")) {
      return true;
    }
    return Boolean(
      field.closest && field.closest(".public-DraftEditor-content"),
    );
  }

  function isLexicalEditor(field) {
    if (!field || field.nodeType !== 1) return false;
    if (field.getAttribute("data-lexical-editor") === "true") return true;
    return Boolean(
      field.closest && field.closest('[data-lexical-editor="true"]'),
    );
  }

  function isProseMirrorEditor(field) {
    if (!field || field.nodeType !== 1) return false;
    if (field.classList && field.classList.contains("ProseMirror")) {
      return true;
    }
    return Boolean(field.closest && field.closest(".ProseMirror"));
  }

  function isNotionEditor(field) {
    if (!field || field.nodeType !== 1) return false;
    if (
      field.getAttribute("data-content-editable-leaf") === "true" &&
      field.isContentEditable
    ) {
      return true;
    }
    return Boolean(
      field.closest &&
        field.closest('[data-content-editable-leaf="true"]') === field,
    );
  }

  function isYoutubeEditor(field) {
    if (!field || field.nodeType !== 1 || !field.isContentEditable) {
      return false;
    }
    return (
      field.id === "contenteditable-root" ||
      field.id === "contenteditable-textarea"
    );
  }

  // Detect React-owned nodes so we do not rebuild their DOM.
  function hasReactFiber(field) {
    if (!field || field.nodeType !== 1) return false;
    return Object.keys(field).some((key) => key.startsWith("__react"));
  }

  // Editors that own their own model. Do not rewrite their children.
  function isFrameworkEditor(field) {
    return (
      isSlateEditor(field) ||
      isDraftEditor(field) ||
      isLexicalEditor(field) ||
      isProseMirrorEditor(field) ||
      isNotionEditor(field) ||
      isYoutubeEditor(field) ||
      hasReactFiber(field)
    );
  }

  function selectRange(field, range) {
    const doc = field.ownerDocument;
    const view = doc && doc.defaultView;
    if (!doc || !view) return false;
    try {
      field.focus();
      const sel = (view.getSelection && view.getSelection()) || doc.getSelection();
      if (!sel) return false;
      sel.removeAllRanges();
      sel.addRange(range);
      return true;
    } catch {
      return false;
    }
  }

  // Some editors need a beforeinput event before insertText.
  function dispatchInsertText(field, range, text) {
    const doc = field.ownerDocument;
    const view = doc && doc.defaultView;
    if (!doc || !view || !selectRange(field, range)) return false;
    try {
      const needsBeforeInput =
        isSlateEditor(field) ||
        isNotionEditor(field) ||
        isYoutubeEditor(field);
      if (needsBeforeInput) {
        const evInit = {
          bubbles: true,
          cancelable: true,
          inputType: "insertText",
          data: text,
          composed: true,
        };
        if (typeof view.StaticRange === "function") {
          evInit.targetRanges = [
            new view.StaticRange({
              startContainer: range.startContainer,
              startOffset: range.startOffset,
              endContainer: range.endContainer,
              endOffset: range.endOffset,
            }),
          ];
        }
        const InputEventCtor = view.InputEvent || globalThis.InputEvent;
        if (typeof InputEventCtor === "function") {
          const beforeEvt = new InputEventCtor("beforeinput", evInit);
          field.dispatchEvent(beforeEvt);
          if (beforeEvt.defaultPrevented) return true;
        }
      }
      if (typeof doc.execCommand === "function") {
        return doc.execCommand("insertText", false, text);
      }
    } catch {
      return false;
    }
    return false;
  }

  function replaceViaInsertText(field, text) {
    const doc = field.ownerDocument;
    if (!doc) return false;
    try {
      const range = doc.createRange();
      range.selectNodeContents(field);
      return dispatchInsertText(field, range, normalizeText(text));
    } catch {
      return false;
    }
  }

  function replaceRangeViaInsertText(field, mapped, text) {
    if (!mapped || !mapped.startNode) return false;
    const doc = field.ownerDocument;
    try {
      const range = doc.createRange();
      range.setStart(mapped.startNode, mapped.startOffset);
      range.setEnd(mapped.endNode, mapped.endOffset);
      return dispatchInsertText(field, range, text);
    } catch {
      return false;
    }
  }

  // Replace a mapped range by editing the DOM directly.
  function replaceRangeDirect(field, mapped, text) {
    if (!mapped || !mapped.startNode) return false;
    const doc = field.ownerDocument;
    try {
      const range = doc.createRange();
      range.setStart(mapped.startNode, mapped.startOffset);
      range.setEnd(mapped.endNode, mapped.endOffset);
      range.deleteContents();
      range.insertNode(doc.createTextNode(text));
      const view = doc && doc.defaultView;
      const EventCtor = (view && view.Event) || globalThis.Event;
      field.dispatchEvent(new EventCtor("input", { bubbles: true }));
      return true;
    } catch {
      return false;
    }
  }

  function setControlValue(field, value, kind) {
    const view = field.ownerDocument && field.ownerDocument.defaultView;
    const isInput = kind === "input" || field.tagName === "INPUT";
    const proto =
      view &&
      (isInput
        ? view.HTMLInputElement && view.HTMLInputElement.prototype
        : view.HTMLTextAreaElement && view.HTMLTextAreaElement.prototype);
    const descriptor = proto && Object.getOwnPropertyDescriptor(proto, "value");
    const setter = descriptor && descriptor.set;
    if (setter) {
      setter.call(field, value);
    } else {
      field.value = value;
    }
  }

  // Replace field text and fire an input event.
  function replaceEditableText(field, kind, text) {
    if (isTextControlKind(kind)) {
      const next =
        kind === "input" ? normalizeInputText(text) : normalizeText(text);
      setControlValue(field, next, kind);
      const view = field.ownerDocument && field.ownerDocument.defaultView;
      const EventCtor = (view && view.Event) || globalThis.Event;
      field.dispatchEvent(new EventCtor("input", { bubbles: true }));
      return true;
    }
    if (replaceViaInsertText(field, text)) return true;
    if (isFrameworkEditor(field)) return false;
    replaceContentBlocks(field, text);
    const view = field.ownerDocument && field.ownerDocument.defaultView;
    const EventCtor = (view && view.Event) || globalThis.Event;
    field.dispatchEvent(new EventCtor("input", { bubbles: true }));
    return true;
  }

  // Rebuild field text without execCommand.
  function replaceContentDirect(field, kind, text) {
    if (isTextControlKind(kind)) {
      const next =
        kind === "input" ? normalizeInputText(text) : normalizeText(text);
      setControlValue(field, next, kind);
    } else {
      if (isFrameworkEditor(field)) return false;
      replaceContentBlocks(field, text);
    }
    const view = field.ownerDocument && field.ownerDocument.defaultView;
    const EventCtor = (view && view.Event) || globalThis.Event;
    field.dispatchEvent(new EventCtor("input", { bubbles: true }));
    return true;
  }

  // Replace only the requested normalized text range. This preserves the
  // surrounding field content and works for both plain and framework-owned
  // contenteditables.
  function replaceEditableRange(field, kind, start, end, text) {
    if (
      !field ||
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 0 ||
      end <= start
    ) {
      return false;
    }

    if (isTextControlKind(kind)) {
      const current = normalizeText(field.value);
      if (end > current.length) return false;
      const replacement =
        kind === "input" ? normalizeInputText(text) : text;
      const next = current.slice(0, start) + replacement + current.slice(end);
      setControlValue(field, next, kind);
      if (typeof field.setSelectionRange === "function") {
        const cursor = start + replacement.length;
        field.setSelectionRange(cursor, cursor);
      }
      const view = field.ownerDocument && field.ownerDocument.defaultView;
      const EventCtor = (view && view.Event) || globalThis.Event;
      field.dispatchEvent(new EventCtor("input", { bubbles: true }));
      return true;
    }

    const extracted = extractEditableText(field);
    if (end > extracted.text.length || !extracted.segments) return false;
    const mapped = matchRanges(
      [{ offset: start, length: end - start }],
      extracted.segments,
    );
    if (mapped.length === 0) return false;

    if (replaceRangeViaInsertText(field, mapped[0], text)) return true;
    if (isFrameworkEditor(field)) return false;
    return replaceRangeDirect(field, mapped[0], text);
  }

  // Map matches to DOM ranges. Drop matches that cannot be mapped.
  function matchRanges(matches, segments) {
    const out = [];
    for (const match of matches) {
      if (
        !match ||
        !Number.isInteger(match.offset) ||
        match.offset < 0 ||
        !Number.isInteger(match.length) ||
        match.length <= 0
      ) {
        continue;
      }
      const start = match.offset;
      const end = match.offset + match.length;
      let i = 0;
      while (i < segments.length && segments[i].end <= start) i++;
      if (i >= segments.length || segments[i].start >= end) continue;
      let j = segments.length - 1;
      while (j > i && segments[j].start >= end) j--;
      while (i <= j && !segments[i].node) i++;
      while (j >= i && !segments[j].node) j--;
      if (i > j) continue;
      out.push({
        startNode: segments[i].node,
        startOffset: Math.max(0, start - segments[i].start),
        endNode: segments[j].node,
        endOffset: Math.min(end, segments[j].end) - segments[j].start,
      });
    }
    return out;
  }

  globalThis.__lexiconEditable = {
    MAX_FIELDS,
    MIN_INPUT_WIDTH,
    MIN_INPUT_HEIGHT,
    MIN_INPUT_MAX_LENGTH,
    BLOCK_TAGS,
    SITE_SELECTORS,
    GENERIC_SELECTORS,
    siteForHost,
    selectorsForHost,
    isVisible,
    isTextControlField,
    isTextControlKind,
    isInputSizeEligible,
    isExcludedInput,
    recordPasswordInput,
    markPasswordInputs,
    isHelperTextarea,
    isEditableElement,
    deepActiveElement,
    editableFromNode,
    detectEditableField,
    detectEditableFields,
    normalizeText,
    normalizeInputText,
    textSegments,
    normalizeSegments,
    extractEditableText,
    isSlateEditor,
    isDraftEditor,
    isLexicalEditor,
    isNotionEditor,
    isFrameworkEditor,
    isYoutubeEditor,
    replaceEditableText,
    getSelection,
    replaceEditableRange,
    replaceRangeViaInsertText,
    replaceRangeDirect,
    replaceContentDirect,
    matchRanges,
  };
})();
