import { InputRule } from "@tiptap/core";
import { BlockMath as BaseBlockMath, InlineMath } from "@tiptap/extension-mathematics";

const PENDING_LATEX = " ";

export const MAX_LATEX_LENGTH = 2_000;
export const SAFE_KATEX_OPTIONS = Object.freeze({
  throwOnError: false,
  errorColor: "#9f2f2d",
  maxSize: 20,
  maxExpand: 500,
});

function guardMathNodeView(kind, parentRenderer, onClick) {
  return (props) => {
    let currentNode = props.node;
    const latex = String(currentNode.attrs.latex ?? "");
    if (latex.length > MAX_LATEX_LENGTH) {
      const wrapper = document.createElement(kind === "block" ? "div" : "span");
      wrapper.className = `tiptap-mathematics-render ${kind}-math-error`;
      if (props.editor.isEditable) {
        wrapper.classList.add("tiptap-mathematics-render--editable");
      }
      wrapper.dataset.type = kind === "block" ? "block-math" : "inline-math";
      wrapper.setAttribute("data-latex", latex);
      wrapper.textContent = "Equation too long to render";
      const handleClick = (event) => {
        event.preventDefault();
        event.stopPropagation();
        const pos = props.getPos();
        if (pos != null && onClick) {
          onClick(currentNode, pos);
        }
      };
      if (onClick) {
        wrapper.addEventListener("click", handleClick);
      }
      return {
        dom: wrapper,
        update(updatedNode) {
          if (updatedNode.type.name !== currentNode.type.name) return false;
          const nextLatex = String(updatedNode.attrs.latex ?? "");
          if (nextLatex.length <= MAX_LATEX_LENGTH) return false;
          currentNode = updatedNode;
          wrapper.setAttribute("data-latex", nextLatex);
          return true;
        },
        destroy() {
          wrapper.removeEventListener("click", handleClick);
        },
      };
    }

    const view = parentRenderer(props);
    const originalUpdate = view.update;
    return {
      ...view,
      update(updatedNode, decorations, innerDecorations) {
        if (updatedNode.type.name !== currentNode.type.name) return false;
        const nextLatex = String(updatedNode.attrs.latex ?? "");
        if (nextLatex.length > MAX_LATEX_LENGTH) return false;
        currentNode = updatedNode;
        if (typeof originalUpdate === "function") {
          return originalUpdate.call(view, updatedNode, decorations, innerDecorations);
        }
        return false;
      },
    };
  };
}

const InlineMathWithDollar = InlineMath.extend({
  addNodeView() {
    const parentRenderer = this.parent?.();
    return guardMathNodeView("inline", parentRenderer, this.options.onClick);
  },
  addInputRules() {
    const parentRules = (this.parent?.() ?? []);
    return [
      ...parentRules,
      new InputRule({
        find: /(?<!\$)(\$([^$\n]+?)\$)(?!\$)/,
        handler: ({ state, range, match }) => {
          const latex = match[2];
          if (!latex || latex.length > MAX_LATEX_LENGTH) return;
          // Insert a placeholder node, then signal the UI to open the popover
          // with the captured latex so the user can confirm / edit.
          const { tr } = state;
          tr.replaceWith(range.from, range.to, this.type.create({ latex: PENDING_LATEX }));
          queueMicrotask(() => {
            window.dispatchEvent(
              new CustomEvent("lex:open-math", {
                detail: { pos: range.from, latex, kind: "inline" },
              }),
            );
          });
        },
      }),
    ];
  },
});

const BlockMath = BaseBlockMath.extend({
  addNodeView() {
    const parentRenderer = this.parent?.();
    return guardMathNodeView("block", parentRenderer, this.options.onClick);
  },
});

export { InlineMathWithDollar, BlockMath };
