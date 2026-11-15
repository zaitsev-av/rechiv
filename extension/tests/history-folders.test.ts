import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HistoryFolders } from "../src/pages/history-folders";
import { SttApiClient } from "../src/shared/api-client";
import type { Folder, SessionInfo } from "../src/shared/types";
import { chromeMock } from "./setup";

const folders: Folder[] = [
  { id: "daily", name: "Дейли", color: 1, rules: [] },
  { id: "retro", name: "Ретро", color: 2, rules: [] },
];
function session(id: string, folderId = ""): SessionInfo {
  return {
    sessionId: id,
    folderId,
    folderByRule: !!folderId,
    title: `Созвон ${id}`,
    callUrl: "https://meet.google.com/room?x=1",
    callKey: "meet.google.com/room",
    createdAt: "2026-10-15T10:00:00Z",
    finishedAt: null,
    participants: [],
    chunksCount: 0,
    status: "completed",
  };
}
let api: SttApiClient;
let view: HistoryFolders;
let refresh: ReturnType<typeof vi.fn>;
let sessions: SessionInfo[];
function render() {
  const list = document.getElementById("sessions")!;
  list.replaceChildren();
  for (const s of view.visible()) {
    const card = document.createElement("div");
    card.className = "session-card";
    card.dataset.id = s.sessionId;
    const details = document.createElement("div");
    card.append(details);
    view.decorate(s, details, card);
    list.append(card);
  }
  view.afterRender();
}
function click(text: string) {
  const node = Array.from(document.querySelectorAll("button")).find((b) => b.textContent === text);
  expect(node, text).toBeDefined();
  node!.click();
}
function openFolderMenu() {
  view.current = "daily";
  view.update(folders, sessions);
  document.getElementById("folder-actions")!.click();
}
async function settle() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}
function transfer() {
  const data = new Map<string, string>();
  return {
    get types() {
      return [...data.keys()];
    },
    effectAllowed: "uninitialized",
    dropEffect: "none",
    setData: (type: string, value: string) => data.set(type, value),
    getData: (type: string) => data.get(type) ?? "",
    setDragImage: vi.fn(),
  };
}
function drag(
  node: Element,
  type: string,
  dataTransfer: ReturnType<typeof transfer>,
  relatedTarget: EventTarget | null = null,
) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    dataTransfer: { value: dataTransfer },
    relatedTarget: { value: relatedTarget },
  });
  node.dispatchEvent(event);
  return event;
}

beforeEach(() => {
  localStorage.clear();
  chromeMock.storage.local.get.mockResolvedValue({});
  document.body.innerHTML =
    '<aside class="folder-sidebar"><nav id="folders"></nav><button id="new-folder">Новая папка</button></aside><h1 id="history-title"></h1><p id="history-eyebrow"></p><button id="folder-settings">Настройки папки</button><button id="folder-actions"></button><div id="folder-banner"></div><p id="history-error" hidden></p><div id="sessions"></div>';
  api = new SttApiClient("");
  vi.spyOn(api, "getLlmSettings").mockResolvedValue({
    url: "",
    model: "",
    apiKey: "",
    configured: false,
  });
  sessions = [session("s1", "daily"), session("s2"), session("s3", "orphan")];
  refresh = vi.fn(async () => {
    view.update(folders, sessions);
    render();
  });
  view = new HistoryFolders(api, refresh);
  view.update(folders, sessions);
  render();
});
afterEach(() => {
  document.querySelector<HTMLButtonElement>(".folder-drawer-close")?.click();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("history folders", () => {
  it.each([
    "retro",
    "inbox",
  ])("drops a session into %s and refreshes counts and list", async (id) => {
    view.current = "daily";
    view.update(folders, sessions);
    render();
    const move = vi.spyOn(api, "moveSession").mockImplementation(async (sessionId, folderId) => {
      const moved = sessions.find((s) => s.sessionId === sessionId)!;
      moved.folderId = folderId;
      moved.folderByRule = false;
      return moved;
    });
    const card = document.querySelector('[data-id="s1"]')!;
    const target = document.querySelector(`[data-folder="${id}"]`)!;
    const data = transfer();
    drag(card, "dragstart", data);
    expect(data.getData("application/x-rechiv-session")).toBe("s1");
    expect(data.getData("text/plain")).toBe("s1");
    expect(data.effectAllowed).toBe("move");
    expect(card.classList.contains("dragging")).toBe(true);
    expect(drag(target, "dragover", data).defaultPrevented).toBe(true);
    expect(data.dropEffect).toBe("move");
    expect(target.classList.contains("drag-over")).toBe(true);
    expect(drag(target, "drop", data).defaultPrevented).toBe(true);
    expect(target.classList.contains("drag-over")).toBe(false);
    drag(card, "dragend", data);
    await settle();
    expect(move).toHaveBeenCalledExactlyOnceWith("s1", id === "inbox" ? "" : id);
    expect(sessions[0].folderByRule).toBe(false);
    expect(refresh).toHaveBeenCalledOnce();
    expect(document.querySelector('[data-id="s1"]')).toBeNull();
    expect(document.querySelector('[data-folder="daily"] .folder-count')?.textContent).toBe("0");
    expect(document.querySelector(`[data-folder="${id}"] .folder-count`)?.textContent).toBe(
      id === "inbox" ? "3" : "1",
    );
    expect(card.classList.contains("dragging")).toBe(false);
    expect(view.paused).toBe(false);
  });

  it.each([
    ["s1", "all"],
    ["s1", "daily"],
    ["s2", "inbox"],
    ["s3", "inbox"],
  ])("rejects moving %s into %s", (sessionId, folderId) => {
    const move = vi.spyOn(api, "moveSession");
    const card = document.querySelector(`[data-id="${sessionId}"]`)!;
    const target = document.querySelector(`[data-folder="${folderId}"]`)!;
    const data = transfer();
    drag(card, "dragstart", data);
    expect(drag(target, "dragover", data).defaultPrevented).toBe(false);
    expect(data.dropEffect).toBe("none");
    expect(target.classList.contains("drag-over")).toBe(false);
    expect(drag(target, "drop", data).defaultPrevented).toBe(false);
    expect(move).not.toHaveBeenCalled();
    drag(card, "dragend", data);
  });

  it("marks the panel and denied targets for the whole drag", () => {
    const card = document.querySelector('[data-id="s1"]')!;
    const data = transfer();
    const marked = (cls: string) =>
      [...document.querySelectorAll<HTMLElement>(`.${cls}`)].map((n) => n.dataset.folder);
    drag(card, "dragstart", data);
    expect(document.querySelector(".folder-sidebar")?.classList.contains("drop-ready")).toBe(true);
    expect(marked("drop-denied")).toEqual(["all", "daily"]);
    drag(card, "dragend", data);
    expect(document.querySelector(".drop-ready, .drop-denied")).toBeNull();
  });

  it("drags a compact title chip instead of the whole card", async () => {
    const card = document.querySelector('[data-id="s1"]')!;
    const data = transfer();
    drag(card, "dragstart", data);
    const [ghost] = data.setDragImage.mock.calls[0];
    expect(ghost.className).toBe("drag-ghost");
    expect(ghost.querySelector(".drag-ghost-title")?.textContent).toBe("Созвон s1");
    expect(ghost.querySelector(".drag-ghost-date")?.textContent).toMatch(/^\d{2}\.\d{2}\.\d{4}$/);
    await new Promise((resolve) => setTimeout(resolve));
    expect(document.querySelector(".drag-ghost")).toBeNull();
    drag(card, "dragend", data);
  });

  it("keeps the highlight within a button and clears it on leave and canceled drag", () => {
    const card = document.querySelector('[data-id="s1"]')!;
    const target = document.querySelector('[data-folder="retro"]')!;
    const child = target.querySelector("span")!;
    const data = transfer();
    drag(card, "dragstart", data);
    drag(target, "dragenter", data);
    drag(target, "dragleave", data, child);
    expect(target.classList.contains("drag-over")).toBe(true);
    drag(target, "dragleave", data);
    expect(target.classList.contains("drag-over")).toBe(false);
    drag(child, "dragover", data);
    expect(target.classList.contains("drag-over")).toBe(true);
    drag(card, "dragend", data);
    expect(document.querySelector(".drag-over, .dragging")).toBeNull();
  });

  it("closes the menu on drag and suppresses the following card click", () => {
    openFolderMenu();
    const card = document.querySelector('[data-id="s1"]')!;
    const click = vi.fn();
    card.addEventListener("click", click);
    const data = transfer();
    drag(card, "dragstart", data);
    expect(document.querySelector(".folder-menu")).toBeNull();
    expect(view.paused).toBe(true);
    drag(card, "dragend", data);
    card.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(click).not.toHaveBeenCalled();
    card.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    card.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(click).toHaveBeenCalledOnce();
  });

  it("does not start dragging from buttons or a disabled card", () => {
    const card = document.querySelector<HTMLElement>('[data-id="s1"]')!;
    const data = transfer();
    for (const control of card.querySelectorAll(".session-action")) {
      const icon = control.querySelector("svg")!;
      expect(drag(icon, "dragstart", data).defaultPrevented).toBe(true);
      icon.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      expect(drag(card, "dragstart", data).defaultPrevented).toBe(true);
    }
    card.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    card.draggable = false;
    expect(drag(card, "dragstart", data).defaultPrevented).toBe(true);
    expect(view.paused).toBe(false);
  });

  it("rejects external and mismatched payloads", () => {
    const move = vi.spyOn(api, "moveSession");
    const target = document.querySelector('[data-folder="retro"]')!;
    const data = transfer();
    data.setData("text/plain", "s1");
    expect(drag(target, "dragover", data).defaultPrevented).toBe(false);
    drag(target, "drop", data);
    const card = document.querySelector('[data-id="s1"]')!;
    drag(card, "dragstart", data);
    data.setData("application/x-rechiv-session", "s2");
    drag(target, "drop", data);
    expect(move).not.toHaveBeenCalled();
    drag(card, "dragend", data);
  });

  it("reports drop failures through the same error notification as the menu", async () => {
    vi.spyOn(api, "moveSession").mockRejectedValue(new Error("move failed"));
    const data = transfer();
    const card = document.querySelector('[data-id="s1"]')!;
    const target = document.querySelector('[data-folder="retro"]')!;
    drag(card, "dragstart", data);
    drag(target, "dragover", data);
    drag(target, "drop", data);
    drag(card, "dragend", data);
    await settle();
    expect(document.getElementById("history-error")?.hidden).toBe(false);
    expect(document.getElementById("history-error")?.textContent).toBe("move failed");
    expect(refresh).not.toHaveBeenCalled();
    expect(document.querySelector('[data-id="s1"]')).not.toBeNull();
    expect(document.querySelector(".drag-over, .dragging")).toBeNull();
  });

  it("filters folders and counts orphan sessions as inbox", () => {
    expect(document.querySelector('[data-folder="inbox"]')?.textContent).toContain("2");
    document.querySelector<HTMLButtonElement>('[data-folder="inbox"]')!.click();
    expect(view.visible().map((s) => s.sessionId)).toEqual(["s2", "s3"]);
    expect(document.getElementById("folder-banner")?.textContent).toContain(
      "Здесь созвоны без папки. Перетащите созвон за ручку ⋮⋮ в папку слева; правило по ссылке настраивается в настройках папки.",
    );
    document.querySelector<HTMLButtonElement>('[data-folder="daily"]')!.click();
    expect(view.visible().map((s) => s.sessionId)).toEqual(["s1"]);
    expect(document.getElementById("history-eyebrow")?.hidden).toBe(true);
    expect(document.getElementById("history-title")?.textContent).toBe("Дейли");
    expect(document.getElementById("sessions")?.textContent).toContain("по правилу");
    expect(localStorage.getItem("history-folder")).toBe("daily");
  });

  it("shows a drag grip on session cards", () => {
    const grip = document.querySelector('[data-id="s1"] .session-grip');
    expect(grip?.getAttribute("title")).toBe("Перетащите в папку");
    expect(grip?.getAttribute("aria-hidden")).toBe("true");
  });

  it("explains how to fill an empty folder and inbox", () => {
    view.current = "retro";
    expect(view.emptyState()?.title).toBe("В папке пока нет созвонов");
    expect(view.emptyState()?.description).toContain("добавьте ссылку в настройках папки");
    view.update(
      folders.map((f) => (f.id === "retro" ? { ...f, rules: [{ url: "meet.google.com/x" }] } : f)),
      sessions,
    );
    expect(view.emptyState()?.description).toContain(
      "Новые записи по ссылкам папки попадут сюда сами",
    );
    view.current = "inbox";
    expect(view.emptyState()?.title).toBe("Во «Входящих» пусто");
    view.current = "all";
    expect(view.emptyState()).toBeNull();
  });

  it("restores selection and resets an unknown folder", () => {
    localStorage.setItem("history-folder", "retro");
    const restored = new HistoryFolders(api, refresh);
    restored.update(folders, sessions);
    expect(restored.current).toBe("retro");
    restored.update([], sessions);
    expect(restored.current).toBe("all");
    expect(localStorage.getItem("history-folder")).toBe("all");
  });

  it("keeps the folder menu across refresh, navigates with arrows and returns focus on Esc", async () => {
    openFolderMenu();
    const trigger = document.getElementById("folder-actions")!;
    const menu = document.querySelector(".folder-menu")!;
    expect(menu.getAttribute("aria-label")).toBe("Действия с папкой");
    const items = menu.querySelectorAll("button");
    expect(document.activeElement).toBe(items[0]);
    items[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(document.activeElement).toBe(items[1]);
    await refresh();
    expect(document.querySelector(".folder-menu")).toBe(menu);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(document.querySelector(".folder-menu")).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    trigger.click();
    expect(document.querySelector(".folder-menu")).not.toBeNull();
    trigger.click();
    expect(document.querySelector(".folder-menu")).toBeNull();
  });

  it("creates a folder through a named dialog without prompt", async () => {
    const create = vi.spyOn(api, "createFolder").mockResolvedValue(folders[1]);
    click("Новая папка");
    const input = document.querySelector<HTMLInputElement>(".folder-name-input")!;
    input.value = "Ретро";
    document
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await settle();
    expect(create).toHaveBeenCalledWith("Ретро");
    expect(view.current).toBe("retro");
  });

  it("keeps errors visible and never renders names as HTML", async () => {
    vi.spyOn(api, "moveSession").mockRejectedValue(new Error("move failed"));
    view.update([{ ...folders[0], name: '<img src=x onerror="alert(1)">' }], sessions);
    render();
    expect(document.querySelector("img")).toBeNull();
    const card = document.querySelector('[data-id="s1"]')!;
    const data = transfer();
    drag(card, "dragstart", data);
    drag(document.querySelector('[data-folder="inbox"]')!, "drop", data);
    drag(card, "dragend", data);
    await settle();
    expect(document.getElementById("history-error")?.textContent).toBe("move failed");
  });
});

it("removes a folder rule through the drawer without moving sessions", async () => {
  const ruled = [{ ...folders[0], rules: [{ url: "meet.google.com/room" }] }];
  view.current = "daily";
  view.update(ruled, sessions);
  const remove = vi.spyOn(api, "deleteFolderRule").mockResolvedValue();
  const move = vi.spyOn(api, "moveFolderSessions");
  document.getElementById("folder-settings")!.click();
  document.querySelector<HTMLButtonElement>(".remove-rule")!.click();
  await settle();
  expect(remove).toHaveBeenCalledWith("daily", "meet.google.com/room");
  expect(move).not.toHaveBeenCalled();
});

it("renames a folder and confirms its deletion", async () => {
  view.current = "daily";
  view.update(folders, sessions);
  const rename = vi
    .spyOn(api, "renameFolder")
    .mockResolvedValue({ ...folders[0], name: "Стендапы" });
  document.getElementById("folder-actions")!.click();
  click("Переименовать");
  const input = document.querySelector<HTMLInputElement>(".folder-name-input")!;
  expect(input.value).toBe("Дейли");
  input.value = "Стендапы";
  document
    .querySelector("form")!
    .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  await settle();
  expect(rename).toHaveBeenCalledWith("daily", "Стендапы");
  const remove = vi.spyOn(api, "deleteFolder").mockResolvedValue();
  document.getElementById("folder-actions")!.click();
  click("Удалить папку");
  expect(remove).not.toHaveBeenCalled();
  expect(document.querySelector("dialog")?.textContent).toContain("Записи не удаляются");
  click("Удалить папку");
  await settle();
  expect(remove).toHaveBeenCalledWith("daily");
  expect(view.current).toBe("all");
});

it("keeps a failed bulk move in the folder drawer available for retry", async () => {
  vi.spyOn(api, "addFolderRule").mockResolvedValue({ folder: folders[0], matching: ["s2"] });
  vi.spyOn(api, "moveFolderSessions").mockRejectedValue(new Error("offline"));
  view.current = "daily";
  view.update(folders, sessions);
  document.getElementById("folder-settings")!.click();
  document.querySelector<HTMLInputElement>(".folder-link-input")!.value =
    "https://meet.google.com/room";
  click("Добавить");
  await settle();
  click("Перенести 1");
  await settle();
  expect(document.querySelector(".folder-drawer")).not.toBeNull();
  expect(document.getElementById("folder-link-error")?.textContent).toBe("offline");
  expect(document.querySelector<HTMLButtonElement>(".folder-link-notice .primary")?.disabled).toBe(
    false,
  );
});

describe("folder settings", () => {
  beforeEach(() => {
    vi.spyOn(api, "getLlmSettings").mockResolvedValue({
      url: "",
      model: "",
      apiKey: "",
      configured: false,
    });
    vi.spyOn(api, "setFolderSettings").mockImplementation(async (_id, settings) => ({
      ...folders[0],
      settings,
    }));
    refresh.mockImplementation(async () => {
      view.update(view.folders, sessions);
      render();
    });
  });
  function settings(template = "Дейли {date}", retentionDays = 0, autoSummary = false) {
    view.current = "daily";
    view.update(
      [
        { ...folders[0], settings: { titleTemplate: template, retentionDays, autoSummary } },
        folders[1],
      ],
      sessions,
    );
    document.getElementById("folder-settings")!.click();
    return document.querySelector<HTMLInputElement>(".folder-template-input")!;
  }
  function input(node: HTMLInputElement, value: string) {
    node.value = value;
    node.dispatchEvent(new Event("input", { bubbles: true }));
  }
  function flush() {
    document
      .querySelector<HTMLInputElement>(".folder-template-input")!
      .dispatchEvent(new Event("blur"));
  }
  function close() {
    document.querySelector<HTMLButtonElement>(".folder-drawer-close")!.click();
  }

  it("disables LLM controls and preserves saved values without LLM", async () => {
    vi.spyOn(api, "getLlmSettings").mockResolvedValue({
      url: "",
      model: "",
      apiKey: "",
      configured: false,
    });
    const save = vi.spyOn(api, "setFolderSettings").mockResolvedValue(folders[0]);
    const field = settings("Дейли — {topic}", 0, true);
    await settle();
    const chip = document.querySelector<HTMLButtonElement>('[data-token="{topic}"]')!;
    const toggle = document.querySelector<HTMLButtonElement>(
      '[aria-label="Делать саммари автоматически"]',
    )!;
    expect(chip.disabled).toBe(true);
    expect(toggle.disabled).toBe(true);
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(document.querySelector(".folder-llm-hint")?.textContent).toContain(
      "Тема созвона и автосаммари доступны после подключения LLM",
    );
    expect(document.querySelector(".folder-llm-hint a")?.getAttribute("href")).toBe(
      "settings.html",
    );
    expect(document.querySelector(".folder-preview-topic")?.textContent).toContain("релиз");
    expect(document.querySelector(".folder-drawer")?.textContent).toContain(
      "Тема появится после готовности транскрипта",
    );
    toggle.click();
    input(field, `${field.value} новый`);
    flush();
    await settle();
    expect(save).toHaveBeenCalledWith("daily", {
      titleTemplate: field.value,
      retentionDays: 0,
      summaryTemplate: "",
      autoSummary: true,
      autoRecord: false,
      livePanel: false,
    });
  });

  it("выбирает шаблон саммари папки из шаблонов приложения", async () => {
    vi.spyOn(api, "listSummaryTemplates").mockResolvedValue({
      defaultId: "work-call",
      templates: [
        { id: "work-call", name: "Рабочий созвон", prompt: "", builtIn: true, modified: false },
        { id: "custom-1", name: "Дейли", prompt: "", builtIn: false, modified: false },
      ],
    });
    const save = vi.spyOn(api, "setFolderSettings").mockResolvedValue(folders[0]);
    settings("", 0, false);
    await settle();
    const select = document.querySelector<HTMLSelectElement>("#folder-summary-template")!;

    expect([...select.options].map((o) => o.textContent)).toEqual([
      "По умолчанию — Рабочий созвон",
      "Рабочий созвон",
      "Дейли",
    ]);
    expect(select.value).toBe("");
    expect(document.querySelector(".folder-templates-link a")?.getAttribute("href")).toBe(
      "settings.html#templates",
    );
    select.value = "custom-1";
    select.dispatchEvent(new Event("change"));
    await settle();

    expect(save).toHaveBeenCalledWith(
      "daily",
      expect.objectContaining({ summaryTemplate: "custom-1" }),
    );
  });

  it("inserts topic with a separator, prevents duplicates and saves auto-summary", async () => {
    vi.spyOn(api, "getLlmSettings").mockResolvedValue({
      url: "https://llm.test",
      model: "model",
      apiKey: "key",
      configured: true,
    });
    const save = vi.spyOn(api, "setFolderSettings").mockResolvedValue(folders[0]);
    const field = settings();
    await settle();
    const chip = document.querySelector<HTMLButtonElement>('[data-token="{topic}"]')!;
    const toggle = document.querySelector<HTMLButtonElement>(
      '[aria-label="Делать саммари автоматически"]',
    )!;
    expect(chip.disabled).toBe(false);
    expect(toggle.disabled).toBe(false);
    expect(document.querySelector<HTMLElement>(".folder-llm-hint")?.hidden).toBe(true);
    field.setSelectionRange(field.value.length, field.value.length);
    chip.click();
    expect(field.value).toBe("Дейли {date} — {topic}");
    expect(chip.disabled).toBe(true);
    expect(chip.title).toBe("Уже есть в шаблоне");
    chip.click();
    expect(field.value.match(/\{topic\}/g)).toHaveLength(1);
    input(field, "Дейли: ");
    field.setSelectionRange(field.value.length, field.value.length);
    chip.click();
    expect(field.value).toBe("Дейли: {topic}");
    toggle.click();
    flush();
    await settle();
    expect(save).toHaveBeenCalledWith("daily", {
      titleTemplate: "Дейли: {topic}",
      retentionDays: 0,
      summaryTemplate: "",
      autoSummary: true,
      autoRecord: false,
      livePanel: false,
    });
  });

  it("previews local date, time and weekday and disables duplicate chips on every edit", async () => {
    const field = settings();
    expect(document.activeElement).toBe(document.querySelector(".folder-link-input"));
    const dateChip = document.querySelector<HTMLButtonElement>('[data-token="{date}"]')!;
    expect(dateChip.disabled).toBe(true);
    expect(document.querySelector(".folder-preview-value")?.textContent).toBe(
      `Дейли ${new Date().toLocaleDateString("ru-RU")}`,
    );
    input(field, "{date} {time} {weekday}");
    expect(
      [...document.querySelectorAll<HTMLButtonElement>(".folder-template-chip")].every(
        (chip) => chip.disabled,
      ),
    ).toBe(true);
    const now = new Date();
    expect(document.querySelector(".folder-preview-value")?.textContent).toBe(
      `${now.toLocaleDateString("ru-RU")} ${now.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })} ${now.toLocaleDateString("ru-RU", { weekday: "long" })}`,
    );
    input(field, "НачалоКонец");
    expect(dateChip.disabled).toBe(false);
    field.setSelectionRange(6, 6);
    dateChip.click();
    expect(field.value).toBe("Начало {date} Конец");
    expect(field.selectionStart).toBe(14);
    expect(dateChip.disabled).toBe(true);
    const dialog = document.querySelector(".folder-drawer");
    await refresh();
    expect(document.querySelector(".folder-drawer")).toBe(dialog);
    expect(field.value).toBe("Начало {date} Конец");
    input(field, "");
    expect(document.querySelector(".folder-preview-value")?.textContent).toContain(
      "название не ставится",
    );
    close();
    expect(document.activeElement).toBe(document.getElementById("folder-settings"));
  });

  it("previews changes and lists manual titles, applies only after confirmation", async () => {
    const preview = vi
      .spyOn(api, "previewFolderTitles")
      .mockResolvedValue({ renamed: ["s1"], manual: ["s2"] });
    const apply = vi.spyOn(api, "applyFolderTitles").mockResolvedValue({ renamed: 1 });
    sessions[1].folderId = "daily";
    settings();
    click("Применить к созвонам папки");
    await settle();
    expect(preview).toHaveBeenCalledWith("daily");
    expect(apply).not.toHaveBeenCalled();
    expect(document.querySelector(".folder-notice.info")?.textContent).toContain(
      "Изменится 1 из 2 созвонов",
    );
    expect(document.querySelector(".folder-manual-titles")?.textContent).toContain("Созвон s2");
    document
      .querySelector<HTMLButtonElement>(".folder-notice.info .dialog-actions button:last-child")!
      .click();
    expect(document.querySelector<HTMLElement>(".folder-notice.info")!.hidden).toBe(true);
    click("Применить к созвонам папки");
    await settle();
    click("Переименовать 1");
    await settle();
    expect(apply).toHaveBeenCalledExactlyOnceWith("daily");
    expect(document.querySelector(".folder-notice.info")?.textContent).toContain(
      "Переименовано созвонов: 1",
    );
    expect(document.querySelector(".folder-drawer")).not.toBeNull();
  });

  it("shows nothing to rename and requires saving an edited template first", async () => {
    const preview = vi
      .spyOn(api, "previewFolderTitles")
      .mockResolvedValue({ renamed: [], manual: [] });
    const field = settings();
    click("Применить к созвонам папки");
    await settle();
    expect(document.querySelector(".folder-notice.info")?.textContent).toContain("Менять нечего");
    input(field, "Другой {date}");
    click("Применить к созвонам папки");
    expect(preview).toHaveBeenCalledOnce();
    expect(document.querySelector(".folder-drawer")?.textContent).not.toContain(
      "Сначала сохраните шаблон",
    );
    close();
  });

  it("ignores a titles preview if the template changed while loading", async () => {
    let resolve!: (value: { renamed: string[]; manual: string[] }) => void;
    vi.spyOn(api, "previewFolderTitles").mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const field = settings();
    click("Применить к созвонам папки");
    input(field, "Новый {date}");
    resolve({ renamed: ["s1"], manual: [] });
    await settle();
    expect(document.querySelector<HTMLElement>(".folder-notice.info")!.hidden).toBe(true);
    close();
  });

  it("сохраняет автозапись и live-панель", async () => {
    const save = vi.spyOn(api, "setFolderSettings").mockResolvedValue(folders[0]);
    settings();
    const toggle = (label: string) =>
      document.querySelector<HTMLButtonElement>(`[role="switch"][aria-label="${label}"]`)!;
    expect(toggle("Записывать автоматически").getAttribute("aria-checked")).toBe("false");
    toggle("Записывать автоматически").click();
    toggle("Показывать live-транскрипт").click();
    expect(toggle("Показывать live-транскрипт").getAttribute("aria-checked")).toBe("true");
    flush();
    await settle();
    expect(save).toHaveBeenCalledWith(
      "daily",
      expect.objectContaining({ autoRecord: true, livePanel: true }),
    );
  });

  it("opens from the button, toggles, restores focus and preserves outside clicks", async () => {
    settings();
    const source = document.getElementById("folder-settings")!;
    expect(source.getAttribute("aria-expanded")).toBe("true");
    expect(document.querySelector(".folder-drawer")?.getAttribute("aria-modal")).toBe("false");
    expect(
      [...document.querySelectorAll(".folder-settings-section h3")].map((n) => n.textContent),
    ).toEqual(["Ссылки", "Название", "Запись", "Саммари", "Хранение"]);
    close();
    expect(document.activeElement).toBe(source);
    expect(source.getAttribute("aria-expanded")).toBe("false");
    source.click();
    source.click();
    expect(document.querySelector(".folder-drawer")).toBeNull();
    source.click();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(document.querySelector(".folder-drawer")).toBeNull();
    source.click();
    document.querySelector<HTMLButtonElement>('[data-folder="retro"]')!.click();
    await settle();
    expect(view.current).toBe("retro");
    expect(document.querySelector(".folder-drawer")).toBeNull();
    source.click();
    document.getElementById("sessions")!.click();
    expect(document.querySelector(".folder-drawer")).toBeNull();
  });

  it.each(["all", "inbox", "deleted"])("closes on %s", (destination) => {
    settings();
    if (destination === "deleted") view.update([folders[1]], sessions);
    else {
      view.current = destination;
      view.update(view.folders, sessions);
    }
    expect(document.querySelector(".folder-drawer")).toBeNull();
  });

  it("has no settings item in the folder menu", () => {
    view.current = "daily";
    view.update(folders, sessions);
    document.getElementById("folder-actions")!.click();
    expect(document.querySelector(".folder-menu")?.textContent).not.toContain("Настройки папки");
    expect([...document.querySelectorAll(".folder-menu button")].map((n) => n.textContent)).toEqual(
      ["Переименовать", "Новая подпапка", "Перенести в", "Удалить папку"],
    );
  });

  it("debounces the template, flushes on blur and close, and enables applying the saved template", async () => {
    vi.useFakeTimers();
    const field = settings();
    const save = vi.mocked(api.setFolderSettings);
    const apply = [...document.querySelectorAll("button")].find(
      (b) => b.textContent === "Применить к созвонам папки",
    )!;
    input(field, "Один");
    await vi.advanceTimersByTimeAsync(400);
    input(field, "Два");
    await vi.advanceTimersByTimeAsync(599);
    expect(save).not.toHaveBeenCalled();
    expect(apply.disabled).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(save).toHaveBeenCalledExactlyOnceWith(
      "daily",
      expect.objectContaining({ titleTemplate: "Два" }),
    );
    expect(apply.disabled).toBe(false);
    input(field, "Три");
    flush();
    await vi.advanceTimersByTimeAsync(0);
    expect(save).toHaveBeenLastCalledWith(
      "daily",
      expect.objectContaining({ titleTemplate: "Три" }),
    );
    input(field, "Четыре");
    close();
    await vi.advanceTimersByTimeAsync(1000);
    expect(save).toHaveBeenCalledTimes(3);
    expect(save).toHaveBeenLastCalledWith(
      "daily",
      expect.objectContaining({ titleTemplate: "Четыре" }),
    );
  });

  it("serializes saves, coalesces changes and never reverts newer controls", async () => {
    let resolve!: (folder: Folder) => void;
    const save = vi.mocked(api.setFolderSettings).mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const field = settings();
    const record = document.querySelector<HTMLButtonElement>(
      '[aria-label="Записывать автоматически"]',
    )!;
    const live = document.querySelector<HTMLButtonElement>(
      '[aria-label="Показывать live-транскрипт"]',
    )!;
    record.click();
    live.click();
    record.click();
    input(field, "Новое название");
    flush();
    expect(save).toHaveBeenCalledTimes(1);
    expect(document.querySelector(".folder-save-state")?.textContent).toBe("Сохраняем…");
    resolve({ ...folders[0], settings: save.mock.calls[0][1] });
    await settle();
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenLastCalledWith("daily", {
      autoRecord: false,
      livePanel: true,
      autoSummary: false,
      titleTemplate: "Новое название",
      retentionDays: 0,
      summaryTemplate: "",
    });
    expect(record.getAttribute("aria-checked")).toBe("false");
    expect(live.getAttribute("aria-checked")).toBe("true");
    expect(field.value).toBe("Новое название");
  });

  it("keeps the save queue across closing and reopening", async () => {
    let resolve!: (folder: Folder) => void;
    const save = vi.mocked(api.setFolderSettings).mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const field = settings();
    input(field, "Первый");
    flush();
    input(field, "Последний");
    close();
    document.getElementById("folder-settings")!.click();
    expect(document.querySelector<HTMLInputElement>(".folder-template-input")!.value).toBe(
      "Последний",
    );
    resolve({ ...folders[0], settings: save.mock.calls[0][1] });
    await settle();
    expect(save).toHaveBeenCalledTimes(2);
    expect(document.querySelector<HTMLInputElement>(".folder-template-input")!.value).toBe(
      "Последний",
    );
  });

  it("merges refreshed settings while keeping unsaved template and days input", async () => {
    const field = settings("{date}", 60);
    input(field, "Новый шаблон");
    const days = document.querySelector<HTMLInputElement>(".folder-retention-days input")!;
    input(days, "45");
    view.update(
      [
        {
          ...folders[0],
          settings: {
            titleTemplate: "{date}",
            retentionDays: 60,
            autoRecord: true,
            livePanel: true,
          },
        },
        folders[1],
      ],
      sessions,
    );
    expect(field.value).toBe("Новый шаблон");
    expect(days.value).toBe("45");
    flush();
    await settle();
    expect(api.setFolderSettings).toHaveBeenLastCalledWith("daily", {
      titleTemplate: "Новый шаблон",
      retentionDays: 60,
      summaryTemplate: "",
      autoRecord: true,
      livePanel: true,
      autoSummary: false,
    });
  });

  it("rolls a rejected template back to the saved value", async () => {
    vi.mocked(api.setFolderSettings).mockRejectedValueOnce(new Error("Неверный шаблон"));
    const field = settings();
    input(field, "Неправильный");
    flush();
    await settle();
    expect(field.value).toBe("Дейли {date}");
    expect(document.querySelector(".folder-save-state.folder-error")?.textContent).toBe(
      "Неверный шаблон",
    );
  });

  it("saves retention immediately only when the preview is empty", async () => {
    const preview = vi.spyOn(api, "previewFolderRetention").mockResolvedValue({ sessions: [] });
    settings();
    document.querySelector<HTMLButtonElement>('[aria-label="Удалять старые записи"]')!.click();
    await settle();
    expect(preview).toHaveBeenCalledExactlyOnceWith("daily", 30);
    expect(api.setFolderSettings).toHaveBeenCalledWith(
      "daily",
      expect.objectContaining({ retentionDays: 30 }),
    );
    const days = document.querySelector<HTMLInputElement>(".folder-retention-days input")!;
    input(days, "7");
    expect(preview).toHaveBeenCalledTimes(1);
    days.dispatchEvent(new Event("change"));
    await settle();
    expect(preview).toHaveBeenLastCalledWith("daily", 7);
    expect(api.setFolderSettings).toHaveBeenLastCalledWith(
      "daily",
      expect.objectContaining({ retentionDays: 7 }),
    );
  });

  it("requires retention confirmation and cancels without saving", async () => {
    vi.spyOn(api, "previewFolderRetention").mockResolvedValue({ sessions: ["s1"] });
    settings();
    const toggle = document.querySelector<HTMLButtonElement>(
      '[aria-label="Удалять старые записи"]',
    )!;
    toggle.click();
    await settle();
    expect(toggle.getAttribute("aria-busy")).toBe("true");
    expect(document.querySelector(".folder-notice.warn")?.textContent).toContain("Созвон s1");
    expect(api.setFolderSettings).not.toHaveBeenCalled();
    click("Не включать");
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(api.setFolderSettings).not.toHaveBeenCalled();
    toggle.click();
    await settle();
    click("Удалить 1 и включить");
    await settle();
    expect(api.setFolderSettings).toHaveBeenCalledExactlyOnceWith(
      "daily",
      expect.objectContaining({ retentionDays: 30 }),
    );
  });

  it("ignores stale retention previews and keeps the saved days on cancellation", async () => {
    let resolve!: (value: { sessions: string[] }) => void;
    const preview = vi
      .spyOn(api, "previewFolderRetention")
      .mockImplementationOnce(
        () =>
          new Promise((done) => {
            resolve = done;
          }),
      )
      .mockResolvedValue({ sessions: ["s1"] });
    settings("{date}", 60);
    const days = document.querySelector<HTMLInputElement>(".folder-retention-days input")!;
    days.value = "30";
    days.dispatchEvent(new Event("change"));
    days.value = "7";
    days.dispatchEvent(new Event("change"));
    await settle();
    resolve({ sessions: [] });
    await settle();
    expect(preview).toHaveBeenCalledTimes(2);
    expect(api.setFolderSettings).not.toHaveBeenCalled();
    expect(document.querySelector(".folder-notice.warn")?.textContent).toContain("старше 7 дней");
    click("Не включать");
    expect(days.value).toBe("60");
    expect(api.setFolderSettings).not.toHaveBeenCalled();
  });
  it("rolls back failed changes and can retry", async () => {
    const save = vi
      .spyOn(api, "setFolderSettings")
      .mockRejectedValueOnce(new Error("Не удалось сохранить"));
    settings("{date}", 30);
    const toggle = document.querySelector<HTMLButtonElement>(
      '[aria-label="Удалять старые записи"]',
    )!;
    toggle.click();
    await settle();
    expect(save).toHaveBeenLastCalledWith("daily", expect.objectContaining({ retentionDays: 0 }));
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(document.querySelector(".folder-save-state.folder-error")?.textContent).toBe(
      "Не удалось сохранить",
    );
    toggle.click();
    await settle();
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(document.querySelector(".folder-save-state")?.textContent).toBe("Сохранено");
  });
});

describe("drawer links", () => {
  const key = "meet.google.com/room";
  let server: Folder[];
  beforeEach(() => {
    server = structuredClone(folders);
    view.current = "daily";
    refresh.mockImplementation(async () => {
      view.update(server, sessions);
      render();
    });
    view.update(server, sessions);
    vi.spyOn(api, "addFolderRule").mockImplementation(async (id) => {
      server = server.map((f) => ({ ...f, rules: f.rules.filter((r) => r.url !== key) }));
      const folder = server.find((f) => f.id === id)!;
      folder.rules.push({ url: key });
      return { folder, matching: [] };
    });
  });
  function add(raw = `https://${key}/?x=1`) {
    const input = document.querySelector<HTMLInputElement>(".folder-link-input")!;
    input.value = raw;
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
    );
    return input;
  }
  it("adds with Enter, clears the field, highlights the key and refreshes while staying open", async () => {
    vi.useFakeTimers();
    document.getElementById("folder-settings")!.click();
    const input = add();
    await vi.advanceTimersByTimeAsync(0);
    expect(api.addFolderRule).toHaveBeenCalledExactlyOnceWith("daily", `https://${key}/?x=1`);
    expect(input.value).toBe("");
    expect(document.querySelector(".folder-link-item.fresh")?.textContent).toContain(key);
    expect(document.querySelector(".folder-link-count")?.textContent).toBe("1 созвон");
    expect(document.querySelector(".folder-link-notice")?.textContent).toContain(
      "query, схема и хвостовой «/» не важны",
    );
    expect(refresh).toHaveBeenCalledOnce();
    expect(document.querySelector(".folder-drawer")).not.toBeNull();
    await vi.advanceTimersByTimeAsync(1500);
    expect(document.querySelector(".folder-link-item.fresh")).toBeNull();
  });
  it("focuses an empty field and reports 422 and other errors inline", async () => {
    document.getElementById("folder-settings")!.click();
    const input = add(" ");
    expect(document.activeElement).toBe(input);
    expect(api.addFolderRule).not.toHaveBeenCalled();
    vi.mocked(api.addFolderRule).mockRejectedValueOnce(new Error("POST /rules: 422"));
    add("не ссылка");
    await settle();
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById("folder-link-error")?.textContent).toBe(
      "Не похоже на ссылку на созвон. Пример: https://telemost.yandex.ru/j/12345",
    );
    expect(input.value).toBe("не ссылка");
    vi.mocked(api.addFolderRule).mockRejectedValueOnce(new Error("Сеть недоступна"));
    add();
    await settle();
    expect(document.getElementById("folder-link-error")?.textContent).toBe("Сеть недоступна");
    add();
    await settle();
    expect(input.hasAttribute("aria-invalid")).toBe(false);
  });
  it("recognizes duplicates and counts only this folder's calls", async () => {
    server[0].rules = [{ url: key }];
    sessions.push(session("s4", "daily"), session("s5", "daily"));
    view.update(server, sessions);
    document.getElementById("folder-settings")!.click();
    add(key);
    await settle();
    expect(document.querySelector(".folder-link-notice")?.textContent).toBe(
      "Эта ссылка уже есть в папке.",
    );
    expect(document.querySelectorAll(".folder-link-item")).toHaveLength(1);
    expect(document.querySelector(".folder-link-count")?.textContent).toBe("3 созвона");
  });
  it("shows the previous owner's full path before refresh", async () => {
    server.push({
      id: "child",
      parentId: "retro",
      name: "Команда",
      color: 0,
      rules: [{ url: key }],
    });
    view.update(server, sessions);
    document.getElementById("folder-settings")!.click();
    add();
    await settle();
    expect(document.querySelector(".folder-link-notice")?.textContent).toContain(
      "Раньше ссылка вела в «Ретро / Команда». Теперь новые записи будут попадать сюда.",
    );
  });
  it.each([
    true,
    false,
  ])("offers past calls and moves them only when chosen: %s", async (movePast) => {
    vi.mocked(api.addFolderRule).mockImplementation(async () => {
      server[0].rules = [{ url: key }];
      return { folder: server[0], matching: ["s2", "s3"] };
    });
    const move = vi.spyOn(api, "moveFolderSessions").mockResolvedValue();
    document.getElementById("folder-settings")!.click();
    add();
    await settle();
    expect(document.querySelector(".folder-link-notice")?.textContent).toContain("Созвон s2");
    click(movePast ? "Перенести 2" : "Только новые");
    await settle();
    if (movePast) {
      expect(move).toHaveBeenCalledExactlyOnceWith("daily", ["s2", "s3"], true);
      expect(refresh).toHaveBeenCalledTimes(2);
    } else expect(move).not.toHaveBeenCalled();
    expect(document.querySelector(".folder-drawer")).not.toBeNull();
  });
  it("removes a link without moving calls and keeps the drawer current", async () => {
    server[0].rules = [{ url: key }];
    view.update(server, sessions);
    const remove = vi.spyOn(api, "deleteFolderRule").mockImplementation(async () => {
      server[0].rules = [];
    });
    document.getElementById("folder-settings")!.click();
    expect(document.querySelector("#folder-banner .remove-rule")).toBeNull();
    document.querySelector<HTMLButtonElement>(".folder-link-item .remove-rule")!.click();
    await settle();
    expect(remove).toHaveBeenCalledExactlyOnceWith("daily", key);
    expect(document.querySelector(".folder-link-item")).toBeNull();
    expect(document.querySelector(".folder-links-empty")).not.toBeNull();
    expect(document.querySelector(".folder-link-notice")?.textContent).toBe(
      "Ссылка удалена. Созвоны, уже разложенные по ней, остались в папке.",
    );
    expect(sessions[0].folderId).toBe("daily");
  });
});

describe("folder links bar", () => {
  let resize: () => void;
  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resize = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    view.current = "daily";
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  it("hides overflow, expands, remembers the choice and recalculates on resize", async () => {
    const ruled = [
      {
        ...folders[0],
        rules: Array.from({ length: 4 }, (_, i) => ({ url: `meet.google.com/room-${i}` })),
      },
    ];
    view.update(ruled, sessions);
    const chips = document.querySelector<HTMLElement>(".folder-rules-chips")!;
    let width = 260;
    Object.defineProperties(chips, {
      clientWidth: { get: () => width },
      scrollWidth: { get: () => chips.querySelectorAll(".folder-rule:not([hidden])").length * 100 },
    });
    await settle();
    const more = document.querySelector<HTMLButtonElement>(".folder-more-links")!;
    expect(more.textContent).toBe("ещё 2");
    expect(more.hidden).toBe(false);
    expect(chips.querySelectorAll("[hidden]")).toHaveLength(2);
    more.click();
    expect(chips.querySelectorAll("[hidden]")).toHaveLength(0);
    expect(document.querySelector(".folder-rules")?.classList.contains("expanded")).toBe(true);
    expect(localStorage.getItem("history-folder-links-open")).toBe("1");
    view = new HistoryFolders(api, refresh);
    view.current = "daily";
    view.update(ruled, sessions);
    await settle();
    expect(document.querySelector(".folder-rules")?.classList.contains("expanded")).toBe(true);
    document.querySelector<HTMLButtonElement>(".folder-links-toggle")!.click();
    expect(localStorage.getItem("history-folder-links-open")).toBe("0");
    const current = document.querySelector<HTMLElement>(".folder-rules-chips")!;
    Object.defineProperties(current, {
      clientWidth: { get: () => width },
      scrollWidth: {
        get: () => current.querySelectorAll(".folder-rule:not([hidden])").length * 100,
      },
    });
    width = 150;
    resize();
    expect(document.querySelector(".folder-more-links")?.textContent).toBe("ещё 3");
    width = 500;
    resize();
    expect(document.querySelector<HTMLButtonElement>(".folder-more-links")!.hidden).toBe(true);
    expect(current.querySelectorAll("[hidden]")).toHaveLength(0);
  });
  it("shows an expand arrow for a truncated chip and focuses the link field", async () => {
    view.update(
      [{ ...folders[0], rules: [{ url: `meet.google.com/${"x".repeat(80)}` }] }],
      sessions,
    );
    const chip = document.querySelector<HTMLElement>(".folder-rule")!;
    Object.defineProperties(chip, { clientWidth: { value: 260 }, scrollWidth: { value: 700 } });
    await settle();
    expect(chip.title).toBe(chip.textContent);
    expect(document.querySelector<HTMLButtonElement>(".folder-links-toggle")!.hidden).toBe(false);
    click("+ Ссылка");
    expect(document.activeElement).toBe(document.querySelector(".folder-link-input"));
    click("+ Ссылка");
    expect(document.querySelector(".folder-drawer")).toBeNull();
  });
  it("explains an empty list", () => {
    view.update(folders, sessions);
    expect(document.querySelector(".folder-rules")?.textContent).toContain(
      "нет — новые записи сюда сами не попадут",
    );
    click("+ Ссылка");
    expect(document.activeElement).toBe(document.querySelector(".folder-link-input"));
  });
});

describe("nested folders", () => {
  let nested: Folder[];
  const nav = (id: string) => document.querySelector<HTMLButtonElement>(`[data-folder="${id}"]`)!;
  const toggle = (id: string) =>
    document.querySelector<HTMLButtonElement>(`[data-collapse="${id}"]`)!;
  const target = (id: string) =>
    document.querySelector<HTMLButtonElement>(`[data-move-folder-to="${id}"]`);
  function actions(id: string) {
    view.current = id;
    view.update(nested, sessions);
    document.getElementById("folder-actions")!.click();
  }
  async function deepen() {
    nested.push(
      { id: "d4", name: "Бэкенд", parentId: "leaf", color: 1, rules: [] },
      { id: "d5", name: "Авторизация", parentId: "d4", color: 2, rules: [] },
    );
    await refresh();
  }
  beforeEach(async () => {
    nested = [
      { id: "leaf", name: "API", parentId: "child", color: 3, rules: [] },
      { id: "daily", name: "Груминги", color: 1, rules: [] },
      { id: "retro", name: "Ретро", color: 2, rules: [] },
      { id: "child", name: "Платежи", parentId: "daily", color: 0, rules: [] },
      { id: "other", name: "Команда", parentId: "retro", color: 4, rules: [] },
    ];
    sessions = [session("s1", "daily"), session("s2", "child"), session("s3", "leaf")];
    refresh.mockImplementation(async () => {
      view.update(nested, sessions);
      render();
    });
    await refresh();
  });

  it("shows a tree, own counts, breadcrumbs, direct children and full paths", async () => {
    expect(
      [...document.querySelectorAll<HTMLElement>("[data-folder]")].map((n) => n.dataset.folder),
    ).toEqual(["all", "inbox", "daily", "child", "leaf", "retro", "other"]);
    expect(nav("daily").querySelector(".folder-count")?.textContent).toBe("1");
    expect(nav("child").querySelector(".folder-count")?.textContent).toBe("1");
    expect(nav("leaf").parentElement?.style.getPropertyValue("--folder-depth")).toBe("2");
    expect(document.querySelector('[data-id="s3"] .folder-chip')?.textContent).toBe(
      "Груминги / Платежи / API",
    );
    nav("daily").click();
    await settle();
    expect(view.visible().map((s) => s.sessionId)).toEqual(["s1"]);
    expect(document.querySelectorAll(".folder-child")).toHaveLength(1);
    expect(document.querySelector(".folder-child")?.textContent).toBe("Платежи1");
    document.querySelector<HTMLButtonElement>(".folder-child")!.click();
    await settle();
    expect(view.current).toBe("child");
    expect(view.visible().map((s) => s.sessionId)).toEqual(["s2"]);
    expect([...document.querySelectorAll(".folder-crumb")].map((b) => b.textContent)).toEqual([
      "Все созвоны",
      "Груминги",
    ]);
    document.querySelector<HTMLButtonElement>(".folder-crumb")!.click();
    await settle();
    expect(view.current).toBe("all");
    expect(document.querySelector(".folder-breadcrumbs")).toBeNull();
  });

  it("persists collapse and expands ancestors when selecting a hidden child or reloading", async () => {
    toggle("daily").click();
    expect(nav("child")).toBeNull();
    expect(JSON.parse(localStorage.getItem("history-folder-collapsed")!)).toContain("daily");
    await refresh();
    expect(nav("child")).toBeNull();
    nav("daily").click();
    await settle();
    document.querySelector<HTMLButtonElement>(".folder-child")!.click();
    await settle();
    expect(nav("child")).not.toBeNull();
    expect(toggle("daily").getAttribute("aria-expanded")).toBe("true");
    localStorage.setItem("history-folder", "leaf");
    localStorage.setItem("history-folder-collapsed", '["daily","child"]');
    view = new HistoryFolders(api, refresh);
    await refresh();
    expect(nav("leaf")).not.toBeNull();
    expect(view.current).toBe("leaf");
  });

  it("creates a subfolder and explains the fifth-level limit", async () => {
    const create = vi.spyOn(api, "createFolder").mockResolvedValue(nested[3]);
    actions("daily");
    click("Новая подпапка");
    document.querySelector<HTMLInputElement>(".folder-name-input")!.value = "Платежи";
    document
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await settle();
    expect(create).toHaveBeenCalledWith("Платежи", "daily");
    await deepen();
    const subfolder = () =>
      [...document.querySelectorAll<HTMLButtonElement>(".folder-menu button")].find(
        (b) => b.textContent === "Новая подпапка",
      )!;
    actions("d4");
    expect(subfolder().disabled).toBe(false);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    actions("d5");
    expect(subfolder().disabled).toBe(true);
    expect(subfolder().title).toContain("5 уровней");
    expect(document.querySelector(".folder-menu")?.textContent).toContain("Максимум 5 уровней");
  });

  it("offers visible subfolder buttons in the header and the tree up to the fifth level", async () => {
    const create = vi.spyOn(api, "createFolder").mockResolvedValue(nested[3]);
    view.current = "retro";
    view.update(nested, sessions);
    document.querySelector<HTMLButtonElement>(".folder-new-child")!.click();
    expect(document.querySelector(".folder-dialog h2")?.textContent).toBe(
      "Новая подпапка в «Ретро»",
    );
    document.querySelector<HTMLInputElement>(".folder-name-input")!.value = "Квартал";
    document
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await settle();
    expect(create).toHaveBeenCalledWith("Квартал", "retro");
    await deepen();
    const add = (id: string) => nav(id).parentElement?.querySelector(".folder-add-child");
    for (const id of ["daily", "child", "leaf", "d4"]) expect(add(id), id).not.toBeNull();
    expect(add("d5")).toBeNull();
    view.current = "d4";
    view.update(nested, sessions);
    expect(document.querySelector(".folder-new-child")).not.toBeNull();
    view.current = "d5";
    view.update(nested, sessions);
    expect(document.querySelector(".folder-new-child")).toBeNull();
  });

  it("moves through a tree without self or descendants and disables excessive depth", async () => {
    const move = vi.spyOn(api, "moveFolder").mockResolvedValue({ ...nested[3], parentId: "retro" });
    await deepen();
    actions("child");
    click("Перенести в");
    for (const id of ["child", "leaf", "d4", "d5"]) expect(target(id), id).toBeNull();
    expect(target("other")?.disabled).toBe(true);
    expect(target("other")?.title).toContain("5 уровней");
    expect(target("daily")?.disabled).toBe(true);
    expect(target("")?.disabled).toBe(false);
    expect(target("retro")?.disabled).toBe(false);
    target("retro")!.click();
    await settle();
    expect(move).toHaveBeenCalledWith("child", "retro");
    expect(document.querySelector(".folder-menu")).toBeNull();
  });

  it("accepts session drops on third-level folders", async () => {
    const move = vi.spyOn(api, "moveSession").mockResolvedValue(session("s1", "leaf"));
    const card = document.querySelector('[data-id="s1"]')!;
    const data = transfer();
    drag(card, "dragstart", data);
    expect(view.paused).toBe(true);
    expect(document.querySelector(".folder-root-drop")).toBeNull();
    expect(drag(nav("leaf"), "dragover", data).defaultPrevented).toBe(true);
    drag(nav("leaf"), "drop", data);
    drag(card, "dragend", data);
    await settle();
    expect(move).toHaveBeenCalledWith("s1", "leaf");
    expect(view.paused).toBe(false);
  });

  it("drags folders to valid parents and top level, rejects cycles and excessive depth", async () => {
    const move = vi.spyOn(api, "moveFolder").mockImplementation(async (id, parentId) => {
      const folder = nested.find((f) => f.id === id)!;
      folder.parentId = parentId;
      return folder;
    });
    await deepen();
    const source = nav("child");
    const data = transfer();
    drag(source, "dragstart", data);
    expect(view.paused).toBe(true);
    for (const id of ["all", "inbox", "daily", "child", "leaf", "d4", "d5", "other"]) {
      expect(drag(nav(id), "dragover", data).defaultPrevented, id).toBe(false);
      expect(nav(id).classList.contains("drag-over")).toBe(false);
      drag(nav(id), "drop", data);
    }
    expect(move).not.toHaveBeenCalled();
    expect(drag(nav("retro"), "dragover", data).defaultPrevented).toBe(true);
    drag(nav("retro"), "drop", data);
    drag(source, "dragend", data);
    await settle();
    expect(move).toHaveBeenCalledWith("child", "retro");
    expect(view.paused).toBe(false);
    expect(document.querySelector(".folder-root-drop")).toBeNull();
    const updated = nav("child");
    const second = transfer();
    drag(updated, "dragstart", second);
    const root = document.querySelector(".folder-root-drop")!;
    expect(root).not.toBeNull();
    expect(drag(root, "dragover", second).defaultPrevented).toBe(true);
    drag(root, "drop", second);
    drag(updated, "dragend", second);
    await settle();
    expect(move).toHaveBeenLastCalledWith("child", "");
    const top = nav("daily");
    drag(top, "dragstart", transfer());
    expect(document.querySelector(".folder-root-drop")).toBeNull();
    drag(top, "dragend", transfer());
  });

  it("explains nested and root deletion destinations and allows cancellation and retry", async () => {
    const remove = vi
      .spyOn(api, "deleteFolder")
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue();
    actions("child");
    click("Удалить папку");
    const dialog = document.querySelector("dialog")!;
    expect(dialog.textContent).toContain("Созвоны (1) → «Груминги»");
    expect(dialog.textContent).toContain("Подпапки (1: API) → «Груминги»");
    expect(dialog.textContent).not.toContain("Правила папки");
    expect(dialog.textContent).toContain("Записи не удаляются");
    expect(remove).not.toHaveBeenCalled();
    click("Удалить папку");
    await settle();
    expect(dialog.open).toBe(true);
    expect(dialog.querySelector('[role="alert"]')?.textContent).toBe("offline");
    click("Удалить папку");
    await settle();
    expect(remove).toHaveBeenCalledWith("child");
    expect(view.current).toBe("daily");
    expect(document.querySelector("dialog")).toBeNull();
    actions("daily");
    click("Удалить папку");
    expect(document.querySelector("dialog")?.textContent).toContain("Созвоны (1) → «Входящие»");
    expect(document.querySelector("dialog")?.textContent).toContain(
      "Подпапки (1: Платежи) → на верхний уровень",
    );
    click("Отмена");
    expect(remove).toHaveBeenCalledTimes(2);
  });
});

describe("session actions", () => {
  const control = (selector: string) =>
    document.querySelector<HTMLButtonElement>(`[data-id="s1"] ${selector}`)!;

  it.each([
    "Планирование «API»",
    "",
  ])("copies the title, local date and time and id: %s", async (title) => {
    vi.useFakeTimers();
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    sessions[0].title = title;
    sessions[0].createdAt = new Date(2026, 9, 15, 9, 7).toISOString();
    render();
    const copy = control(".session-copy");
    expect(copy.title).toBe("Скопировать ссылку на созвон");
    expect(copy.getAttribute("aria-label")).toBe(copy.title);
    copy.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(writeText).toHaveBeenCalledExactlyOnceWith(
      `Созвон Rechiv «${title || "Без названия"}», 15.10.2026 09:07 — http://rechiv.localhost:9876/transcript.html?sessionId=s1`,
    );
    const feedback = control(".session-copy-feedback");
    expect(feedback.getAttribute("aria-live")).toBe("polite");
    expect(feedback.textContent).toBe("Скопировано");
    expect(copy.title).toBe("Скопировано");
    expect(refresh).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1499);
    expect(feedback.textContent).toBe("Скопировано");
    await vi.advanceTimersByTimeAsync(1);
    expect(feedback.textContent).toBe("");
    expect(copy.title).toBe("Скопировать ссылку на созвон");
  });

  it("reports clipboard errors and allows retry", async () => {
    vi.spyOn(navigator.clipboard, "writeText")
      .mockRejectedValueOnce(new Error("Нет доступа к буферу"))
      .mockResolvedValue();
    const copy = control(".session-copy");
    copy.click();
    await settle();
    expect(document.getElementById("history-error")?.hidden).toBe(false);
    expect(document.getElementById("history-error")?.textContent).toBe("Нет доступа к буферу");
    expect(control(".session-copy-feedback").textContent).toBe("");
    expect(copy.disabled).toBe(false);
    copy.click();
    await settle();
    expect(document.getElementById("history-error")?.hidden).toBe(true);
    expect(control(".session-copy-feedback").textContent).toBe("Скопировано");
  });

  it.each([true, false])("deletes only after confirmation: %s", async (confirmed) => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(confirmed);
    const remove = vi.spyOn(api, "deleteSession").mockImplementation(async (id) => {
      sessions = sessions.filter((s) => s.sessionId !== id);
    });
    const button = control(".session-delete");
    expect(button.title).toBe("Удалить созвон");
    expect(button.getAttribute("aria-label")).toBe(button.title);
    button.click();
    await settle();
    expect(confirm).toHaveBeenCalledExactlyOnceWith("Удалить эту запись?");
    if (confirmed) {
      expect(remove).toHaveBeenCalledExactlyOnceWith("s1");
      expect(refresh).toHaveBeenCalledOnce();
      expect(document.querySelector('[data-id="s1"]')).toBeNull();
    } else {
      expect(remove).not.toHaveBeenCalled();
      expect(refresh).not.toHaveBeenCalled();
      expect(button.disabled).toBe(false);
    }
  });

  it("reports delete errors and allows retry", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.spyOn(api, "deleteSession").mockRejectedValue(new Error("Не удалось удалить"));
    const button = control(".session-delete");
    button.click();
    await settle();
    expect(document.getElementById("history-error")?.hidden).toBe(false);
    expect(document.getElementById("history-error")?.textContent).toBe("Не удалось удалить");
    expect(button.disabled).toBe(false);
    expect(refresh).not.toHaveBeenCalled();
  });
});
