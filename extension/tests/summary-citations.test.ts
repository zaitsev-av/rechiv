import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setupCitations } from "../src/pages/summary-citations";
import type { Segment } from "../src/shared/types";

const transcript: Segment[] = [
  { speakerId: "a", speaker: "Анна", start: "00:00:04", end: "00:00:10", text: "Начинаем" },
  { speakerId: "b", speaker: "Игорь", start: "00:00:12", end: "00:00:18", text: "Бэк готов" },
  { speakerId: "a", speaker: "Анна", start: "00:00:19", end: "00:00:21", text: "А фронт?" },
  { speakerId: "b", speaker: "Игорь", start: "00:00:22", end: "00:00:30", text: "К среде" },
  { speakerId: "b", speaker: "Игорь", start: "00:00:31", end: "00:00:35", text: "Точно" },
];

let editing: boolean;
let switchTab: ReturnType<typeof vi.fn>;
let citations: { reset(): void };

const rows = () => [...document.querySelectorAll<HTMLElement>(".segment")];
const cite = (time: string) =>
  document.querySelector<HTMLElement>(`.summary-cite[data-cite="${time}"]`)!;
const back = () => document.getElementById("back") as HTMLButtonElement;

beforeEach(() => {
  editing = false;
  switchTab = vi.fn();
  document.body.innerHTML = `
    <div id="summary">
      Бэк готов <span class="summary-cite" data-cite="00:00:12">00:00:12</span>
      Старое <span class="summary-cite" data-cite="00:00:25">00:00:25</span>
      Нет <span class="summary-cite" data-cite="00:00:01">00:00:01</span>
    </div>
    <div id="segments">${transcript.map((s) => `<div class="segment" data-speaker-id="${s.speakerId}"></div>`).join("")}</div>
    <button id="back" class="hidden"></button>`;
  Element.prototype.scrollIntoView = vi.fn();
  window.scrollTo = vi.fn() as typeof window.scrollTo;
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  citations = setupCitations({
    summary: document.getElementById("summary")!,
    segments: document.getElementById("segments")!,
    back: back(),
    isEditing: () => editing,
    transcript: () => transcript,
    switchTab,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("ссылки на реплики", () => {
  it("открывает транскрипт и подсвечивает реплику и две следующие", () => {
    cite("00:00:12").click();

    expect(switchTab).toHaveBeenCalledWith("transcript");
    expect(rows()[1].classList.contains("cite-hit")).toBe(true);
    expect(rows().filter((r) => r.classList.contains("cite-near"))).toEqual([rows()[2], rows()[3]]);
    expect(rows()[1].scrollIntoView).toHaveBeenCalled();
    expect(back().classList.contains("hidden")).toBe(false);
  });

  it("пропускает скрытые фильтром реплики, но найденную показывает", () => {
    rows()[1].classList.add("hidden");
    rows()[2].classList.add("hidden");
    cite("00:00:12").click();

    expect(rows()[1].classList.contains("hidden")).toBe(false);
    expect(rows().filter((r) => r.classList.contains("cite-near"))).toEqual([rows()[3], rows()[4]]);
  });

  it("неточную метку относит к последней реплике до неё", () => {
    cite("00:00:25").click();
    expect(rows()[3].classList.contains("cite-hit")).toBe(true);
  });

  it("метка раньше первой реплики никуда не ведёт", () => {
    cite("00:00:01").click();
    expect(switchTab).not.toHaveBeenCalled();
  });

  it("возвращает к саммари на прежнее место", () => {
    Object.defineProperty(window, "scrollY", { value: 420, configurable: true });
    cite("00:00:12").click();
    back().click();

    expect(switchTab).toHaveBeenLastCalledWith("summary");
    expect(window.scrollTo).toHaveBeenCalledWith({ top: 420 });
    expect(back().classList.contains("hidden")).toBe(true);
  });

  it("в режиме правки метки не реагируют", () => {
    editing = true;
    cite("00:00:12").click();
    cite("00:00:12").dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));

    expect(switchTab).not.toHaveBeenCalled();
    expect(document.querySelector(".cite-peek")).toBeNull();
  });

  it("при наведении показывает реплику", () => {
    cite("00:00:12").dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    const peek = document.querySelector(".cite-peek")!;
    expect(peek.textContent).toContain("Игорь");
    expect(peek.textContent).toContain("Бэк готов");

    cite("00:00:12").dispatchEvent(new MouseEvent("mouseout", { bubbles: true }));
    expect(document.querySelector(".cite-peek")).toBeNull();
  });

  it("ручное переключение вкладки убирает кнопку возврата", () => {
    cite("00:00:12").click();
    citations.reset();
    expect(back().classList.contains("hidden")).toBe(true);
  });
});
