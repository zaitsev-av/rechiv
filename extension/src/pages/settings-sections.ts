/** Разделы настроек: один виден, выбор живёт в адресе, чтобы на раздел можно было сослаться. */
const ALIASES: Record<string, string> = { appearance: "general", llm: "summary" };

export function setupSettingsSections(nav: HTMLElement, panels: HTMLElement[]): void {
  const links = [...nav.querySelectorAll<HTMLAnchorElement>("a[data-section]")];
  const ids = links.map((link) => link.dataset.section!);

  function show(hash: string, replace: boolean) {
    const raw = hash.replace(/^#/, "");
    const id = ids.includes(ALIASES[raw] ?? raw) ? (ALIASES[raw] ?? raw) : ids[0];
    for (const panel of panels) panel.hidden = panel.dataset.sectionPanel !== id;
    for (const link of links) {
      if (link.dataset.section === id) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
    if (replace && location.hash !== `#${id}`) history.replaceState(null, "", `#${id}`);
  }

  nav.addEventListener("click", (event) => {
    const link = (event.target as Element).closest<HTMLAnchorElement>("a[data-section]");
    if (!link) return;
    event.preventDefault();
    show(link.dataset.section!, true);
  });
  window.addEventListener("hashchange", () => show(location.hash, false));
  show(location.hash, location.hash !== "");
}
