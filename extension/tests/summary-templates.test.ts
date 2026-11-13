import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SttApiClient } from "../src/shared/api-client";
import type { Folder, SummaryTemplate } from "../src/shared/types";

const editorMock = { markdown: "", onChange: () => {} };

vi.mock("../src/pages/summary-editor", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/pages/summary-editor")>()),
  createSummaryEditor: (_container: HTMLElement, onChange: () => void) => {
    editorMock.onChange = onChange;
    return {
      showMarkdown: (markdown: string) => {
        editorMock.markdown = markdown;
        onChange();
      },
      setEditable: () => {},
      // Как настоящий сериализатор: экранирует скобки.
      getMarkdown: () => editorMock.markdown.replace(/([[\]])/g, "\\$1"),
      hasText: () => editorMock.markdown.trim().length > 0,
      command: () => {},
      isActive: () => false,
      destroy: () => {},
    };
  },
}));

const { SummaryTemplatesPanel } = await import("../src/pages/summary-templates");

const builtIn = (id: string, name: string, modified = false): SummaryTemplate => ({
  id,
  name,
  prompt: `Инструкция ${name} [Тема]`,
  builtIn: true,
  modified,
});

let templates: SummaryTemplate[];
let defaultId: string;
let folders: Folder[];
let api: SttApiClient;
let root: HTMLElement;

function makeApi() {
  return {
    listSummaryTemplates: vi.fn(async () => ({ defaultId, templates: structuredClone(templates) })),
    listFolders: vi.fn(async () => folders),
    createSummaryTemplate: vi.fn(async (input: { name: string; prompt: string }) => {
      const created = { id: "custom-1", ...input, builtIn: false, modified: false };
      templates.push(created);
      return created;
    }),
    updateSummaryTemplate: vi.fn(async (id: string, input: { name: string; prompt: string }) => {
      const current = templates.find((t) => t.id === id)!;
      Object.assign(current, input, { modified: current.builtIn });
      return { ...current };
    }),
    deleteSummaryTemplate: vi.fn(async (id: string) => {
      const current = templates.find((t) => t.id === id)!;
      if (!current.builtIn) return null;
      return builtIn(id, "Рабочий созвон");
    }),
    setDefaultSummaryTemplate: vi.fn(async (id: string) => ({ defaultId: id })),
  } as unknown as SttApiClient;
}

async function load() {
  root = document.createElement("div");
  document.body.replaceChildren(root);
  api = makeApi();
  await new SummaryTemplatesPanel(root, api).load();
}

const items = () =>
  [...root.querySelectorAll<HTMLButtonElement>(".template-item")].map((item) =>
    item.textContent?.trim(),
  );
const nameInput = () => root.querySelector<HTMLInputElement>("#template-name")!;
const action = (text: string) =>
  [...root.querySelectorAll<HTMLButtonElement>(".template-actions button")].find(
    (b) => b.textContent === text,
  )!;
const item = (text: string) =>
  [...root.querySelectorAll<HTMLButtonElement>(".template-item")].find((b) =>
    b.textContent?.startsWith(text),
  )!;
const type = (markdown: string) => {
  editorMock.markdown = markdown;
  editorMock.onChange();
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("summary templates panel", () => {
  beforeEach(() => {
    templates = [builtIn("work-call", "Рабочий созвон"), builtIn("brief", "Кратко")];
    defaultId = "work-call";
    folders = [];
    vi.spyOn(window, "confirm").mockReturnValue(true);
  });

  afterEach(() => vi.restoreAllMocks());

  it("открывает шаблон по умолчанию и показывает группы", async () => {
    await load();

    expect(items()).toEqual(["Рабочий созвонпо умолчанию", "Кратко"]);
    expect(root.textContent).toContain("Своих шаблонов пока нет");
    expect(nameInput().value).toBe("Рабочий созвон");
    expect(action("Сохранить").disabled).toBe(true);
    expect(action("Сделать шаблоном по умолчанию").hidden).toBe(true);
    expect(action("Удалить").hidden).toBe(true);
    expect(root.querySelector(".template-usage")?.textContent).toContain("везде");
  });

  it("сохраняет правку встроенного шаблона без экранированных скобок", async () => {
    await load();
    type("Новая инструкция [Тема]");

    expect(action("Сохранить").disabled).toBe(false);
    expect(action("Отменить изменения").hidden).toBe(false);
    action("Сохранить").click();
    await settle();

    expect(api.updateSummaryTemplate).toHaveBeenCalledWith("work-call", {
      name: "Рабочий созвон",
      prompt: "Новая инструкция [Тема]",
    });
    expect(action("Вернуть исходный текст").hidden).toBe(false);
    expect(root.querySelector(".template-status")?.textContent).toBe("Сохранено");
  });

  it("не даёт сохранить без названия", async () => {
    await load();
    nameInput().value = " ";
    nameInput().dispatchEvent(new Event("input"));

    expect(action("Сохранить").disabled).toBe(true);
    expect(nameInput().classList.contains("invalid")).toBe(true);
  });

  it("спрашивает перед переходом с несохранёнными правками", async () => {
    await load();
    type("Правка");
    vi.mocked(window.confirm).mockReturnValue(false);

    item("Кратко").click();
    expect(nameInput().value).toBe("Рабочий созвон");

    vi.mocked(window.confirm).mockReturnValue(true);
    item("Кратко").click();
    expect(nameInput().value).toBe("Кратко");
  });

  it("создаёт новый шаблон из черновика", async () => {
    await load();
    root.querySelector<HTMLButtonElement>(".template-add")!.click();

    expect(nameInput().value).toBe("Новый шаблон");
    expect(items()).toContain("Новый шаблонне сохранён");
    nameInput().value = "Дейли";
    nameInput().dispatchEvent(new Event("input"));
    action("Сохранить шаблон").click();
    await settle();

    expect(api.createSummaryTemplate).toHaveBeenCalledWith({
      name: "Дейли",
      prompt: "Инструкция Рабочий созвон [Тема]",
    });
    expect(items()).toContain("Дейли");
    expect(action("Удалить").hidden).toBe(false);
  });

  it("отменяет черновик и возвращается к шаблону по умолчанию", async () => {
    await load();
    item("Кратко").click();
    action("Создать копию").click();

    expect(nameInput().value).toBe("Кратко — копия");
    action("Отменить").click();
    expect(nameInput().value).toBe("Рабочий созвон");
    expect(items()).not.toContain("Кратко — копияне сохранён");
  });

  it("делает шаблон шаблоном по умолчанию", async () => {
    await load();
    item("Кратко").click();
    action("Сделать шаблоном по умолчанию").click();
    await settle();

    expect(api.setDefaultSummaryTemplate).toHaveBeenCalledWith("brief");
    expect(items()).toEqual(["Рабочий созвон", "Краткопо умолчанию"]);
  });

  it("удаляет свой шаблон и называет папки, которые на нём", async () => {
    templates.push({ id: "custom-1", name: "Дейли", prompt: "x", builtIn: false, modified: false });
    folders = [
      { id: "f1", name: "Команда", color: 0, rules: [], settings: { summaryTemplate: "custom-1" } },
    ];
    await load();
    item("Дейли").click();

    expect(root.querySelector(".template-usage")?.textContent).toContain("«Команда»");
    action("Удалить").click();
    await settle();

    expect(window.confirm).toHaveBeenLastCalledWith(
      "Удалить шаблон «Дейли»? Папка «Команда» перейдёт на «Рабочий созвон».",
    );
    expect(api.deleteSummaryTemplate).toHaveBeenCalledWith("custom-1");
    expect(items()).not.toContain("Дейли");
    expect(nameInput().value).toBe("Рабочий созвон");
  });

  it("возвращает исходный текст встроенного шаблона", async () => {
    templates[0] = { ...builtIn("work-call", "Мой созвон", true) };
    await load();
    action("Вернуть исходный текст").click();
    await settle();

    expect(api.deleteSummaryTemplate).toHaveBeenCalledWith("work-call");
    expect(nameInput().value).toBe("Рабочий созвон");
  });

  it("сообщает, если шаблоны недоступны", async () => {
    root = document.createElement("div");
    document.body.replaceChildren(root);
    api = makeApi();
    vi.mocked(api.listSummaryTemplates).mockRejectedValue(new Error("404"));
    await new SummaryTemplatesPanel(root, api).load();

    expect(root.textContent).toContain("Шаблоны недоступны");
  });
});
