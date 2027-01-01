import {
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  useCallback,
  lazy,
  Suspense,
} from "react";
import { useEditor } from "@tiptap/react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { version as PACKAGE_VERSION } from "../package.json";
import StarterKit from "@tiptap/starter-kit";
import Underline from "@tiptap/extension-underline";
import Strike from "@tiptap/extension-strike";
import Highlight from "@tiptap/extension-highlight";
import Superscript from "@tiptap/extension-superscript";
import Subscript from "@tiptap/extension-subscript";
import TextAlign from "@tiptap/extension-text-align";
import Link from "@tiptap/extension-link";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import Image from "@tiptap/extension-image";
import Placeholder from "@tiptap/extension-placeholder";
import Typography from "@tiptap/extension-typography";
import DragHandle from "@tiptap/extension-drag-handle";
import { TableKit } from "@tiptap/extension-table";
import {
  InlineMathWithDollar,
  BlockMath,
  SAFE_KATEX_OPTIONS,
} from "./mathematicsWithInputRules";
import SlashCommand from "./slashCommand.js";
import { createLowlight } from "lowlight";
import { detectTone } from "./toneScore.js";
import Toolbar from "./Toolbar.jsx";
import Editor, { replaceExpressRange as replaceExpressRangeInEditor } from "./Editor.jsx";
import ImportExportMenu from "./ImportExportMenu.jsx";
import ReviewPanel from "./ReviewPanel.jsx";
import GrammarTooltip from "./GrammarTooltip.jsx";
import DiffPopover from "./DiffPopover.jsx";
import ConfirmModal from "./ConfirmModal.jsx";
import TemplateGalleryModal from "./TemplateGalleryModal.jsx";
import ModelDownloadDock from "./ModelDownloadDock.jsx";
import UiZoomToast from "./UiZoomToast.jsx";
import { usePanelAutoCollapse } from "./responsivePanels.js";
import { SETTINGS_DEFAULTS } from "./Settings.jsx";
const Settings = lazy(() => import("./Settings.jsx"));
const AiSetupModal = lazy(() => import("./AiSetupModal.jsx"));
import useTransform from "./useTransform.js";
import useExpress, {
  EXPRESS_MAX_CHARS,
  EXPRESS_TOOL_NAME,
  isExpressModelAllowed,
  resolveExpressEntry,
} from "./useExpress.js";
import {
  isAiTool,
  promptForTool,
  getToolTemperature,
  CONTINUE_TOOL_NAME,
  EXPAND_TOOL_NAME,
  ACTIVE_VOICE_PROMPT,
  PROSE_CLARITY_PROMPT,
} from "./prompts.js";
import useContinue, {
  CONTINUE_AUTO_KEY,
  CONTINUE_IDLE_KEY,
  CONTINUE_LENGTH_KEY,
  CONTINUE_TEMPERATURE_DEFAULT,
  CONTINUE_TEMPERATURE_KEY,
  CONTINUE_TEMPERATURE_PRESETS,
  continueTemperatureValue,
  loadContinueAuto,
  loadContinueIdleSeconds,
  loadContinueLength,
  loadContinueTemperature,
  snapContinueIdleSeconds,
} from "./useContinue.js";
import {
  ContinueGhost,
  acceptContinueSuggestion,
  continueGhostKey,
  ensureLeadingSpace,
  resolveTextblockPos,
  restoreContinueSuggestion,
  shouldAcceptGhostTab,
} from "./continueGhost.js";
import { marked } from "marked";
import {
  Gear,
  ArrowsOut,
  ArrowsIn,
  ArrowCounterClockwise,
  ArrowLineLeft,
  ArrowSquareLeft,
  ArrowSquareRight,
  Warning,
  X,
} from "@phosphor-icons/react";
import {
  DOCUMENT_HISTORY_STORAGE_KEY,
  DOCUMENT_STORAGE_KEY,
  TRANSFORM_HISTORY_STORAGE_KEY,
  loadDocumentHistory,
  loadOverflowDocumentDraft,
  loadSyncDocumentDraft,
  loadSyncDocumentHistory,
  loadSyncTransformHistory,
  loadTransformHistory,
  mergeDocumentHistory,
  mergeTransformHistory,
  safeLocalStorageRemove,
  safeLocalStorageSet,
  saveDocumentDraft,
  saveDocumentHistory,
  saveTransformHistory,
} from "./draftStorage.js";
import {
  checkGrammar,
  getAiStatus,
  getModelStatus,
  cancelModelDownload,
  getGpuPackages,
  cancelGpuPackageInstall,
  setAiPreference,
  setProofreadingLanguage,
  ensureBackend,
  getDictionary,
  addDictionaryWord,
  removeDictionaryWord,
  openExternalUrl,
  transformText,
  cancelTransform as cancelBackendTransform,
} from "./api.js";
import {
  loadDictionaryCache,
  loadDictionaryMigrationState,
  loadDictionaryQueue,
  loadDictionaryRevision,
  isDictionaryRevisionStale,
  normalizeDictionary,
  normalizeDictionaryRevision,
  persistDictionaryCache,
  persistDictionaryMigrationState,
  persistDictionaryQueue,
  queueDictionaryOperation,
  applyDictionaryOperation,
  dictionariesEqual,
} from "./dictionarySync.js";
import {
  checkForUpdate,
  installUpdate,
  updaterIsAvailable,
  updatesManagedByFlatpak,
} from "./updater.js";
import UpdateBanner from "./UpdateBanner.jsx";
import UpdateModal from "./UpdateModal.jsx";
import { BionicReading } from "./readingMode.js";
import { PAPER_TEXTURES } from "./paperTextures.js";
import {
  typographyPresetKey,
  paperTextureKey,
  readingModeKey,
  editorWidthKey,
  loadTypographyPreset,
  loadPaperTexture,
  loadReadingMode,
  loadEditorWidth,
} from "./appearanceSettings.js";
import { installUiZoom } from "./uiZoom.js";
import {
  GrammarHighlight,
  buildTextWithMap,
  applyGrammarDecorations,
  clearGrammarDecorations,
  applySuggestion,
  getSuggestionEdit,
  shouldReplaceSentence,
  dismissError,
  focusError,
  findErrorAt,
  grammarPluginKey,
} from "./grammarHighlight.js";
import { assignMatchIds, spansHiddenNode } from "./grammarMatches.js";
import {
  checkProseQuality,
  extractSentenceContext,
} from "./proseQualityEngine.js";
import {
  DEEP_PROOFREAD_TOOL,
  buildDeepChunks,
  dedupeDeepMatches,
  dedupeIdenticalDeepMatches,
  evaluateDeepRunOutcome,
  executeDeepScan,
  isDeepSnapshotStale,
  mergeHybridDeepMatches,
  planProofreadCheck,
  reinstateSubsumedMatches,
  relocateDeepResults,
  shouldAutoRecheck,
  shouldClearDeepResults,
} from "./deepProofread.js";
import { DecorationSet } from "@tiptap/pm/view";
import { globalGrammarCache } from "./grammarCache.js";
import {
  removeTransformCard,
  shiftTransformCards,
} from "./transformCards.js";
import { resolveTransformRange } from "./transformRelocate.js";
import {
  MAX_HISTORY_ITEMS,
  MAX_LOCKED_HISTORY_ITEMS,
  capHistory,
  toggleHistoryLock,
} from "./historyLimits.js";
import {
  createLatestWinsCoordinator,
  scanGrammarWindows,
} from "./grammarScan.js";
import {
  formatEngineTierLabel,
  lexStatusMessage,
  resolveLexStatus,
} from "./lexStatus.js";
import { planLanguageRefresh } from "./languageSupport.js";
import {
  SHORTCUT_DEFINITIONS,
  SHORTCUT_IDS,
  SHORTCUTS_STORAGE_KEY,
  getDefaultShortcutBindings,
  loadShortcutBindings,
  saveShortcutBindings,
  shortcutMatchesEvent,
  shortcutBindingsHaveConflicts,
  shortcutsEqual,
} from "./shortcuts.js";

// Six-dot grip used for the drag handle
const DRAG_HANDLE_GRIP_SVG = `
  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
    <circle cx="4" cy="3" r="1.3" fill="#787774" />
    <circle cx="10" cy="3" r="1.3" fill="#787774" />
    <circle cx="4" cy="7" r="1.3" fill="#787774" />
    <circle cx="10" cy="7" r="1.3" fill="#787774" />
    <circle cx="4" cy="11" r="1.3" fill="#787774" />
    <circle cx="10" cy="11" r="1.3" fill="#787774" />
  </svg>
`;

const IMAGE_FILE_RE = /\.(png|jpe?g|gif|webp|avif|bmp|svg|tiff?)$/i;

function isTauriRuntime() {
  return typeof window !== "undefined" && Boolean(window.__TAURI_INTERNALS__);
}

function isImageFilePath(path) {
  return typeof path === "string" && IMAGE_FILE_RE.test(path);
}

function insertImageSourcesAtPos(view, sources, pos) {
  const { schema, doc } = view.state;
  const targetPos = Math.max(0, Math.min(pos, doc.content.size));
  const $pos = doc.resolve(targetPos);
  const blockPos = $pos.depth > 0 ? $pos.after(1) : targetPos;
  let insertPos = blockPos;
  const tr = view.state.tr;

  sources.forEach((src) => {
    const node = schema.nodes.image.create({ src });
    tr.insert(insertPos, node);
    insertPos += node.nodeSize;
  });

  if (tr.docChanged) {
    view.dispatch(tr);
  }
}

function categoryLabel(match) {
  const id = (match.rule?.id || "").toUpperCase();
  const description = (match.rule?.description || "").toLowerCase();
  if (
    id.includes("SPELL") ||
    description.includes("spell") ||
    description.includes("typo")
  ) {
    return "Spelling";
  }
  if (id.includes("PUNCT") || description.includes("punctuation")) {
    return "Punctuation";
  }
  return "Grammar";
}

const storageKey = DOCUMENT_STORAGE_KEY;
const languageKey = "lexicon:language";
const fontSizeKey = "lexicon:fontSize";
const focusModeKey = "lexicon:focusMode";
const lineSpacingKey = "lexicon:lineSpacing";
const proseScanKey = "lexicon:proseScanEnabled";
const documentHistoryKey = DOCUMENT_HISTORY_STORAGE_KEY;
const transformHistoryKey = TRANSFORM_HISTORY_STORAGE_KEY;
const docxAuthorKey = "lexicon:docxAuthor";
const APP_VERSION = import.meta.env.VITE_APP_VERSION || `v${PACKAGE_VERSION}`;

const PLACEHOLDER_PROMPTS = [
  "Write a rough first draft. Lex will help clean it up later.",
  "Start with one sentence.",
  "Ideas first, polish second.",
  "Your draft stays local by default.",
  "Let the words come — you can shape them after.",
  "A blank page is just a starting line.",
  "Write like no one else is reading. (Because no one is.)",
  "Drop a thought here, even if it's half-formed.",
  "The best draft is the one you actually start.",
  "No pressure. Just put something down.",
];

const SAMPLE_DOC_HTML = `
<h1>Welcome to Lexicon</h1>
<p>Lexicon is a local-first writing assistant designed for calm drafting. Documents and notes stay on your machine during local use; configured remote servers may receive text sent to them.</p>
<h2>Inline Proofreading & Grammar</h2>
<p>They is going to love how fast Lexicon proofreads your text. There are many error in this draft, and the color and colour of the text looks great. She receive the document yesterday. Try clicking on any flagged red text to view suggestions in the Review panel on the right.</p>
<h2>Mathematical Expressions</h2>
<p>Lexicon support inline and block LaTeX math rendering. For example, Einstein's mass-energy equivalence is <span data-type="inline-math" data-latex="E = mc^2"></span>, and the quadratic formula is:</p>
<div data-type="block-math" data-latex="x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}"></div>
<h2>AI Writing Assistant (Lex)</h2>
<p>Highlight any sentence or paragraph to rewrites it, adjust tone, or makes it concise using Lex, your local AI writing companion.</p>
`;
const leftPanelKey = "lexicon:leftPanelOpen";
const rightPanelKey = "lexicon:rightPanelOpen";
const leftWidthKey = "lexicon:leftPanelWidth";
const rightWidthKey = "lexicon:rightPanelWidth";
const LEFT_MIN = 175;
const LEFT_MAX = 275;
const LEFT_COLLAPSE = 100;
const RIGHT_MIN = 300;
const RIGHT_MAX = 450;
const RIGHT_COLLAPSE = 100;

function loadContent() {
  return loadSyncDocumentDraft();
}

function loadLanguage() {
  return localStorage.getItem(languageKey) ?? SETTINGS_DEFAULTS.language;
}

function loadFontSize() {
  const saved = Number(localStorage.getItem(fontSizeKey));
  return saved || SETTINGS_DEFAULTS.fontSize;
}

function loadFocusMode() {
  return localStorage.getItem(focusModeKey) === "true";
}

function loadLineSpacing() {
  return (
    Number(localStorage.getItem(lineSpacingKey)) ||
    SETTINGS_DEFAULTS.lineSpacing
  );
}

function loadDocxAuthor() {
  try {
    return localStorage.getItem(docxAuthorKey) ?? SETTINGS_DEFAULTS.docxAuthor;
  } catch {
    return SETTINGS_DEFAULTS.docxAuthor;
  }
}

// Catalog-validated appearance loaders (typography preset, paper texture,
// reading mode) live in appearanceSettings.js so the unit suite can test
// the fallback contract. See loadTypographyPreset, loadPaperTexture,
// loadReadingMode.

function loadPanelOpen(key) {
  // Default to open (key absent === true). Only an explicit "false" collapses.
  return localStorage.getItem(key) !== "false";
}

function loadDictionary() {
  return loadDictionaryCache();
}

function loadPanelWidth(key, fallback, min, max) {
  const v = parseInt(localStorage.getItem(key), 10);
  if (Number.isNaN(v)) return fallback;
  return Math.max(min, Math.min(max, v));
}

// Platform hint used for shortcut labels (⌘ on macOS, Ctrl elsewhere).
const isMac =
  typeof navigator !== "undefined" &&
  /Mac|iPod|iPhone|iPad/.test(navigator.platform);

function selectionText(editor) {
  const { from, to } = editor.state.selection;
  return editor.state.doc.textBetween(from, to, " ");
}

// Click handler for inline/block math nodes: open the inline math editor
function requestMathEdit(kind, node, pos) {
  window.dispatchEvent(
    new CustomEvent("lex:edit-math", {
      detail: { kind, pos, latex: node.attrs.latex ?? "" },
    })
  );
}

const DISMISSED_KEYS_STORAGE_KEY = "lexicon:dismissed_keys";

function loadDismissedKeys() {
  try {
    const saved = localStorage.getItem(DISMISSED_KEYS_STORAGE_KEY);
    if (saved) {
      const arr = JSON.parse(saved);
      if (Array.isArray(arr)) return new Set(arr);
    }
  } catch {}
  return new Set();
}

function saveDismissedKeys(set) {
  try {
    localStorage.setItem(
      DISMISSED_KEYS_STORAGE_KEY,
      JSON.stringify(Array.from(set))
    );
  } catch {}
}

export default function App() {
  const [selectedText, setSelectedText] = useState("");
  const [activeTool, setActiveTool] = useState("");
  const [grammarMatches, setGrammarMatches] = useState([]);
  const [userResolvedAll, setUserResolvedAll] = useState(false);
  const [dismissedKeys, setDismissedKeys] = useState(loadDismissedKeys);
  const [checking, setChecking] = useState(false);
  const [backendOffline, setBackendOffline] = useState(false);
  const [backendError, setBackendError] = useState("");
  const [hoveredError, setHoveredError] = useState(null);
  const [activeErrorId, setActiveErrorId] = useState(null);
  const [language, setLanguage] = useState(loadLanguage);
  const [fontSize, setFontSize] = useState(loadFontSize);
  const [focusMode, setFocusMode] = useState(loadFocusMode);
  const [lineSpacing, setLineSpacing] = useState(loadLineSpacing);
  const [editorWidth, setEditorWidth] = useState(loadEditorWidth);
  const [docxAuthor, setDocxAuthor] = useState(loadDocxAuthor);
  const [typographyPreset, setTypographyPreset] = useState(loadTypographyPreset);
  const [paperTexture, setPaperTexture] = useState(loadPaperTexture);
  const [readingMode, setReadingMode] = useState(loadReadingMode);
  const [userDictionary, setUserDictionary] = useState(loadDictionary);
  const [documentHistory, setDocumentHistory] = useState(
    loadSyncDocumentHistory
  );
  const [historyHydrated, setHistoryHydrated] = useState(false);
  const [storageWarnings, setStorageWarnings] = useState({
    draft: null,
    documentHistory: null,
    transformHistory: null,
  });
  const storageWarning =
    storageWarnings.draft ||
    storageWarnings.documentHistory ||
    storageWarnings.transformHistory;
  const setStorageWarningSlot = useCallback((slot, message) => {
    setStorageWarnings((prev) =>
      prev[slot] === message ? prev : { ...prev, [slot]: message }
    );
  }, []);
  const [transformHistory, setTransformHistory] = useState(
    loadSyncTransformHistory
  );
  const [transformHistoryHydrated, setTransformHistoryHydrated] =
    useState(false);
  const [autoDraftMode, setAutoDraftMode] = useState(() => {
    const saved = localStorage.getItem("lexicon:auto_draft_mode");
    return saved !== null ? saved === "true" : true;
  });
  const [proseScanEnabled, setProseScanEnabled] = useState(() => {
    const saved = localStorage.getItem(proseScanKey);
    return saved !== null
      ? saved === "true"
      : SETTINGS_DEFAULTS.proseScanEnabled;
  });
  const [betaOptIn, setBetaOptIn] = useState(() => {
    const saved = localStorage.getItem("lexicon:betaOptIn");
    return saved !== null
      ? saved === "true"
      : SETTINGS_DEFAULTS.betaOptIn;
  });
  const [docText, setDocText] = useState("");
  const [toneResult, setToneResult] = useState(null);
  const [editorFocused, setEditorFocused] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [shortcuts, setShortcuts] = useState(loadShortcutBindings);
  const [settingsFocusKey, setSettingsFocusKey] = useState(null);
  const [confirmConfig, setConfirmConfig] = useState(null);
  const [templateGalleryOpen, setTemplateGalleryOpen] = useState(false);
  const [aiConfigured, setAiConfigured] = useState(false);
  const [aiSetupOpen, setAiSetupOpen] = useState(() => {
    // First-run AI setup flow: shown once, gated by a localStorage flag.
    return localStorage.getItem("lexicon:aiSetupDone") !== "true";
  });
  const [updateState, setUpdateState] = useState({
    status: "idle",
    update: null,
    message: "",
    progress: null,
    dismissed: false,
  });
  const [updateModalOpen, setUpdateModalOpen] = useState(false);

  const runUpdateCheck = useCallback(
    async ({ silent = false, beta = betaOptIn } = {}) => {
      setUpdateState((current) => ({
        ...current,
        status: "checking",
        message: "",
        dismissed: false,
      }));
      try {
        if (await updatesManagedByFlatpak()) {
          setUpdateState({
            status: "unavailable",
            update: null,
            message:
              "The Flatpak build does not update itself. To update, install the newest Lexicon .flatpak file from the GitHub releases page.",
            progress: null,
            dismissed: false,
          });
          return null;
        }
        const update = await checkForUpdate({ beta });
        if (!update) {
          setUpdateState({
            status: updaterIsAvailable() ? "current" : "unavailable",
            update: null,
            message: updaterIsAvailable()
              ? "Lexicon is up to date."
              : "Updates are checked from an installed Lexicon build.",
            progress: null,
            dismissed: false,
          });
          return null;
        }
        setUpdateState({
          status: "available",
          update,
          message: "",
          progress: null,
          dismissed: false,
        });
        return update;
      } catch {
        setUpdateState((current) => ({
          ...current,
          status: silent ? "idle" : "error",
          message: silent ? "" : "Could not check for updates right now.",
          progress: null,
        }));
        return null;
      }
    },
    [betaOptIn]
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      runUpdateCheck({ silent: true });
    }, 2500);
    return () => clearTimeout(timer);
  }, [runUpdateCheck]);

  const installAvailableUpdate = useCallback(async () => {
    if (!updateState.update) return;
    setUpdateState((current) => ({
      ...current,
      status: "installing",
      message: "Downloading update…",
      progress: { phase: "downloading", downloaded: 0, total: 0 },
    }));
    try {
      await installUpdate(updateState.update, (progress) => {
        let message = "Downloading update…";
        if (progress.phase === "preparing") {
          message = "Preparing update…";
        } else if (progress.phase === "installing") {
          message = "Installing & restarting…";
        } else if (progress.total > 0) {
          const percent = Math.min(
            100,
            Math.round((progress.downloaded / progress.total) * 100)
          );
          message = `Downloading update (${percent}%)…`;
        }
        setUpdateState((current) => ({ ...current, message, progress }));
      });
    } catch {
      setUpdateState((current) => ({
        ...current,
        status: "error",
        message: "The update could not be installed. Please try again later.",
      }));
    }
  }, [updateState.update]);

  const {
    status: transformStatus,
    error: transformError,
    run: runTransform,
    abort: abortTransform,
    isWarming,
  } = useTransform();
  const [transformResults, setTransformResults] = useState([]); // [{ tool, text, from, to, part, total }]
  const [diffCard, setDiffCard] = useState(null); // transform result open in the diff popover

  // A cleared result list retires the popover with it, as does the
  // dismissal of its own card from anywhere else.
  useEffect(() => {
    if (transformResults.length === 0 || !transformResults.includes(diffCard)) {
      setDiffCard(null);
    }
  }, [transformResults, diffCard]);
  const [transformProgress, setTransformProgress] = useState(null); // { current, total } | null
  const [transformRunning, setTransformRunning] = useState(false);
  const express = useExpress();
  const [expressRange, setExpressRange] = useState(null); // { from, to } | null
  const [expressOverLimit, setExpressOverLimit] = useState(false);
  // Ghost continuation at the cursor. Position lives in a ref because
  // global key handlers must reach it from a stable closure.
  const continuer = useContinue();
  const continuerRef = useRef(null);
  const continueDocPosRef = useRef(0);
  const requestContinueRef = useRef(() => {});
  const continueAutoRef = useRef(false);
  const continueIdleRef = useRef(null);
  const continueGhostSnapshotRef = useRef(null);
  const [dismissedContinue, setDismissedContinue] = useState(null);
  const [continueNotice, setContinueNotice] = useState(null);
  const continueNoticeTimerRef = useRef(null);
  const showContinueNotice = useCallback((message, tone = "info") => {
    clearTimeout(continueNoticeTimerRef.current);
    setContinueNotice({ message, tone });
    continueNoticeTimerRef.current = setTimeout(() => {
      continueNoticeTimerRef.current = null;
      setContinueNotice(null);
    }, 4500);
  }, []);
  useEffect(() => () => clearTimeout(continueNoticeTimerRef.current), []);
  const continueToastHoldRef = useRef(null);
  const continueToastFadeRef = useRef(null);
  const continueToastHoveredRef = useRef(false);
  const continueToastFocusedRef = useRef(false);
  const continueToastActiveRef = useRef(false);
  const lastHistoryIdRef = useRef(0);
  const hideDismissedContinueRef = useRef(() => {});
  const showDismissedContinueRef = useRef(() => {});
  const logContinueHistoryRef = useRef(() => {});
  const aiConfiguredRef = useRef(false);
  continuerRef.current = continuer;
  aiConfiguredRef.current = aiConfigured;

  const hasBlockingModalOpen = Boolean(
    settingsOpen ||
      aiSetupOpen ||
      updateModalOpen ||
      templateGalleryOpen ||
      confirmConfig ||
      diffCard,
  );

  const CONTINUE_TOAST_MS = 6000;
  const CONTINUE_TOAST_FADE_MS = 180;

  const clearContinueToastTimers = useCallback(() => {
    clearTimeout(continueToastHoldRef.current);
    clearTimeout(continueToastFadeRef.current);
    continueToastHoldRef.current = null;
    continueToastFadeRef.current = null;
  }, []);

  const hideDismissedContinue = useCallback(() => {
    clearContinueToastTimers();
    continueToastActiveRef.current = false;
    continueToastHoveredRef.current = false;
    continueToastFocusedRef.current = false;
    setDismissedContinue(null);
  }, [clearContinueToastTimers]);

  const scheduleContinueToastDismiss = useCallback(() => {
    clearContinueToastTimers();
    if (
      !continueToastActiveRef.current ||
      continueToastHoveredRef.current ||
      continueToastFocusedRef.current
    ) {
      return;
    }
    continueToastHoldRef.current = setTimeout(() => {
      continueToastHoldRef.current = null;
      if (continueToastHoveredRef.current || continueToastFocusedRef.current) {
        return;
      }
      setDismissedContinue((current) =>
        current ? { ...current, closing: true } : current,
      );
      continueToastFadeRef.current = setTimeout(() => {
        continueToastFadeRef.current = null;
        continueToastActiveRef.current = false;
        setDismissedContinue(null);
      }, CONTINUE_TOAST_FADE_MS);
    }, CONTINUE_TOAST_MS - CONTINUE_TOAST_FADE_MS);
  }, [clearContinueToastTimers]);

  const showDismissedContinue = useCallback(
    (snapshot) => {
      clearContinueToastTimers();
      continueToastActiveRef.current = true;
      continueToastHoveredRef.current = false;
      continueToastFocusedRef.current = false;
      setDismissedContinue({ ...snapshot, closing: false });
      scheduleContinueToastDismiss();
    },
    [clearContinueToastTimers, scheduleContinueToastDismiss],
  );

  useEffect(() => {
    if (hasBlockingModalOpen && dismissedContinue) {
      hideDismissedContinue();
    }
  }, [hasBlockingModalOpen, dismissedContinue, hideDismissedContinue]);

  const logContinueHistory = useCallback(({ context, text, pos }) => {
    const now = Date.now();
    const id = Math.max(now, lastHistoryIdRef.current + 1);
    lastHistoryIdRef.current = id;
    setTransformHistory((prev) => {
      const entry = {
        id,
        type: "transform",
        tool: CONTINUE_TOOL_NAME,
        mode: "insert",
        sourceText: String(context ?? ""),
        resultText: text,
        from: pos,
        to: pos,
        timestamp: now,
      };
      return capHistory(prev, entry, MAX_HISTORY_ITEMS);
    });
  }, []);

  hideDismissedContinueRef.current = hideDismissedContinue;
  showDismissedContinueRef.current = showDismissedContinue;
  logContinueHistoryRef.current = logContinueHistory;
  // Selection text waiting for a tone pick before the first Express run.
  const [expressPendingText, setExpressPendingText] = useState(null);
  const [aiModelKey, setAiModelKey] = useState("2b");
  const [aiBackendName, setAiBackendName] = useState("auto");
  const [aiActiveBackend, setAiActiveBackend] = useState("");
  const [aiDevice, setAiDevice] = useState("");
  // Last full AI status. Seed Settings with it so reopen paints at once.
  const [aiStatusDetail, setAiStatusDetail] = useState(null);
  const [deepMatches, setDeepMatches] = useState([]);
  const [deepRunning, setDeepRunning] = useState(false);
  const [deepWarming, setDeepWarming] = useState(false);
  const [deepProgress, setDeepProgress] = useState(null); // { current, total } | null
  const [deepError, setDeepError] = useState("");
  const [deepWarning, setDeepWarning] = useState("");
  // Follow-up deep pass after fixes clear the list. Off by default.
  const [autoRecheck, setAutoRecheck] = useState(
    () => localStorage.getItem("lexicon:deepAutoRecheck") === "true",
  );
  const autoRecheckRef = useRef(autoRecheck);
  // Reactive proofread scans while typing. Off by default.
  const [proofreadAutoRecheck, setProofreadAutoRecheck] = useState(
    () => localStorage.getItem("lexicon:proofreadAutoRecheck") === "true",
  );
  const proofreadAutoRecheckRef = useRef(proofreadAutoRecheck);
  // Continue suggestion length and idle auto-fire. Both off by default.
  const [continueLength, setContinueLength] = useState(loadContinueLength);
  const [continueAuto, setContinueAuto] = useState(loadContinueAuto);
  const [continueIdleSeconds, setContinueIdleSeconds] =
    useState(loadContinueIdleSeconds);
  const [continueTemperature, setContinueTemperature] = useState(
    loadContinueTemperature,
  );
  continueAutoRef.current = continueAuto;
  const deepMatchesRef = useRef([]);
  const deepRunningRef = useRef(false);
  const deepRunIdRef = useRef(0);
  const deepCancelRef = useRef(false);
  const deepApplyRef = useRef(false);
  const deepWarmedRef = useRef(false);
  const deepSnapshotRef = useRef(null);
  const deepBaselineRequestRef = useRef(null);
  const deepRequestRef = useRef(null);
  const grammarSnapshotRef = useRef("");
  const proofreadApplyRef = useRef(false);
  const transformRunningRef = useRef(false);
  const cancelTransformRef = useRef(false);
  const runIdRef = useRef(0);
  const historyTimerRef = useRef(null);
  const lastSnapshotHtmlRef = useRef("");
  const isHydratingDocRef = useRef(false);
  const userEditedDocRef = useRef(false);
  const draftSaveGenRef = useRef(0);
  const docHistorySaveGenRef = useRef(0);
  const transformHistorySaveGenRef = useRef(0);
  const historyClearedBeforeHydrateRef = useRef(false);
  const transformHistoryClearedBeforeHydrateRef = useRef(false);
  const placeholderRef = useRef(
    PLACEHOLDER_PROMPTS[Math.floor(Math.random() * PLACEHOLDER_PROMPTS.length)]
  );
  const wasNotEmptyRef = useRef(false);
  // Budgets must fit n_ctx (4096): input + max_tokens (2048) + overhead.
  // Keep input per chunk <= 1800 tokens so 1800 + 2048 ~= 3848 < 4096.
  const TRANSFORM_INPUT_BUDGET = 1800;
  const TRANSFORM_CHUNK_BUDGET = 1800;

  const refreshAiConfigured = useCallback(async () => {
    try {
      const s = await getAiStatus();
      const configured =
        s.preference?.backend === "ollama"
          ? s.ollama_available
          : s.preference?.backend === "lmstudio"
            ? s.lmstudio_available
            : Boolean(s.models_ready?.[s.preference?.model_key || s.model_key]);
      setAiConfigured(configured);
      // Keep prefs for the Express gate. External servers skip the tier gate.
      setAiModelKey(s.preference?.model_key || s.model_key || "2b");
      setAiBackendName(s.preference?.backend || "auto");
      setAiActiveBackend(s.active_backend || "");
      setAiDevice(s.preference?.device || "");
      setAiStatusDetail(s);
      if (
        s.active_download &&
        (s.active_download.state === "downloading" ||
          s.active_download.state === "verifying")
      ) {
        const ad = s.active_download;
        const tierName =
          ad.model_key === "0.8b"
            ? "Light"
            : ad.model_key === "quality"
            ? "Quality"
            : "Standard";
        setModelDownload({
          isDownloading: true,
          modelKey: ad.model_key,
          tierLabel: tierName,
          state: ad.state,
          bytesDone: ad.bytes_done || 0,
          bytesTotal: ad.bytes_total || 0,
          progressPct: ad.bytes_total
            ? Math.round((ad.bytes_done / ad.bytes_total) * 100)
            : 0,
          error: ad.error || null,
          isComplete: false,
        });
      }
      if (
        s.active_gpu_download &&
        (s.active_gpu_download.state === "downloading" ||
          s.active_gpu_download.state === "extracting")
      ) {
        const agd = s.active_gpu_download;
        setGpuDownload({
          type: "gpu",
          isDownloading: true,
          packageId: agd.package,
          packageName: agd.name || agd.package,
          backend: agd.backend || "GPU",
          state: agd.state,
          bytesDone: agd.bytes_done || 0,
          bytesTotal: agd.bytes_total || 0,
          progressPct: agd.progress_pct || 0,
          error: agd.error || null,
          isComplete: false,
        });
      }
    } catch {
      setAiConfigured(false);
    }
  }, []);

  const [modelDownload, setModelDownload] = useState({
    type: "model",
    isDownloading: false,
    modelKey: "2b",
    tierLabel: "Standard",
    state: "idle",
    bytesDone: 0,
    bytesTotal: 0,
    progressPct: 0,
    error: null,
    isComplete: false,
  });
  const [gpuDownload, setGpuDownload] = useState({
    type: "gpu",
    isDownloading: false,
    packageId: null,
    packageName: "",
    backend: "",
    state: "idle",
    bytesDone: 0,
    bytesTotal: 0,
    progressPct: 0,
    error: null,
    isComplete: false,
  });
  const [settingsActiveTab, setSettingsActiveTab] = useState("general");

  const handleStartModelDownload = useCallback((key) => {
    const tierName =
      key === "0.8b" ? "Light" : key === "quality" ? "Quality" : "Standard";
    setModelDownload({
      type: "model",
      isDownloading: true,
      modelKey: key,
      tierLabel: tierName,
      state: "downloading",
      bytesDone: 0,
      bytesTotal: 0,
      progressPct: 0,
      error: null,
      isComplete: false,
    });
  }, []);

  const handleCancelModelDownload = useCallback(async () => {
    const key = modelDownload.modelKey;
    try {
      await cancelModelDownload(key);
    } catch {
      /* best-effort */
    }
    setModelDownload((prev) => ({
      ...prev,
      isDownloading: false,
      state: "idle",
      error: null,
      isComplete: false,
    }));
    window.dispatchEvent(
      new CustomEvent("lexicon:model-download-cancel", {
        detail: { modelKey: key },
      })
    );
  }, [modelDownload.modelKey]);

  const handleStartGpuDownload = useCallback((pkg) => {
    setGpuDownload({
      type: "gpu",
      isDownloading: true,
      packageId: pkg.id,
      packageName: pkg.name || pkg.id,
      backend: pkg.backend || "GPU",
      state: "downloading",
      bytesDone: 0,
      bytesTotal: pkg.download_size_bytes || 0,
      progressPct: 1,
      error: null,
      isComplete: false,
    });
  }, []);

  const handleCancelGpuDownload = useCallback(async () => {
    const pkgId = gpuDownload.packageId;
    if (pkgId) {
      try {
        await cancelGpuPackageInstall(pkgId);
      } catch {
        /* best-effort */
      }
    }
    setGpuDownload((prev) => ({
      ...prev,
      isDownloading: false,
      state: "idle",
      error: null,
      isComplete: false,
    }));
    window.dispatchEvent(
      new CustomEvent("lexicon:gpu-download-cancel", {
        detail: { packageId: pkgId },
      })
    );
  }, [gpuDownload.packageId]);

  const handleOpenSettingsToEngine = useCallback(() => {
    setSettingsOpen(true);
    setSettingsActiveTab("ai");
    setSettingsFocusKey("lex-engine-section");
  }, []);

  const openAiSettingsRef = useRef(() => {});
  openAiSettingsRef.current = () => {
    // Dismiss the first-run modal without recording completion so Settings stays visible.
    setAiSetupOpen(false);
    handleOpenSettingsToEngine();
  };

  useEffect(() => {
    if (!isTauriRuntime()) {
      return undefined;
    }
    let disposed = false;
    let unlisten;
    listen("lexicon:open-ai-settings", () => {
      openAiSettingsRef.current();
    })
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch(() => {
        // Ignore listener setup errors outside a Tauri event-capable window.
      });
    return () => {
      disposed = true;
      if (typeof unlisten === "function") {
        unlisten();
      }
    };
  }, []);

  const handleOpenSettingsToHardware = useCallback(() => {
    setSettingsOpen(true);
    setSettingsActiveTab("hardware");
  }, []);

  useEffect(() => {
    const handleDownloadStart = (e) => {
      const key = e.detail?.modelKey || "2b";
      const tierName =
        key === "0.8b" ? "Light" : key === "quality" ? "Quality" : "Standard";
      setModelDownload({
        isDownloading: true,
        modelKey: key,
        tierLabel: tierName,
        state: "downloading",
        bytesDone: 0,
        bytesTotal: 0,
        progressPct: 0,
        error: null,
        isComplete: false,
      });
    };
    const handleDownloadCancel = () => {
      setModelDownload((prev) => ({
        ...prev,
        isDownloading: false,
        state: "idle",
        error: null,
        isComplete: false,
      }));
    };
    const handleDownloadComplete = (e) => {
      const key = e.detail?.modelKey || "2b";
      const tierName =
        key === "0.8b" ? "Light" : key === "quality" ? "Quality" : "Standard";
      setModelDownload((prev) => ({
        ...prev,
        isDownloading: false,
        isComplete: true,
        state: "ready",
        tierLabel: tierName,
        error: null,
      }));
      refreshAiConfigured();
    };

    const handleGpuStart = (e) => {
      const pkg = e.detail?.package;
      if (pkg) handleStartGpuDownload(pkg);
    };
    const handleGpuCancel = () => {
      setGpuDownload((prev) => ({
        ...prev,
        isDownloading: false,
        state: "idle",
        error: null,
        isComplete: false,
      }));
    };
    const handleGpuComplete = (e) => {
      const pkg = e.detail?.package;
      setGpuDownload((prev) => ({
        ...prev,
        isDownloading: false,
        isComplete: true,
        state: "ready",
        backend: pkg?.backend || prev.backend,
        error: null,
      }));
      refreshAiConfigured();
    };

    window.addEventListener("lexicon:model-download-start", handleDownloadStart);
    window.addEventListener("lexicon:model-download-cancel", handleDownloadCancel);
    window.addEventListener("lexicon:model-download-complete", handleDownloadComplete);
    window.addEventListener("lexicon:gpu-download-start", handleGpuStart);
    window.addEventListener("lexicon:gpu-download-cancel", handleGpuCancel);
    window.addEventListener("lexicon:gpu-download-complete", handleGpuComplete);
    return () => {
      window.removeEventListener("lexicon:model-download-start", handleDownloadStart);
      window.removeEventListener("lexicon:model-download-cancel", handleDownloadCancel);
      window.removeEventListener("lexicon:model-download-complete", handleDownloadComplete);
      window.removeEventListener("lexicon:gpu-download-start", handleGpuStart);
      window.removeEventListener("lexicon:gpu-download-cancel", handleGpuCancel);
      window.removeEventListener("lexicon:gpu-download-complete", handleGpuComplete);
    };
  }, [refreshAiConfigured, handleStartGpuDownload]);

  // Global GPU package download polling keeps progress alive across tab switches and closed modals
  useEffect(() => {
    if (!gpuDownload.isDownloading || !gpuDownload.packageId) return undefined;
    const pkgId = gpuDownload.packageId;
    const timer = setInterval(async () => {
      try {
        const data = await getGpuPackages();
        const pkgs = data.packages || [];
        const current = pkgs.find((p) => p.id === pkgId);
        if (!current) {
          clearInterval(timer);
          return;
        }
        const st = current.status;
        if (st?.state === "downloading" || st?.state === "extracting") {
          setGpuDownload((prev) => ({
            ...prev,
            state: st.state,
            bytesDone: st.bytes_done || 0,
            bytesTotal: st.bytes_total || 0,
            progressPct: st.progress_pct || 0,
          }));
          window.dispatchEvent(
            new CustomEvent("lexicon:gpu-download-progress", {
              detail: { packageId: pkgId, status: st },
            })
          );
        } else if (st?.state === "ready") {
          setGpuDownload((prev) => ({
            ...prev,
            isDownloading: false,
            isComplete: true,
            state: "ready",
            bytesDone: st.bytes_done || 0,
            bytesTotal: st.bytes_total || 0,
            progressPct: 100,
          }));
          refreshAiConfigured();
          window.dispatchEvent(
            new CustomEvent("lexicon:gpu-download-complete", {
              detail: { package: current },
            })
          );
        } else if (st?.state === "error") {
          setGpuDownload((prev) => ({
            ...prev,
            isDownloading: false,
            state: "error",
            error: st.error || "GPU package download failed",
          }));
        } else if (st?.state === "cancelled") {
          setGpuDownload((prev) => ({
            ...prev,
            isDownloading: false,
            state: "idle",
            error: null,
          }));
        }
      } catch {
        /* best effort */
      }
    }, 400);
    return () => clearInterval(timer);
  }, [gpuDownload.isDownloading, gpuDownload.packageId, refreshAiConfigured]);

  // Global model download polling keeps progress alive across tab switches and closed modals
  useEffect(() => {
    if (!modelDownload.isDownloading || !modelDownload.modelKey) return undefined;
    const key = modelDownload.modelKey;
    const timer = setInterval(async () => {
      try {
        const st = await getModelStatus(key);
        if (st.state === "downloading" || st.state === "verifying") {
          const pct = st.bytes_total
            ? Math.round((st.bytes_done / st.bytes_total) * 100)
            : 0;
          setModelDownload((prev) => ({
            ...prev,
            state: st.state,
            bytesDone: st.bytes_done,
            bytesTotal: st.bytes_total,
            progressPct: pct,
          }));
          window.dispatchEvent(
            new CustomEvent("lexicon:model-download-progress", {
              detail: {
                modelKey: key,
                state: st.state,
                bytesDone: st.bytes_done,
                bytesTotal: st.bytes_total,
                progressPct: pct,
              },
            })
          );
        } else if (st.state === "ready") {
          setModelDownload((prev) => ({
            ...prev,
            isDownloading: false,
            isComplete: true,
            state: "ready",
            bytesDone: st.bytes_done,
            bytesTotal: st.bytes_total,
            progressPct: 100,
          }));
          refreshAiConfigured();
          window.dispatchEvent(new CustomEvent("lexicon:ai-configured"));
          window.dispatchEvent(
            new CustomEvent("lexicon:model-download-complete", {
              detail: { modelKey: key },
            })
          );
        } else if (st.state === "error") {
          setModelDownload((prev) => ({
            ...prev,
            isDownloading: false,
            state: "error",
            error: st.error || "Download failed",
          }));
        } else if (st.state === "cancelled") {
          setModelDownload((prev) => ({
            ...prev,
            isDownloading: false,
            state: "idle",
            error: null,
          }));
        }
      } catch {
        /* ignore transient poll error */
      }
    }, 500);

    return () => clearInterval(timer);
  }, [modelDownload.isDownloading, modelDownload.modelKey, refreshAiConfigured]);

  useEffect(() => {
    if (!modelDownload.isComplete) return undefined;
    const timer = setTimeout(() => {
      setModelDownload((prev) => ({ ...prev, isComplete: false }));
    }, 4000);
    return () => clearTimeout(timer);
  }, [modelDownload.isComplete]);

  useEffect(() => {
    refreshAiConfigured();
  }, [refreshAiConfigured]);

  // Publish the saved proofreading language once at startup. Selections
  // made before this sharing existed would otherwise never reach the
  // backend, leaving the extension on the default.
  useEffect(() => {
    setProofreadingLanguage(loadLanguage()).catch(() => {});
  }, []);

  // Settings-panel model changes (delete / re-select) fire this so the
  // toolbar can un-grey without the modal close path.
  useEffect(() => {
    const onCfg = () => refreshAiConfigured();
    window.addEventListener("lexicon:ai-configured", onCfg);
    return () => window.removeEventListener("lexicon:ai-configured", onCfg);
  }, [refreshAiConfigured]);

  // Slash "/continue" lands here because slash items run editor chains.
  useEffect(() => {
    const onContinueRequest = () => requestContinueRef.current();
    window.addEventListener("lexicon:continue-request", onContinueRequest);
    return () =>
      window.removeEventListener("lexicon:continue-request", onContinueRequest);
  }, []);

  useEffect(
    () => () => {
      if (continueIdleRef.current) {
        clearTimeout(continueIdleRef.current);
        continueIdleRef.current = null;
      }
      clearContinueToastTimers();
    },
    [clearContinueToastTimers],
  );
  const { leftAutoCollapsed, rightAutoCollapsed } = usePanelAutoCollapse();
  const [leftPanelOpen, setLeftPanelOpen] = useState(() =>
    loadPanelOpen(leftPanelKey)
  );
  const [rightPanelOpen, setRightPanelOpen] = useState(() =>
    loadPanelOpen(rightPanelKey)
  );
  const [leftWidth, setLeftWidth] = useState(() =>
    loadPanelWidth(leftWidthKey, 175, LEFT_MIN, LEFT_MAX)
  );
  const [rightWidth, setRightWidth] = useState(() =>
    loadPanelWidth(rightWidthKey, 300, RIGHT_MIN, RIGHT_MAX)
  );
  const [leftPeek, setLeftPeek] = useState(false);
  const [rightPeek, setRightPeek] = useState(false);
  const [leftRailOpen, setLeftRailOpen] = useState(false);
  const [rightRailOpen, setRightRailOpen] = useState(false);
  // A rail open below a breakpoint is temporary. Clear it when the viewport
  // returns above the breakpoint so the saved preference applies again.
  useEffect(() => {
    if (!leftAutoCollapsed) setLeftRailOpen(false);
  }, [leftAutoCollapsed]);
  useEffect(() => {
    if (!rightAutoCollapsed) setRightRailOpen(false);
  }, [rightAutoCollapsed]);
  // Focus Mode: when on, panels auto-collapse for a distraction-free view
  const leftCloseTimer = useRef(null);
  const rightCloseTimer = useRef(null);
  const openLeftPeek = useCallback(() => {
    clearTimeout(leftCloseTimer.current);
    setLeftPeek(true);
  }, []);
  const scheduleCloseLeft = useCallback(() => {
    clearTimeout(leftCloseTimer.current);
    leftCloseTimer.current = setTimeout(() => setLeftPeek(false), 180);
  }, []);
  const openRightPeek = useCallback(() => {
    clearTimeout(rightCloseTimer.current);
    setRightPeek(true);
  }, []);
  const scheduleCloseRight = useCallback(() => {
    clearTimeout(rightCloseTimer.current);
    rightCloseTimer.current = setTimeout(() => setRightPeek(false), 180);
  }, []);

  const proofreadRef = useRef(() => {});
  proofreadRef.current = (forceFullScan = true) =>
    runGrammarCheck(false, null, forceFullScan);
  const editorShortcutRef = useRef(() => false);
  editorShortcutRef.current = (event, view) =>
    handleEditorShortcut(event, view);
  const activeErrorRef = useRef(null);
  const matchesRef = useRef([]);
  const activeToolRef = useRef(activeTool);
  const scheduleCheckRef = useRef(() => {});
  const checkTimer = useRef(null);
  const grammarRunRef = useRef(null);
  if (grammarRunRef.current === null) {
    grammarRunRef.current = createLatestWinsCoordinator();
  }
  const userDictionaryRef = useRef(userDictionary);
  const dictionaryRevisionRef = useRef(loadDictionaryRevision());
  const dictionaryQueueRef = useRef(loadDictionaryQueue());
  const dictionaryMigratedRef = useRef(loadDictionaryMigrationState());
  const dictionarySyncPromiseRef = useRef(null);
  const dictionarySyncRef = useRef(() => Promise.resolve(false));
  const dismissedKeysRef = useRef(dismissedKeys);
  activeToolRef.current = activeTool;
  userDictionaryRef.current = userDictionary;
  dismissedKeysRef.current = dismissedKeys;
  deepMatchesRef.current = deepMatches;
  deepRunningRef.current = deepRunning;
  autoRecheckRef.current = autoRecheck;
  proofreadAutoRecheckRef.current = proofreadAutoRecheck;

  const lowlightRef = useRef(createLowlight());
  const [lowlightReady, setLowlightReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    import("lowlight").then(({ common }) => {
      if (cancelled) return;
      const low = lowlightRef.current;
      for (const [name, lang] of Object.entries(common)) {
        low.register(name, lang);
      }
      setLowlightReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Auto-reconnect polling loop when backend is offline
  useEffect(() => {
    if (!backendOffline) return;
    const interval = setInterval(async () => {
      try {
        const ok = await ensureBackend();
        if (ok && proofreadRef.current) {
          proofreadRef.current(true);
        }
      } catch {
        // Backend still offline
      }
    }, 5000);
    return () => clearInterval(interval);
  }, [backendOffline]);

  const persistDocumentDraft = useCallback((html) => {
    const saveGen = ++draftSaveGenRef.current;
    saveDocumentDraft(html).then((result) => {
      if (saveGen !== draftSaveGenRef.current) {
        return;
      }
      if (result.ok) {
        setStorageWarningSlot("draft", null);
        return;
      }
      console.warn(
        "Could not persist document draft to browser storage:",
        result.error
      );
      setStorageWarningSlot(
        "draft",
        result.isQuotaExceeded
          ? "Storage quota exceeded (large embedded images can fill browser storage). Your changes stay in this session, but may not survive reload — export your document or remove large images."
          : "Could not save your draft to browser storage. Export your document to avoid losing changes."
      );
    });
  }, [setStorageWarningSlot]);

  const editor = useEditor({
    extensions: [
      // ContinueGhost first so its Tab accept wins over list indent
      // while a suggestion is shown.
      ContinueGhost,
      // StarterKit bundles the base `codeBlock` node; disable it so the
      // Lowlight-powered one below can own the `codeBlock` schema type
      // without a node-type collision.
      StarterKit.configure({ codeBlock: false, strike: false, underline: false, link: false }),
      Underline,
      Strike,
      Highlight.configure({ multicolor: false }),
      Superscript,
      Subscript,
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      Link.configure({
        openOnClick: false,
        autolink: true,
        HTMLAttributes: {
          rel: "noopener noreferrer nofollow",
        },
      }),
      TaskList,
      TaskItem.configure({ nested: true }),
      // Tables: TableKit bundles the Table / TableRow / TableHeader /
      // TableCell nodes. `resizable: true` enables the drag handles on column
      // borders so users can adjust column widths.
      TableKit.configure({
        table: { resizable: true },
      }),
      CodeBlockLowlight.configure({ lowlight: lowlightRef.current }),
      // Mathematics: inline ($...$) and block ($$$...$$$) LaTeX rendered via
      // KaTeX. Errors render inline (throwOnError:false) instead of crashing.
      // The custom InlineMathWithDollar adds a $...$ auto-convert input rule
      // on top of the default $$...$$ rule. Block math nodes are inserted via
      // toolbar or slash command to avoid input-rule chaining issues.
      InlineMathWithDollar.configure({
        katexOptions: SAFE_KATEX_OPTIONS,
        onClick: (node, pos) => requestMathEdit("inline", node, pos),
      }),
      BlockMath.configure({
        katexOptions: SAFE_KATEX_OPTIONS,
        onClick: (node, pos) => requestMathEdit("block", node, pos),
      }),
      Image.configure({
        inline: false,
        allowBase64: true,
        HTMLAttributes: {
          rel: "noopener noreferrer nofollow",
          referrerpolicy: "no-referrer",
          loading: "lazy",
          decoding: "async",
        },
      }),
      GrammarHighlight,
      // Reading mode: Bionic emphasis (bold first half of each word) is a
      // decoration plugin, so content stays byte-identical. OpenDyslexic is
      // a font swap toggled via applyReadingMode(); the Settings wiring
      // (C47.4) picks the mode.
      BionicReading,
      // Slash command menu: typing "/" opens a filterable command list with
      // full keyboard navigation (arrows + Enter). Active formats are flagged
      // so re-selecting toggles them off.
      SlashCommand,
      // Clean empty-draft hint. Rotates through a set of warm prompts.
      Placeholder.configure({
        placeholder: () => placeholderRef.current,
      }),
      // Typography smart rules: ... -> ellipsis, -- -> em dash, and straight
      // quotes -> curly quotes, applied live as the user types.
      Typography,
      // Drag handle: a grip that appears beside the hovered block so the user
      // can reorder paragraphs, headings, images, code blocks, and (with
      // nested: true) grab parent containers like lists/blockquotes.
      DragHandle.configure({
        nested: {
          edgeDetection: "none",
        },
        onNodeChange: ({ node, editor }) => {
          const handle =
            editor.view.dom.parentElement?.querySelector(".lex-drag-handle");
          if (!handle) {
            return;
          }
          const isListItem = node?.type?.name === "listItem";
          handle.classList.toggle("lex-drag-handle--list", isListItem);
        },
        render: () => {
          const el = document.createElement("div");
          el.className = "lex-drag-handle";
          el.setAttribute("role", "button");
          el.setAttribute("aria-label", "Drag to move block");
          el.setAttribute("contenteditable", "false");
          el.innerHTML = DRAG_HANDLE_GRIP_SVG;
          return el;
        },
      }),
    ],
    editorProps: {
      attributes: {
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": "Source Document Editor",
        spellcheck: "false",
      },
      handleKeyDown: (view, event) =>
        editorShortcutRef.current(event, view),
      // Accept images dropped/pasted from the local clipboard.
      handlePaste: (view, event) => {
        const clipboard = event.clipboardData;
        const text = clipboard?.getData("text/plain")?.trim() || "";
        const hasFiles = (clipboard?.files?.length || 0) > 0;
        const hasHtml = (clipboard?.getData("text/html") || "").length > 0;
        if (
          !hasFiles &&
          !hasHtml &&
          text &&
          /^(https?:\/\/|data:image\/)/i.test(text) &&
          /\.(png|jpe?g|gif|webp|avif|bmp|svg)(\?|#|$)/i.test(text)
        ) {
          event.preventDefault();
          const { schema } = view.state;
          const node = schema.nodes.image.create({ src: text });
          view.dispatch(view.state.tr.insert(view.state.selection.from, node));
          return true;
        }
        const files = Array.from(clipboard?.files || []);
        const images = files.filter((file) => file.type.startsWith("image/"));
        if (images.length === 0) {
          return false;
        }
        event.preventDefault();
        const { schema } = view.state;
        images.forEach((file) => {
          const reader = new FileReader();
          reader.onload = () => {
            const src = reader.result;
            const node = schema.nodes.image.create({ src });
            const insertAt = view.state.selection.from;
            view.dispatch(view.state.tr.insert(insertAt, node));
          };
          reader.readAsDataURL(file);
        });
        return true;
      },
      handleDrop: (view, event) => {
        if (view.dragging) {
          return false;
        }
        const dataTransfer = event.dataTransfer;
        if (!dataTransfer) {
          return false;
        }

        const files = Array.from(dataTransfer.files || []);
        if (files.length === 0 && dataTransfer.items) {
          Array.from(dataTransfer.items).forEach((item) => {
            if (item.kind === "file") {
              const file = item.getAsFile();
              if (file) files.push(file);
            }
          });
        }

        const imageFiles = files.filter(
          (file) =>
            (file.type && file.type.startsWith("image/")) ||
            (file.name && isImageFilePath(file.name))
        );
        const coords = view.posAtCoords({
          left: event.clientX,
          top: event.clientY,
        });
        const dropPos = coords ? coords.pos : view.state.selection.from;

        if (imageFiles.length > 0) {
          event.preventDefault();
          Promise.all(
            imageFiles.map(
              (file) =>
                new Promise((resolve, reject) => {
                  const reader = new FileReader();
                  reader.onload = () => resolve(reader.result);
                  reader.onerror = () => reject(reader.error);
                  reader.readAsDataURL(file);
                })
            )
          )
            .then((sources) =>
              insertImageSourcesAtPos(view, sources.filter(Boolean), dropPos)
            )
            .catch(() => {});
          return true;
        }

        const html = dataTransfer.getData("text/html");
        let htmlImageSrc = "";
        if (html) {
          const image = new DOMParser()
            .parseFromString(html, "text/html")
            .querySelector("img[src]");
          htmlImageSrc = image?.getAttribute("src")?.trim() || "";
        }
        if (htmlImageSrc) {
          event.preventDefault();
          insertImageSourcesAtPos(view, [htmlImageSrc], dropPos);
          return true;
        }

        const rawUri =
          dataTransfer.getData("text/uri-list") ||
          dataTransfer.getData("text/plain");
        const uri = rawUri
          ?.split(/\r?\n/)
          .map((line) => line.trim())
          .find((line) => line && !line.startsWith("#"));
        if (
          uri &&
          (/^data:image\//i.test(uri) ||
            /\.(png|jpe?g|gif|webp|avif|bmp|svg)(\?|#|$)/i.test(uri))
        ) {
          event.preventDefault();
          insertImageSourcesAtPos(view, [uri], dropPos);
          return true;
        }

        return false;
      },
      handleDOMEvents: {
        click: (_view, event) => {
          if (event.target?.closest?.("a[href]")) {
            event.preventDefault();
          }
          return false;
        },
        auxclick: (_view, event) => {
          if (event.target?.closest?.("a[href]")) {
            event.preventDefault();
          }
          return false;
        },
        dragenter: (_view, event) => {
          event.preventDefault();
          if (event.dataTransfer) {
            event.dataTransfer.dropEffect = "copy";
          }
          return true;
        },
        dragover: (_view, event) => {
          event.preventDefault();
          if (event.dataTransfer) {
            event.dataTransfer.dropEffect = "copy";
          }
          return true;
        },
      },
    },
    content: loadContent(),
    onTransaction: ({ editor, transaction }) => {
      const snapshot = continueGhostSnapshotRef.current;
      if (!snapshot) {
        if (transaction?.docChanged) {
          hideDismissedContinueRef.current();
        }
        return;
      }
      const ghostMeta = transaction?.getMeta?.(continueGhostKey);
      const active = continueGhostKey.getState(editor.state);
      if (ghostMeta?.reason === "accept") {
        continueGhostSnapshotRef.current = null;
        if (!snapshot.logged) {
          logContinueHistoryRef.current({
            context: snapshot.context,
            text: snapshot.text,
            pos: snapshot.pos,
          });
        }
        continuerRef.current?.dismiss();
        hideDismissedContinueRef.current();
        return;
      }
      if (transaction?.docChanged) {
        continueGhostSnapshotRef.current = null;
        continuerRef.current?.dismiss();
        hideDismissedContinueRef.current();
        return;
      }
      if (!active) {
        if (ghostMeta?.reason === "escape" || transaction?.selectionSet) {
          continueGhostSnapshotRef.current = null;
          continuerRef.current?.dismiss();
          showDismissedContinueRef.current(snapshot);
        } else if (ghostMeta?.clear) {
          continueGhostSnapshotRef.current = null;
          continuerRef.current?.dismiss();
        }
      }
    },
    onUpdate: ({ editor, transaction }) => {
      if (isHydratingDocRef.current) {
        return;
      }
      if (transaction?.docChanged) {
        userEditedDocRef.current = true;
      }
      const text = editor.getText();
      const html = editor.getHTML();
      persistDocumentDraft(html);
      setDocText(text);
      setToneResult(detectTone(text));
      // A pending ghost never survives an edit. Cancel the flight and
      // retire the widget; the accept step already cleared itself.
      // Ghost-internal transactions are exempt so showing never undoes.
      const ghostMeta = transaction?.getMeta?.(continueGhostKey);
      if (
        !ghostMeta &&
        continuerRef.current &&
        (continuerRef.current.suggestion ||
          continuerRef.current.status === "working" ||
          continuerRef.current.status === "warming")
      ) {
        continuerRef.current.cancel();
        editor.commands.clearContinueSuggestion();
      }
      scheduleContinueIdle(editor);
      // A deep run is snapshot-bound, so any edit cancels it. Finished
      // deep results clear on edit too, unless the edit is our own apply.
      if (deepRunningRef.current) {
        cancelDeepProofread();
      } else {
        const ownApply = deepApplyRef.current;
        deepApplyRef.current = false;
        if (
          shouldClearDeepResults({
            running: false,
            matchCount: deepMatchesRef.current.length,
            snapshotText: deepSnapshotRef.current ? deepSnapshotRef.current.text : null,
            currentText: text,
            ownApply,
          })
        ) {
          setDeepMatches([]);
          deepMatchesRef.current = [];
          deepSnapshotRef.current = null;
          setDeepWarning("");
          if (activeToolRef.current === DEEP_PROOFREAD_TOOL) {
            clearGrammarDecorations(editor);
            activeToolRef.current = "";
            setActiveTool("");
          }
        }
      }
      // Smart trigger: once a word or sentence is clearly finished
      const smartTrigger = /[.?\s]$/.test(text);
      scheduleCheckRef.current(smartTrigger);
      // Only rotate to a new prompt when transitioning from having text -> empty
      const hasText = text.trim().length > 0;
      if (!hasText && wasNotEmptyRef.current) {
        placeholderRef.current =
          PLACEHOLDER_PROMPTS[
            Math.floor(Math.random() * PLACEHOLDER_PROMPTS.length)
          ];
      }
      wasNotEmptyRef.current = hasText;
      // Debounced draft snapshot (only in auto mode)
      if (autoDraftMode && html !== lastSnapshotHtmlRef.current) {
        if (historyTimerRef.current) {
          clearTimeout(historyTimerRef.current);
        }
        historyTimerRef.current = setTimeout(() => {
          const currentHtml = editor.getHTML();
          if (currentHtml === lastSnapshotHtmlRef.current) return;
          lastSnapshotHtmlRef.current = currentHtml;
          const currentText = editor.getText();
          const words = currentText.trim()
            ? currentText.trim().split(/\s+/).length
            : 0;
          setDocumentHistory((prev) => {
            const entry = {
              id: Date.now(),
              type: "draft",
              html: currentHtml,
              text: currentText,
              timestamp: Date.now(),
              wordCount: words,
              charCount: currentText.length,
            };
            return capHistory(prev, entry, MAX_HISTORY_ITEMS);
          });
        }, 3000);
      }
    },
  });

  // Windows WebView2 handles OS file drops natively in Tauri, so those drops
  // never reach the browser's DataTransfer-based handleDrop above. Subscribe
  // to Tauri's native event and convert dropped image paths to asset URLs.
  useEffect(() => {
    if (!editor || !isTauriRuntime()) {
      return undefined;
    }

    let disposed = false;
    let unlisten;

    async function listenForNativeImageDrops() {
      try {
        unlisten = await getCurrentWebview().onDragDropEvent((event) => {
          if (event.payload.type !== "drop") {
            return;
          }

          const paths = event.payload.paths.filter(isImageFilePath);
          if (paths.length === 0) {
            return;
          }

          const logicalPosition = event.payload.position.toLogical(
            window.devicePixelRatio || 1
          );
          const coords = editor.view.posAtCoords({
            left: logicalPosition.x,
            top: logicalPosition.y,
          });
          const dropPos = coords ? coords.pos : editor.state.selection.from;
          insertImageSourcesAtPos(
            editor.view,
            paths.map((path) => convertFileSrc(path)),
            dropPos
          );
        });

        if (disposed) {
          unlisten?.();
        }
      } catch (error) {
        console.warn("Could not enable native image drag-and-drop:", error);
      }
    }

    listenForNativeImageDrops();
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [editor]);

  // Hydrate oversized drafts saved in IndexedDB (e.g., drafts with large
  // base64 images) once the editor mounts, without clobbering newer typing.
  useEffect(() => {
    if (!editor) return undefined;
    let cancelled = false;
    loadOverflowDocumentDraft().then((savedHtml) => {
      if (
        cancelled ||
        !savedHtml ||
        userEditedDocRef.current ||
        editor.isDestroyed
      ) {
        return;
      }
      isHydratingDocRef.current = true;
      try {
        editor.commands.setContent(savedHtml, { emitUpdate: false });
        const text = editor.getText();
        setDocText(text);
        setToneResult(detectTone(text));
        wasNotEmptyRef.current = text.trim().length > 0;
        lastSnapshotHtmlRef.current = editor.getHTML();
      } finally {
        isHydratingDocRef.current = false;
      }
    });
    return () => {
      cancelled = true;
    };
  }, [editor]);

  // Hydrate draft snapshots and AI generation history from IndexedDB so
  // multi-MB history never starves localStorage quota.
  useEffect(() => {
    let cancelled = false;
    loadDocumentHistory().then((stored) => {
      if (cancelled) {
        return;
      }
      if (
        !historyClearedBeforeHydrateRef.current &&
        Array.isArray(stored) &&
        stored.length > 0
      ) {
        setDocumentHistory((prev) =>
          mergeDocumentHistory(prev, stored, MAX_HISTORY_ITEMS)
        );
      }
      setHistoryHydrated(true);
    });
    loadTransformHistory().then((stored) => {
      if (cancelled) {
        return;
      }
      if (
        !transformHistoryClearedBeforeHydrateRef.current &&
        Array.isArray(stored) &&
        stored.length > 0
      ) {
        setTransformHistory((prev) =>
          mergeTransformHistory(prev, stored, MAX_HISTORY_ITEMS)
        );
      }
      setTransformHistoryHydrated(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Force re-highlight code blocks once lowlight languages are registered
  useEffect(() => {
    if (lowlightReady && editor) {
      editor.view.dispatch(editor.state.tr);
    }
  }, [lowlightReady, editor]);

  // Save an initial snapshot once the editor has content.
  useEffect(() => {
    if (!editor) return;
    const html = editor.getHTML();
    const text = editor.getText();
    if (!text.trim() && html === "<p></p>") return;
    lastSnapshotHtmlRef.current = html;
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;
    setDocumentHistory((prev) => {
      if (prev.length > 0 && prev[0].html === html) return prev;
      const entry = {
        id: Date.now(),
        type: "draft",
        html,
        text,
        timestamp: Date.now(),
        wordCount: words,
        charCount: text.length,
      };
      return capHistory(prev, entry, MAX_HISTORY_ITEMS);
    });
  }, [!!editor]);

  // Clean up the history timer on unmount.
  useEffect(() => {
    return () => {
      if (historyTimerRef.current) {
        clearTimeout(historyTimerRef.current);
      }
      if (checkTimer.current) {
        clearTimeout(checkTimer.current);
      }
      grammarRunRef.current?.invalidate();
      deepRunIdRef.current += 1;
      deepBaselineRequestRef.current?.ctrl.abort();
      const pendingDeepRequest = deepRequestRef.current;
      deepBaselineRequestRef.current = null;
      deepRequestRef.current = null;
      pendingDeepRequest?.ctrl.abort();
      if (pendingDeepRequest?.requestId) {
        cancelBackendTransform(pendingDeepRequest.requestId).catch(() => {});
      }
    };
  }, []);

  useEffect(() => {
    if (!editor) {
      return;
    }
    const syncSelection = () => setSelectedText(selectionText(editor));
    const syncActiveError = () => {
      const id = findErrorAt(editor, editor.state.selection.from);
      activeErrorRef.current = id;
      setActiveErrorId(id);
      // The matches still hold their old positions while a suggestion applies.
      // The accept handler redraws the squiggles after it moves them.
      if (proofreadApplyRef.current) return;
      // Re-emphasize the squiggle under the caret so the user can see which
      // suggestion Ctrl/Cmd+Alt+A / +D will target.
      setGrammarMatches((current) => {
        if (current.length === 0 || activeToolRef.current !== "Proofread") {
          return current;
        }
        applyGrammarDecorations(
          editor,
          current,
          buildTextWithMap(editor.state.doc).map,
          id
        );
        return current;
      });
    };
    const handleFocus = () => {
      setEditorFocused(true);
      // Silent background pre-warming of offloaded backend tiers
      ensureBackend().catch(() => {});
    };
    const handleBlur = () => setEditorFocused(false);
    editor.on("selectionUpdate", syncSelection);
    editor.on("selectionUpdate", syncActiveError);
    editor.on("update", syncSelection);
    editor.on("update", syncActiveError);
    editor.on("focus", handleFocus);
    editor.on("blur", handleBlur);
    return () => {
      editor.off("selectionUpdate", syncSelection);
      editor.off("selectionUpdate", syncActiveError);
      editor.off("update", syncSelection);
      editor.off("update", syncActiveError);
      editor.off("focus", handleFocus);
      editor.off("blur", handleBlur);
    };
  }, [editor]);

  // Silent pre-warming when app window regains focus
  useEffect(() => {
    const onWindowFocus = () => {
      ensureBackend().catch(() => {});
      dictionarySyncRef.current();
    };
    window.addEventListener("focus", onWindowFocus);
    return () => window.removeEventListener("focus", onWindowFocus);
  }, []);

  // Reconcile dictionary revisions so extension changes appear in the app
  // without requiring a restart. The cache remains usable if the sidecar is
  // temporarily unavailable.
  useEffect(() => {
    dictionarySyncRef.current();
    const interval = window.setInterval(() => {
      dictionarySyncRef.current();
    }, 10000);
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        dictionarySyncRef.current();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  // Automatic background auto-reconnect polling loop (retries every 8s while offline)
  useEffect(() => {
    if (!backendOffline) return;
    const timer = setInterval(() => {
      ensureBackend()
        .then(() => runGrammarCheck(true, null, false))
        .catch(() => {});
    }, 8000);
    return () => clearInterval(timer);
  }, [backendOffline]);

  useEffect(() => {
    if (!editor) {
      return;
    }
    const dom = editor.view.dom;
    const handleOver = (event) => {
      const target = event.target.closest(".lex-error");
      if (!target) {
        return;
      }
      const match = findVisibleMatch(target.getAttribute("data-error-id"));
      if (!match) {
        return;
      }
      const rect = target.getBoundingClientRect();
      setHoveredError({ id: match.id, rect });
    };
    const handleClick = (event) => {
      const target = event.target.closest(".lex-error");
      if (!target) {
        return;
      }
      const match = findVisibleMatch(target.getAttribute("data-error-id"));
      if (!match) {
        return;
      }
      activeErrorRef.current = match.id;
      setActiveErrorId(match.id);
    };
    dom.addEventListener("mouseover", handleOver);
    dom.addEventListener("click", handleClick);
    return () => {
      dom.removeEventListener("mouseover", handleOver);
      dom.removeEventListener("click", handleClick);
    };
  }, [editor]);
  function findVisibleMatch(id) {
    const list =
      activeToolRef.current === DEEP_PROOFREAD_TOOL
        ? deepMatchesRef.current
        : matchesRef.current;
    return list.find((match) => String(match.id) === String(id));
  }

  function matchKey(match, text) {
    const original =
      (text && match.offset != null && match.length != null
        ? text.slice(match.offset, match.offset + match.length)
        : match.original) || "";
    let sentence = match.sentence || "";
    if (!sentence && text && match.offset != null) {
      sentence = extractSentenceContext(text, match.offset).text;
    }
    return `${match.message}::${original}::${sentence}`;
  }

  function matchIdentityKey(match, text) {
    return [
      matchKey(match, text),
      match.replacements?.[0] ?? "",
      match.engine || "",
    ].join("::");
  }

  function validateDictionarySnapshot(snapshot) {
    if (
      !snapshot ||
      !Array.isArray(snapshot.words) ||
      !Number.isSafeInteger(Number(snapshot.revision)) ||
      Number(snapshot.revision) < 0
    ) {
      throw new Error("Invalid dictionary response");
    }
    const normalized = {
      words: normalizeDictionary(snapshot.words),
      revision: normalizeDictionaryRevision(snapshot.revision),
    };
    if (
      dictionaryMigratedRef.current &&
      isDictionaryRevisionStale(
        normalized.revision,
        dictionaryRevisionRef.current,
      )
    ) {
      throw new Error("Stale dictionary response");
    }
    return normalized;
  }

  function setDictionarySnapshot(
    snapshot,
    { preservePending = true, rerun = false } = {},
  ) {
    const canonical = validateDictionarySnapshot(snapshot);
    let words = canonical.words;
    if (preservePending) {
      for (const operation of dictionaryQueueRef.current) {
        words = applyDictionaryOperation(words, operation);
      }
    }
    const changed = !dictionariesEqual(userDictionaryRef.current, words);
    dictionaryRevisionRef.current = canonical.revision;
    userDictionaryRef.current = words;
    setUserDictionary(words);
    persistDictionaryCache(words, canonical.revision);
    if (changed) {
      globalGrammarCache.clear();
      if (rerun && activeToolRef.current === "Proofread") {
        window.setTimeout(() => proofreadRef.current(true), 0);
      }
    }
    return changed;
  }

  function setOptimisticDictionary(words) {
    const normalized = normalizeDictionary(words);
    userDictionaryRef.current = normalized;
    setUserDictionary(normalized);
    persistDictionaryCache(normalized, dictionaryRevisionRef.current);
    globalGrammarCache.clear();
    return normalized;
  }

  function enqueueDictionaryOperation(op, word) {
    const next = queueDictionaryOperation(
      dictionaryQueueRef.current,
      op,
      word,
    );
    dictionaryQueueRef.current = next;
    persistDictionaryQueue(next);
    return next;
  }

  async function flushDictionaryQueue(snapshot) {
    let latest = snapshot;
    while (dictionaryQueueRef.current.length > 0) {
      const operation = dictionaryQueueRef.current[0];
      const response =
        operation.op === "add"
          ? await addDictionaryWord(operation.word)
          : await removeDictionaryWord(operation.word);
      latest = validateDictionarySnapshot(response);
      // Keep an operation that was replaced while its request was in flight.
      if (dictionaryQueueRef.current[0] === operation) {
        dictionaryQueueRef.current = dictionaryQueueRef.current.slice(1);
        persistDictionaryQueue(dictionaryQueueRef.current);
      }
    }
    return latest;
  }

  function scheduleDictionarySync(task) {
    const previous = dictionarySyncPromiseRef.current || Promise.resolve();
    const next = previous.then(task, task);
    dictionarySyncPromiseRef.current = next;
    next.then(
      () => {
        if (dictionarySyncPromiseRef.current === next) {
          dictionarySyncPromiseRef.current = null;
        }
      },
      () => {
        if (dictionarySyncPromiseRef.current === next) {
          dictionarySyncPromiseRef.current = null;
        }
      },
    );
    return next;
  }

  function syncDictionary() {
    return scheduleDictionarySync(async () => {
      try {
        let snapshot = validateDictionarySnapshot(await getDictionary());
        if (!dictionaryMigratedRef.current) {
          // Merge the pre-sync local cache through delta adds. This is safe
          // when both clients perform their first sync at the same time.
          for (const word of userDictionaryRef.current) {
            snapshot = validateDictionarySnapshot(await addDictionaryWord(word));
            dictionaryRevisionRef.current = snapshot.revision;
          }
          dictionaryMigratedRef.current = true;
          persistDictionaryMigrationState(true);
        }
        snapshot = await flushDictionaryQueue(snapshot);
        setDictionarySnapshot(snapshot, { rerun: true });
        setBackendOffline(false);
        setBackendError("");
        return true;
      } catch (error) {
        setBackendOffline(true);
        setBackendError(error?.message || String(error));
        return false;
      }
    });
  }

  dictionarySyncRef.current = syncDictionary;

  function renderModeDecorations() {
    if (!editor) {
      return;
    }
    const { map } = buildTextWithMap(editor.state.doc);
    if (activeToolRef.current === DEEP_PROOFREAD_TOOL) {
      applyGrammarDecorations(editor, deepMatchesRef.current, map, activeErrorRef.current);
    } else if (activeToolRef.current === "Proofread") {
      applyGrammarDecorations(editor, matchesRef.current, map, activeErrorRef.current);
    } else {
      clearGrammarDecorations(editor);
    }
  }

  function publishDeepMatches(matches, snapshot) {
    if (!editor || activeToolRef.current !== DEEP_PROOFREAD_TOOL) {
      return;
    }
    const current = buildTextWithMap(editor.state.doc);
    if (isDeepSnapshotStale(current.text, snapshot.text)) {
      return;
    }
    let next = dedupeIdenticalDeepMatches(matches);
    if (grammarSnapshotRef.current === snapshot.text) {
      next = dedupeDeepMatches(next, matchesRef.current);
    }
    next = next.filter(
      (match) => !dismissedKeysRef.current.has(matchKey(match, snapshot.text)),
    );
    const numbered = assignMatchIds(
      next.map((match) => ({
        ...match,
        identityKey: matchIdentityKey(match, snapshot.text),
      })),
      deepMatchesRef.current,
    );
    setDeepMatches(numbered);
    deepMatchesRef.current = numbered;
    renderModeDecorations();
  }

  function cancelDeepProofread() {
    deepCancelRef.current = true;
    deepRunIdRef.current += 1;
    const baseline = deepBaselineRequestRef.current;
    deepBaselineRequestRef.current = null;
    if (baseline) {
      baseline.ctrl.abort();
    }
    const pending = deepRequestRef.current;
    deepRequestRef.current = null;
    if (pending) {
      pending.ctrl.abort();
      cancelBackendTransform(pending.requestId).catch(() => {});
    }
    deepRunningRef.current = false;
    setDeepRunning(false);
    setDeepWarming(false);
    setDeepProgress(null);
    setDeepWarning("");
    setDeepMatches([]);
    deepMatchesRef.current = [];
    deepSnapshotRef.current = null;
    if (activeToolRef.current === DEEP_PROOFREAD_TOOL) {
      activeToolRef.current = "";
      setActiveTool("");
      if (editor) {
        clearGrammarDecorations(editor);
      }
    }
  }

  async function runDeepProofread() {
    if (!editor) {
      return;
    }
    if (!aiConfigured) {
      openEngineSettings();
      return;
    }
    if (transformRunningRef.current) {
      cancelTransform();
    }
    const snapshot = buildTextWithMap(editor.state.doc);
    if (!snapshot.text.trim()) {
      return;
    }
    const chunks = buildDeepChunks(snapshot);
    const runId = ++deepRunIdRef.current;
    const isCurrent = () => deepRunIdRef.current === runId && !deepCancelRef.current;
    deepCancelRef.current = false;
    deepRunningRef.current = true;
    setDeepRunning(true);
    setDeepWarming(!deepWarmedRef.current);
    setDeepMatches([]);
    deepMatchesRef.current = [];
    setDeepError("");
    setDeepWarning("");
    setDeepProgress(chunks.length > 0 ? { current: 0, total: chunks.length } : null);
    deepSnapshotRef.current = snapshot;

    // Stage 1: Collect deterministic baseline matches immediately
    let baselineMatches = [];
    let baselineError = null;
    const baselineCtrl = new AbortController();
    deepBaselineRequestRef.current = { runId, ctrl: baselineCtrl };
    try {
      const ignore = userDictionaryRef.current;
      const scan = await scanGrammarWindows({
        text: snapshot.text,
        language,
        ignore,
        cache: globalGrammarCache,
        checkGrammar,
        signal: baselineCtrl.signal,
      });
      let rawBase = Array.isArray(scan.matches) ? scan.matches : [];
      // Guarantee exact parity with standard Proofread: filter newline artifacts and check bounds
      rawBase = rawBase
        .map((match) => ({
          ...match,
          offset: Number(match?.offset),
          length: Number(match?.length),
        }))
        .filter((match) => {
          if (
            !Number.isSafeInteger(match.offset) ||
            !Number.isSafeInteger(match.length) ||
            match.offset < 0 ||
            match.length <= 0 ||
            match.offset + match.length > snapshot.text.length
          ) {
            return false;
          }
          const matchedText = snapshot.text.slice(
            match.offset,
            match.offset + match.length
          );
          return !matchedText.includes("\n");
        });
      const prose = proseScanEnabled ? checkProseQuality(snapshot.text) : [];
      for (const pm of prose) {
        const ctx = extractSentenceContext(snapshot.text, pm.offset);
        // A rewrite replaces the whole sentence. Without one, the card offers
        // no rewrite, so an equation in the sentence stays in the document.
        if (spansHiddenNode(snapshot.map, ctx)) continue;
        pm.sentence = ctx.text;
        pm.sentenceOffset = ctx.offset;
        pm.sentenceLength = ctx.length;
      }
      baselineMatches = [...rawBase, ...prose]
        .filter((m) => !spansHiddenNode(snapshot.map, m))
        .filter((m) => !dismissedKeysRef.current.has(matchKey(m, snapshot.text)))
        .map((m, i) => ({
          ...m,
          id: i,
          engine: "proofread",
          original: snapshot.text.slice(m.offset, m.offset + m.length),
          category: m.category || categoryLabel(m),
        }));
    } catch (err) {
      baselineError = err?.message || "Grammar engine was unreachable";
      baselineMatches = [];
    } finally {
      if (
        deepBaselineRequestRef.current &&
        deepBaselineRequestRef.current.runId === runId
      ) {
        deepBaselineRequestRef.current = null;
      }
    }

    if (!isCurrent()) {
      return;
    }

    // Publish baseline matches right away so user sees instant grammar results across the whole document
    if (baselineMatches.length > 0) {
      publishDeepMatches(baselineMatches, snapshot);
    }

    // Stage 2: Asynchronous AI augmentation scan with progressive chunk yielding
    let attempts = 0;
    const result = await executeDeepScan({
      snapshot,
      chunks,
      language,
      baselineMatches,
      callModel: async ({ prompt, text, requestId }) => {
        attempts += 1;
        const ctrl = new AbortController();
        deepRequestRef.current = { requestId, ctrl };
        try {
          const res = await transformText({
            prompt,
            text,
            modelKey: null,
            backend: null,
            requestId,
            temperature: 0.0,
            maxTokens: 256,
            signal: ctrl.signal,
          });
          return res && res.text;
        } finally {
          if (deepRequestRef.current && deepRequestRef.current.requestId === requestId) {
            deepRequestRef.current = null;
          }
        }
      },
      isCancelled: () => deepCancelRef.current || deepRunIdRef.current !== runId,
      readCurrentText: () => buildTextWithMap(editor.state.doc).text,
      onProgress: (progress) => setDeepProgress(progress),
      onChunkMatches: (progressiveDeepMatches) => {
        if (!isCurrent()) return;
        const progressiveHybrid = mergeHybridDeepMatches({
          baselineMatches,
          deepMatches: progressiveDeepMatches,
        });
        publishDeepMatches(progressiveHybrid, snapshot);
      },
      noteActivity: () => ensureBackend().catch(() => {}),
    });
    if (attempts > 0) {
      deepWarmedRef.current = true;
    }
    deepRunningRef.current = false;
    setDeepRunning(false);
    setDeepWarming(false);
    setDeepProgress(null);
    if (!isCurrent()) {
      return;
    }
    if (activeToolRef.current !== DEEP_PROOFREAD_TOOL) {
      return;
    }

    const outcome = evaluateDeepRunOutcome({
      baselineError,
      baselineMatches,
      deepMatches: result.matches,
      scanStatus: result.status,
      scanError: result.error,
      language,
    });
    if (outcome.outcome === "cancelled") {
      return;
    }
    if (outcome.outcome === "error") {
      setDeepError(outcome.error);
      return;
    }
    if (outcome.warning) {
      setDeepWarning(outcome.warning);
    } else {
      setDeepWarning("");
    }
    publishDeepMatches(outcome.matches, snapshot);
  }

  async function runGrammarCheck(
    silent = false,
    ignoreOverride = null,
    forceFullScan = false,
    languageOverride = null
  ) {
    if (!editor) {
      return;
    }
    const effectiveLanguage = languageOverride ?? language;
    const run = grammarRunRef.current?.start();
    if (!run) {
      return;
    }
    if (!silent) {
      setChecking(true);
    }
    try {
      const { text } = buildTextWithMap(editor.state.doc);
      const ignore = ignoreOverride ?? userDictionaryRef.current;
      let rawMatches = [];

      if (forceFullScan) {
        globalGrammarCache.clear();
        rawMatches = await checkGrammar(
          text,
          effectiveLanguage,
          ignore,
          run.signal
        );
      } else {
        const scan = await scanGrammarWindows({
          text,
          language: effectiveLanguage,
          ignore,
          cache: globalGrammarCache,
          checkGrammar,
          signal: run.signal,
        });
        rawMatches = scan.matches;
      }

      if (!run.isCurrent()) {
        return;
      }
      const currentSnapshot = buildTextWithMap(editor.state.doc);
      if (currentSnapshot.text !== text) {
        return;
      }
      grammarSnapshotRef.current = text;

      // Discard matches whose text spans a newline — these are artifacts
      // from block-boundary concatenation (e.g. "Lexicon\nLexicon" flagged
      // as a repeated word when the two instances sit in different blocks).
      rawMatches = (Array.isArray(rawMatches) ? rawMatches : [])
        .map((match) => ({
          ...match,
          offset: Number(match?.offset),
          length: Number(match?.length),
        }))
        .filter((match) => {
          if (
            !Number.isSafeInteger(match.offset) ||
            !Number.isSafeInteger(match.length) ||
            match.offset < 0 ||
            match.length <= 0 ||
            match.offset + match.length > text.length
          ) {
            return false;
          }
          const matchedText = text.slice(
            match.offset,
            match.offset + match.length
          );
          return !matchedText.includes("\n");
        });

      const proseMatches = proseScanEnabled ? checkProseQuality(text) : [];
      for (const pm of proseMatches) {
        const ctx = extractSentenceContext(text, pm.offset);
        // A rewrite replaces the whole sentence. Without one, the card offers
        // no rewrite, so an equation in the sentence stays in the document.
        if (spansHiddenNode(currentSnapshot.map, ctx)) continue;
        pm.sentence = ctx.text;
        pm.sentenceOffset = ctx.offset;
        pm.sentenceLength = ctx.length;
      }
      const allRaw = [...rawMatches, ...proseMatches];
      const matches = assignMatchIds(
        allRaw
          .filter((match) => !spansHiddenNode(currentSnapshot.map, match))
          .filter((match) => !dismissedKeysRef.current.has(matchKey(match, text)))
          .map((match) => ({
            ...match,
            identityKey: matchIdentityKey(match, text),
            original: text.slice(match.offset, match.offset + match.length),
            category: match.category || categoryLabel(match),
          })),
        matchesRef.current,
      );
      matchesRef.current = matches;
      setGrammarMatches(matches);
      applyGrammarDecorations(
        editor,
        matches,
        currentSnapshot.map,
        activeErrorId
      );
      setBackendOffline(false);
      setBackendError("");
    } catch (error) {
      if (run.isCurrent() && error?.name !== "AbortError") {
        setBackendOffline(true);
        setBackendError(error?.message || String(error));
        console.warn("Grammar check unavailable:", error);
      }
    } finally {
      if (run.isCurrent()) {
        setChecking(false);
      }
    }
  }

  // The re-check that follows can finish before React commits the new list.
  // Drop the id now so the re-check cannot give it to an identical match.
  function forgetGrammarMatch(id) {
    matchesRef.current = matchesRef.current.filter((match) => match.id !== id);
  }

  function handleApplySuggestion(clickedMatch, replacement) {
    if (!editor) {
      return;
    }
    const isDeep = activeToolRef.current === DEEP_PROOFREAD_TOOL;
    // The card slides out before it applies. Another accept can move or replace
    // this match in that time. An old position would overwrite other text.
    const matches = isDeep ? deepMatchesRef.current : matchesRef.current;
    const match = matches.find((m) => m.id === clickedMatch.id);
    if (!match) {
      return;
    }
    const previousLength = buildTextWithMap(editor.state.doc).text.length;
    if (isDeep) {
      deepApplyRef.current = true;
    }
    if (!isDeep) {
      proofreadApplyRef.current = true;
    }
    try {
      if (match.action === "remove") {
        applySuggestion(editor, match.id, "", match);
      } else if (shouldReplaceSentence(match)) {
        const { map } = buildTextWithMap(editor.state.doc);
        const from = map[match.sentenceOffset];
        const last = map[match.sentenceOffset + match.sentenceLength - 1];
        if (from != null && last != null) {
          editor
            .chain()
            .focus()
            .insertContentAt({ from, to: last + 1 }, replacement)
            .command(({ tr, dispatch }) => {
              if (dispatch) tr.setMeta(grammarPluginKey, { removeId: match.id });
              return true;
            })
            .run();
        } else {
          applySuggestion(editor, match.id, replacement, match);
        }
      } else {
        applySuggestion(editor, match.id, replacement, match);
      }
      if (!isDeep) {
        grammarSnapshotRef.current = buildTextWithMap(editor.state.doc).text;
      }
    } finally {
      if (!isDeep) {
        proofreadApplyRef.current = false;
      }
    }
    setHoveredError(null);
    const fresh = buildTextWithMap(editor.state.doc);
    const [start, length] = shouldReplaceSentence(match)
      ? [match.sentenceOffset, match.sentenceLength]
      : [match.offset, match.length];
    // Relocate covered matches too, so a later dismiss restores
    // spans that still locate.
    const next = relocateDeepResults(
      fresh.text,
      matches.filter((m) => m.id !== match.id),
      { start, end: start + length, delta: fresh.text.length - previousLength },
      fresh.map,
    );
    if (next.length === 0) {
      setActiveErrorId(null);
      activeErrorRef.current = null;
    }
    if (isDeep) {
      setDeepMatches(next);
      deepMatchesRef.current = next;
      deepSnapshotRef.current = fresh;
      renderModeDecorations();
      // Chain one verification pass when fixes just emptied the list
      // and auto re-check is on.
      if (
        shouldAutoRecheck({
          enabled: autoRecheckRef.current,
          emptiedByApply: next.length === 0,
          running: deepRunningRef.current,
        })
      ) {
        runDeepProofread();
      }
      return;
    }
    // The key holds the sentence, which this edit can change. Refresh it so the
    // re-check keeps the id that a pending click uses.
    const remaining = next.map((m) => ({
      ...m,
      identityKey: matchIdentityKey(m, fresh.text),
    }));
    matchesRef.current = remaining;
    setGrammarMatches(remaining);
    renderModeDecorations();
    runGrammarCheck();
  }

  function rememberDismissed(match, text = null) {
    const key = matchKey(match, text);
    if (dismissedKeysRef.current.has(key)) {
      return;
    }
    // The re-check that follows can finish before React renders, so it must
    // see this key now.
    const next = new Set(dismissedKeysRef.current).add(key);
    dismissedKeysRef.current = next;
    saveDismissedKeys(next);
    setDismissedKeys(next);
  }

  function handleDismiss(clickedMatch) {
    if (!editor) {
      return;
    }
    // The card slides out before it is dismissed. An accept in that time can
    // move this match, and the saved key must hold its current text.
    const match = findVisibleMatch(clickedMatch.id);
    if (!match) {
      return;
    }
    const { text } = buildTextWithMap(editor.state.doc);
    rememberDismissed(match, text);
    dismissError(editor, match.id);
    if (activeToolRef.current === DEEP_PROOFREAD_TOOL) {
      // Dismissing an AI rewrite brings back the baseline matches it
      // covered, unless those were already dismissed on their own.
      const next = reinstateSubsumedMatches(
        deepMatchesRef.current,
        match.id,
      ).filter((m) => !dismissedKeysRef.current.has(matchKey(m, text)));
      setDeepMatches(next);
      deepMatchesRef.current = next;
      if (next.length === 0) {
        setActiveErrorId(null);
        activeErrorRef.current = null;
      }
      setHoveredError(null);
      return;
    }
    forgetGrammarMatch(match.id);
    setGrammarMatches((current) => {
      const next = current.filter((m) => m.id !== match.id);
      if (next.length === 0) {
        setActiveErrorId(null);
        activeErrorRef.current = null;
      }
      return next;
    });
    setHoveredError(null);
    runGrammarCheck();
  }

  function handleAddToDictionary(match) {
    const word = (match.original || "").trim();
    if (!word) {
      // Still remove the card locally even if it's already in the dictionary.
      handleDismiss(match);
      return;
    }
    const current = userDictionaryRef.current;
    const alreadyPresent = current.some(
      (item) => item.toLowerCase() === word.toLowerCase(),
    );
    const next = alreadyPresent
      ? current
      : setOptimisticDictionary([...current, word]);
    if (!alreadyPresent || !dictionaryMigratedRef.current) {
      enqueueDictionaryOperation("add", word);
      dictionarySyncRef.current();
    }
    // Remove this card and re-run so any other occurrences of the word clear.
    dismissError(editor, match.id);
    forgetGrammarMatch(match.id);
    setGrammarMatches((current) => {
      const remaining = current.filter((m) => m.id !== match.id);
      if (remaining.length === 0) {
        setActiveErrorId(null);
        activeErrorRef.current = null;
      }
      return remaining;
    });
    setHoveredError(null);
    runGrammarCheck(false, next);
  }

  function handleAcceptAll() {
    if (!editor) {
      return;
    }
    if (activeToolRef.current === DEEP_PROOFREAD_TOOL) {
      deepApplyRef.current = true;
    }
    // Apply every replacement in a single transaction, processed right-to-left
    // (descending document position). Because each edit sits to the right of
    // all not-yet-applied matches, their original positions stay valid, so a
    // replacement of one length can't corrupt a later match's range the way
    // sequential left-to-right edits do.
    const sourceMatches =
      activeToolRef.current === DEEP_PROOFREAD_TOOL
        ? deepMatchesRef.current
        : matchesRef.current;
    const edits = sourceMatches
      .map((match) => {
        const isRemoval = match.action === "remove";
        const suggestedReplacement = isRemoval ? "" : match.replacements?.[0];
        if (!isRemoval && !suggestedReplacement) {
          return null;
        }
        return getSuggestionEdit(
          editor,
          match.id,
          suggestedReplacement,
          match,
        );
      })
      .filter(Boolean)
      .sort((a, b) => b.from - a.from);

    let tr = editor.state.tr;
    edits.forEach(({ from, to, replacement }) => {
      tr = tr.insertText(replacement, from, to);
    });
    tr.setMeta(grammarPluginKey, { decorations: DecorationSet.empty });
    const isDeep = activeToolRef.current === DEEP_PROOFREAD_TOOL;
    if (!isDeep) {
      proofreadApplyRef.current = true;
    }
    try {
      editor.view.dispatch(tr);
      if (!isDeep) {
        grammarSnapshotRef.current = buildTextWithMap(editor.state.doc).text;
      }
    } finally {
      if (!isDeep) {
        proofreadApplyRef.current = false;
      }
    }

    setActiveErrorId(null);
    activeErrorRef.current = null;
    setHoveredError(null);
    setUserResolvedAll(true);
    if (activeToolRef.current === DEEP_PROOFREAD_TOOL) {
      setDeepMatches([]);
      deepMatchesRef.current = [];
      // Chain one verification pass when fixes just cleared the list
      // and auto re-check is on. Dismissals never chain.
      if (
        shouldAutoRecheck({
          enabled: autoRecheckRef.current,
          emptiedByApply: edits.length > 0,
          running: deepRunningRef.current,
        })
      ) {
        runDeepProofread();
      }
      return;
    }
    matchesRef.current = [];
    setGrammarMatches([]);
    runGrammarCheck();
  }

  function handleDismissAll() {
    const text = editor ? buildTextWithMap(editor.state.doc).text : null;
    const isDeep = activeToolRef.current === DEEP_PROOFREAD_TOOL;
    const sourceMatches = isDeep ? deepMatchesRef.current : matchesRef.current;
    sourceMatches.forEach((match) => rememberDismissed(match, text));
    if (editor) {
      clearGrammarDecorations(editor);
    }
    setActiveErrorId(null);
    activeErrorRef.current = null;
    setHoveredError(null);
    setUserResolvedAll(true);
    if (isDeep) {
      setDeepMatches([]);
      deepMatchesRef.current = [];
      return;
    }
    matchesRef.current = [];
    setGrammarMatches([]);
    runGrammarCheck();
  }

  async function handleAiRewrite(sentence, mode = "activeVoice") {
    if (!aiConfigured) return null;
    try {
      const res = await transformText({
        prompt:
          mode === "prose" ? PROSE_CLARITY_PROMPT : ACTIVE_VOICE_PROMPT,
        text: sentence,
        modelKey: null,
        backend: null,
        temperature: 0.3,
      });
      return (res && res.text) || null;
    } catch {
      return null;
    }
  }

  function handleAddWordToDictionary(rawWord) {
    const word = (rawWord || "").trim();
    if (!word) {
      return "empty";
    }
    const current = userDictionaryRef.current;
    const existing = current.find(
      (item) => item.toLowerCase() === word.toLowerCase(),
    );
    if (existing) {
      if (!dictionaryMigratedRef.current) {
        enqueueDictionaryOperation("add", word);
        dictionarySyncRef.current();
      }
      return "duplicate";
    }
    const next = setOptimisticDictionary([...current, word]);
    enqueueDictionaryOperation("add", word);
    dictionarySyncRef.current();
    runGrammarCheck(false, next);
    return "added";
  }

  // Remove a word from the user dictionary. Re-runs the check so any errors
  // that were previously ignored for that word show up again.
  function handleRemoveFromDictionary(word) {
    const current = userDictionaryRef.current;
    const next = setOptimisticDictionary(
      current.filter((item) => item.toLowerCase() !== word.toLowerCase()),
    );
    enqueueDictionaryOperation("remove", word);
    dictionarySyncRef.current();
    runGrammarCheck(false, next);
  }

  function handleLocate(match) {
    if (!editor) {
      return;
    }
    setActiveErrorId(match.id);
    activeErrorRef.current = match.id;
    focusError(editor, match.id, match.category, match.engine);
  }

  // Persist history whenever it changes. Wait for IndexedDB hydration so an
  // empty initial state cannot overwrite saved snapshots on startup.
  useEffect(() => {
    if (!historyHydrated) {
      return;
    }
    const saveGen = ++docHistorySaveGenRef.current;
    saveDocumentHistory(documentHistory).then((result) => {
      if (saveGen !== docHistorySaveGenRef.current) {
        return;
      }
      if (result.ok) {
        setStorageWarningSlot("documentHistory", null);
        return;
      }
      console.warn(
        "Could not persist draft history to browser storage:",
        result.error
      );
      setStorageWarningSlot(
        "documentHistory",
        result.isQuotaExceeded
          ? "Storage quota exceeded while saving draft history. New snapshots stay in this session, but may not survive reload."
          : "Could not save draft history to browser storage."
      );
    });
  }, [documentHistory, historyHydrated, setStorageWarningSlot]);
  useEffect(() => {
    if (!transformHistoryHydrated) {
      return;
    }
    const saveGen = ++transformHistorySaveGenRef.current;
    saveTransformHistory(transformHistory).then((result) => {
      if (saveGen !== transformHistorySaveGenRef.current) {
        return;
      }
      if (result.ok) {
        setStorageWarningSlot("transformHistory", null);
        return;
      }
      console.warn(
        "Could not persist AI generation history to browser storage:",
        result.error
      );
      setStorageWarningSlot(
        "transformHistory",
        result.isQuotaExceeded
          ? "Storage quota exceeded while saving AI generation history. New generations stay in this session, but may not survive reload."
          : "Could not save AI generation history to browser storage."
      );
    });
  }, [transformHistory, transformHistoryHydrated, setStorageWarningSlot]);
  useEffect(() => {
    safeLocalStorageSet("lexicon:auto_draft_mode", String(autoDraftMode));
  }, [autoDraftMode]);

  function handleLanguageChange(nextLanguage) {
    setLanguage(nextLanguage);
    safeLocalStorageSet(languageKey, nextLanguage);
    // Share with the extension through the backend. Best effort; the
    // local setting applies to this app regardless.
    setProofreadingLanguage(nextLanguage).catch(() => {});
  }

  function handleFontSizeChange(nextSize) {
    setFontSize(nextSize);
    safeLocalStorageSet(fontSizeKey, String(nextSize));
  }

  function handleFocusModeChange(next) {
    setFocusMode(next);
    safeLocalStorageSet(focusModeKey, String(next));
    // Leaving Focus Mode restores the user's normal open/collapsed preference
    // and clears any transient peek.
    if (!next) {
      setLeftPeek(false);
      setRightPeek(false);
    }
  }

  function handleProseScanChange(next) {
    setProseScanEnabled(next);
    safeLocalStorageSet(proseScanKey, String(next));
  }

  function handleBetaOptInChange(next) {
    setBetaOptIn(next);
    safeLocalStorageSet("lexicon:betaOptIn", String(next));
  }

  function handleToggleLeftPanel() {
    setLeftPanelOpen((open) => {
      const next = !open;
      safeLocalStorageSet(leftPanelKey, String(next));
      return next;
    });
  }

  function handleToggleRightPanel() {
    setRightPanelOpen((open) => {
      const next = !open;
      safeLocalStorageSet(rightPanelKey, String(next));
      return next;
    });
  }

  const [resizing, setResizing] = useState(null); // "left" | "right" | null
  const [aboutToCollapse, setAboutToCollapse] = useState(null); // "left" | "right" | null
  function startResize(side) {
    return (e) => {
      e.preventDefault();
      const startX = e.clientX;
      const startWidth = side === "left" ? leftWidth : rightWidth;
      let rafId = null;
      let latest = startWidth;
      let overshoot = 0;
      setResizing(side);
      const minW = side === "left" ? LEFT_MIN : RIGHT_MIN;
      const maxW = side === "left" ? LEFT_MAX : RIGHT_MAX;
      const collapsePast = side === "left" ? LEFT_COLLAPSE : RIGHT_COLLAPSE;

      const onMove = (ev) => {
        const delta = ev.clientX - startX;
        // Left panel grows when dragged right; right panel grows when dragged left.
        let raw = side === "left" ? startWidth + delta : startWidth - delta;
        raw = Math.min(maxW, raw);
        if (raw <= minW) {
          // Hard stop: clamp at the minimum and remember how far past it the
          // pointer kept travelling, so a deliberate pull-past can close it.
          latest = minW;
          overshoot = minW - raw;
        } else {
          latest = raw;
          overshoot = 0;
        }
        // Once the user has pulled past the collapse threshold, flag the panel
        // so the UI can show a "release to collapse" indicator.
        setAboutToCollapse(overshoot >= collapsePast ? side : null);
        if (rafId == null) {
          rafId = requestAnimationFrame(() => {
            rafId = null;
            if (side === "left") setLeftWidth(latest);
            else setRightWidth(latest);
          });
        }
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        if (rafId != null) cancelAnimationFrame(rafId);
        document.body.style.userSelect = "";
        document.body.style.cursor = "";
        setResizing(null);
        setAboutToCollapse(null);
        if (overshoot >= (side === "left" ? LEFT_COLLAPSE : RIGHT_COLLAPSE)) {
          const reset =
            side === "left"
              ? Math.max(startWidth, 256)
              : Math.max(startWidth, 320);
          if (side === "left") {
            if (leftAutoCollapsed) setLeftRailOpen(false);
            else setLeftPanelOpen(false);
            setLeftWidth(reset);
            safeLocalStorageSet(leftWidthKey, String(reset));
          } else {
            if (rightAutoCollapsed) setRightRailOpen(false);
            else setRightPanelOpen(false);
            setRightWidth(reset);
            safeLocalStorageSet(rightWidthKey, String(reset));
          }
        } else {
          const final = latest;
          if (side === "left") {
            setLeftWidth(final);
            safeLocalStorageSet(leftWidthKey, String(final));
          } else {
            setRightWidth(final);
            safeLocalStorageSet(rightWidthKey, String(final));
          }
        }
      };
      document.body.style.userSelect = "none";
      document.body.style.cursor = "ew-resize";
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    };
  }

  // In Focus Mode the edge rail is hover-to-peek only
  function handleRailLeftClick() {
    if (focusMode) return;
    if (leftAutoCollapsed) {
      setLeftRailOpen(true);
      return;
    }
    handleToggleLeftPanel();
  }

  function handleRailRightClick() {
    if (focusMode) return;
    if (rightAutoCollapsed) {
      setRightRailOpen(true);
      return;
    }
    handleToggleRightPanel();
  }

  function handleCollapseLeft() {
    if (focusMode) {
      clearTimeout(leftCloseTimer.current);
      setLeftPeek(false);
    } else if (leftAutoCollapsed) {
      setLeftRailOpen(false);
    } else {
      handleToggleLeftPanel();
    }
  }

  function handleCollapseRight() {
    if (focusMode) {
      clearTimeout(rightCloseTimer.current);
      setRightPeek(false);
    } else if (rightAutoCollapsed) {
      setRightRailOpen(false);
    } else {
      handleToggleRightPanel();
    }
  }

  function handleLineSpacingChange(next) {
    setLineSpacing(next);
    safeLocalStorageSet(lineSpacingKey, String(next));
  }

  function handleEditorWidthChange(next) {
    setEditorWidth(next);
    safeLocalStorageSet(editorWidthKey, next);
  }

  function handleTypographyPresetChange(next) {
    setTypographyPreset(next);
    safeLocalStorageSet(typographyPresetKey, next);
  }

  function handlePaperTextureChange(next) {
    setPaperTexture(next);
    safeLocalStorageSet(paperTextureKey, next);
  }

  function handleReadingModeChange(next) {
    setReadingMode(next);
    safeLocalStorageSet(readingModeKey, next);
  }

  function handleDocxAuthorChange(next) {
    setDocxAuthor(next);
    safeLocalStorageSet(docxAuthorKey, next);
  }

  function handleShortcutChange(actionId, shortcut) {
    const nextShortcuts = {
      ...shortcuts,
      [actionId]: shortcut,
    };
    if (shortcutBindingsHaveConflicts(nextShortcuts)) return;
    setShortcuts(nextShortcuts);
    saveShortcutBindings(nextShortcuts);
  }

  function handleEditorShortcut(event) {
    if (!editor || !editor.isEditable) return false;
    // A visible ghost wins bare Tab over indent and list handling.
    if (shouldAcceptGhostTab(editor.view, event)) {
      event.preventDefault();
      return acceptContinueSuggestion(editor.view);
    }
    const definition = SHORTCUT_DEFINITIONS.find(
      (candidate) =>
        candidate.scope === "editor" &&
        shortcutMatchesEvent(shortcuts[candidate.id], event),
    );
    if (!definition) {
      // Tiptap still installs its built-in keymap. Once a command has been
      // customized, consume its former default so the old binding cannot
      // trigger a second editor command.
      const staleDefault = SHORTCUT_DEFINITIONS.find(
        (candidate) =>
          candidate.scope === "editor" &&
          candidate.defaultShortcut &&
          !shortcutsEqual(
            shortcuts[candidate.id],
            candidate.defaultShortcut,
          ) &&
          shortcutMatchesEvent(candidate.defaultShortcut, event),
      );
      if (!staleDefault) return false;
      event.preventDefault();
      return true;
    }

    // Default undo / redo match TipTap UndoRedo (Mod-z, Shift-Mod-z, Mod-y).
    // Let that keymap run so Ctrl+Z and Ctrl+Y share one path. Only handle
    // these here when the user remapped them in Settings.
    if (
      definition.id === SHORTCUT_IDS.UNDO &&
      shortcutsEqual(
        shortcuts[SHORTCUT_IDS.UNDO],
        SHORTCUT_DEFINITIONS.find((item) => item.id === SHORTCUT_IDS.UNDO)
          ?.defaultShortcut,
      )
    ) {
      return false;
    }
    if (
      definition.id === SHORTCUT_IDS.REDO &&
      shortcutsEqual(
        shortcuts[SHORTCUT_IDS.REDO],
        SHORTCUT_DEFINITIONS.find((item) => item.id === SHORTCUT_IDS.REDO)
          ?.defaultShortcut,
      )
    ) {
      return false;
    }

    const chain = editor.chain().focus();
    let handled = true;
    switch (definition.id) {
      case SHORTCUT_IDS.BOLD:
        chain.toggleBold();
        break;
      case SHORTCUT_IDS.ITALIC:
        chain.toggleItalic();
        break;
      case SHORTCUT_IDS.UNDERLINE:
        chain.toggleUnderline();
        break;
      case SHORTCUT_IDS.STRIKETHROUGH:
        chain.toggleStrike();
        break;
      case SHORTCUT_IDS.HIGHLIGHT:
        chain.toggleHighlight();
        break;
      case SHORTCUT_IDS.INLINE_CODE:
        chain.toggleCode();
        break;
      case SHORTCUT_IDS.ALIGN_LEFT:
        chain.setTextAlign("left");
        break;
      case SHORTCUT_IDS.ALIGN_CENTER:
        chain.setTextAlign("center");
        break;
      case SHORTCUT_IDS.ALIGN_RIGHT:
        chain.setTextAlign("right");
        break;
      case SHORTCUT_IDS.ALIGN_JUSTIFY:
        chain.setTextAlign("justify");
        break;
      case SHORTCUT_IDS.HEADING_1:
        chain.toggleHeading({ level: 1 });
        break;
      case SHORTCUT_IDS.HEADING_2:
        chain.toggleHeading({ level: 2 });
        break;
      case SHORTCUT_IDS.HEADING_3:
        chain.toggleHeading({ level: 3 });
        break;
      case SHORTCUT_IDS.HEADING_4:
        chain.toggleHeading({ level: 4 });
        break;
      case SHORTCUT_IDS.HEADING_5:
        chain.toggleHeading({ level: 5 });
        break;
      case SHORTCUT_IDS.HEADING_6:
        chain.toggleHeading({ level: 6 });
        break;
      case SHORTCUT_IDS.UNDO:
        // Custom binding only. Skip focus() so history is not disturbed.
        event.preventDefault();
        editor.commands.undo();
        return true;
      case SHORTCUT_IDS.REDO:
        event.preventDefault();
        editor.commands.redo();
        return true;
      case SHORTCUT_IDS.INDENT_LIST_ITEM:
        chain.sinkListItem("listItem");
        break;
      case SHORTCUT_IDS.OUTDENT_LIST_ITEM:
        chain.liftListItem("listItem");
        break;
      default:
        handled = false;
    }

    if (!handled) return false;
    chain.run();
    event.preventDefault();
    return true;
  }

  function handleResetShortcut(actionId) {
    const defaults = getDefaultShortcutBindings();
    if (!defaults[actionId]) return;
    const nextShortcuts = {
      ...shortcuts,
      [actionId]: defaults[actionId],
    };
    setShortcuts(nextShortcuts);
    saveShortcutBindings(nextShortcuts);
  }

  function handleResetAllShortcuts() {
    setShortcuts(getDefaultShortcutBindings());
    safeLocalStorageRemove(SHORTCUTS_STORAGE_KEY);
  }

  function handleResetDefaults() {
    setLanguage(SETTINGS_DEFAULTS.language);
    setProofreadingLanguage(SETTINGS_DEFAULTS.language).catch(() => {});
    setContinueLength("auto");
    setContinueAuto(false);
    setContinueTemperature(CONTINUE_TEMPERATURE_DEFAULT);
    setContinueIdleSeconds(loadContinueIdleSeconds());
    safeLocalStorageSet(CONTINUE_LENGTH_KEY, "auto");
    safeLocalStorageSet(CONTINUE_AUTO_KEY, "false");
    safeLocalStorageSet(
      CONTINUE_TEMPERATURE_KEY,
      CONTINUE_TEMPERATURE_DEFAULT
    );
    safeLocalStorageSet(CONTINUE_IDLE_KEY, "10");
    setFontSize(SETTINGS_DEFAULTS.fontSize);
    setFocusMode(SETTINGS_DEFAULTS.focusMode);
    setLineSpacing(SETTINGS_DEFAULTS.lineSpacing);
    setEditorWidth(SETTINGS_DEFAULTS.editorWidth);
    setProseScanEnabled(SETTINGS_DEFAULTS.proseScanEnabled);
    setBetaOptIn(SETTINGS_DEFAULTS.betaOptIn);
    setDocxAuthor(SETTINGS_DEFAULTS.docxAuthor);
    setTypographyPreset(SETTINGS_DEFAULTS.typographyPreset);
    setPaperTexture(SETTINGS_DEFAULTS.paperTexture);
    setReadingMode(SETTINGS_DEFAULTS.readingMode);
    setShortcuts(getDefaultShortcutBindings());
    safeLocalStorageRemove(languageKey);
    safeLocalStorageRemove(fontSizeKey);
    safeLocalStorageRemove(focusModeKey);
    safeLocalStorageRemove(lineSpacingKey);
    safeLocalStorageRemove(editorWidthKey);
    safeLocalStorageRemove(proseScanKey);
    safeLocalStorageRemove("lexicon:betaOptIn");
    safeLocalStorageRemove(docxAuthorKey);
    safeLocalStorageRemove(typographyPresetKey);
    safeLocalStorageRemove(paperTextureKey);
    safeLocalStorageRemove(readingModeKey);
    safeLocalStorageRemove(SHORTCUTS_STORAGE_KEY);
  }

  useEffect(() => {
    // A language switch must refresh whatever is displayed so cards
    // always match the selected variant. Failures surface through the
    // normal run error paths, which proves whether the switch applied.
    const plan = planLanguageRefresh({ activeTool });
    if (plan === "recheck-proofread") {
      runGrammarCheck();
    } else if (plan === "rerun-deep") {
      runDeepProofread();
    } else {
      setGrammarMatches([]);
      setDeepMatches([]);
      deepMatchesRef.current = [];
      if (editor) {
        clearGrammarDecorations(editor);
      }
    }
  }, [language, proseScanEnabled]);

  // Keep a live ref of the current matches and active id so the global
  // keydown handler always reads fresh values instead of a stale closure.
  useEffect(() => {
    matchesRef.current = grammarMatches;
  }, [grammarMatches]);

  // The desktop webview has no zoom getter, so the frontend owns desktop zoom
  // shortcuts and restores the saved percentage on launch.
  useEffect(() => installUiZoom(), []);

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.repeat) return;

      if (shortcutMatchesEvent(shortcuts[SHORTCUT_IDS.TOGGLE_SETTINGS], event)) {
        event.preventDefault();
        setSettingsOpen((current) => !current);
        return;
      }

      if (
        settingsOpen &&
        shortcutMatchesEvent(shortcuts[SHORTCUT_IDS.CLOSE_SETTINGS], event)
      ) {
        event.preventDefault();
        setSettingsOpen(false);
        return;
      }

      if (event.key === "Escape") {
        setSettingsOpen((current) => (current ? false : current));
        return;
      }

      // Settings owns the rest of its keyboard interaction, including
      // recording a replacement shortcut. Keep the background editor inert
      // while that modal is open. Lexicon commands remain available while
      // focus is on another part of the app window.
      if (settingsOpen || !editor) return;

      // Undo / redo when focus is on app chrome (not a foreign text field).
      // ProseMirror owns these keys while the caret is in the editor.
      const target = event.target;
      const inEditor = Boolean(
        target && typeof target.closest === "function" && target.closest(".ProseMirror"),
      );
      const inForeignField = Boolean(
        target &&
          typeof target.closest === "function" &&
          target.closest("input, textarea, select") &&
          !inEditor,
      );
      if (!inEditor && !inForeignField) {
        if (shortcutMatchesEvent(shortcuts[SHORTCUT_IDS.UNDO], event)) {
          if (editor.can().undo()) {
            event.preventDefault();
            editor.commands.undo();
          }
          return;
        }
        if (shortcutMatchesEvent(shortcuts[SHORTCUT_IDS.REDO], event)) {
          if (editor.can().redo()) {
            event.preventDefault();
            editor.commands.redo();
          }
          return;
        }
      }

      if (shortcutMatchesEvent(shortcuts[SHORTCUT_IDS.TRIGGER_PROOFREAD], event)) {
        event.preventDefault();
        triggerProofread();
        return;
      }

      if (shortcutMatchesEvent(shortcuts[SHORTCUT_IDS.CONTINUE_WRITING], event)) {
        event.preventDefault();
        requestContinueRef.current();
        return;
      }

      if (shortcutMatchesEvent(shortcuts[SHORTCUT_IDS.EXPAND_SELECTION], event)) {
        event.preventDefault();
        expandSelection();
        return;
      }

      if (shortcutMatchesEvent(shortcuts[SHORTCUT_IDS.EXPRESS_SELECTION], event)) {
        event.preventDefault();
        openExpress();
        return;
      }

      // Accept / dismiss the suggestion under the caret when one is active,
      // otherwise fall back to the first card in the stream. Values are read
      // through refs so this handler never acts on a stale closure.
      const matches =
        activeToolRef.current === DEEP_PROOFREAD_TOOL
          ? deepMatchesRef.current
          : matchesRef.current;
      // A running deep scan hides its cards, so there is nothing to act on.
      if (deepRunningRef.current) return;
      const activeId = activeErrorRef.current;
      const suggestionTarget =
        (activeId != null && matches.find((m) => m.id === activeId)) ||
        matches[0];
      if (!suggestionTarget) return;

      if (shortcutMatchesEvent(shortcuts[SHORTCUT_IDS.ACCEPT_SUGGESTION], event)) {
        event.preventDefault();
        const replacement = suggestionTarget.replacements[0];
        if (replacement) {
          handleApplySuggestion(suggestionTarget, replacement);
        }
        return;
      }

      if (shortcutMatchesEvent(shortcuts[SHORTCUT_IDS.DISMISS_SUGGESTION], event)) {
        event.preventDefault();
        handleDismiss(suggestionTarget);
        return;
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
    // No dependency list: the commands above read state such as the AI status,
    // and a handler from an earlier render would act on old values.
  });

  // Express gate. External servers skip the Light tier check.
  // Bundled tiers need Standard (2b) or Quality for the JSON task.
  const isExternalExpressBackend =
    aiBackendName === "ollama" ||
    aiBackendName === "lmstudio" ||
    aiActiveBackend === "ollama" ||
    aiActiveBackend === "lmstudio";
  const expressGateKey = isExternalExpressBackend ? "2b" : aiModelKey;
  const isExpressAllowed = isExpressModelAllowed(expressGateKey);
  const expressRunOptions = isExternalExpressBackend
    ? {}
    : { modelKey: aiModelKey };

  // Header readout for the active engine. Empty hides the button.
  const engineTierLabel = formatEngineTierLabel({
    configured: aiConfigured,
    backend: aiBackendName,
    modelKey: aiModelKey,
    activeBackend: aiActiveBackend,
    device: aiDevice,
  });

  function openRightPanelForExpress() {
    if (focusMode) {
      openRightPeek();
      return;
    }
    setRightPanelOpen(true);
    if (rightAutoCollapsed) setRightRailOpen(true);
    try {
      localStorage.setItem(rightPanelKey, "true");
    } catch {
      // Storage full. Keep the open panel for this session.
    }
  }

  // Open Express in English. Always use the right panel drawer.
  // With a short selection: open the card and wait for a tone pick.
  // With no selection: open paste mode. Over-limit and Light never call the model.
  function openExpress() {
    if (!editor) {
      return;
    }
    if (!aiConfigured) {
      openEngineSettings();
      return;
    }
    if (deepRunningRef.current) {
      cancelDeepProofread();
    }
    const { from, to } = editor.state.selection;
    const hasSelection = from !== to;
    const text = hasSelection
      ? editor.state.doc.textBetween(from, to, " ")
      : "";
    setActiveTool(EXPRESS_TOOL_NAME);
    openRightPanelForExpress();
    const mode = resolveExpressEntry({
      text,
      isModelAllowed: isExpressAllowed,
    });
    if (mode === "run") {
      setExpressRange({ from, to });
      setExpressOverLimit(false);
      setExpressPendingText(text);
      express.cancel();
      express.clear();
      return;
    }
    setExpressRange(hasSelection ? { from, to } : null);
    setExpressOverLimit(text.length > EXPRESS_MAX_CHARS);
    setExpressPendingText(null);
    // Light, paste, and over-limit never call the model from here.
    // The card shows the Light note via isModelAllowed.
    express.cancel();
    express.clear();
  }

  function dismissExpress() {
    express.cancel();
    express.clear();
    setExpressRange(null);
    setExpressOverLimit(false);
    setExpressPendingText(null);
    setActiveTool("");
  }

  // Tone pick. Switch the active tone. Start the first run when a selection is pending.
  function handleExpressToneChange(tone) {
    express.setActiveTone(tone);
    if (
      !expressPendingText ||
      express.result ||
      express.status === "warming" ||
      express.status === "working" ||
      !isExpressAllowed
    ) {
      return;
    }
    express.runExpress(expressPendingText, { ...expressRunOptions, tone });
  }

  // Replace the express snapshot range in one step. Undo restores it.
  function replaceExpressRange(text) {
    if (!editor || !expressRange || !text) {
      return;
    }
    const ok = replaceExpressRangeInEditor(editor, expressRange, text);
    if (!ok) {
      return;
    }
    express.clear();
    setExpressRange(null);
    setExpressOverLimit(false);
    setExpressPendingText(null);
    setActiveTool("");
    // Replace was clicked in the card. That click steals focus, then the
    // card unmounts. Refocus so Ctrl+Z hits the editor history again.
    queueMicrotask(() => {
      requestAnimationFrame(() => {
        if (editor && !editor.isDestroyed) {
          editor.commands.focus();
        }
      });
    });
  }

  // Open Settings on the Lex's Engine tab. Direct path to a model.
  // The setup wizard opens on its own at first launch.
  function openEngineSettings() {
    setSettingsFocusKey("lex-engine-section");
    setSettingsOpen(true);
  }

  function handleAutoRecheckChange(next) {
    const value = Boolean(next);
    setAutoRecheck(value);
    try {
      localStorage.setItem("lexicon:deepAutoRecheck", String(value));
    } catch {
      // Storage full. Keep the toggle for this session.
    }
  }

  function handleProofreadAutoRecheckChange(next) {
    const value = Boolean(next);
    setProofreadAutoRecheck(value);
    try {
      localStorage.setItem("lexicon:proofreadAutoRecheck", String(value));
    } catch {
      // Storage full. Keep the toggle for this session.
    }
  }

  function handleContinueLengthChange(next) {
    const value =
      next === "sentence" || next === "paragraph" ? next : "auto";
    setContinueLength(value);
    try {
      localStorage.setItem(CONTINUE_LENGTH_KEY, String(value));
    } catch {
      // Storage full. Keep the choice for this session.
    }
  }

  function handleContinueAutoChange(next) {
    const value = Boolean(next);
    setContinueAuto(value);
    try {
      localStorage.setItem(CONTINUE_AUTO_KEY, String(value));
    } catch {
      // Storage full. Keep the toggle for this session.
    }
    if (!value && continueIdleRef.current) {
      clearTimeout(continueIdleRef.current);
      continueIdleRef.current = null;
    }
  }

  function handleContinueIdleSecondsChange(next) {
    const value = snapContinueIdleSeconds(next);
    setContinueIdleSeconds(value);
    try {
      localStorage.setItem(CONTINUE_IDLE_KEY, String(value));
    } catch {
      // Storage full. Keep the choice for this session.
    }
  }

  function handleContinueTemperatureChange(next) {
    const value = CONTINUE_TEMPERATURE_PRESETS.includes(next)
      ? next
      : CONTINUE_TEMPERATURE_DEFAULT;
    setContinueTemperature(value);
    try {
      localStorage.setItem(CONTINUE_TEMPERATURE_KEY, String(value));
    } catch {
      // Storage full. Keep the choice for this session.
    }
  }

  function handleToolClick(name) {
    // Continue is fire-and-forget ghost text, not a panel tool.
    if (name === CONTINUE_TOOL_NAME) {
      requestContinue();
      return;
    }
    const nextTool = activeTool === name ? "" : name;
    setActiveTool(nextTool);
    const leavingProofread = activeTool === "Proofread" && nextTool !== "Proofread";
    const leavingDeep =
      activeTool === DEEP_PROOFREAD_TOOL && nextTool !== DEEP_PROOFREAD_TOOL;
    const leavingExpress =
      activeTool === EXPRESS_TOOL_NAME && nextTool !== EXPRESS_TOOL_NAME;
    if (leavingExpress) {
      express.cancel();
      express.clear();
      setExpressRange(null);
      setExpressOverLimit(false);
      setExpressPendingText(null);
    }
    if (leavingProofread || leavingDeep) {
      if (checkTimer.current) {
        clearTimeout(checkTimer.current);
        checkTimer.current = null;
      }
      grammarRunRef.current?.invalidate();
      setChecking(false);
      if (leavingDeep) {
        cancelDeepProofread();
        setDeepMatches([]);
        deepMatchesRef.current = [];
        setDeepProgress(null);
        setDeepError("");
        setDeepWarning("");
      }
      if (leavingProofread) {
        setGrammarMatches([]);
      }
      setActiveErrorId(null);
      activeErrorRef.current = null;
      setHoveredError(null);
      if (editor) {
        clearGrammarDecorations(editor);
      }
    }
    if (name === "Proofread") {
      if (nextTool === "Proofread") {
        runGrammarCheck(false, null, true);
      }
      return;
    }
    if (name === DEEP_PROOFREAD_TOOL) {
      if (nextTool === DEEP_PROOFREAD_TOOL) {
        runDeepProofread();
      }
      return;
    }
    if (name === EXPRESS_TOOL_NAME) {
      if (nextTool === EXPRESS_TOOL_NAME) {
        openExpress();
      } else {
        express.cancel();
        express.clear();
        setExpressRange(null);
        setExpressOverLimit(false);
        setExpressPendingText(null);
      }
      return;
    }
    if (!isAiTool(name)) {
      return;
    }
    if (!aiConfigured) {
      openEngineSettings();
      return;
    }
    // Clicking the already-active AI tool again cancels an in-progress run
    if (nextTool === "") {
      if (transformRunningRef.current) {
        cancelTransform();
      } else {
        setTransformResults([]);
        setTransformProgress(null);
      }
      return;
    }
    runAiTool(name);
  }

  function windowBlock(block) {
    // A block larger than the budget (e.g. a wall-of-text paragraph) can't be
    // split by paragraph, so cut it into fixed character windows within its
    // real range. Ranges stay valid for Apply.
    const maxChars = TRANSFORM_CHUNK_BUDGET * 4;
    const out = [];
    for (let start = 0; start < block.text.length; start += maxChars) {
      const end = Math.min(start + maxChars, block.text.length);
      out.push({
        from: block.from + start,
        to: block.from + end,
        text: block.text.slice(start, end),
        tokens: Math.ceil((end - start) / 4),
      });
    }
    return out;
  }

  function buildChunks() {
    const blocks = [];
    editor.state.doc.forEach((node, pos) => {
      const text = node.textContent;
      if (!text.trim()) {
        return;
      }
      blocks.push({ from: pos, to: pos + node.nodeSize, text });
    });
    const estimate = (t) => Math.ceil(t.length / 4);
    const chunks = [];
    let current = null;
    const pushCurrent = () => {
      if (!current) {
        return;
      }
      // Window any oversized chunk (covers a lone large block too — the
      // single-block case the naive loop missed).
      if (current.tokens > TRANSFORM_CHUNK_BUDGET) {
        chunks.push(...windowBlock(current));
      } else {
        chunks.push(current);
      }
      current = null;
    };
    for (const block of blocks) {
      const tokens = estimate(block.text);
      if (current && current.tokens + tokens > TRANSFORM_CHUNK_BUDGET) {
        pushCurrent();
      }
      if (!current) {
        if (tokens > TRANSFORM_CHUNK_BUDGET) {
          // Oversized on its own — window it directly instead of buffering.
          chunks.push(...windowBlock(block));
          continue;
        }
        current = { from: block.from, to: block.to, text: block.text, tokens };
        continue;
      }
      current.to = block.to;
      current.text += "\n\n" + block.text;
      current.tokens += tokens;
    }
    pushCurrent();
    return chunks;
  }

  // Continue: ghost suggestion at the cursor. Fire and forget; the
  // suggestion renders once the model answers and the doc is unchanged.
  // A ghost never survives an edit because onUpdate retires it below.
  // Auto invocations stay silent when AI is missing; manual ones route
  // to setup like other AI tools.
  async function requestContinue({ auto = false } = {}) {
    if (!editor) {
      return;
    }
    if (continueIdleRef.current) {
      clearTimeout(continueIdleRef.current);
      continueIdleRef.current = null;
    }
    hideDismissedContinue();
    if (!aiConfiguredRef.current) {
      if (!auto) {
        openEngineSettings();
      }
      return;
    }
    const { to } = editor.state.selection;
    continueDocPosRef.current = to;
    const fullText = editor.getText();
    const out = await continuerRef.current.request({
      fullText,
      pos: to,
      language,
      length: continueLength,
      temperature: continueTemperature,
    });
    if (!out || !editor) {
      if (!auto && editor) {
        const failure = continuerRef.current.lastFailureRef?.current;
        if (failure && failure.reason !== "aborted" && failure.message) {
          showContinueNotice(
            failure.message,
            failure.reason === "error" ? "error" : "info",
          );
        }
      }
      return;
    }
    if (editor.getText() !== out.snapshotText) {
      if (!auto) {
        showContinueNotice(
          "Document changed while Continue was running.",
          "info",
        );
      }
      return;
    }
    const logged = !auto;
    if (logged) {
      logContinueHistory({
        context: out.context,
        text: out.text,
        pos: continueDocPosRef.current,
      });
    }
    continueGhostSnapshotRef.current = {
      pos: continueDocPosRef.current,
      text: out.text,
      snapshotText: out.snapshotText,
      context: out.context,
      logged,
    };
    editor.commands.setContinueSuggestion({
      pos: continueDocPosRef.current,
      text: out.text,
    });
    // Sidebar Continue leaves DOM focus on the button. Tab/Escape only reach
    // ContinueGhost while .ProseMirror is focused. view.focus() restores that
    // without a selection change — a click would fire selectionSet and clear
    // the ghost.
    editor.view.focus();
  }
  requestContinueRef.current = requestContinue;

  function handleRestoreDismissedContinue() {
    if (hasBlockingModalOpen) {
      hideDismissedContinue();
      return;
    }
    const saved = dismissedContinue;
    if (!editor || !saved || editor.getText() !== saved.snapshotText) {
      hideDismissedContinue();
      return;
    }
    const docSize = editor.state.doc.content.size;
    const clampedPos = Math.max(0, Math.min(saved.pos, docSize));
    continueGhostSnapshotRef.current = {
      pos: clampedPos,
      text: saved.text,
      snapshotText: saved.snapshotText,
      context: saved.context,
      logged: saved.logged,
    };
    hideDismissedContinue();
    restoreContinueSuggestion(editor.view, {
      pos: clampedPos,
      text: saved.text,
    });
    if (continueGhostSnapshotRef.current) {
      continueGhostSnapshotRef.current.pos =
        continueGhostKey.getState(editor.state)?.pos ?? clampedPos;
    }
    editor.view.focus();
  }

  // Idle auto continue: after a pause in typing, suggest onward text.
  // Each edit reschedules; manual runs and dismissals cancel the wait.
  function scheduleContinueIdle(targetEditor) {
    if (continueIdleRef.current) {
      clearTimeout(continueIdleRef.current);
      continueIdleRef.current = null;
    }
    if (!continueAutoRef.current || !aiConfiguredRef.current) {
      return;
    }
    const liveEditor = targetEditor || editor;
    if (!liveEditor || liveEditor.isDestroyed) {
      return;
    }
    continueIdleRef.current = setTimeout(() => {
      continueIdleRef.current = null;
      const active = continuerRef.current;
      if (
        !active ||
        active.suggestion ||
        active.status === "working" ||
        active.status === "warming"
      ) {
        return;
      }
      if (!editor || editor.isDestroyed || !editor.getText().trim()) {
        return;
      }
      requestContinueRef.current({ auto: true });
    }, loadContinueIdleSeconds() * 1000);
  }

  // Expand: selection-scoped elaboration through the card flow.
  // Bare cursor falls back to the current paragraph so the shortcut
  // and slash entry always have something to work with.
  function expandSelection() {
    if (!editor) {
      return;
    }
    if (!aiConfigured) {
      openEngineSettings();
      return;
    }
    const { from, to } = editor.state.selection;
    if (from === to) {
      const $from = editor.state.selection.$from;
      const parent = $from.parent;
      if (!parent.isTextblock || !parent.textContent.trim()) {
        return;
      }
      editor
        .chain()
        .focus()
        .setTextSelection({ from: $from.start(), to: $from.end() })
        .run();
    }
    setActiveTool(EXPAND_TOOL_NAME);
    runAiTool(EXPAND_TOOL_NAME);
  }

  async function runAiTool(name) {
    if (!editor) {
      return;
    }
    if (deepRunningRef.current) {
      cancelDeepProofread();
    }
    const { from, to } = editor.state.selection;
    const hasSelection = from !== to;
    const prompt = promptForTool(name, language);
    if (!prompt) {
      return;
    }
    // Selection-scoped: single transform over the selection (bounded).
    if (hasSelection) {
      const sourceText = editor.state.doc.textBetween(from, to, " ");
      if (!sourceText.trim()) {
        return;
      }
      // Collapse selection so this range is consumed for this run,
      // preventing subsequent runs from silently reusing it when
      // the user has nothing selected.
      editor.commands.setTextSelection({ from: to, to });
      transformRunningRef.current = true;
      setTransformRunning(true);
      setTransformResults([]);
      setTransformProgress(null);
      const temperature =
        name === EXPAND_TOOL_NAME
          ? continueTemperatureValue(continueTemperature)
          : getToolTemperature(name);
      const result = await runTransform({
        prompt,
        text: sourceText,
        temperature,
      });
      if (result == null) {
        transformRunningRef.current = false;
        setTransformRunning(false);
        return;
      }
      setTransformResults([
        {
          tool: name,
          text: result,
          sourceText,
          from,
          to,
          part: 1,
          total: 1,
          isSelection: true,
        },
      ]);
      transformRunningRef.current = false;
      setTransformRunning(false);
      setTransformHistory((prev) => {
        const entry = {
          id: Date.now(),
          type: "transform",
          tool: name,
          sourceText: editor.state.doc.textBetween(from, to, " "),
          resultText: result,
          from,
          to,
          timestamp: Date.now(),
        };
        return capHistory(prev, entry, MAX_HISTORY_ITEMS);
      });
      return;
    }
    // Whole-doc: chunk if it exceeds the single-shot budget, else one card.
    const fullText = editor.getText();
    if (!fullText.trim()) {
      return;
    }
    const inputTokens = Math.ceil(fullText.length / 4);
    let chunks;
    if (inputTokens <= TRANSFORM_INPUT_BUDGET) {
      chunks = [{ from: 0, to: editor.state.doc.content.size, text: fullText }];
    } else {
      chunks = buildChunks();
    }
    const total = chunks.length;
    const runId = ++runIdRef.current;
    transformRunningRef.current = true;
    setTransformRunning(true);
    cancelTransformRef.current = false;
    editor.setEditable(false);
    setTransformResults([]);
    setTransformProgress({ current: 0, total });
    let aborted = false;
    const loopCards = [];
    for (let i = 0; i < total; i++) {
      if (cancelTransformRef.current || runIdRef.current !== runId) {
        aborted = true;
        break;
      }
      setTransformProgress({ current: i + 1, total });
      const chunk = chunks[i];
      const temperature =
        name === EXPAND_TOOL_NAME
          ? continueTemperatureValue(continueTemperature)
          : getToolTemperature(name);
      const result = await runTransform({
        prompt,
        text: chunk.text,
        temperature,
      });
      if (runIdRef.current !== runId) {
        aborted = true;
        break;
      }
      if (result == null) {
        // Errored/aborted — useTransform holds the error; stop the sequence.
        aborted = true;
        break;
      }
      const card = {
        tool: name,
        text: result,
        sourceText: chunk.text,
        from: chunk.from,
        to: chunk.to,
        part: i + 1,
        total,
        isSelection: false,
      };
      loopCards.push(card);
      setTransformResults((prev) => [...prev, card]);
    }
    transformRunningRef.current = false;
    setTransformRunning(false);
    editor.setEditable(true);
    setTransformProgress(null);
    if (!aborted && loopCards.length > 0) {
      const allText = loopCards.map((r) => r.text).join("\n\n");
      setTransformHistory((prev) => {
        const entry = {
          id: Date.now(),
          type: "transform",
          tool: name,
          sourceText: fullText || editor.getText(),
          resultText: allText,
          from: loopCards[0].from,
          to: loopCards[loopCards.length - 1].to,
          timestamp: Date.now(),
        };
        return capHistory(prev, entry, MAX_HISTORY_ITEMS);
      });
    }
    if (aborted && runIdRef.current === runId) {
      // Cancel or error: clear the panel (per design — no partial cards kept).
      // Guarded by runId so a stale loop waking after a newer run started can
      // never clobber the new run's state.
      setTransformResults([]);
    }
  }

  function cancelTransform() {
    cancelTransformRef.current = true;
    // Invalidate this run so its async loop tears down instead of interfering
    // with a run that may start next. Bump runId and abort the in-flight fetch
    // so the awaiting runTransform rejects fast (client-side cancel is instant
    // even though the backend finishes its current chunk quietly).
    runIdRef.current += 1;
    abortTransform();
    transformRunningRef.current = false;
    setTransformRunning(false);
    editor?.setEditable(true);
    setTransformResults([]);
    setTransformProgress(null);
  }

  function normalizeTableCells(html) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    doc.querySelectorAll("th, td").forEach((cell) => {
      const hasBlock = cell.querySelector(
        "p, div, ul, ol, blockquote, pre, h1, h2, h3, h4, h5, h6"
      );
      if (!hasBlock) {
        const para = doc.createElement("p");
        para.innerHTML = cell.innerHTML;
        cell.innerHTML = "";
        cell.appendChild(para);
      }
    });
    return doc.body.innerHTML;
  }

  function toTransformHtml(rawText) {
    let html = marked.parse(rawText);
    if (/<table/i.test(html)) {
      html = normalizeTableCells(html);
    }
    return html;
  }

  function promptStaleTransformInsert(resolved, html, onInserted = null) {
    const isAmbiguous = resolved.status === "ambiguous";
    setConfirmConfig({
      title: isAmbiguous
        ? "Multiple Matches Found"
        : "Original Passage Not Found",
      message: isAmbiguous
        ? `The original text appears ${resolved.matchCount} times in this draft, so Lexicon cannot tell which copy to replace. Insert this result at the current cursor position instead?`
        : "The original passage has changed or been removed since this generation was created. Insert this result at the current cursor position instead?",
      confirmLabel: "Insert at Cursor",
      cancelLabel: "Cancel",
      variant: "warning",
      onConfirm: () => {
        editor.chain().focus().insertContent(html).run();
        onInserted?.();
      },
    });
  }

  function applyTransformResult(card, mode = "replace") {
    if (!editor || !card || typeof card.text !== "string") {
      return;
    }
    const { from, to, text, sourceText } = card;
    const html = toTransformHtml(text);
    // Later cards hold pre-edit ranges. Measure the real doc delta so
    // the next apply lands instead of writing into shifted text.
    const before = editor.state.doc.content.size;
    let insertBoundary = 0;
    if (mode === "top") {
      editor.chain().focus().insertContentAt(0, html + "<p></p>").run();
    } else {
      const resolved = resolveTransformRange(editor.state.doc, {
        from,
        to,
        sourceText,
      });
      if (resolved.status === "missing" || resolved.status === "ambiguous") {
        promptStaleTransformInsert(resolved, html, () =>
          dismissTransformResult(card)
        );
        return;
      }
      insertBoundary = resolved.to;
      if (mode === "below") {
        editor
          .chain()
          .focus()
          .insertContentAt(resolved.to, "<p></p>" + html)
          .run();
      } else {
        editor
          .chain()
          .focus()
          .insertContentAt({ from: resolved.from, to: resolved.to }, html)
          .run();
      }
    }
    const delta = editor.state.doc.content.size - before;
    setTransformResults((prev) => {
      const next = shiftTransformCards(prev, card, delta, insertBoundary);
      if (next.length === 0) {
        setActiveTool("");
      }
      return next;
    });
  }

  function dismissTransformResult(card = null) {
    setTransformResults((prev) => {
      const next = card ? removeTransformCard(prev, card) : [];
      if (next.length === 0) {
        setActiveTool("");
      }
      return next;
    });
    setTransformProgress(null);
  }

  function triggerProofread() {
    setActiveTool("Proofread");
    setUserResolvedAll(false);
    runGrammarCheck(false, null, true);
    // Snapshot the current draft before running a check.
    if (editor) {
      const html = editor.getHTML();
      const text = editor.getText();
      if (html !== lastSnapshotHtmlRef.current) {
        lastSnapshotHtmlRef.current = html;
        const words = text.trim() ? text.trim().split(/\s+/).length : 0;
        setDocumentHistory((prev) => {
          const entry = {
            id: Date.now(),
            type: "draft",
            html,
            text,
            timestamp: Date.now(),
            wordCount: words,
            charCount: text.length,
          };
          return capHistory(prev, entry, MAX_HISTORY_ITEMS);
        });
      }
    }
  }

  proofreadRef.current = triggerProofread;

  // Reactive grammar sync while Proofread is active.
  // 300-400ms is the sweet spot
  const GRAMMAR_DEBOUNCE_MS = 350;
  function scheduleCheck(immediate = false) {
    if (proofreadApplyRef.current) {
      return;
    }
    const toolActive = activeToolRef.current === "Proofread";
    const textUnchanged = Boolean(
      toolActive &&
        editor &&
        !checkTimer.current &&
        buildTextWithMap(editor.state.doc).text === grammarSnapshotRef.current,
    );
    const plan = planProofreadCheck({
      toolActive,
      autoRecheck: proofreadAutoRecheckRef.current,
      immediate,
      textUnchanged,
    });
    if (plan === "ignore") {
      return;
    }
    if (checkTimer.current) {
      clearTimeout(checkTimer.current);
      checkTimer.current = null;
    }
    grammarRunRef.current?.invalidate();
    if (
      grammarMatches.length > 0 ||
      matchesRef.current.length > 0 ||
      activeErrorId != null
    ) {
      matchesRef.current = [];
      setGrammarMatches([]);
      setActiveErrorId(null);
      activeErrorRef.current = null;
      setHoveredError(null);
      if (editor) {
        clearGrammarDecorations(editor);
      }
    }
    if (plan === "clear-only") {
      if (editor) {
        clearGrammarDecorations(editor);
      }
      grammarSnapshotRef.current = "";
      activeToolRef.current = "";
      setActiveTool("");
      setChecking(false);
      return;
    }
    if (plan === "run-now") {
      runGrammarCheck(true);
      return;
    }
    checkTimer.current = setTimeout(() => {
      checkTimer.current = null;
      runGrammarCheck(true);
    }, GRAMMAR_DEBOUNCE_MS);
  }

  scheduleCheckRef.current = scheduleCheck;

  const emptyDoc = docText.trim().length === 0;
  const totalWords = emptyDoc ? 0 : docText.trim().split(/\s+/).length;
  const lexStatus = resolveLexStatus({
    activeTool,
    checking,
    grammarMatches,
    backendOffline,
    backendError,
    transformRunning,
    transformStatus,
    transformError,
    aiConfigured,
    hasContent: !emptyDoc,
    deepMatches,
    deepRunning,
    deepError,
  });
  const lexStatusLabel = lexStatusMessage(lexStatus, {
    activeTool,
    issueCount: activeTool === DEEP_PROOFREAD_TOOL ? deepMatches.length : grammarMatches.length,
    aiConfigured,
  });
  const errorMatches = grammarMatches.filter(
    (m) => m.category !== "Prose Style"
  );
  const errorRatio = totalWords > 0 ? errorMatches.length / totalWords : 0;
  const clarityScore =
    emptyDoc || backendOffline
      ? null
      : Math.max(0, Math.min(100, Math.round(100 - errorRatio * 100 * 12)));

  function clarityGrade(score) {
    if (score >= 95) return "EXCELLENT";
    if (score >= 85) return "GREAT";
    if (score >= 65) return "GOOD";
    if (score >= 40) return "FAIR";
    return "NEEDS IMPROVEMENT";
  }

  const clarityDensity = emptyDoc
    ? null
    : errorRatio <= 0.02
      ? "error density low"
      : errorRatio <= 0.06
        ? "error density moderate"
        : "error density high";

  const clarityGradeLabel =
    clarityScore == null ? null : clarityGrade(clarityScore);

  const dimmed = focusMode && editorFocused && grammarMatches.length === 0;
  const panelDim =
    "transition-opacity duration-700 ease-in-out " +
    (dimmed ? "opacity-[0.02] hover:opacity-100" : "opacity-100");

  const leftOpen = leftAutoCollapsed ? leftRailOpen : leftPanelOpen;
  const rightOpen = rightAutoCollapsed ? rightRailOpen : rightPanelOpen;
  const leftVisible = focusMode ? leftPeek : leftOpen;
  const rightVisible = focusMode ? rightPeek : rightOpen;
  const leftPanelRef = useRef(null);
  const rightPanelRef = useRef(null);
  const leftWidthRef = useRef(leftWidth);
  leftWidthRef.current = leftWidth;
  const rightWidthRef = useRef(rightWidth);
  rightWidthRef.current = rightWidth;
  const leftAnimRef = useRef(null);
  const rightAnimRef = useRef(null);
  const playSlide = (animRef, el, marginProp, toTransform, toMargin) => {
    const cs = getComputedStyle(el);
    const fromTransform = cs.transform;
    const fromMargin = cs[marginProp];
    if (animRef.current) animRef.current.cancel();
    const anim = el.animate(
      [
        { transform: fromTransform, [marginProp]: fromMargin },
        { transform: toTransform, [marginProp]: toMargin },
      ],
      { duration: 300, easing: "ease-out", fill: "forwards" }
    );
    animRef.current = anim;
  };
  useLayoutEffect(() => {
    const el = leftPanelRef.current;
    if (!el) return;
    const w = leftWidthRef.current;
    playSlide(
      leftAnimRef,
      el,
      "marginLeft",
      leftVisible ? "translateX(0px)" : `translateX(-${w}px)`,
      leftVisible ? "0px" : `-${w}px`
    );
  }, [leftVisible]);
  useLayoutEffect(() => {
    const el = rightPanelRef.current;
    if (!el) return;
    const w = rightWidthRef.current;
    playSlide(
      rightAnimRef,
      el,
      "marginRight",
      rightVisible ? "translateX(0px)" : `translateX(${w}px)`,
      rightVisible ? "0px" : `-${w}px`
    );
  }, [rightVisible]);

  function handleRestoreDraft(draft) {
    if (!editor || !draft) return;
    setConfirmConfig({
      title: "Restore Draft Snapshot?",
      message:
        "Restoring this draft snapshot will replace your current document text. Do you want to continue?",
      confirmLabel: "Restore Draft",
      variant: "warning",
      onConfirm: () => {
        try {
          userEditedDocRef.current = true;
          editor.commands.setContent(draft.html);
          persistDocumentDraft(draft.html);
          setDocText(draft.text ?? editor.getText());
        } catch (error) {
          console.warn("Could not restore draft snapshot:", error);
          setStorageWarningSlot(
            "draft",
            "Could not restore this draft snapshot because its saved content is invalid. Your current document was not changed."
          );
        }
      },
    });
  }

  function handleReapplyTransform(entry) {
    if (!editor || !entry || typeof entry.resultText !== "string") return;
    if (entry.tool === CONTINUE_TOOL_NAME || entry.mode === "insert") {
      if (!entry.resultText) return;
      const insertPos = resolveTextblockPos(
        editor.state.doc,
        editor.state.selection.to,
      );
      const textToInsert = ensureLeadingSpace(
        editor.state.doc,
        insertPos,
        entry.resultText,
      );
      editor.view.dispatch(
        editor.state.tr.insertText(textToInsert, insertPos).scrollIntoView(),
      );
      editor.view.focus();
      return;
    }
    const html = toTransformHtml(entry.resultText);
    const resolved = resolveTransformRange(editor.state.doc, {
      from: entry.from,
      to: entry.to,
      sourceText: entry.sourceText,
    });
    if (resolved.status === "exact" || resolved.status === "relocated") {
      editor
        .chain()
        .focus()
        .insertContentAt({ from: resolved.from, to: resolved.to }, html)
        .run();
      return;
    }
    promptStaleTransformInsert(resolved, html);
  }

  function handleManualSave() {
    if (!editor) return;
    const html = editor.getHTML();
    const text = editor.getText();
    if (html === lastSnapshotHtmlRef.current) return;
    lastSnapshotHtmlRef.current = html;
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;
    setDocumentHistory((prev) => {
      const entry = {
        id: Date.now(),
        type: "draft",
        html,
        text,
        timestamp: Date.now(),
        wordCount: words,
        charCount: text.length,
      };
      return capHistory(prev, entry, MAX_HISTORY_ITEMS);
    });
  }

  function handleToggleDraftLock(id) {
    setDocumentHistory((prev) =>
      toggleHistoryLock(prev, id, MAX_LOCKED_HISTORY_ITEMS).list
    );
  }

  function handleToggleTransformLock(id) {
    setTransformHistory((prev) =>
      toggleHistoryLock(prev, id, MAX_LOCKED_HISTORY_ITEMS).list
    );
  }

  function handleClearDrafts() {
    historyClearedBeforeHydrateRef.current = true;
    setDocumentHistory((prev) => prev.filter((d) => d.locked));
  }

  function handleClearTransforms() {
    transformHistoryClearedBeforeHydrateRef.current = true;
    setTransformHistory((prev) => prev.filter((t) => t.locked));
  }

  // Surround color for the paper texture: the whole app shell background
  // (header, side panels, editor gutters) tints to match the texture's
  // surroundColor. The page color itself is applied by Editor.jsx.
  const shellTexture =
    PAPER_TEXTURES.find((t) => t.id === paperTexture) ?? PAPER_TEXTURES[0];

  // Tiptap mounts slash-command suggestions outside the React shell.
  // Copy the active paper colors to <body>.
  // This allows the popup to use the selected paper texture.
  useEffect(() => {
    document.body.dataset.paperTexture = shellTexture.id;
    document.body.style.setProperty("--lex-page-color", shellTexture.pageColor);
    document.body.style.setProperty(
      "--lex-surround-color",
      shellTexture.surroundColor,
    );

    return () => {
      delete document.body.dataset.paperTexture;
      document.body.style.removeProperty("--lex-page-color");
      document.body.style.removeProperty("--lex-surround-color");
    };
  }, [shellTexture]);

  return (
    <div
      className="lex-app-shell flex flex-col h-screen overflow-hidden bg-canvas text-ink"
      data-paper-texture={shellTexture.id}
      style={{
        backgroundColor: shellTexture.surroundColor,
        "--lex-page-color": shellTexture.pageColor,
        "--lex-surround-color": shellTexture.surroundColor,
      }}
    >
      <header className="lex-no-print flex items-center justify-between px-6 h-14 border-b border-hairline">
        <div className="leading-tight">
          <span className="block font-serif text-lg tracking-tight">
            Lexicon
          </span>
          <div className="flex items-center gap-2">
            <span className="block font-mono text-[10px] uppercase tracking-[0.08em] text-muted">
              {APP_VERSION}
            </span>
            {["available", "installing"].includes(updateState.status) &&
              !updateState.dismissed && (
                <UpdateBanner
                  status={updateState.status}
                  progress={updateState.progress}
                  update={updateState.update}
                  onClick={() => setUpdateModalOpen(true)}
                />
              )}
          </div>
        </div>
        <div className="flex items-center gap-3">
          <ImportExportMenu
            editor={editor}
            onRequestConfirm={setConfirmConfig}
            onOpenTemplates={() => setTemplateGalleryOpen(true)}
            grammarMatches={grammarMatches}
          />
          <button
            type="button"
            onClick={() => handleFocusModeChange(!focusMode)}
            className={
              "rounded p-1.5 transition-colors " +
              (focusMode
                ? "bg-accent/15 text-accent hover:bg-accent/25"
                : "text-muted hover:bg-hairline/60 hover:text-ink")
            }
            aria-label={focusMode ? "Exit focus" : "Enter focus"}
            title={focusMode ? "Exit focus" : "Enter focus"}
          >
            {focusMode ? (
              <ArrowsIn size={16} weight="bold" />
            ) : (
              <ArrowsOut size={16} weight="bold" />
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              setSettingsFocusKey("language");
              setSettingsOpen(true);
            }}
            className="rounded px-2 py-1.5 font-mono text-[10px] uppercase tracking-widest text-muted transition-colors hover:text-ink"
            aria-label="Open language settings"
          >
            {language}
          </button>
          {engineTierLabel && (
            <button
              type="button"
              onClick={openEngineSettings}
              className="rounded px-2 py-1.5 font-mono text-[10px] uppercase tracking-widest text-muted transition-colors hover:text-ink"
              aria-label="Lex's Engine settings"
              title="Lex's Engine — open AI settings"
            >
              {engineTierLabel}
            </button>
          )}
        </div>
      </header>

      <main className="relative flex flex-1 min-h-0 overflow-x-hidden">
        <div
          ref={leftPanelRef}
          style={{ width: leftWidth }}
          className={
            "lex-no-print relative shrink-0 overflow-hidden border-r border-hairline transition-opacity duration-200 " +
            (leftVisible ? " " + panelDim : "") +
            (aboutToCollapse === "left" ? " opacity-70" : "")
          }
          onMouseEnter={() => focusMode && openLeftPeek()}
          onMouseLeave={() => focusMode && scheduleCloseLeft()}
        >
          <aside className="flex h-full w-full flex-col">
            {!focusMode && leftOpen && (
              <div
                onPointerDown={startResize("left")}
                className={
                  "absolute right-0 top-0 z-20 h-full w-1.5 cursor-ew-resize transition-all " +
                  (aboutToCollapse === "left"
                    ? "w-2.0 bg-amber-500/70 animate-pulse"
                    : resizing === "left"
                      ? "bg-accent/60"
                      : "bg-transparent hover:bg-accent/30")
                }
                title="Drag to resize"
              />
            )}
            <div className="flex items-center justify-between px-4 pt-4">
              <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-muted">
                Actions
              </p>
              <button
                type="button"
                onClick={handleCollapseLeft}
                className={
                  "rounded p-1 transition-colors hover:bg-hairline/60 " +
                  (aboutToCollapse === "left"
                    ? "text-amber-500"
                    : "text-muted hover:text-ink")
                }
                aria-label="Collapse left panel"
                title="Collapse panel"
              >
                <ArrowLineLeft size={14} weight="bold" />
              </button>
            </div>
            <div className="lex-scroll flex-1 overflow-y-auto px-4 pb-4 pt-3">
              <Toolbar
                editor={editor}
                activeTool={activeTool}
                onToolClick={handleToolClick}
                onAiSetup={openEngineSettings}
                aiConfigured={aiConfigured}
                panelWidth={leftWidth}
                isMac={isMac}
                proofreadShortcut={shortcuts[SHORTCUT_IDS.TRIGGER_PROOFREAD]}
                isWarming={isWarming || express.isWarming}
                transformRunning={
                  transformRunning ||
                  express.status === "working" ||
                  express.status === "warming"
                }
                deepRunning={deepRunning}
                deepWarming={deepWarming}
                continueWorking={
                  continuer.status === "working" ||
                  continuer.status === "warming"
                }
              />
              {!aiConfigured && (
                <div className="mt-2 rounded-lg border border-dashed border-hairline bg-canvas px-3 py-2.5">
                  <p className="font-sans text-xs leading-snug text-muted">
                    AI tools aren&rsquo;t set up yet. Download a local model or
                    connect your Ollama or LM Studio server to enable Rewrite,
                    Tones, Summary and more.
                  </p>
                  <button
                    type="button"
                    onClick={openEngineSettings}
                    className="mt-2 rounded bg-pale-blue-text px-2.5 py-1 font-sans text-xs font-medium text-white transition-colors hover:bg-pale-blue-text/90"
                  >
                    Set up AI
                  </button>
                </div>
              )}
            </div>
            <div className="flex flex-col gap-1 border-t border-hairline p-4">
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="group flex items-center gap-2.5 rounded px-2 py-1.5 text-left text-sm text-muted transition-colors hover:bg-hairline/60 hover:text-ink"
                aria-label="Open settings"
              >
                <Gear
                  size={16}
                  weight="bold"
                  className="transition-transform duration-200 group-hover:rotate-45"
                />
                <span>Settings</span>
              </button>
            </div>
          </aside>
        </div>
        {/* Edge rail — always mounted (visibility toggled via classes, never
            unmounted) so clicking it doesn't remove a sibling DOM node in the
            same commit as the panel's class change, which would make Chromium
            skip the open transition. Click or (in Focus Mode) hover restores
            the panel. Always faintly visible + wider so users can discover it. */}
        <button
          type="button"
          tabIndex={leftVisible ? -1 : 0}
          onMouseEnter={() => focusMode && openLeftPeek()}
          onMouseLeave={() => focusMode && scheduleCloseLeft()}
          className={
            "lex-no-print group absolute left-0 top-0 z-10 flex h-full w-6 items-center justify-center bg-hairline/40 transition-colors hover:bg-hairline " +
            (leftVisible ? "pointer-events-none opacity-0" : "cursor-pointer")
          }
          onClick={handleRailLeftClick}
          aria-label="Show left panel"
          title="Show left panel"
        >
          <ArrowSquareRight
            size={14}
            weight="bold"
            className="text-muted transition-opacity group-hover:text-ink"
          />
        </button>

        <section className="relative flex flex-1 flex-col min-w-0 min-h-0 px-6 pt-4 pb-6">
          {storageWarning && (
            <div
              role="alert"
              className="lex-no-print mb-3 shrink-0 flex items-start justify-between gap-3 rounded-lg border border-pale-yellow bg-pale-yellow-bg px-3.5 py-2.5 text-xs text-amber-900 shadow-xs"
            >
              <div className="flex items-start gap-2">
                <Warning
                  size={16}
                  weight="bold"
                  className="mt-0.5 shrink-0 text-amber-700"
                />
                <p className="font-sans leading-snug">{storageWarning}</p>
              </div>
              <button
                type="button"
                onClick={() =>
                  setStorageWarnings({
                    draft: null,
                    documentHistory: null,
                    transformHistory: null,
                  })
                }
                className="shrink-0 rounded p-0.5 text-amber-800 transition-colors hover:bg-amber-200/60 hover:text-amber-950"
                aria-label="Dismiss storage warning"
              >
                <X size={14} weight="bold" />
              </button>
            </div>
          )}
          <div className="min-h-0 flex-1">
            <Editor
              editor={editor}
              fontSize={fontSize}
              lineSpacing={lineSpacing}
              editorWidth={editorWidth}
              typographyPreset={typographyPreset}
              paperTexture={paperTexture}
              readingMode={readingMode}
              clarityScore={clarityScore}
              clarityGrade={clarityGradeLabel}
              clarityDensity={clarityDensity}
              grammarMatches={grammarMatches}
              emptyDoc={emptyDoc}
              proofreadActive={activeTool === "Proofread"}
              toneResult={toneResult}
              onExpress={openExpress}
              onExpand={expandSelection}
            />
          </div>
          {transformRunning && (
            <div className="pointer-events-none absolute right-12 top-3 z-10">
              <div className="flex items-center gap-2.5 rounded-full border border-hairline bg-white/90 px-3 py-1.5 shadow-sm backdrop-blur">
                <p className="font-sans text-xs text-ink">
                  Editing is paused while Lex works.
                </p>
                <button
                  type="button"
                  onClick={() => handleToolClick(activeTool)}
                  className="pointer-events-auto rounded border border-hairline px-2 py-0.5 font-sans text-xs font-medium text-ink transition-colors hover:bg-hairline/60"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </section>
        <div
          ref={rightPanelRef}
          style={{ width: rightWidth }}
          className={
            "lex-no-print relative shrink-0 overflow-hidden border-l border-hairline transition-opacity duration-200 " +
            (rightVisible ? " " + panelDim : "") +
            (aboutToCollapse === "right" ? " opacity-70" : "")
          }
          onMouseEnter={() => focusMode && openRightPeek()}
          onMouseLeave={() => focusMode && scheduleCloseRight()}
        >
          <aside className="flex h-full w-full flex-col">
            {!focusMode && rightOpen && (
              <div
                onPointerDown={startResize("right")}
                className={
                  "absolute left-0 top-0 z-20 h-full w-1.5 cursor-ew-resize transition-all " +
                  (aboutToCollapse === "right"
                    ? "w-2.0 bg-amber-500/70 animate-pulse"
                    : resizing === "right"
                      ? "bg-accent/60"
                      : "bg-transparent hover:bg-accent/30")
                }
                title="Drag to resize"
              />
            )}
            <ReviewPanel
              editor={editor}
              selectedText={selectedText}
              activeTool={activeTool}
              grammarMatches={grammarMatches}
              checking={checking}
              backendOffline={backendOffline}
              backendError={backendError}
              lexStatus={lexStatus}
              lexStatusLabel={lexStatusLabel}
              onRetry={() => runGrammarCheck(false, null, true)}
              userResolvedAll={userResolvedAll}
              activeErrorId={activeErrorId}
              aboutToCollapse={aboutToCollapse === "right"}
              onApply={handleApplySuggestion}
              onDismiss={handleDismiss}
              onAcceptAll={handleAcceptAll}
              onDismissAll={handleDismissAll}
              onAddToDictionary={handleAddToDictionary}
              onLocate={handleLocate}
              onCollapse={handleCollapseRight}
              onAiRewrite={aiConfigured ? handleAiRewrite : null}
              onClear={() => {
                if (checkTimer.current) {
                  clearTimeout(checkTimer.current);
                  checkTimer.current = null;
                }
                grammarRunRef.current?.invalidate();
                cancelDeepProofread();
                express.cancel();
                express.clear();
                setExpressRange(null);
                setExpressOverLimit(false);
                setExpressPendingText(null);
                setActiveTool("");
                setChecking(false);
                setGrammarMatches([]);
                setDeepMatches([]);
                deepMatchesRef.current = [];
                setDeepProgress(null);
                setDeepError("");
                setDeepWarning("");
                setActiveErrorId(null);
                activeErrorRef.current = null;
                setHoveredError(null);
                setTransformResults([]);
                setTransformProgress(null);
                if (editor) {
                  clearGrammarDecorations(editor);
                }
              }}
              transformResults={transformResults}
              transformProgress={transformProgress}
              transformRunning={transformRunning}
              transformStatus={transformStatus}
              transformError={transformError}
              onApplyTransform={applyTransformResult}
              onDismissTransform={dismissTransformResult}
              onReviewTransform={setDiffCard}
              deepMatches={deepMatches}
              deepRunning={deepRunning}
              deepProgress={deepProgress}
              deepError={deepError}
              deepWarning={deepWarning}
              onCancelDeep={cancelDeepProofread}
              onRetryDeep={runDeepProofread}
              autoRecheck={autoRecheck}
              onToggleAutoRecheck={handleAutoRecheckChange}
              proofreadAutoRecheck={proofreadAutoRecheck}
              onToggleProofreadAutoRecheck={handleProofreadAutoRecheckChange}
              expressResult={express.result}
              expressActiveTone={express.activeTone}
              expressStatus={express.status}
              expressError={express.error}
              expressHasSelection={expressRange != null}
              expressIsOverLimit={expressOverLimit}
              expressIsModelAllowed={isExpressAllowed}
              onExpressToneChange={handleExpressToneChange}
              onExpressReplace={replaceExpressRange}
              onExpressRun={(pastedText, tone) => {
                const text = typeof pastedText === "string" ? pastedText.trim() : "";
                if (!text) {
                  return;
                }
                if (text.length > EXPRESS_MAX_CHARS) {
                  setExpressOverLimit(true);
                  return;
                }
                setExpressOverLimit(false);
                setExpressPendingText(null);
                express.runExpress(text, {
                  ...expressRunOptions,
                  tone: tone || express.activeTone,
                });
              }}
              onExpressDismiss={dismissExpress}
            />
          </aside>
        </div>
        {/* Edge rail — always mounted (visibility toggled via classes, never
            unmounted) so clicking it doesn't remove a sibling DOM node in the
            same commit as the panel's class change, which would make Chromium
            skip the open transition. Click or (in Focus Mode) hover restores
            the panel. Always faintly visible + wider so users can discover it. */}
        <button
          type="button"
          tabIndex={rightVisible ? -1 : 0}
          onMouseEnter={() => focusMode && openRightPeek()}
          onMouseLeave={() => focusMode && scheduleCloseRight()}
          className={
            "lex-no-print group absolute right-0 top-0 z-10 flex h-full w-6 items-center justify-center bg-hairline/40 transition-colors hover:bg-hairline " +
            (rightVisible ? "pointer-events-none opacity-0" : "cursor-pointer")
          }
          onClick={handleRailRightClick}
          aria-label="Show right panel"
          title="Show right panel"
        >
          <ArrowSquareLeft
            size={14}
            weight="bold"
            className="text-muted transition-opacity group-hover:text-ink"
          />
        </button>
      </main>

      {hoveredError && (
        <GrammarTooltip
          match={findVisibleMatch(hoveredError.id)}
          rect={hoveredError.rect}
          onApply={handleApplySuggestion}
          onDismiss={() => setHoveredError(null)}
        />
      )}

      {diffCard && (
        <DiffPopover
          tool={diffCard.tool}
          sourceText={diffCard.sourceText || ""}
          resultText={diffCard.text}
          onApply={() => {
            applyTransformResult(diffCard);
            setDiffCard(null);
          }}
          onDismiss={() => {
            dismissTransformResult(diffCard);
            setDiffCard(null);
          }}
          onClose={() => setDiffCard(null)}
        />
      )}

      <Suspense fallback={null}>
        <Settings
          open={settingsOpen}
          language={language}
          onLanguageChange={handleLanguageChange}
          fontSize={fontSize}
          onFontSizeChange={handleFontSizeChange}
          lineSpacing={lineSpacing}
          onLineSpacingChange={handleLineSpacingChange}
          editorWidth={editorWidth}
          onEditorWidthChange={handleEditorWidthChange}
          focusMode={focusMode}
          onFocusModeChange={handleFocusModeChange}
          proseScanEnabled={proseScanEnabled}
          onProseScanChange={handleProseScanChange}
          betaOptIn={betaOptIn}
          onBetaOptInChange={handleBetaOptInChange}
          docxAuthor={docxAuthor}
          onDocxAuthorChange={handleDocxAuthorChange}
          typographyPreset={typographyPreset}
          onTypographyPresetChange={handleTypographyPresetChange}
          paperTexture={paperTexture}
          onPaperTextureChange={handlePaperTextureChange}
          readingMode={readingMode}
          onReadingModeChange={handleReadingModeChange}
          shortcuts={shortcuts}
          onShortcutChange={handleShortcutChange}
          onResetShortcut={handleResetShortcut}
          onResetAllShortcuts={handleResetAllShortcuts}
          onResetDefaults={handleResetDefaults}
          onCheckForUpdates={() => runUpdateCheck()}
          updateState={updateState}
          onClose={() => {
            setSettingsOpen(false);
            setSettingsFocusKey(null);
          }}
          focusSettingKey={settingsFocusKey}
          onFocusSettingConsumed={() => setSettingsFocusKey(null)}
          initialAiStatus={aiStatusDetail}
          userDictionary={userDictionary}
          onAddWord={handleAddWordToDictionary}
          onRemoveWord={handleRemoveFromDictionary}
          documentHistory={documentHistory}
          transformHistory={transformHistory}
          autoDraftMode={autoDraftMode}
          onAutoDraftModeChange={setAutoDraftMode}
          onManualSave={handleManualSave}
          onRestoreDraft={handleRestoreDraft}
          onReapplyTransform={handleReapplyTransform}
          onToggleDraftLock={handleToggleDraftLock}
          onToggleTransformLock={handleToggleTransformLock}
          onClearDrafts={handleClearDrafts}
          onClearTransforms={handleClearTransforms}
          continueLength={continueLength}
          onContinueLengthChange={handleContinueLengthChange}
          continueAuto={continueAuto}
          onContinueAutoChange={handleContinueAutoChange}
          continueTemperature={continueTemperature}
          onContinueTemperatureChange={handleContinueTemperatureChange}
          continueIdleSeconds={continueIdleSeconds}
          onContinueIdleSecondsChange={handleContinueIdleSecondsChange}
          activeModelDownload={modelDownload}
          onActiveTabChange={setSettingsActiveTab}
          onStartModelDownload={handleStartModelDownload}
          onCancelModelDownload={handleCancelModelDownload}
        />
      </Suspense>

      {/* Active Download Docks Container (Bottom-Right Stack) */}
      {(() => {
        const showModelDock =
          (modelDownload.isDownloading ||
            modelDownload.isComplete ||
            Boolean(modelDownload.error)) &&
          !(settingsOpen && settingsActiveTab === "ai");
        const showGpuDock =
          (gpuDownload.isDownloading ||
            gpuDownload.isComplete ||
            Boolean(gpuDownload.error)) &&
          !(settingsOpen && settingsActiveTab === "hardware");

        if (!showModelDock && !showGpuDock) return null;

        return (
          <aside
            aria-label="Active downloads"
            className="fixed bottom-6 right-6 z-60 flex flex-col-reverse gap-3 pointer-events-none items-end"
          >
            {showModelDock && (
              <div className="pointer-events-auto">
                <ModelDownloadDock
                  downloadState={modelDownload}
                  onOpenSettings={handleOpenSettingsToEngine}
                  onCancel={handleCancelModelDownload}
                  onDismiss={() =>
                    setModelDownload((prev) => ({
                      ...prev,
                      isDownloading: false,
                      error: null,
                      isComplete: false,
                    }))
                  }
                />
              </div>
            )}
            {showGpuDock && (
              <div className="pointer-events-auto">
                <ModelDownloadDock
                  downloadState={gpuDownload}
                  onOpenSettings={handleOpenSettingsToHardware}
                  onCancel={handleCancelGpuDownload}
                  onDismiss={() =>
                    setGpuDownload((prev) => ({
                      ...prev,
                      isDownloading: false,
                      error: null,
                      isComplete: false,
                    }))
                  }
                />
              </div>
            )}
          </aside>
        );
      })()}

      <Suspense fallback={null}>
        {aiSetupOpen && (
          <AiSetupModal
            language={language}
            onLanguageChange={handleLanguageChange}
            typographyPreset={typographyPreset}
            onTypographyPresetChange={handleTypographyPresetChange}
            paperTexture={paperTexture}
            onPaperTextureChange={handlePaperTextureChange}
            readingMode={readingMode}
            onReadingModeChange={handleReadingModeChange}
            betaOptIn={betaOptIn}
            onBetaOptInChange={handleBetaOptInChange}
            onConfigured={refreshAiConfigured}
            onPreferenceChange={(pref) =>
              setAiPreference(
                pref.backend,
                pref.model_key,
                pref.ollama_model || "",
                pref.lmstudio_model || "",
                pref.lmstudio_url ?? null,
                pref.lmstudio_api_key ?? null
              )
            }
            onClose={() => {
              setAiSetupOpen(false);
              refreshAiConfigured();
            }}
            onFinish={({ loadSample = false, language: selectedLanguage } = {}) => {
              safeLocalStorageSet("lexicon:aiSetupDone", "true");
              if (selectedLanguage && selectedLanguage !== language) {
                handleLanguageChange(selectedLanguage);
              }
              setAiSetupOpen(false);
              refreshAiConfigured();
              if (loadSample && editor) {
                editor.commands.setContent(SAMPLE_DOC_HTML);
                setTimeout(() => {
                  // The Review panel shows cards only while a tool is active.
                  setActiveTool("Proofread");
                  setUserResolvedAll(false);
                  runGrammarCheck(false, null, true, selectedLanguage ?? language);
                }, 150);
              }
            }}
          />
        )}
      </Suspense>
      {updateModalOpen && (
        <UpdateModal
          update={updateState.update}
          onClose={() => setUpdateModalOpen(false)}
          onInstall={installAvailableUpdate}
        />
      )}
      {templateGalleryOpen && (
        <TemplateGalleryModal
          editor={editor}
          onRequestConfirm={setConfirmConfig}
          onClose={() => setTemplateGalleryOpen(false)}
        />
      )}
      <ConfirmModal
        isOpen={Boolean(confirmConfig)}
        title={confirmConfig?.title}
        message={confirmConfig?.message}
        confirmLabel={confirmConfig?.confirmLabel}
        cancelLabel={confirmConfig?.cancelLabel}
        variant={confirmConfig?.variant}
        onConfirm={confirmConfig?.onConfirm}
        onClose={() => setConfirmConfig(null)}
      />
      <div
        data-testid="continue-dismiss-announcer"
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {dismissedContinue && !hasBlockingModalOpen
          ? "Continue preview dismissed."
          : ""}
      </div>
      {dismissedContinue && !hasBlockingModalOpen && (
        <div
          data-testid="continue-dismiss-toast"
          data-closing={dismissedContinue.closing ? "true" : undefined}
          onPointerEnter={() => {
            continueToastHoveredRef.current = true;
            clearContinueToastTimers();
            setDismissedContinue((current) =>
              current && current.closing ? { ...current, closing: false } : current,
            );
          }}
          onPointerLeave={() => {
            continueToastHoveredRef.current = false;
            scheduleContinueToastDismiss();
          }}
          onFocus={() => {
            continueToastFocusedRef.current = true;
            clearContinueToastTimers();
            setDismissedContinue((current) =>
              current && current.closing ? { ...current, closing: false } : current,
            );
          }}
          onBlur={(event) => {
            if (event.currentTarget.contains(event.relatedTarget)) {
              return;
            }
            continueToastFocusedRef.current = false;
            scheduleContinueToastDismiss();
          }}
          className="lex-zoom-toast lex-no-print fixed bottom-6 left-1/2 z-40 flex items-center gap-1.5 rounded-full border border-hairline bg-white py-1 pl-4 pr-1.5 text-ink shadow-[0_12px_32px_-12px_rgba(17,17,17,0.28),0_2px_8px_rgba(17,17,17,0.06)]"
        >
          <span className="font-sans text-[12px] font-medium leading-none text-ink">
            Continue preview dismissed
          </span>
          <span className="mx-0.5 h-4 w-px bg-hairline" aria-hidden="true" />
          <button
            type="button"
            onClick={handleRestoreDismissedContinue}
            aria-label="Restore Continue preview"
            className="inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 font-sans text-[11px] font-medium text-ink transition-colors hover:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink active:scale-[0.98]"
          >
            <ArrowCounterClockwise size={12} weight="bold" aria-hidden="true" />
            Restore
          </button>
          <button
            type="button"
            onClick={hideDismissedContinue}
            aria-label="Dismiss restore notice"
            className="inline-flex h-7 w-7 items-center justify-center rounded-full text-muted transition-colors hover:bg-canvas hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink active:scale-[0.98]"
          >
            <X size={12} weight="bold" aria-hidden="true" />
          </button>
        </div>
      )}
      {continueNotice && (
        <div
          data-testid="continue-notice-toast"
          role={continueNotice.tone === "error" ? "alert" : "status"}
          aria-live="polite"
          className={
            "lex-zoom-toast lex-no-print fixed bottom-6 left-1/2 z-[65] flex items-center gap-2 rounded-full border bg-white py-2 pl-4 pr-2.5 text-[12px] font-medium shadow-[0_12px_32px_-12px_rgba(17,17,17,0.28),0_2px_8px_rgba(17,17,17,0.06)] " +
            (continueNotice.tone === "error"
              ? "border-amber-300 text-amber-900"
              : "border-hairline text-ink")
          }
        >
          <span>{continueNotice.message}</span>
          <button
            type="button"
            onClick={() => {
              clearTimeout(continueNoticeTimerRef.current);
              continueNoticeTimerRef.current = null;
              setContinueNotice(null);
            }}
            aria-label="Dismiss Continue notice"
            className="inline-flex h-6 w-6 items-center justify-center rounded-full text-muted transition-colors hover:bg-canvas hover:text-ink"
          >
            <X size={12} weight="bold" aria-hidden="true" />
          </button>
        </div>
      )}
      <UiZoomToast />
    </div>
  );
}
