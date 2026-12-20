// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { resolveTransformRange } from "../transformRelocate.js";

function makeEditor(html) {
  return new Editor({
    extensions: [StarterKit],
    content: html,
  });
}

describe("resolveTransformRange (#24B)", () => {
  it("returns exact when the stored span still matches sourceText", () => {
    const editor = makeEditor("<p>Keep this. Rewrite me.</p>");
    try {
      const from = 12;
      const to = 23;
      expect(editor.state.doc.textBetween(from, to, " ")).toBe("Rewrite me.");
      expect(
        resolveTransformRange(editor.state.doc, {
          from,
          to,
          sourceText: "Rewrite me.",
        })
      ).toEqual({ status: "exact", from, to });
    } finally {
      editor.destroy();
    }
  });

  it("prefers exact stored span even when identical text exists elsewhere", () => {
    const editor = makeEditor("<p>Repeat me.</p><p>Repeat me.</p>");
    try {
      const from = 13;
      const to = 23;
      expect(editor.state.doc.textBetween(from, to, " ")).toBe("Repeat me.");
      expect(
        resolveTransformRange(editor.state.doc, {
          from,
          to,
          sourceText: "Repeat me.",
        })
      ).toEqual({ status: "exact", from, to });
    } finally {
      editor.destroy();
    }
  });

  it("relocates a unique passage after earlier edits shifted its offsets", () => {
    const editor = makeEditor(
      "<p>Inserted intro paragraph.</p><p>Keep this. Rewrite me.</p>"
    );
    try {
      const resolved = resolveTransformRange(editor.state.doc, {
        from: 12,
        to: 23,
        sourceText: "Rewrite me.",
      });
      expect(resolved.status).toBe("relocated");
      expect(
        editor.state.doc.textBetween(resolved.from, resolved.to, " ")
      ).toBe("Rewrite me.");
    } finally {
      editor.destroy();
    }
  });

  it("relocates a whole-doc entry after prepending a header paragraph", () => {
    const editor = makeEditor(
      "<p>New header</p><p>First line.</p><p>Second line.</p>"
    );
    try {
      const resolved = resolveTransformRange(editor.state.doc, {
        from: 0,
        to: 28,
        sourceText: "First line.\n\nSecond line.",
      });
      expect(resolved.status).toBe("relocated");
      expect(
        editor.state.doc.textBetween(resolved.from, resolved.to, "\n\n")
      ).toBe("First line.\n\nSecond line.");
    } finally {
      editor.destroy();
    }
  });

  it("relocates a multi-paragraph selection saved with space separator", () => {
    const editor = makeEditor(
      "<p>Preamble</p><p>Alpha line</p><p>Beta line</p>"
    );
    try {
      const resolved = resolveTransformRange(editor.state.doc, {
        from: 1,
        to: 22,
        sourceText: "Alpha line Beta line",
      });
      expect(resolved.status).toBe("relocated");
      expect(
        editor.state.doc.textBetween(resolved.from, resolved.to, " ")
      ).toBe("Alpha line Beta line");
    } finally {
      editor.destroy();
    }
  });

  it("maps inline formatting marks accurately when relocating", () => {
    const editor = makeEditor(
      "<p>Shift text.</p><p>Polish <strong>bold phrase</strong> here.</p>"
    );
    try {
      const resolved = resolveTransformRange(editor.state.doc, {
        from: 1,
        to: 19,
        sourceText: "Polish bold phrase here.",
      });
      expect(resolved.status).toBe("relocated");
      expect(
        editor.state.doc.textBetween(resolved.from, resolved.to, " ")
      ).toBe("Polish bold phrase here.");
    } finally {
      editor.destroy();
    }
  });

  it("returns ambiguous when offsets are stale and multiple copies exist", () => {
    const editor = makeEditor(
      "<p>Prepended.</p><p>Repeat me.</p><p>Repeat me.</p>"
    );
    try {
      const resolved = resolveTransformRange(editor.state.doc, {
        from: 1,
        to: 11,
        sourceText: "Repeat me.",
      });
      expect(resolved).toEqual({ status: "ambiguous", matchCount: 2 });
    } finally {
      editor.destroy();
    }
  });

  it("returns missing without throwing when stored offsets exceed doc size", () => {
    const editor = makeEditor("<p>Short.</p>");
    try {
      expect(
        resolveTransformRange(editor.state.doc, {
          from: 40,
          to: 80,
          sourceText: "Removed long passage.",
        })
      ).toEqual({ status: "missing" });
    } finally {
      editor.destroy();
    }
  });

  it("relocates even when stored offsets exceed the shortened doc size", () => {
    const editor = makeEditor("<p>Target passage.</p>");
    try {
      const resolved = resolveTransformRange(editor.state.doc, {
        from: 50,
        to: 65,
        sourceText: "Target passage.",
      });
      expect(resolved.status).toBe("relocated");
      expect(
        editor.state.doc.textBetween(resolved.from, resolved.to, " ")
      ).toBe("Target passage.");
    } finally {
      editor.destroy();
    }
  });

  it("handles legacy entries with empty sourceText safely", () => {
    const editor = makeEditor("<p>Legacy text.</p>");
    try {
      expect(
        resolveTransformRange(editor.state.doc, {
          from: 1,
          to: 13,
          sourceText: "",
        })
      ).toEqual({ status: "exact", from: 1, to: 13 });

      expect(
        resolveTransformRange(editor.state.doc, {
          from: 1,
          to: 99,
          sourceText: "",
        })
      ).toEqual({ status: "missing" });
    } finally {
      editor.destroy();
    }
  });
});
