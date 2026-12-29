import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

export const grammarPluginKey = new PluginKey("grammarHighlight");

// Walks the document and produces the plain text we send to the grammar
// backend along with a map from each text offset back to a ProseMirror
// position. The two must be built together so the offsets LanguageTool
// returns line up exactly with where we draw the squiggles.
export function buildTextWithMap(doc) {
  let text = "";
  const map = [];

  doc.descendants((node, pos) => {
    if (node.type.name === "codeBlock") {
      return false;
    }
    if (node.isText) {
      for (let i = 0; i < node.text.length; i++) {
        map[text.length] = pos + i;
        text += node.text[i];
      }
      return true;
    }
    if (node.type.name === "hardBreak") {
      if (text.length > 0 && !text.endsWith("\n")) {
        map[text.length] = pos;
        text += "\n";
      }
      return false;
    }
    // Put a newline between block boundaries so words from separate
    // paragraphs don't get glued together and flagged as errors.
    if (node.isBlock && text.length > 0 && !text.endsWith("\n")) {
      map[text.length] = pos;
      text += "\n";
    }
    return true;
  });

  return { text, map };
}

export function getCategoryClass(category, engine = "") {
  const cat = (category || "").toString().toLowerCase();
  if (
    engine === "ai" ||
    cat.includes("clarity") ||
    cat.includes("deep proofread")
  ) {
    return "lex-error-ai";
  }
  if (cat.includes("spell") || cat.includes("typo")) {
    return "lex-error-spelling";
  }
  if (cat.includes("gramm") || cat.includes("punct")) {
    return "lex-error-grammar";
  }
  if (cat.includes("prose")) {
    return "lex-prose-error";
  }
  return "lex-error-style";
}

function decorationsFromMatches(doc, matches, map, activeId) {
  const decorations = [];
  for (const match of matches) {
    const from = map[match.offset];
    const lastCharPos = map[match.offset + match.length - 1];
    if (from == null) {
      continue;
    }
    const to = (lastCharPos ?? from) + 1;
    const isActive = activeId != null && match.id === activeId;
    const catClass = getCategoryClass(match.category, match.engine);
    decorations.push(
      Decoration.inline(
        from,
        to,
        {
          class: isActive
            ? `lex-error ${catClass} lex-error-active lex-squiggle-enter`
            : `lex-error ${catClass} lex-squiggle-enter`,
          "data-error-id": String(match.id),
        },
        { id: match.id },
      ),
    );
  }
  return DecorationSet.create(doc, decorations);
}

export function applyGrammarDecorations(editor, matches, map, activeId) {
  const decorations = decorationsFromMatches(
    editor.state.doc,
    matches,
    map,
    activeId,
  );
  const tr = editor.state.tr.setMeta(grammarPluginKey, { decorations });
  editor.view.dispatch(tr);
}

// Returns the id of the error whose range currently contains the given
// document position, or null when the caret isn't inside any flagged span.
export function findErrorAt(editor, pos) {
  const set = grammarPluginKey.getState(editor.state);
  if (!set) {
    return null;
  }
  const found = set.find().find((deco) => {
    if (!deco.spec || deco.spec.flash || deco.spec.id == null) {
      return false;
    }
    return deco.from <= pos && pos <= deco.to;
  });
  return found ? found.spec.id : null;
}

export function clearGrammarDecorations(editor) {
  const tr = editor.state.tr.setMeta(grammarPluginKey, {
    decorations: DecorationSet.empty,
  });
  editor.view.dispatch(tr);
}

// Finds where a given error currently sits in the document. We look it up by
// id from the live decoration set so the range stays correct even if earlier
// edits or applied fixes have shifted everything around.
export function findErrorRange(editor, id) {
  const set = grammarPluginKey.getState(editor.state);
  if (!set) {
    return null;
  }
  const found = set.find().find((deco) => deco.spec && deco.spec.id === id);
  if (!found) {
    return null;
  }
  return { from: found.from, to: found.to };
}

export function getSuggestionRange(editor, id, match = null) {
  const range = findErrorRange(editor, id);
  if (!range || match?.action !== "remove") {
    return range;
  }

  const doc = editor.state.doc;
  let before = "";
  if (range.from > 1) {
    before = doc.textBetween(range.from - 2, range.from, "\n", "\n");
  } else if (range.from > 0) {
    before = doc.textBetween(range.from - 1, range.from, "\n", "\n");
  }
  const after =
    range.to < doc.content.size
      ? doc.textBetween(
          range.to,
          Math.min(doc.content.size, range.to + 32),
          "\n",
          "\n",
        )
      : "";

  let from = range.from;
  let to = range.to;
  const punctuationSuffix = after.match(/^[,;:][ \t]*/);
  const whitespaceSuffix = after.match(/^[ \t]+/);
  const punctuationPrefix = before.match(/[,;:][ \t]$/);

  if (punctuationSuffix) {
    to += punctuationSuffix[0].length;
  } else if (whitespaceSuffix) {
    to += whitespaceSuffix[0].length;
  } else if (
    punctuationPrefix &&
    (after === "" || /^[.!?]/.test(after))
  ) {
    from -= punctuationPrefix[0].length;
  } else if (/[ \t]$/.test(before)) {
    from -= 1;
  }

  return { from, to };
}

export function getSuggestionReplacement(editor, range, replacement, match = null) {
  if (match?.action !== "remove") {
    return replacement;
  }

  const doc = editor.state.doc;
  const beforeText = doc.textBetween(0, range.from, "\n", "\n");
  const before = beforeText.trimEnd();
  const next = doc.textBetween(
    range.to,
    Math.min(doc.content.size, range.to + 1),
    "\n",
    "\n",
  );
  const startsSentence =
    !before ||
    /[.!?]$/.test(before) ||
    /\n[ \t]*$/.test(beforeText);

  if (startsSentence && /^[a-z]$/.test(next)) {
    return next.toUpperCase();
  }
  return "";
}

export function getSuggestionEdit(editor, id, replacement, match = null) {
  const range = getSuggestionRange(editor, id, match);
  if (!range) {
    return null;
  }

  const appliedReplacement = getSuggestionReplacement(
    editor,
    range,
    replacement,
    match,
  );
  const editRange =
    match?.action === "remove" && appliedReplacement
      ? { ...range, to: range.to + 1 }
      : range;

  return { ...editRange, replacement: appliedReplacement };
}

export function shouldReplaceSentence(match) {
  return (
    match?.action !== "remove" &&
    match?.sentenceOffset != null &&
    match?.sentenceLength != null &&
    (!Array.isArray(match.replacements) || match.replacements.length === 0)
  );
}

export function dismissError(editor, id) {
  const tr = editor.state.tr.setMeta(grammarPluginKey, { removeId: id });
  editor.view.dispatch(tr);
}

// Scrolls the editor to a given error and briefly flashes it so the user can
// see where in the document the suggestion applies. The flash is applied as a
// ProseMirror decoration rather than a raw DOM class, because ProseMirror owns
// the decoration spans and would otherwise repaint over a manual class.
export function focusError(editor, id, category, engine = "") {
  const range = findErrorRange(editor, id);
  if (!range) {
    return;
  }
  const errorEl = editor.view.dom.querySelector(
    `.lex-error[data-error-id="${id}"]`,
  );
  if (errorEl) {
    errorEl.scrollIntoView({ behavior: "smooth", block: "center" });
  }
  const cls = category || engine
    ? "lex-error-flash " + getCategoryClass(category, engine)
    : "lex-error-flash";
  editor.view.dispatch(
    editor.state.tr.setMeta(grammarPluginKey, { flash: { ...range, class: cls } }),
  );
  setTimeout(() => {
    editor.view.dispatch(
      editor.state.tr.setMeta(grammarPluginKey, { unflash: true }),
    );
  }, 1200);
}

export function applySuggestion(editor, id, replacement, match = null) {
  const edit = getSuggestionEdit(editor, id, replacement, match);
  if (!edit) {
    return;
  }
  editor
    .chain()
    .focus()
    .insertContentAt(
      { from: edit.from, to: edit.to },
      edit.replacement,
    )
    .command(({ tr, dispatch }) => {
      if (dispatch) {
        tr.setMeta(grammarPluginKey, { removeId: id });
      }
      return true;
    })
    .run();
}

export const GrammarHighlight = Extension.create({
  name: "grammarHighlight",

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: grammarPluginKey,
        state: {
          init() {
            return DecorationSet.empty;
          },
          apply(tr, old) {
            const meta = tr.getMeta(grammarPluginKey);
            if (meta && meta.decorations) {
              return meta.decorations;
            }
            let set = old.map(tr.mapping, tr.doc);
            if (meta && meta.removeId != null) {
              const gone = set
                .find()
                .filter((deco) => deco.spec && deco.spec.id === meta.removeId);
              set = set.remove(gone);
            }
            if (meta && meta.flash) {
              const flashClass = meta.flash.class || "lex-error-flash";
              const flash = Decoration.inline(
                meta.flash.from,
                meta.flash.to,
                { class: flashClass },
                { flash: true },
              );
              set = set.add(tr.doc, [flash]);
            }
            if (meta && meta.unflash) {
              const flashes = set.find().filter((deco) => deco.spec && deco.spec.flash);
              set = set.remove(flashes);
            }
            return set;
          },
        },
        props: {
          decorations(state) {
            return grammarPluginKey.getState(state);
          },
        },
      }),
    ];
  },
});
