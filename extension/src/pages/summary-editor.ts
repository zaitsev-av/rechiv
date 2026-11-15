import { Editor, Extension } from "@tiptap/core";
import { Markdown } from "@tiptap/markdown";
import type { Node as PmNode } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import StarterKit from "@tiptap/starter-kit";

export type SummaryCommand =
  | "bold"
  | "italic"
  | "heading2"
  | "heading3"
  | "bulletList"
  | "orderedList"
  | "undo"
  | "redo";

export interface SummaryEditor {
  showMarkdown(markdown: string): void;
  setEditable(editable: boolean): void;
  getMarkdown(): string;
  hasText(): boolean;
  command(command: SummaryCommand): void;
  isActive(command: SummaryCommand): boolean;
  destroy(): void;
}

export interface SummaryEditorOptions {
  label?: string;
  /** Переход в правку ставит курсор в начало; редактору, открытому сразу на правку, это мешает. */
  focusOnEdit?: boolean;
  /** Метки [ЧЧ:ММ:СС] — ссылки на реплики транскрипта. */
  citations?: boolean;
}

/** Метка реплики: [00:12:34]; за ней не должна идти «(» — это markdown-ссылка. */
export const CITATION_RE = /\[(\d{2}:\d{2}:\d{2})\](?!\()/g;

function citationDecorations(doc: PmNode): DecorationSet {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (!node.isText || !node.text || node.marks.some((mark) => mark.type.name === "link")) return;
    for (const match of node.text.matchAll(CITATION_RE)) {
      const from = pos + match.index;
      const to = from + match[0].length;
      // Нулевые часы прячем, как в транскрипте: 00:12:34 → 12:34.
      const hours = match[1].startsWith("00:") ? 3 : 0;
      decorations.push(Decoration.inline(from, from + 1 + hours, { class: "cite-bracket" }));
      decorations.push(
        Decoration.inline(from + 1 + hours, to - 1, {
          class: "summary-cite",
          "data-cite": match[1],
          title: match[1],
        }),
        Decoration.inline(to - 1, to, { class: "cite-bracket" }),
      );
    }
  });
  return DecorationSet.create(doc, decorations);
}

/** Текст не меняется: метки остаются обычным текстом, их только оформляют. */
const Citations = Extension.create({
  name: "citations",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        state: {
          init: (_, state) => citationDecorations(state.doc),
          apply: (tr, value) => (tr.docChanged ? citationDecorations(tr.doc) : value),
        },
        props: {
          decorations(state) {
            return this.getState(state);
          },
        },
      }),
    ];
  },
});

// Сериализатор экранирует квадратные скобки; метки должны сохраниться как есть.
const unescapeCitations = (markdown: string) =>
  markdown.replace(/\\\[(\d{2}:\d{2}:\d{2})\\\]/g, "[$1]");

export function createSummaryEditor(
  container: HTMLElement,
  onChange: () => void,
  { label = "Саммари созвона", focusOnEdit = true, citations = false }: SummaryEditorOptions = {},
): SummaryEditor {
  const editor = new Editor({
    element: container,
    editable: false,
    injectCSS: false,
    extensions: [
      StarterKit.configure({
        link: {
          openOnClick: false,
          HTMLAttributes: { target: "_blank", rel: "noopener noreferrer nofollow" },
        },
      }),
      Markdown.extend({
        onBeforeCreate(event) {
          this.parent?.(event);
          // HTML из LLM остаётся текстом, в том числе теги, известные StarterKit.
          this.editor.markdown!.instance.use({
            tokenizer: { html: () => undefined, tag: () => undefined },
          });
        },
      }),
      ...(citations ? [Citations] : []),
    ],
    content: "",
    contentType: "markdown",
    editorProps: {
      attributes: {
        "aria-label": label,
        role: "textbox",
        "aria-multiline": "true",
        "aria-readonly": "true",
      },
      handleClick: (_view, _pos, event) => {
        const link = (event.target as Element).closest("a");
        if (!link || !editor.isEditable) return false;
        event.preventDefault();
        return true;
      },
    },
    onSelectionUpdate: onChange,
    onTransaction: onChange,
  });

  return {
    showMarkdown(markdown) {
      // Загрузка не должна попадать в историю: иначе «Отменить» стирает саммари целиком.
      editor
        .chain()
        .setMeta("addToHistory", false)
        .setContent(markdown, { contentType: "markdown" })
        .run();
    },
    setEditable(editable) {
      editor.setEditable(editable);
      editor.view.dom.setAttribute("aria-readonly", String(!editable));
      if (editable && focusOnEdit) editor.commands.focus("start", { scrollIntoView: false });
    },
    getMarkdown: () => unescapeCitations(editor.getMarkdown().trimEnd()),
    hasText: () => editor.getText().trim().length > 0,
    command(command) {
      const chain = editor.chain().focus();
      switch (command) {
        case "bold":
          chain.toggleBold().run();
          break;
        case "italic":
          chain.toggleItalic().run();
          break;
        case "heading2":
          chain.toggleHeading({ level: 2 }).run();
          break;
        case "heading3":
          chain.toggleHeading({ level: 3 }).run();
          break;
        case "bulletList":
          chain.toggleBulletList().run();
          break;
        case "orderedList":
          chain.toggleOrderedList().run();
          break;
        case "undo":
          chain.undo().run();
          break;
        case "redo":
          chain.redo().run();
          break;
      }
    },
    isActive(command) {
      if (command === "heading2" || command === "heading3") {
        return editor.isActive("heading", { level: command === "heading2" ? 2 : 3 });
      }
      return editor.isActive(command);
    },
    destroy: () => editor.destroy(),
  };
}

const TOOLBAR: [SummaryCommand, string, string][] = [
  ["bold", "Жирный (⌘B / Ctrl+B)", "M6 3h5a4 4 0 0 1 0 8H6z M6 11h6a4 4 0 0 1 0 8H6z"],
  ["italic", "Курсив (⌘I / Ctrl+I)", "M10 3h8 M6 19h8 M14 3 10 19"],
  ["heading2", "Заголовок 2", "M3 4v16 M12 4v16 M3 12h9 M16 13c0-4 6-4 6 0 0 2-6 4-6 7h6"],
  ["heading3", "Заголовок 3", "M3 4v16 M12 4v16 M3 12h9 M16 11c7-3 8 5 2 5 6 0 5 7-2 4"],
  ["bulletList", "Маркированный список", "M9 5h12 M9 12h12 M9 19h12 M3 5h1 M3 12h1 M3 19h1"],
  [
    "orderedList",
    "Нумерованный список",
    "M10 5h11 M10 12h11 M10 19h11 M3 3h1v6 M2 14c4-3 6 1 3 3l-3 3h5",
  ],
  ["undo", "Отменить (⌘Z / Ctrl+Z)", "M8 4 3 9l5 5 M3 9h11a6 6 0 0 1 0 12"],
  ["redo", "Повторить (⌘⇧Z / Ctrl+Shift+Z)", "m16 4 5 5-5 5 M21 9H10a6 6 0 0 0 0 12"],
];

/** Кнопки форматирования; состояние нажатия обновляет syncSummaryToolbar. */
export function mountSummaryToolbar(
  toolbar: HTMLElement,
  editor: () => SummaryEditor | null,
): void {
  const ns = "http://www.w3.org/2000/svg";
  for (const [command, label, d] of TOOLBAR) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.title = label;
    btn.setAttribute("aria-label", label);
    btn.dataset.summaryCommand = command;
    const icon = document.createElementNS(ns, "svg");
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", d);
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", "currentColor");
    path.setAttribute("stroke-width", "2");
    path.setAttribute("stroke-linejoin", "round");
    icon.append(path);
    btn.append(icon);
    btn.addEventListener("mousedown", (event) => event.preventDefault());
    btn.addEventListener("click", () => editor()?.command(command));
    toolbar.append(btn);
  }
}

export function syncSummaryToolbar(
  toolbar: HTMLElement,
  editor: SummaryEditor | null,
  disabled: boolean,
): void {
  for (const btn of toolbar.querySelectorAll<HTMLButtonElement>("[data-summary-command]")) {
    const command = btn.dataset.summaryCommand as SummaryCommand;
    btn.disabled = disabled;
    if (command !== "undo" && command !== "redo") {
      btn.setAttribute("aria-pressed", String(editor?.isActive(command) ?? false));
    }
  }
}
