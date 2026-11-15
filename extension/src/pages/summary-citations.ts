import type { Segment } from "@shared/types";

export interface CitationOptions {
  summary: HTMLElement;
  segments: HTMLElement;
  back: HTMLButtonElement;
  isEditing: () => boolean;
  transcript: () => Segment[];
  switchTab: (tab: "summary" | "transcript") => void;
}

/** Сколько реплик после найденной подсвечивать: ссылка обычно указывает на начало мысли. */
const FOLLOWING = 2;

/** Превью реплики при наведении и переход к ней в транскрипте. */
export function setupCitations(options: CitationOptions): { reset(): void } {
  const { summary, segments, back } = options;
  let peek: HTMLElement | null = null;
  let origin: { cite: string; scrollY: number } | null = null;

  const citeOf = (target: EventTarget | null) =>
    options.isEditing() ? null : (target as Element | null)?.closest<HTMLElement>(".summary-cite");

  /** Точное совпадение со start; для старых или правленных саммари — последняя реплика до метки. */
  function findIndex(time: string): number {
    const list = options.transcript();
    const exact = list.findIndex((segment) => segment.start === time);
    if (exact >= 0) return exact;
    let found = -1;
    for (let i = 0; i < list.length && list[i].start <= time; i++) found = i;
    return found;
  }

  function hidePeek() {
    peek?.remove();
    peek = null;
  }

  function showPeek(cite: HTMLElement) {
    hidePeek();
    const time = cite.dataset.cite ?? "";
    const segment = options.transcript()[findIndex(time)];
    peek = document.createElement("div");
    peek.className = "cite-peek";
    peek.setAttribute("role", "tooltip");
    const head = document.createElement("div");
    head.className = "cite-peek-head";
    const text = document.createElement("div");
    text.className = "cite-peek-text";
    if (segment) {
      const speaker = document.createElement("strong");
      speaker.textContent = segment.speaker;
      const at = document.createElement("span");
      at.textContent = segment.start;
      head.append(speaker, at);
      text.textContent = segment.text || "Не удалось распознать фрагмент";
    } else {
      text.textContent = `Реплики в ${time} нет в транскрипте`;
    }
    const hint = document.createElement("div");
    hint.className = "cite-peek-hint";
    hint.textContent = segment ? "Нажмите, чтобы открыть в транскрипте" : "";
    peek.append(head, text, hint);
    document.body.append(peek);

    const rect = cite.getBoundingClientRect();
    const width = peek.offsetWidth;
    const height = peek.offsetHeight;
    const left = Math.max(12, Math.min(rect.left - 16, window.innerWidth - width - 12));
    const below = rect.bottom + 8;
    const top = below + height > window.innerHeight - 12 ? rect.top - height - 8 : below;
    peek.style.left = `${left}px`;
    peek.style.top = `${top}px`;
  }

  function clearHits() {
    for (const el of segments.querySelectorAll(".cite-hit, .cite-near")) {
      el.classList.remove("cite-hit", "cite-near");
    }
  }

  function jump(cite: HTMLElement) {
    const time = cite.dataset.cite ?? "";
    const index = findIndex(time);
    const rows = segments.querySelectorAll<HTMLElement>(".segment");
    const target = rows[index];
    if (!target) return;
    hidePeek();
    origin = { cite: time, scrollY: window.scrollY };
    options.switchTab("transcript");
    clearHits();
    target.classList.add("cite-hit");
    for (let i = index + 1, left = FOLLOWING; i < rows.length && left > 0; i++) {
      // Реплики скрытого фильтром участника пропускаем: подсветка — для видимого текста.
      if (rows[i].classList.contains("hidden")) continue;
      rows[i].classList.add("cite-near");
      left--;
    }
    // Ссылка важнее фильтра: найденную реплику показываем, даже если участник скрыт.
    target.classList.remove("hidden");
    target.scrollIntoView({ block: "center" });
    back.classList.remove("hidden");
  }

  function returnToSummary() {
    back.classList.add("hidden");
    if (!origin) return;
    const { cite, scrollY } = origin;
    origin = null;
    options.switchTab("summary");
    window.scrollTo({ top: scrollY });
    const el = summary.querySelector<HTMLElement>(`.summary-cite[data-cite="${cite}"]`);
    el?.classList.add("cite-return");
    setTimeout(() => el?.classList.remove("cite-return"), 1200);
  }

  summary.addEventListener("click", (event) => {
    const cite = citeOf(event.target);
    if (cite) jump(cite);
  });
  summary.addEventListener("mouseover", (event) => {
    const cite = citeOf(event.target);
    if (cite && matchMedia("(hover: hover)").matches) showPeek(cite);
  });
  summary.addEventListener("mouseout", (event) => {
    if (citeOf(event.target)) hidePeek();
  });
  window.addEventListener("scroll", hidePeek, { passive: true });
  back.addEventListener("click", returnToSummary);

  return {
    /** Ручное переключение вкладок отменяет возврат. */
    reset() {
      hidePeek();
      origin = null;
      back.classList.add("hidden");
    },
  };
}
