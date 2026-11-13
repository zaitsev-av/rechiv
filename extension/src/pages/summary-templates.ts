import type { SttApiClient } from "@shared/api-client";
import type { Folder, SummaryTemplate } from "@shared/types";
import { getErrorMessage, plural } from "@shared/utils";

import {
  createSummaryEditor,
  mountSummaryToolbar,
  type SummaryEditor,
  syncSummaryToolbar,
} from "./summary-editor";

/** Несохранённый шаблон: новый или копия. */
interface Draft {
  name: string;
  prompt: string;
}

type Selection = { kind: "saved"; id: string } | { kind: "draft" };

// Markdown-сериализатор экранирует скобки, а в инструкции они — заготовки вроде [Тема созвона].
const fromEditor = (markdown: string) => markdown.replace(/\\([[\]])/g, "$1");

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = "",
  text = "",
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function button(text: string, className: string, onClick: () => void): HTMLButtonElement {
  const node = element("button", className, text);
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
}

export class SummaryTemplatesPanel {
  private templates: SummaryTemplate[] = [];
  private defaultId = "";
  private folders: Folder[] = [];
  private selection: Selection | null = null;
  private draft: Draft | null = null;
  private baseline = { name: "", prompt: "" };
  private busy = false;
  private editor: SummaryEditor | null = null;

  private readonly list = element("nav", "templates-list");
  private readonly nameInput = element("input", "input template-name");
  private readonly badges = element("div", "template-badges");
  private readonly toolbar = element("div", "summary-toolbar");
  private readonly body = element("div", "template-doc-body");
  private readonly usage = element("p", "template-usage");
  private readonly status = element("p", "template-status");
  private readonly save: HTMLButtonElement;
  private readonly cancel: HTMLButtonElement;
  private readonly makeDefault: HTMLButtonElement;
  private readonly copy: HTMLButtonElement;
  private readonly reset: HTMLButtonElement;
  private readonly remove: HTMLButtonElement;

  constructor(
    private readonly root: HTMLElement,
    private readonly api: SttApiClient,
  ) {
    this.save = button("Сохранить", "btn btn-primary", () => void this.saveCurrent());
    this.cancel = button("Отменить изменения", "btn btn-ghost", () => this.discard());
    this.makeDefault = button(
      "Сделать шаблоном по умолчанию",
      "btn btn-secondary",
      () => void this.setDefault(),
    );
    this.copy = button("Создать копию", "btn btn-ghost", () => this.startCopy());
    this.reset = button("Вернуть исходный текст", "btn btn-ghost", () => void this.resetBuiltIn());
    this.remove = button(
      "Удалить",
      "btn btn-ghost template-danger",
      () => void this.deleteCustom(),
    );
  }

  async load(): Promise<void> {
    this.root.replaceChildren(element("p", "templates-loading", "Загружаю шаблоны…"));
    try {
      const [list, folders] = await Promise.all([
        this.api.listSummaryTemplates(),
        this.api.listFolders().catch(() => [] as Folder[]),
      ]);
      this.templates = list.templates;
      this.defaultId = list.defaultId;
      this.folders = folders;
    } catch (error) {
      this.root.replaceChildren(
        element("p", "templates-error", `Шаблоны недоступны: ${getErrorMessage(error)}`),
      );
      return;
    }
    this.build();
    this.select({ kind: "saved", id: this.defaultId || this.templates[0]?.id || "" }, true);
    window.addEventListener("beforeunload", (event) => {
      if (this.dirty()) event.preventDefault();
    });
  }

  private build() {
    const editorPane = element("div", "template-editor");

    const nameField = element("div", "template-name-field");
    const nameLabel = element("label", "field-label", "Название");
    nameLabel.htmlFor = "template-name";
    this.nameInput.id = "template-name";
    this.nameInput.maxLength = 80;
    this.nameInput.autocomplete = "off";
    this.nameInput.addEventListener("input", () => this.sync());
    this.nameInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        void this.saveCurrent();
      }
    });
    nameField.append(nameLabel, this.nameInput);

    const head = element("div", "template-editor-head");
    head.append(nameField, this.badges);

    const doc = element("div", "template-doc");
    const docHead = element("div", "template-doc-head");
    const docLabel = element("span", "field-label", "Инструкция для LLM");
    docLabel.id = "template-doc-label";
    this.toolbar.setAttribute("role", "toolbar");
    this.toolbar.setAttribute("aria-label", "Форматирование шаблона");
    docHead.append(docLabel, this.toolbar);
    doc.append(docHead, this.body);
    this.editor = createSummaryEditor(this.body, () => this.sync(), {
      label: "Инструкция для LLM",
      focusOnEdit: false,
    });
    this.editor.setEditable(true);
    mountSummaryToolbar(this.toolbar, () => this.editor);

    const actions = element("div", "template-actions");
    const secondary = element("div", "template-actions-group");
    secondary.append(this.makeDefault, this.copy, this.reset, this.remove);
    const primary = element("div", "template-actions-group template-actions-primary");
    this.status.setAttribute("role", "status");
    primary.append(this.status, this.cancel, this.save);
    actions.append(secondary, primary);

    editorPane.append(head, doc, this.usage, actions);
    this.list.setAttribute("aria-label", "Шаблоны саммари");
    this.root.replaceChildren(this.list, editorPane);
  }

  private current(): SummaryTemplate | undefined {
    const selection = this.selection;
    return selection?.kind === "saved"
      ? this.templates.find((t) => t.id === selection.id)
      : undefined;
  }

  private currentPrompt(): string {
    return fromEditor(this.editor?.getMarkdown() ?? "");
  }

  private dirty(): boolean {
    if (!this.selection) return false;
    if (this.selection.kind === "draft") return true;
    return (
      this.nameInput.value.trim() !== this.baseline.name ||
      this.currentPrompt() !== this.baseline.prompt
    );
  }

  /** Возвращает false, если пользователь решил остаться с несохранёнными правками. */
  private confirmLeave(): boolean {
    if (!this.dirty()) return true;
    const name = this.nameInput.value.trim() || "Без названия";
    return confirm(
      this.selection?.kind === "draft"
        ? `Шаблон «${name}» не сохранён. Отказаться от него?`
        : `В шаблоне «${name}» есть несохранённые изменения. Отменить их?`,
    );
  }

  private select(selection: Selection, force = false) {
    const same =
      selection.kind === this.selection?.kind &&
      (selection.kind === "draft" ||
        (this.selection.kind === "saved" && this.selection.id === selection.id));
    if (same && !force) return;
    if (!force && !this.confirmLeave()) return;
    if (selection.kind === "saved") {
      const template = this.templates.find((t) => t.id === selection.id);
      if (!template) return;
      this.draft = null;
      this.selection = selection;
      this.show(template.name, template.prompt);
    } else if (this.draft) {
      this.selection = selection;
      this.show(this.draft.name, this.draft.prompt);
      this.nameInput.focus();
      this.nameInput.select();
    }
    this.setStatus("");
  }

  private show(name: string, prompt: string) {
    this.nameInput.value = name;
    this.editor?.showMarkdown(prompt);
    // Базой служит то, что отдаёт редактор: иначе нормализация markdown выглядела бы правкой.
    this.baseline = { name: name.trim(), prompt: this.currentPrompt() };
    this.renderList();
    this.sync();
  }

  private startDraft(draft: Draft) {
    if (!this.confirmLeave()) return;
    this.draft = draft;
    this.select({ kind: "draft" }, true);
  }

  private startNew() {
    const base = this.templates.find((t) => t.id === this.defaultId) ?? this.templates[0];
    this.startDraft({ name: "Новый шаблон", prompt: base?.prompt ?? "" });
  }

  private startCopy() {
    const name = this.nameInput.value.trim() || "Шаблон";
    const prompt = this.currentPrompt();
    if (this.dirty() && this.selection?.kind === "saved") {
      // Копия забирает правки с собой, исходный шаблон остаётся как был.
      this.draft = { name: `${name} — копия`, prompt };
      this.select({ kind: "draft" }, true);
      return;
    }
    this.startDraft({ name: `${name} — копия`, prompt });
  }

  private renderList() {
    const builtIn = this.templates.filter((t) => t.builtIn);
    const custom = this.templates.filter((t) => !t.builtIn);
    const group = (title: string) => {
      const node = element("div", "templates-group");
      node.append(element("p", "templates-group-title", title));
      return node;
    };
    const item = (name: string, active: boolean, onClick: () => void, meta: string[]) => {
      const node = button("", "template-item", onClick);
      if (active) node.setAttribute("aria-current", "true");
      node.append(element("span", "template-item-name", name));
      if (meta.length) node.append(element("span", "template-item-meta", meta.join(" · ")));
      return node;
    };
    const savedItem = (template: SummaryTemplate) => {
      const active = this.selection?.kind === "saved" && this.selection.id === template.id;
      const meta: string[] = [];
      if (template.id === this.defaultId) meta.push("по умолчанию");
      if (template.modified) meta.push("изменён");
      const node = item(
        template.name,
        active,
        () => this.select({ kind: "saved", id: template.id }),
        meta,
      );
      node.dataset.templateId = template.id;
      return node;
    };

    const builtInGroup = group("Встроенные");
    builtInGroup.append(...builtIn.map(savedItem));
    const customGroup = group("Мои шаблоны");
    customGroup.append(...custom.map(savedItem));
    if (this.draft) {
      const node = item(
        this.draft.name.trim() || "Без названия",
        this.selection?.kind === "draft",
        () => this.select({ kind: "draft" }),
        ["не сохранён"],
      );
      node.classList.add("template-item-draft");
      customGroup.append(node);
    } else if (!custom.length) {
      customGroup.append(element("p", "templates-empty", "Своих шаблонов пока нет"));
    }
    customGroup.append(button("+ Новый шаблон", "template-add", () => this.startNew()));
    this.list.replaceChildren(builtInGroup, customGroup);
  }

  private sync() {
    const template = this.current();
    const isDraft = this.selection?.kind === "draft";
    const dirty = this.dirty();
    const name = this.nameInput.value.trim();
    const hasText = this.editor?.hasText() ?? false;

    if (isDraft && this.draft) {
      this.draft.name = this.nameInput.value;
      const node = this.list.querySelector(".template-item-draft .template-item-name");
      if (node) node.textContent = name || "Без названия";
    }
    const activeItem = this.list.querySelector('.template-item[aria-current="true"]');
    activeItem?.classList.toggle("unsaved", dirty);

    this.nameInput.classList.toggle("invalid", !name);
    this.save.disabled = this.busy || !dirty || !name || !hasText;
    this.save.textContent = isDraft ? "Сохранить шаблон" : "Сохранить";
    this.cancel.disabled = this.busy;
    this.cancel.hidden = !dirty;
    this.cancel.textContent = isDraft ? "Отменить" : "Отменить изменения";
    this.makeDefault.hidden = !template || template.id === this.defaultId;
    this.copy.hidden = isDraft;
    this.reset.hidden = !template?.builtIn || !template.modified;
    this.remove.hidden = !template || template.builtIn;
    for (const control of [this.makeDefault, this.copy, this.reset, this.remove]) {
      control.disabled = this.busy;
    }
    syncSummaryToolbar(this.toolbar, this.editor, this.busy);
    this.renderBadges(template, isDraft);
    this.renderUsage(template, isDraft);
  }

  private renderBadges(template: SummaryTemplate | undefined, isDraft: boolean) {
    const badges: [string, string][] = [];
    if (isDraft) badges.push(["Новый, не сохранён", "draft"]);
    if (template?.id === this.defaultId) badges.push(["По умолчанию", "default"]);
    if (template?.builtIn)
      badges.push([template.modified ? "Встроенный, изменён" : "Встроенный", ""]);
    this.badges.replaceChildren(
      ...badges.map(([text, kind]) => element("span", `template-badge ${kind}`.trim(), text)),
    );
  }

  private foldersUsing(id: string): Folder[] {
    return this.folders.filter((folder) => folder.settings?.summaryTemplate === id);
  }

  private renderUsage(template: SummaryTemplate | undefined, isDraft: boolean) {
    if (isDraft || !template) {
      this.usage.textContent =
        "После сохранения шаблон можно выбрать в настройках папки и на вкладке «Саммари».";
      return;
    }
    const folders = this.foldersUsing(template.id).map((folder) => `«${folder.name}»`);
    const parts: string[] = [];
    if (template.id === this.defaultId) parts.push("везде, где папка не выбрала свой шаблон");
    if (folders.length) {
      parts.push(
        `${plural(folders.length, "в папке", "в папках", "в папках")} ${folders.join(", ")}`,
      );
    }
    this.usage.textContent = parts.length
      ? `Используется ${parts.join("; ")}.`
      : "Сейчас не используется: выберите его в настройках папки или на вкладке «Саммари».";
  }

  private setStatus(text: string, tone: "ok" | "error" | "" = "") {
    this.status.textContent = text;
    this.status.className = `template-status ${tone}`.trim();
  }

  private async run(action: () => Promise<void>, done = "") {
    if (this.busy) return;
    this.busy = true;
    this.setStatus("");
    this.sync();
    try {
      await action();
      if (done) this.setStatus(done, "ok");
    } catch (error) {
      this.setStatus(getErrorMessage(error), "error");
    } finally {
      this.busy = false;
      this.sync();
    }
  }

  private replace(template: SummaryTemplate) {
    const index = this.templates.findIndex((t) => t.id === template.id);
    if (index >= 0) this.templates[index] = template;
    else this.templates.push(template);
  }

  private async saveCurrent() {
    if (this.save.disabled) return;
    const input = { name: this.nameInput.value.trim(), prompt: this.currentPrompt() };
    await this.run(async () => {
      const selection = this.selection;
      const saved =
        selection?.kind === "saved"
          ? await this.api.updateSummaryTemplate(selection.id, input)
          : await this.api.createSummaryTemplate(input);
      this.replace(saved);
      this.draft = null;
      this.selection = { kind: "saved", id: saved.id };
      this.show(saved.name, saved.prompt);
    }, "Сохранено");
  }

  private discard() {
    if (this.selection?.kind === "draft") {
      this.draft = null;
      this.select({ kind: "saved", id: this.defaultId || this.templates[0]?.id || "" }, true);
      return;
    }
    const template = this.current();
    if (template) this.show(template.name, template.prompt);
  }

  private async setDefault() {
    const template = this.current();
    if (!template) return;
    await this.run(async () => {
      this.defaultId = (await this.api.setDefaultSummaryTemplate(template.id)).defaultId;
      this.renderList();
    }, `«${template.name}» — шаблон по умолчанию`);
  }

  private async resetBuiltIn() {
    const template = this.current();
    if (!template?.builtIn) return;
    if (!confirm(`Вернуть исходный текст шаблона «${template.name}»? Ваши правки пропадут.`))
      return;
    await this.run(async () => {
      const restored = await this.api.deleteSummaryTemplate(template.id);
      if (restored) {
        this.replace(restored);
        this.show(restored.name, restored.prompt);
      }
    }, "Исходный текст возвращён");
  }

  private async deleteCustom() {
    const template = this.current();
    if (!template || template.builtIn) return;
    const folders = this.foldersUsing(template.id);
    const defaultName = this.templates.find((t) => t.id === this.defaultId)?.name;
    const names = folders.map((f) => `«${f.name}»`).join(", ");
    let question = `Удалить шаблон «${template.name}»?`;
    if (template.id === this.defaultId) {
      question += " Шаблоном по умолчанию снова станет «Рабочий созвон».";
    } else if (folders.length && defaultName) {
      question +=
        folders.length === 1
          ? ` Папка ${names} перейдёт на «${defaultName}».`
          : ` Папки ${names} перейдут на «${defaultName}».`;
    }
    if (!confirm(question)) return;
    await this.run(async () => {
      await this.api.deleteSummaryTemplate(template.id);
      this.templates = this.templates.filter((t) => t.id !== template.id);
      // Desktop при удалении шаблона по умолчанию возвращается к встроенному.
      if (this.defaultId === template.id) this.defaultId = "work-call";
      const next = this.templates.find((t) => t.id === this.defaultId) ?? this.templates[0];
      if (next) this.select({ kind: "saved", id: next.id }, true);
    }, "Шаблон удалён");
  }
}
