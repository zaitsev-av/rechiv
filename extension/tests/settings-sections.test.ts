import { beforeEach, describe, expect, it } from "vitest";

import { setupSettingsSections } from "../src/pages/settings-sections";

function mount(hash = "") {
  history.replaceState(null, "", `/settings.html${hash}`);
  document.body.innerHTML = `
    <nav id="nav">
      <a href="#general" data-section="general">Общие</a>
      <a href="#summary" data-section="summary">Саммари</a>
      <a href="#templates" data-section="templates">Шаблоны</a>
    </nav>
    <div data-section-panel="summary"></div>
    <div data-section-panel="templates"></div>
    <div data-section-panel="general"></div>
  `;
  setupSettingsSections(document.getElementById("nav")!, [
    ...document.querySelectorAll<HTMLElement>("[data-section-panel]"),
  ]);
}

const visible = () =>
  [...document.querySelectorAll<HTMLElement>("[data-section-panel]")]
    .filter((panel) => !panel.hidden)
    .map((panel) => panel.dataset.sectionPanel);
const current = () => document.querySelector("[aria-current=page]")?.getAttribute("data-section");

describe("разделы настроек", () => {
  beforeEach(() => mount());

  it("без адреса показывает первый раздел и не трогает адрес", () => {
    expect(visible()).toEqual(["general"]);
    expect(current()).toBe("general");
    expect(location.hash).toBe("");
  });

  it("открывает раздел из адреса — ссылка из папки ведёт на шаблоны", () => {
    mount("#templates");
    expect(visible()).toEqual(["templates"]);
  });

  it("старые якоря и неизвестный раздел", () => {
    mount("#appearance");
    expect(visible()).toEqual(["general"]);
    expect(location.hash).toBe("#general");
    mount("#llm");
    expect(visible()).toEqual(["summary"]);
    mount("#nope");
    expect(visible()).toEqual(["general"]);
  });

  it("клик переключает раздел и пишет его в адрес", () => {
    document.querySelector<HTMLElement>('[data-section="summary"]')!.click();
    expect(visible()).toEqual(["summary"]);
    expect(current()).toBe("summary");
    expect(location.hash).toBe("#summary");
  });
});
