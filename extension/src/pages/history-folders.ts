import type { SttApiClient } from "@shared/api-client";
import type { Folder, FolderSettings, SessionInfo } from "@shared/types";
import { formatDateTime, plural } from "@shared/utils";

const linkIcon =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/></svg>';
const STORAGE_KEY = "history-folder";
const COLLAPSED_KEY = `${STORAGE_KEY}-collapsed`;
const LINKS_KEY = `${STORAGE_KEY}-links-open`;
const MAX_FOLDER_DEPTH = 5;
const FOLDER_MIME = "application/x-rechiv-folder";
const SESSION_MIME = "application/x-rechiv-session";
const folderIcon =
  '<svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M3 7.5A2.5 2.5 0 0 1 5.5 5h3.6l2 2.2h7.4A2.5 2.5 0 0 1 21 9.7v7.8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z"/></svg>';

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = "") {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}
function button(text: string, action: () => void, className = "folder-menu-item") {
  const node = element("button", className, text);
  node.type = "button";
  node.addEventListener("click", action);
  return node;
}
function color(node: HTMLElement, folder: Pick<Folder, "color">) {
  node.style.setProperty("--folder-fg", `var(--speaker-${folder.color}-fg)`);
  node.style.setProperty("--folder-bg", `var(--speaker-${folder.color}-bg)`);
}

type SettingsState = {
  saved: Required<FolderSettings>;
  draft: Required<FolderSettings>;
  pending: boolean;
  saving: boolean;
  message: string;
  error: boolean;
};
const settingsOf = (folder: Folder): Required<FolderSettings> => ({
  autoRecord: false,
  livePanel: false,
  autoSummary: false,
  titleTemplate: "",
  retentionDays: 0,
  ...folder.settings,
});

export class HistoryFolders {
  current = "all";
  folders: Folder[] = [];
  sessions: SessionInfo[] = [];
  private menu: HTMLElement | null = null;
  private trigger: HTMLButtonElement | null = null;
  private menuSession = "";
  private restoreTriggerFocus = false;
  private dialog: HTMLDialogElement | null = null;
  private draggedSession: SessionInfo | null = null;
  private collapsed = new Set<string>();
  private currentPath = "";
  private draggedFolder: Folder | null = null;
  private dropTarget: HTMLElement | null = null;

  private drawer: HTMLElement | null = null;
  private drawerFolder = "";
  private drawerTrigger: HTMLElement | null = null;
  private flushTemplate: (() => void) | null = null;
  private syncDrawer: (() => void) | null = null;
  private syncLinks: (() => void) | null = null;
  private settingsStates = new Map<string, SettingsState>();
  private savingSettings = false;
  private linksOpen = false;
  private rulesObserver: ResizeObserver | null = null;

  constructor(
    private api: SttApiClient,
    private refresh: () => Promise<void>,
    private interactionChanged: () => void = () => undefined,
  ) {
    try {
      this.linksOpen = localStorage.getItem(LINKS_KEY) === "1";
      this.current = localStorage.getItem(STORAGE_KEY) || "all";
      const collapsed: unknown = JSON.parse(localStorage.getItem(COLLAPSED_KEY) || "[]");
      if (Array.isArray(collapsed))
        this.collapsed = new Set(collapsed.filter((id): id is string => typeof id === "string"));
    } catch {
      /* Хранилище может быть отключено. */
    }
    document.getElementById("new-folder")?.addEventListener("click", () => this.nameDialog());
    document.getElementById("folder-actions")?.addEventListener("click", (event) => {
      const folder = this.folder(this.current);
      if (folder) this.folderMenu(event.currentTarget as HTMLButtonElement, folder);
    });
    document.getElementById("folder-settings")?.addEventListener("click", (event) => {
      const folder = this.folder(this.current);
      if (!folder) return;
      if (this.drawer) this.closeDrawer();
      else this.settingsDrawer(folder, event.currentTarget as HTMLElement);
    });
    document.addEventListener(
      "click",
      (event) => {
        const target = event.target as Element;
        if (
          this.drawer &&
          !this.drawer.contains(target) &&
          !target.closest("#folder-settings, .folder-add-link")
        )
          this.closeDrawer();
      },
      true,
    );
    document.addEventListener("click", (event) => {
      const target = event.target as Node;
      if (this.menu && !this.menu.contains(target) && !this.trigger?.contains(target))
        this.closeMenu(false);
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && this.drawer && !this.dialog) {
        event.preventDefault();
        this.closeDrawer();
      }
      if (event.key === "Escape" && this.menu) {
        event.preventDefault();
        this.closeMenu();
      }
    });
    window.addEventListener("resize", () => this.positionMenu());
    window.addEventListener("scroll", () => this.positionMenu(), true);
  }

  folder(id?: string) {
    return this.folders.find((folder) => folder.id === id);
  }
  private path(id: string): Folder[] {
    const path: Folder[] = [];
    const seen = new Set<string>();
    let folder = this.folder(id);
    while (folder && !seen.has(folder.id)) {
      seen.add(folder.id);
      path.unshift(folder);
      folder = this.folder(folder.parentId);
    }
    return path;
  }
  private pathName(id: string) {
    return this.path(id)
      .map((folder) => folder.name)
      .join(" / ");
  }
  private children(id: string) {
    return this.folders.filter((folder) => (folder.parentId || "") === id);
  }
  private tree(parentId = "", depth = 1): { folder: Folder; depth: number }[] {
    if (depth > MAX_FOLDER_DEPTH) return [];
    return this.children(parentId).flatMap((folder) => [
      { folder, depth },
      ...this.tree(folder.id, depth + 1),
    ]);
  }
  private ownCount(id: string) {
    return this.sessions.filter((session) => session.folderId === id).length;
  }
  private saveCollapsed() {
    try {
      localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...this.collapsed]));
    } catch {
      /* Хранилище может быть отключено. */
    }
  }
  private expandAncestors() {
    for (const folder of this.path(this.current).slice(0, -1)) this.collapsed.delete(folder.id);
    this.saveCollapsed();
  }
  private canMove(folder: Folder, parentId: string) {
    const parentPath = this.path(parentId);
    if (parentPath.some((ancestor) => ancestor.id === folder.id)) return false;
    const height = Math.max(1, ...this.tree(folder.id).map((item) => item.depth + 1));
    return parentPath.length + height <= MAX_FOLDER_DEPTH;
  }
  get paused() {
    return !!this.draggedSession || !!this.draggedFolder || !!this.menu;
  }
  visible() {
    return this.sessions.filter(
      (session) =>
        this.current === "all" ||
        (this.current === "inbox"
          ? !this.folder(session.folderId)
          : session.folderId === this.current),
    );
  }
  update(folders: Folder[], sessions: SessionInfo[]) {
    this.restoreTriggerFocus = !!this.trigger && document.activeElement === this.trigger;
    this.folders = folders;
    this.sessions = sessions;
    if (this.current !== "all" && this.current !== "inbox" && !this.folder(this.current))
      this.select("all", false);
    const path = this.path(this.current)
      .map((folder) => folder.id)
      .join("/");
    if (path !== this.currentPath) {
      this.currentPath = path;
      this.expandAncestors();
    }
    this.renderNavigation();
    this.renderHead();
    if (this.drawer && (!this.folder(this.drawerFolder) || this.current !== this.drawerFolder))
      this.closeDrawer();
    const state = this.settingsStates.get(this.drawerFolder);
    const folder = this.folder(this.drawerFolder);
    if (folder && state && !state.saving && !state.pending) {
      state.saved = settingsOf(folder);
      state.draft = { ...state.saved };
      this.syncDrawer?.();
    }
    this.syncLinks?.();
  }
  private select(id: string, refresh = true) {
    if (this.drawer) this.closeDrawer();
    this.current = id;
    this.expandAncestors();
    try {
      localStorage.setItem(STORAGE_KEY, id);
    } catch {
      /* Хранилище может быть отключено. */
    }
    this.closeMenu(false);
    if (refresh) void this.refresh();
  }
  private renderNavigation() {
    const nav = document.getElementById("folders");
    if (!nav) return;
    const focused = (document.activeElement as HTMLElement | null)?.dataset.folder;
    nav.replaceChildren();
    const items = [
      { id: "all", name: "Все созвоны" },
      { id: "inbox", name: "Входящие" },
      ...this.tree()
        .filter(
          ({ folder }) =>
            !this.path(folder.id)
              .slice(0, -1)
              .some((ancestor) => this.collapsed.has(ancestor.id)),
        )
        .map(({ folder }) => folder),
    ];
    for (const item of items) {
      const f = this.folder(item.id);
      const node = button("", () => this.select(item.id), "folder-nav-item");
      node.dataset.folder = item.id;
      this.setupDrop(node, item.id);
      if (this.current === item.id) node.setAttribute("aria-current", "page");
      const name = element("span", "folder-name");
      name.append(element("span", "folder-dot"), element("span", "folder-label", item.name));
      node.title = f ? this.pathName(f.id) : item.name;
      if (f) color(node, f);
      if (f?.rules.length) {
        const rule = element("span", "folder-rule-icon");
        rule.innerHTML = linkIcon;
        rule.title = "Есть правило по ссылке";
        name.append(rule);
      }
      const count = this.sessions.filter(
        (s) =>
          item.id === "all" ||
          (item.id === "inbox" ? !this.folder(s.folderId) : s.folderId === item.id),
      ).length;
      node.append(name, element("span", "folder-count", String(count)));
      if (f) {
        const row = element("div", "folder-tree-row");
        row.style.setProperty("--folder-depth", String(this.path(f.id).length - 1));
        const toggle = button(
          this.collapsed.has(f.id) ? "▸" : "▾",
          () => {
            if (this.collapsed.has(f.id)) this.collapsed.delete(f.id);
            else this.collapsed.add(f.id);
            this.saveCollapsed();
            this.renderNavigation();
            document.querySelector<HTMLButtonElement>(`[data-collapse="${f.id}"]`)?.focus();
          },
          "folder-collapse",
        );
        toggle.dataset.collapse = f.id;
        toggle.setAttribute("aria-label", `Подпапки «${f.name}»`);
        toggle.setAttribute("aria-expanded", String(!this.collapsed.has(f.id)));
        if (!this.children(f.id).length) toggle.hidden = true;
        row.append(toggle, node);
        if (this.path(f.id).length < MAX_FOLDER_DEPTH) {
          const add = button("+", () => this.nameDialog(undefined, f.id), "folder-add-child");
          add.title = `Новая подпапка в «${f.name}»`;
          add.setAttribute("aria-label", add.title);
          row.append(add);
        }
        this.setupFolderDrag(node, f);
        nav.append(row);
      } else nav.append(node);
      if (focused === item.id) node.focus();
    }
  }
  private renderHead() {
    const folder = this.folder(this.current);
    const title = document.getElementById("history-title");
    if (title) {
      title.replaceChildren();
      if (folder) {
        const icon = element("span", "folder-title-icon");
        icon.innerHTML = folderIcon;
        color(icon, folder);
        title.append(icon);
      }
      title.append(
        document.createTextNode(
          folder?.name ?? (this.current === "inbox" ? "Входящие" : "Все созвоны"),
        ),
      );
    }
    document.getElementById("folder-breadcrumbs")?.remove();
    if (folder && title) {
      const crumbs = element("nav", "folder-breadcrumbs");
      crumbs.id = "folder-breadcrumbs";
      crumbs.setAttribute("aria-label", "Путь папки");
      crumbs.append(button("Все созвоны", () => this.select("all"), "folder-crumb"));
      for (const ancestor of this.path(folder.id).slice(0, -1)) {
        crumbs.append(
          document.createTextNode(" / "),
          button(ancestor.name, () => this.select(ancestor.id), "folder-crumb"),
        );
      }
      title.before(crumbs);
    }
    const eyebrow = document.getElementById("history-eyebrow");
    if (eyebrow) eyebrow.hidden = !!folder;
    const copy = document.querySelector<HTMLElement>(".hero-copy");
    if (copy) copy.hidden = !!folder;
    const actions = document.getElementById("folder-actions");
    if (actions) actions.hidden = !folder;
    const settings = document.getElementById("folder-settings");
    if (settings) {
      settings.hidden = !folder;
      settings.setAttribute(
        "aria-expanded",
        String(!!this.drawer && this.drawerFolder === folder?.id),
      );
      settings.setAttribute("aria-pressed", settings.getAttribute("aria-expanded")!);
    }
    this.rulesObserver?.disconnect();
    const banner = document.getElementById("folder-banner");
    if (!banner) return;
    banner.replaceChildren();
    if (folder) {
      const children = this.children(folder.id);
      const canNest = this.path(folder.id).length < MAX_FOLDER_DEPTH;
      if (children.length || canNest) {
        const subfolders = element("nav", "folder-children");
        subfolders.setAttribute("aria-label", "Подпапки");
        for (const child of children) {
          const node = button("", () => this.select(child.id), "folder-button folder-child");
          node.append(
            element("span", "folder-dot"),
            document.createTextNode(child.name),
            element("span", "folder-count", String(this.ownCount(child.id))),
          );
          color(node, child);
          subfolders.append(node);
        }
        if (canNest)
          subfolders.append(
            button(
              "+ Подпапка",
              () => this.nameDialog(undefined, folder.id),
              "folder-button folder-new-child",
            ),
          );
        banner.append(subfolders);
      }
      banner.append(this.rulesBar(folder));
    } else if (this.current === "inbox") {
      banner.append(
        element(
          "div",
          "inbox-note",
          "Здесь созвоны без папки. Перенесите созвон через «⋯», там же можно включить правило для его ссылки.",
        ),
      );
    }
  }
  decorate(session: SessionInfo, details: HTMLElement, card: HTMLElement) {
    this.setupDrag(card, session);
    const folder = this.folder(session.folderId);
    if (this.current === "all") {
      const chip = element("span", "folder-chip", folder ? this.pathName(folder.id) : "Входящие");
      if (folder) color(chip, folder);
      details.append(chip);
    } else if (folder && session.folderByRule)
      details.append(element("span", "folder-hint", "↗ по правилу"));
    const more = button("⋯", () => this.sessionMenu(more, session), "session-more");
    more.dataset.sessionMenu = session.sessionId;
    more.setAttribute("aria-label", "Действия с созвоном");
    more.setAttribute("aria-haspopup", "menu");
    more.setAttribute("aria-expanded", String(this.menuSession === session.sessionId));
    more.addEventListener("click", (event) => event.stopPropagation());
    card.append(more);
    if (this.menu && this.menuSession === session.sessionId) {
      this.trigger = more;
      card.classList.add("menu-open");
    }
  }
  afterRender() {
    if (this.restoreTriggerFocus) {
      this.trigger?.focus();
      this.restoreTriggerFocus = false;
    }
    if (this.menu && !this.trigger?.isConnected) this.closeMenu(false);
    this.positionMenu();
  }
  private setupDrag(card: HTMLElement, session: SessionInfo) {
    card.draggable = true;
    let blocked = false;
    let suppressClick = false;
    const isControl = (target: EventTarget | null) =>
      target instanceof Element &&
      !!target.closest('button, input, textarea, select, a, [contenteditable="true"]');
    // У dragstart целью бывает карточка, даже если мышь нажали на кнопку.
    card.addEventListener("mousedown", (event) => {
      blocked = isControl(event.target);
      suppressClick = false;
    });
    card.addEventListener("keydown", () => {
      suppressClick = false;
    });
    card.addEventListener(
      "click",
      (event) => {
        if (!suppressClick) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        suppressClick = false;
      },
      true,
    );
    card.addEventListener("dragstart", (event) => {
      if (!card.draggable || blocked || isControl(event.target) || !event.dataTransfer) {
        event.preventDefault();
        return;
      }
      this.draggedSession = session;
      suppressClick = true;
      event.dataTransfer.setData(SESSION_MIME, session.sessionId);
      event.dataTransfer.setData("text/plain", session.sessionId);
      event.dataTransfer.effectAllowed = "move";
      // Снимок всей карточки закрывает панель папок; за курсором тянется компактная плашка.
      const ghost = element("div", "drag-ghost");
      ghost.append(
        element("span", "drag-ghost-date", formatDateTime(new Date(session.createdAt)).date),
        element(
          "span",
          "drag-ghost-title",
          card.querySelector(".session-title")?.textContent?.trim() ||
            session.title ||
            "Без названия",
        ),
      );
      document.body.append(ghost);
      event.dataTransfer.setDragImage(ghost, 16, ghost.offsetHeight / 2);
      setTimeout(() => ghost.remove());
      card.classList.add("dragging");
      this.markDropTargets(session);
      this.closeMenu(false);
      this.interactionChanged();
    });
    card.addEventListener("dragend", () => {
      if (this.draggedSession !== session) return;
      this.draggedSession = null;
      card.classList.remove("dragging");
      this.markDropTargets(null);
      this.clearDropTarget();
      this.interactionChanged();
    });
  }
  private setupFolderDrag(node: HTMLButtonElement, folder: Folder) {
    node.draggable = true;
    let suppressClick = false;
    node.addEventListener("mousedown", () => {
      suppressClick = false;
    });
    node.addEventListener("keydown", () => {
      suppressClick = false;
    });
    node.addEventListener(
      "click",
      (event) => {
        if (!suppressClick) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        suppressClick = false;
      },
      true,
    );
    node.addEventListener("dragstart", (event) => {
      if (!event.dataTransfer) {
        event.preventDefault();
        return;
      }
      this.draggedFolder = folder;
      suppressClick = true;
      event.dataTransfer.setData(FOLDER_MIME, folder.id);
      event.dataTransfer.effectAllowed = "move";
      node.classList.add("dragging");
      if (folder.parentId) {
        const root = button(
          "На верхний уровень",
          () => undefined,
          "folder-nav-item folder-root-drop",
        );
        this.setupDrop(root, "");
        document.getElementById("folders")?.append(root);
      }
      document.querySelector(".folder-sidebar")?.classList.add("drop-ready");
      for (const target of document.querySelectorAll<HTMLElement>("[data-folder]")) {
        const id = target.dataset.folder!;
        target.classList.toggle(
          "drop-denied",
          !this.folder(id) || id === folder.parentId || !this.canMove(folder, id),
        );
      }
      this.closeMenu(false);
      this.interactionChanged();
    });
    node.addEventListener("dragend", () => {
      this.draggedFolder = null;
      node.classList.remove("dragging");
      document.querySelector(".folder-root-drop")?.remove();
      this.markDropTargets(null);
      this.clearDropTarget();
      this.interactionChanged();
    });
  }
  private markDropTargets(session: SessionInfo | null) {
    document.querySelector(".folder-sidebar")?.classList.toggle("drop-ready", !!session);
    const from = session ? (this.folder(session.folderId)?.id ?? "") : "";
    for (const node of document.querySelectorAll<HTMLElement>(".folder-nav-item")) {
      const id = node.dataset.folder ?? "";
      const target = id === "inbox" ? "" : id;
      node.classList.toggle("drop-denied", !!session && (id === "all" || target === from));
    }
  }
  private clearDropTarget() {
    this.dropTarget?.classList.remove("drag-over");
    this.dropTarget = null;
  }
  private setupDrop(node: HTMLButtonElement, id: string) {
    const folderId = id === "inbox" ? "" : id;
    const accepts = (event: DragEvent) => {
      if (this.draggedFolder)
        return (
          !!event.dataTransfer?.types.includes(FOLDER_MIME) &&
          (id === "" || !!this.folder(id)) &&
          (this.draggedFolder.parentId || "") !== id &&
          this.canMove(this.draggedFolder, id)
        );
      return (
        !!this.draggedSession &&
        !!event.dataTransfer?.types.includes(SESSION_MIME) &&
        id !== "all" &&
        (this.folder(this.draggedSession.folderId)?.id ?? "") !== folderId
      );
    };
    const over = (event: DragEvent) => {
      const accepted = accepts(event);
      if (event.dataTransfer) event.dataTransfer.dropEffect = accepted ? "move" : "none";
      if (!accepted) {
        this.clearDropTarget();
        return;
      }
      event.preventDefault();
      if (this.dropTarget !== node) this.clearDropTarget();
      this.dropTarget = node;
      node.classList.add("drag-over");
    };
    node.addEventListener("dragenter", over);
    node.addEventListener("dragover", over);
    node.addEventListener("dragleave", (event) => {
      if (event.relatedTarget instanceof Node && node.contains(event.relatedTarget)) return;
      if (this.dropTarget === node) this.clearDropTarget();
    });
    node.addEventListener("drop", (event) => {
      this.markDropTargets(null);
      this.clearDropTarget();
      if (!accepts(event)) return;
      event.preventDefault();
      event.stopPropagation();
      if (this.draggedFolder) {
        if (event.dataTransfer!.getData(FOLDER_MIME) === this.draggedFolder.id)
          this.moveFolder(this.draggedFolder, id);
        return;
      }
      const session = this.draggedSession!;
      if (event.dataTransfer!.getData(SESSION_MIME) !== session.sessionId) return;
      this.moveSession(session, folderId);
    });
  }
  private moveFolder(folder: Folder, parentId: string) {
    this.run(async () => {
      await this.api.moveFolder(folder.id, parentId);
      this.closeMenu();
    });
  }
  private moveSession(session: SessionInfo, folderId: string) {
    this.run(async () => {
      await this.api.moveSession(session.sessionId, folderId);
      this.closeMenu();
    });
  }
  private openMenu(trigger: HTMLButtonElement, sessionID = "") {
    if (this.menu && this.trigger === trigger) {
      this.closeMenu();
      return null;
    }
    this.closeMenu(false);
    this.trigger = trigger;
    this.menuSession = sessionID;
    trigger.setAttribute("aria-expanded", "true");
    trigger.closest(".session-card")?.classList.add("menu-open");
    const menu = element("div", "folder-menu");
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", sessionID ? "Действия с созвоном" : "Действия с папкой");
    menu.addEventListener("keydown", (event) => {
      const items = Array.from(
        menu.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled)"),
      );
      const index = items.indexOf(document.activeElement as HTMLElement);
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        items[(index + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
      }
      if (event.key === "Tab") this.closeMenu(false);
    });
    this.menu = menu;
    document.body.append(menu);
    this.interactionChanged();
    return menu;
  }
  private finishMenu() {
    this.menu?.querySelectorAll("button").forEach((item) => {
      item.setAttribute("role", "menuitem");
    });
    this.positionMenu();
    this.menu?.querySelector<HTMLElement>("button:not(:disabled)")?.focus();
  }
  private positionMenu() {
    if (!this.menu || !this.trigger) return;
    const rect = this.trigger.getBoundingClientRect();
    const height = this.menu.offsetHeight;
    const width = this.menu.offsetWidth;
    this.menu.style.left = `${Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8))}px`;
    this.menu.style.top = `${Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - height - 8))}px`;
  }
  private closeMenu(focus = true) {
    const wasOpen = !!this.menu;
    this.menu?.remove();
    this.menu = null;
    this.menuSession = "";
    this.trigger?.setAttribute("aria-expanded", "false");
    this.trigger?.closest(".session-card")?.classList.remove("menu-open");
    if (focus) this.trigger?.focus();
    this.trigger = null;
    if (wasOpen) this.interactionChanged();
  }
  private sessionMenu(trigger: HTMLButtonElement, session: SessionInfo) {
    const menu = this.openMenu(trigger, session.sessionId);
    if (!menu) return;
    menu.append(element("div", "eyebrow", "Перенести в папку"));
    const target = this.folder(session.folderId);
    for (const { folder: item, depth } of [
      ...this.tree(),
      { folder: { id: "", name: "Входящие", color: -1 }, depth: 1 },
    ]) {
      const move = button(`${item.name}${(target?.id ?? "") === item.id ? " ✓" : ""}`, () =>
        this.moveSession(session, item.id),
      );
      const dot = element("span", "folder-dot");
      if (item.color >= 0) color(dot, { color: item.color });
      move.prepend(dot);
      move.style.paddingInlineStart = `${10 + (depth - 1) * 18}px`;
      move.dataset.moveTo = item.id;
      menu.append(move);
    }
    const owner = this.folders.find((f) => f.rules.some((rule) => rule.url === session.callKey));
    const label = element("label", "rule-toggle");
    const toggle = element("input", "");
    toggle.type = "checkbox";
    toggle.checked = !!target && owner?.id === target.id;
    toggle.disabled = !target || !session.callKey;
    toggle.setAttribute("role", "menuitemcheckbox");
    toggle.setAttribute("aria-checked", String(toggle.checked));
    const copy = element("span", "");
    copy.append(
      element(
        "b",
        "",
        `Класть созвоны по этой ссылке ${target ? `в «${target.name}»` : "в папку"}`,
      ),
    );
    copy.append(element("code", "", session.callKey || "Нет корректной ссылки"));
    if (!target) copy.append(element("span", "folder-hint", "Сначала выберите папку"));
    if (owner && owner.id !== target?.id)
      copy.append(element("span", "folder-hint", `Сейчас правило ведёт в «${owner.name}»`));
    label.append(toggle, copy);
    menu.append(label);
    toggle.addEventListener("change", () => {
      if (!target || !session.callKey) return;
      const enabled = toggle.checked;
      toggle.disabled = true;
      this.run(
        async () => {
          if (enabled) {
            const result = await this.api.addFolderRule(target.id, session.callKey!);
            this.closeMenu();
            if (result.matching.length)
              this.askPast(result.folder, session.callKey!, result.matching, trigger);
          } else {
            await this.api.deleteFolderRule(target.id, session.callKey!);
            this.closeMenu();
          }
        },
        () => {
          toggle.checked = !enabled;
          toggle.disabled = false;
        },
      );
    });
    menu.append(
      button(
        "Удалить запись",
        () => {
          if (!confirm("Удалить эту запись?")) return;
          this.run(async () => {
            await this.api.deleteSession(session.sessionId);
            this.closeMenu();
          });
        },
        "folder-menu-item danger",
      ),
    );
    this.finishMenu();
  }
  private folderMenu(trigger: HTMLButtonElement, folder: Folder) {
    const menu = this.openMenu(trigger);
    if (!menu) return;
    menu.append(
      button("Переименовать", () => {
        this.closeMenu();
        this.nameDialog(folder);
      }),
    );
    const create = button("Новая подпапка", () => {
      this.closeMenu();
      this.nameDialog(undefined, folder.id);
    });
    create.disabled = this.path(folder.id).length >= MAX_FOLDER_DEPTH;
    if (create.disabled) {
      create.title = `Максимум ${MAX_FOLDER_DEPTH} уровней папок`;
      menu.append(element("div", "folder-hint", create.title));
    }
    const move = button("Перенести в", () => this.folderMoveMenu(menu, folder));
    move.addEventListener("click", (event) => event.stopPropagation());
    menu.append(create, move);
    menu.append(
      button(
        "Удалить папку",
        () => {
          this.closeMenu();
          this.deleteDialog(folder);
        },
        "folder-menu-item danger",
      ),
    );
    this.finishMenu();
  }
  private folderMoveMenu(menu: HTMLElement, folder: Folder) {
    menu.replaceChildren(element("div", "eyebrow", "Перенести в"));
    const targets = [{ folder: { id: "", name: "Верхний уровень" }, depth: 1 }, ...this.tree()];
    for (const { folder: target, depth } of targets) {
      if (this.path(target.id).some((ancestor) => ancestor.id === folder.id)) continue;
      const move = button(target.name, () => this.moveFolder(folder, target.id));
      move.dataset.moveFolderTo = target.id;
      move.style.paddingInlineStart = `${10 + (depth - 1) * 18}px`;
      move.disabled = !this.canMove(folder, target.id) || (folder.parentId || "") === target.id;
      if (move.disabled)
        move.title =
          (folder.parentId || "") === target.id
            ? "Уже здесь"
            : `Поддерево превысит ${MAX_FOLDER_DEPTH} уровней`;
      menu.append(move);
    }
    this.finishMenu();
  }
  private deleteDialog(folder: Folder) {
    if (this.dialog) return;
    const dialog = this.createDialog(
      `Удалить папку «${folder.name}»?`,
      document.getElementById("folder-actions") ?? undefined,
    );
    const destination = folder.parentId ? `«${this.pathName(folder.parentId)}»` : "«Входящие»";
    const children = this.children(folder.id);
    const list = element("ul", "folder-delete-details");
    const own = this.ownCount(folder.id);
    if (own) list.append(element("li", "", `Созвоны (${own}) → ${destination}.`));
    if (children.length)
      list.append(
        element(
          "li",
          "",
          `Подпапки (${children.length}: ${children.map((child) => child.name).join(", ")}) → ${folder.parentId ? destination : "на верхний уровень"}.`,
        ),
      );
    if (folder.rules.length)
      list.append(element("li", "", `Правила папки (${folder.rules.length}) удалятся.`));
    if (!list.childElementCount) list.append(element("li", "", "Папка пустая."));
    dialog.append(list, element("p", "", "Записи не удаляются."));
    const actions = element("div", "dialog-actions");
    const remove = button(
      "Удалить папку",
      () => {
        remove.disabled = true;
        this.run(
          async () => {
            await this.api.deleteFolder(folder.id);
            this.select(folder.parentId || "all", false);
            dialog.close();
          },
          () => {
            remove.disabled = false;
          },
        );
      },
      "folder-button danger",
    );
    actions.append(
      button("Отмена", () => dialog.close(), "folder-button"),
      remove,
    );
    dialog.append(actions);
    actions.querySelector("button")?.focus();
  }
  private createDialog(title: string, trigger?: HTMLElement) {
    const dialog = element("dialog", "folder-dialog");
    const heading = element("h2", "", title);
    heading.id = "folder-dialog-title";
    dialog.setAttribute("aria-labelledby", heading.id);
    dialog.setAttribute("aria-modal", "true");
    dialog.append(heading);
    this.dialog = dialog;
    document.body.append(dialog);
    dialog.addEventListener("close", () => {
      dialog.remove();
      this.dialog = null;
      const sessionTrigger = Array.from(
        document.querySelectorAll<HTMLElement>("[data-session-menu]"),
      ).find((node) => node.dataset.sessionMenu === trigger?.dataset.sessionMenu);
      if (trigger?.isConnected) trigger.focus();
      else if (sessionTrigger) sessionTrigger.focus();
      else document.querySelector<HTMLElement>('.folder-nav-item[aria-current="page"]')?.focus();
    });
    dialog.showModal();
    return dialog;
  }
  private rulesBar(folder: Folder) {
    const bar = element("section", "folder-rules");
    bar.setAttribute("aria-label", "Ссылки папки");
    const label = element("span", "rules-label", "Ссылки");
    if (folder.rules.length)
      label.append(element("span", "folder-rules-count", String(folder.rules.length)));
    const chips = element("div", "folder-rules-chips");
    for (const rule of folder.rules) {
      const chip = element("span", "folder-rule", rule.url);
      chip.title = rule.url;
      chips.append(chip);
    }
    if (!folder.rules.length)
      chips.append(element("span", "folder-hint", "нет — новые записи сюда сами не попадут"));
    const toggleLinks = () => {
      this.linksOpen = !this.linksOpen;
      try {
        localStorage.setItem(LINKS_KEY, this.linksOpen ? "1" : "0");
      } catch {
        /* Хранилище может быть отключено. */
      }
      measure();
    };
    const more = button("", toggleLinks, "folder-more-links");
    const toggle = button("⌄", toggleLinks, "folder-links-toggle");
    const add = button(
      "+ Ссылка",
      () => this.settingsDrawer(folder, add, true),
      "folder-button folder-add-link",
    );
    const actions = element("div", "folder-links-tools");
    actions.append(more, add, toggle);
    bar.append(label, chips, actions);
    const measure = () => {
      const items = [...chips.querySelectorAll<HTMLElement>(".folder-rule")];
      bar.classList.toggle("expanded", this.linksOpen);
      toggle.setAttribute("aria-expanded", String(this.linksOpen));
      toggle.setAttribute("aria-label", this.linksOpen ? "Свернуть ссылки" : "Показать все ссылки");
      for (const chip of items) chip.hidden = false;
      more.hidden = true;
      toggle.hidden = !items.length;
      if (this.linksOpen || !items.length) return;
      toggle.hidden = !items.some((chip) => chip.scrollWidth > chip.clientWidth + 1);
      if (chips.scrollWidth <= chips.clientWidth + 1) return;
      // Резервируем место для кнопок перед скрытием невместившихся ссылок.
      toggle.hidden = false;
      more.hidden = false;
      more.textContent = `ещё ${items.length}`;
      let hidden = 0;
      for (let i = items.length - 1; i >= 0 && chips.scrollWidth > chips.clientWidth + 1; i--) {
        items[i].hidden = true;
        hidden++;
      }
      more.textContent = `ещё ${hidden}`;
      more.hidden = !hidden;
      toggle.hidden = !hidden && !items.some((chip) => chip.scrollWidth > chip.clientWidth + 1);
    };
    if (typeof ResizeObserver !== "undefined") {
      this.rulesObserver = new ResizeObserver(measure);
      this.rulesObserver.observe(bar);
    }
    queueMicrotask(() => {
      if (bar.isConnected) measure();
    });
    return bar;
  }
  private drawerLinks(id: string) {
    const section = element("section", "folder-settings-section folder-links-section");
    const list = element("div", "folder-link-list");
    const input = element("input", "folder-link-input");
    input.placeholder = "Вставьте ссылку на созвон";
    input.setAttribute("aria-label", input.placeholder);
    input.autocomplete = "off";
    input.spellcheck = false;
    const error = element("div", "folder-error");
    error.id = "folder-link-error";
    error.setAttribute("aria-live", "polite");
    input.setAttribute("aria-describedby", error.id);
    const notice = element("div", "folder-link-notice");
    notice.setAttribute("aria-live", "polite");
    let fresh = "";
    let busy = false;
    const fail = (err: unknown) => {
      error.textContent = err instanceof Error ? err.message : String(err);
    };
    const render = () => {
      const folder = this.folder(id);
      list.replaceChildren();
      for (const rule of folder?.rules ?? []) {
        const row = element("div", `folder-link-item${rule.url === fresh ? " fresh" : ""}`);
        const count = this.sessions.filter(
          (s) => s.folderId === id && s.callKey === rule.url,
        ).length;
        const remove = button(
          "×",
          () => {
            remove.disabled = true;
            error.textContent = "";
            void (async () => {
              try {
                await this.api.deleteFolderRule(id, rule.url);
                notice.textContent =
                  "Ссылка удалена. Созвоны, уже разложенные по ней, остались в папке.";
                await this.refresh();
              } catch (err) {
                fail(err);
                remove.disabled = false;
              }
            })();
          },
          "remove-rule",
        );
        remove.setAttribute("aria-label", `Удалить ссылку ${rule.url}`);
        row.append(
          element("span", "folder-link-url", rule.url),
          element(
            "span",
            "folder-link-count",
            count ? `${count} ${plural(count, "созвон", "созвона", "созвонов")}` : "ещё не было",
          ),
          remove,
        );
        list.append(row);
      }
      if (!folder?.rules.length)
        list.append(
          element(
            "div",
            "folder-links-empty",
            "Ссылок нет. Вставьте ссылку регулярной встречи — дальше записи по ней будут попадать сюда.",
          ),
        );
    };
    const addLink = async () => {
      if (busy) return;
      const raw = input.value.trim();
      if (!raw) {
        input.focus();
        return;
      }
      busy = true;
      add.disabled = true;
      error.textContent = "";
      input.removeAttribute("aria-invalid");
      notice.replaceChildren();
      const previous = this.folders.map((f) => ({
        id: f.id,
        path: this.pathName(f.id),
        rules: [...f.rules],
      }));
      try {
        const result = await this.api.addFolderRule(id, raw);
        let normalized = raw;
        try {
          const url = new URL(raw.includes("://") ? raw : `https://${raw.replace(/^\/\//, "")}`);
          normalized =
            url.host.toLowerCase().replace(/^www\./, "") + url.pathname.replace(/\/+$/, "");
        } catch {
          /* Ключ подтверждает сервер. */
        }
        const own = previous.find((f) => f.id === id);
        const key =
          result.folder.rules.find((r) => r.url === normalized)?.url ??
          result.folder.rules.find((r) => !own?.rules.some((old) => old.url === r.url))?.url ??
          normalized;
        const owner = previous.find((f) => f.rules.some((r) => r.url === key));
        for (const folder of this.folders) {
          folder.rules =
            folder.id === id ? result.folder.rules : folder.rules.filter((r) => r.url !== key);
        }
        if (input.value.trim() === raw) input.value = "";
        fresh = key;
        notice.append(
          element(
            "div",
            "",
            owner?.id === id
              ? "Эта ссылка уже есть в папке."
              : `Добавлено: ${key}${raw !== key ? " — query, схема и хвостовой «/» не важны" : ""}`,
          ),
        );
        if (owner && owner.id !== id)
          notice.append(
            element(
              "div",
              "",
              `Раньше ссылка вела в «${owner.path}». Теперь новые записи будут попадать сюда.`,
            ),
          );
        if (result.matching.length) {
          const past = element("div", "folder-notice info");
          past.append(element("div", "", "Прошлые созвоны по этой ссылке:"));
          const calls = element("ul", "past-sessions");
          for (const sessionId of result.matching) {
            const session = this.sessions.find((s) => s.sessionId === sessionId);
            calls.append(
              element(
                "li",
                "",
                `${session?.title || sessionId} · ${session?.folderId ? this.pathName(session.folderId) || "Входящие" : "Входящие"}`,
              ),
            );
          }
          const actions = element("div", "dialog-actions");
          const move = button(
            `Перенести ${result.matching.length}`,
            () => {
              move.disabled = true;
              void (async () => {
                try {
                  await this.api.moveFolderSessions(id, result.matching, true);
                  past.textContent = `Перенесено созвонов: ${result.matching.length}.`;
                  await this.refresh();
                } catch (err) {
                  fail(err);
                  move.disabled = false;
                }
              })();
            },
            "folder-button primary",
          );
          actions.append(
            button("Только новые", () => past.remove(), "folder-button"),
            move,
          );
          past.append(calls, actions);
          notice.append(past);
        }
        await this.refresh();
        render();
        setTimeout(() => {
          if (fresh === key) {
            fresh = "";
            render();
          }
        }, 1500);
      } catch (err) {
        fail(err);
        if (error.textContent?.endsWith(": 422"))
          error.textContent =
            "Не похоже на ссылку на созвон. Пример: https://telemost.yandex.ru/j/12345";
        input.setAttribute("aria-invalid", "true");
      } finally {
        busy = false;
        add.disabled = false;
      }
    };
    const add = button(
      "Добавить",
      () => {
        void addLink();
      },
      "folder-button",
    );
    const form = element("div", "folder-link-form");
    form.append(input, add);
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        void addLink();
      }
    });
    section.append(
      element("h3", "", "Ссылки"),
      element(
        "p",
        "folder-hint",
        "Новые записи по этим ссылкам сами попадают в папку. Ссылку можно добавить заранее, до первого созвона.",
      ),
      list,
      form,
      error,
      notice,
    );
    return { section, input, render };
  }
  private closeDrawer() {
    this.flushTemplate?.();
    this.flushTemplate = null;
    this.syncDrawer = null;
    this.syncLinks = null;
    this.drawer?.remove();
    this.drawer = null;
    document.querySelector(".folder-drawer-scrim")?.remove();
    document.body.classList.remove("folder-drawer-open");
    document.getElementById("folder-settings")?.setAttribute("aria-expanded", "false");
    document.getElementById("folder-settings")?.setAttribute("aria-pressed", "false");
    if (this.drawerTrigger?.isConnected) this.drawerTrigger.focus();
    this.drawerTrigger = null;
  }
  private async saveSettings() {
    if (this.savingSettings) return;
    this.savingSettings = true;
    try {
      for (;;) {
        const entry = [...this.settingsStates].find(([, state]) => state.pending);
        if (!entry) break;
        const [id, state] = entry;
        state.pending = false;
        state.saving = true;
        const sent = { ...state.draft };
        state.message = "Сохраняем…";
        state.error = false;
        if (this.drawerFolder === id) this.syncDrawer?.();
        try {
          const result = await this.api.setFolderSettings(id, sent);
          state.saved = { ...sent, ...result.settings };
          for (const key of Object.keys(sent) as (keyof FolderSettings)[]) {
            if (state.draft[key] === sent[key])
              Object.assign(state.draft, { [key]: state.saved[key] });
          }
          const folder = this.folder(id);
          if (folder) folder.settings = { ...state.saved };
          state.message = "Сохранено";
        } catch (error) {
          for (const key of Object.keys(sent) as (keyof FolderSettings)[]) {
            if (state.draft[key] === sent[key])
              Object.assign(state.draft, { [key]: state.saved[key] });
          }
          state.message = error instanceof Error ? error.message : String(error);
          state.error = true;
        }
        state.saving = false;
        if (this.drawerFolder === id) this.syncDrawer?.();
        try {
          await this.refresh();
        } catch {
          /* Ошибка обновления не отменяет сохранение. */
        }
      }
    } finally {
      this.savingSettings = false;
    }
  }
  private settingsDrawer(folder: Folder, source: HTMLElement, focusLinks = false) {
    if (this.drawer) {
      if (source === this.drawerTrigger) this.closeDrawer();
      else if (focusLinks)
        this.drawer.querySelector<HTMLInputElement>(".folder-link-input")?.focus();
      return;
    }
    folder = this.folder(folder.id) ?? folder;
    this.closeMenu(false);
    let state = this.settingsStates.get(folder.id);
    if (!state || (!state.pending && !state.saving)) {
      state = {
        saved: settingsOf(folder),
        draft: settingsOf(folder),
        pending: false,
        saving: false,
        message: "Изменения сохраняются сразу",
        error: false,
      };
      this.settingsStates.set(folder.id, state);
    }
    const settings = state;
    const change = (patch: FolderSettings) => {
      Object.assign(settings.draft, patch);
      settings.pending = true;
      settings.message = "Сохраняем…";
      settings.error = false;
      this.syncDrawer?.();
      void this.saveSettings();
    };
    const dialog = element("aside", "folder-settings folder-drawer");
    dialog.id = "folder-drawer";
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "false");
    dialog.setAttribute("aria-labelledby", "folder-drawer-title");
    this.drawer = dialog;
    this.drawerFolder = folder.id;
    this.drawerTrigger = source;
    const head = element("header", "folder-drawer-head");
    const titles = element("div", "folder-drawer-titles");
    const path = element("div", "folder-hint");
    const heading = element("h2", "");
    heading.id = "folder-drawer-title";
    const icon = element("span", "folder-title-icon");
    icon.innerHTML = folderIcon;
    const name = element("span", "folder-drawer-name");
    heading.append(icon, name);
    const status = element("div", "folder-save-state");
    status.setAttribute("aria-live", "polite");
    titles.append(path, heading, status);
    const close = button("×", () => this.closeDrawer(), "folder-drawer-close");
    close.setAttribute("aria-label", "Закрыть настройки папки");
    head.append(titles, close);
    const form = element("div", "folder-drawer-body");
    const links = this.drawerLinks(folder.id);
    this.syncLinks = () => {
      const current = this.folder(folder.id);
      if (!current) return;
      path.textContent = current.parentId ? this.pathName(current.parentId) : "Настройки папки";
      name.textContent = current.name;
      name.title = current.name;
      color(icon, current);
      autoRecord.hint.textContent = current.rules.length
        ? "При входе в созвон по ссылке папки"
        : "Сработает, когда у папки появится ссылка созвона";
      links.render();
    };
    dialog.append(head, form);
    document.body.append(element("div", "folder-drawer-scrim"), dialog);
    document.body.classList.add("folder-drawer-open");
    document.getElementById("folder-settings")?.setAttribute("aria-expanded", "true");
    document.getElementById("folder-settings")?.setAttribute("aria-pressed", "true");
    const titleSection = element("section", "folder-settings-section");
    const label = element("label", "folder-field", "Шаблон названия новых созвонов");
    const input = element("input", "folder-template-input");
    input.id = "folder-title-template";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.value = settings.draft.titleTemplate;
    label.htmlFor = input.id;
    let llmConfigured = false;
    const chips = element("div", "folder-template-chips");
    const llmHint = element(
      "p",
      "folder-hint folder-llm-hint",
      "Тема созвона и автосаммари доступны после подключения LLM — ",
    );
    const settingsLink = element("a", "", "настройки Rechiv");
    settingsLink.href = "settings.html";
    llmHint.append(settingsLink);
    const previewHint = element("p", "folder-hint");
    const preview = element("div", "folder-title-preview");
    const now = new Date();
    const date = now.toLocaleDateString("ru-RU");
    const example = element("span", "folder-preview-value");
    preview.append(element("span", "folder-preview-date", date), example);
    const applyNotice = element("div", "folder-notice info");
    applyNotice.hidden = true;
    applyNotice.setAttribute("aria-live", "polite");
    const savedHint = element("small", "folder-hint");
    const apply = button(
      "Применить к созвонам папки",
      () => {
        apply.disabled = true;
        const template = input.value;
        this.run(async () => {
          const result = await this.api.previewFolderTitles(folder.id);
          if (!dialog.isConnected || input.value !== template) return;
          applyNotice.replaceChildren();
          applyNotice.hidden = false;
          const total = this.sessions.filter((s) => s.folderId === folder.id).length;
          applyNotice.append(
            element(
              "div",
              "",
              result.renamed.length
                ? `Изменится ${result.renamed.length} из ${total} созвонов.`
                : "Менять нечего: автоматические названия уже соответствуют шаблону.",
            ),
          );
          if (result.manual.length) {
            applyNotice.append(
              element("div", "folder-hint", "Названы вручную и останутся как есть:"),
            );
            const list = element("ul", "folder-manual-titles");
            for (const id of result.manual) {
              list.append(
                element("li", "", this.sessions.find((s) => s.sessionId === id)?.title || id),
              );
            }
            applyNotice.append(list);
          }
          if (result.renamed.length) {
            const actions = element("div", "dialog-actions");
            const confirm = button(
              `Переименовать ${result.renamed.length}`,
              () => {
                confirm.disabled = true;
                this.run(
                  async () => {
                    const result = await this.api.applyFolderTitles(folder.id);
                    applyNotice.replaceChildren(
                      element("div", "", `Переименовано созвонов: ${result.renamed}.`),
                    );
                  },
                  () => {
                    confirm.disabled = false;
                  },
                );
              },
              "folder-button primary",
            );
            actions.append(
              confirm,
              button(
                "Отмена",
                () => {
                  applyNotice.hidden = true;
                },
                "folder-button",
              ),
            );
            applyNotice.append(actions);
          }
          syncTemplate();
        }, syncTemplate);
      },
      "folder-button",
    );
    const syncTemplate = () => {
      for (const chip of chips.querySelectorAll<HTMLButtonElement>("button")) {
        const noLlm = chip.dataset.token === "{topic}" && !llmConfigured;
        const used = input.value.includes(chip.dataset.token!);
        chip.disabled = noLlm || used;
        chip.title = noLlm
          ? "Нужно подключить LLM в настройках Rechiv"
          : used
            ? "Уже есть в шаблоне"
            : "";
      }
      const rendered =
        input.value
          .trim()
          .replaceAll("{date}", date)
          .replaceAll(
            "{time}",
            now.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }),
          )
          .replaceAll("{weekday}", now.toLocaleDateString("ru-RU", { weekday: "long" })) ||
        "— название не ставится —";
      example.replaceChildren();
      const parts = rendered.split("{topic}");
      parts.forEach((part, index) => {
        example.append(document.createTextNode(part));
        if (index < parts.length - 1)
          example.append(element("span", "folder-preview-topic", "релиз 3.2, блокер по API"));
      });
      previewHint.textContent = input.value.includes("{topic}")
        ? "Тема появится после готовности транскрипта; до этого название без неё. Ручные названия не меняются."
        : "Созвоны, переименованные вручную, шаблон не меняет. Пустой шаблон — название не ставится.";
      const unsaved =
        input.value.trim() !== settings.saved.titleTemplate || settings.saving || settings.pending;
      apply.disabled = unsaved || !input.value.trim();
      savedHint.textContent = "Только с автоматическим названием";
    };
    for (const [token, text] of [
      ["{date}", "+ дата"],
      ["{time}", "+ время"],
      ["{weekday}", "+ день недели"],
      ["{topic}", "✦ тема созвона"],
    ]) {
      const chip = button(
        text,
        () => {
          const start = input.selectionStart ?? input.value.length;
          const end = input.selectionEnd ?? start;
          const before = input.value.slice(0, start);
          const after = input.value.slice(end);
          let inserted = `${before && !/\s$/.test(before) ? " " : ""}${token}${after && !/^\s/.test(after) ? " " : ""}`;
          if (token === "{topic}") {
            if (before.trim() && !/[—,:-]\s*$/.test(before)) {
              inserted = `${/\s$/.test(before) ? "" : " "}— ${token}${after && !/^\s/.test(after) ? " " : ""}`;
            } else if (!before.trim() && after.trim() && !/^\s*[—,:-]/.test(after)) {
              inserted = `${token} —${/^\s/.test(after) ? "" : " "}`;
            }
          }
          input.value = before + inserted + after;
          input.focus();
          input.setSelectionRange(start + inserted.length, start + inserted.length);
          applyNotice.hidden = true;
          editTemplate();
        },
        "folder-template-chip",
      );
      chip.dataset.token = token;
      chips.append(chip);
    }
    let templateTimer: ReturnType<typeof setTimeout> | undefined;
    let templateDirty = false;
    const flushTemplate = () => {
      clearTimeout(templateTimer);
      if (!templateDirty) return;
      templateDirty = false;
      if (input.value.trim() !== settings.draft.titleTemplate)
        change({ titleTemplate: input.value.trim() });
    };
    const editTemplate = () => {
      templateDirty = true;
      applyNotice.hidden = true;
      syncTemplate();
      clearTimeout(templateTimer);
      templateTimer = setTimeout(flushTemplate, 600);
    };
    this.flushTemplate = flushTemplate;
    input.addEventListener("input", editTemplate);
    input.addEventListener("blur", flushTemplate);
    const past = element("div", "folder-settings-row folder-settings-past");
    const pastCopy = element("span", "folder-field", "Прошлые созвоны папки");
    pastCopy.append(savedHint);
    past.append(pastCopy, apply);
    titleSection.append(
      element("h3", "", "Название"),
      label,
      input,
      chips,
      llmHint,
      preview,
      previewHint,
      past,
      applyNotice,
    );

    const recording = element("section", "folder-settings-section");
    const switchRow = (title: string, hint: string, key: "autoRecord" | "livePanel") => {
      const row = element("div", "folder-settings-row");
      const copy = element("span", "folder-field", title);
      const hintNode = element("small", "folder-hint", hint);
      copy.append(hintNode);
      const toggle = button(
        "",
        () => {
          change({ [key]: !settings.draft[key] });
        },
        "folder-switch",
      );
      toggle.setAttribute("role", "switch");
      toggle.setAttribute("aria-label", title);
      toggle.setAttribute("aria-checked", String(settings.draft[key]));
      row.append(copy, toggle);
      return { row, toggle, hint: hintNode };
    };
    const autoRecord = switchRow(
      "Записывать автоматически",
      folder.rules.length
        ? "При входе в созвон по ссылке папки"
        : "Сработает, когда у папки появится ссылка созвона",
      "autoRecord",
    );
    const livePanel = switchRow(
      "Показывать live-транскрипт",
      "Панель поверх звонка при начале записи",
      "livePanel",
    );
    recording.append(element("h3", "", "Запись"), autoRecord.row, livePanel.row);

    const summary = element("section", "folder-settings-section");
    const summaryRow = element("div", "folder-settings-row");
    const summaryCopy = element("span", "folder-field", "Делать саммари автоматически");
    summaryCopy.append(element("small", "folder-hint", "После готовности транскрипта"));
    const summaryToggle = button(
      "",
      () => {
        change({ autoSummary: !settings.draft.autoSummary });
      },
      "folder-switch",
    );
    summaryToggle.setAttribute("role", "switch");
    summaryToggle.setAttribute("aria-label", "Делать саммари автоматически");
    summaryToggle.setAttribute("aria-checked", String(settings.draft.autoSummary));
    summaryToggle.disabled = true;
    summaryRow.append(summaryCopy, summaryToggle);
    summary.append(element("h3", "", "Саммари"), summaryRow);
    void this.api
      .getLlmSettings()
      .then((llm) => {
        if (!dialog.isConnected) return;
        llmConfigured = llm.configured;
        summaryToggle.disabled = !llmConfigured;
        llmHint.hidden = llmConfigured;
        syncTemplate();
      })
      .catch(() => undefined);

    const retention = element("section", "folder-settings-section");
    const row = element("div", "folder-settings-row");
    const copy = element("span", "folder-field", "Удалять старые записи");
    copy.append(element("small", "folder-hint", "Записи в работе не удаляются"));
    let retentionPending = false;
    let editingDays = false;
    let retentionRevision = 0;
    const toggle = button(
      "",
      () => {
        if (settings.draft.retentionDays > 0 || retentionPending) {
          retentionRevision++;
          retentionPending = false;
          warning.hidden = true;
          change({ retentionDays: 0 });
        } else void proposeRetention();
      },
      "folder-switch",
    );
    toggle.setAttribute("role", "switch");
    toggle.setAttribute("aria-label", "Удалять старые записи");
    const daysLabel = element("label", "folder-retention-days", "Старше ");
    const days = element("input", "");
    days.type = "number";
    days.min = "1";
    days.step = "1";
    days.required = true;
    days.value = String(settings.draft.retentionDays || 30);
    days.setAttribute("aria-label", "Срок хранения в днях");
    daysLabel.append(days, document.createTextNode(" дней"));
    const warning = element("div", "folder-notice warn");
    warning.hidden = true;
    warning.setAttribute("aria-live", "polite");
    const syncRetention = () => {
      toggle.setAttribute("aria-checked", String(settings.draft.retentionDays > 0));
      toggle.setAttribute("aria-busy", String(retentionPending));
      toggle.classList.toggle("pending", retentionPending);
      days.disabled = !settings.draft.retentionDays && !retentionPending;
      if (!retentionPending && !editingDays)
        days.value = String(settings.draft.retentionDays || 30);
    };
    const proposeRetention = async () => {
      if (!days.reportValidity()) return;
      const value = Number(days.value);
      editingDays = false;
      const revision = ++retentionRevision;
      retentionPending = true;
      syncRetention();
      warning.hidden = false;
      warning.textContent = "Проверяем срок хранения…";
      try {
        const result = await this.api.previewFolderRetention(folder.id, value);
        if (revision !== retentionRevision || !dialog.isConnected) return;
        const accept = () => {
          retentionPending = false;
          warning.hidden = true;
          change({ retentionDays: value });
        };
        if (!result.sessions.length) {
          accept();
          return;
        }
        warning.textContent = `Сразу удалится ${result.sessions.length} ${plural(result.sessions.length, "созвон", "созвона", "созвонов")} старше ${value} ${plural(value, "дня", "дней", "дней")}. Дальше — каждый час.`;
        const list = element("ul", "folder-manual-titles");
        for (const id of result.sessions)
          list.append(
            element("li", "", this.sessions.find((s) => s.sessionId === id)?.title || id),
          );
        const actions = element("div", "dialog-actions");
        actions.append(
          button(`Удалить ${result.sessions.length} и включить`, accept, "folder-button danger"),
          button(
            "Не включать",
            () => {
              retentionRevision++;
              retentionPending = false;
              warning.hidden = true;
              syncRetention();
            },
            "folder-button",
          ),
        );
        warning.append(list, actions);
      } catch (error) {
        if (revision !== retentionRevision || !dialog.isConnected) return;
        retentionPending = false;
        warning.textContent = error instanceof Error ? error.message : String(error);
        syncRetention();
      }
    };
    days.addEventListener("input", () => {
      editingDays = true;
    });
    days.addEventListener("change", () => {
      void proposeRetention();
    });
    row.append(copy, toggle);
    retention.append(element("h3", "", "Хранение"), row, daysLabel, warning);
    form.append(links.section, titleSection, recording, summary, retention);
    this.syncDrawer = () => {
      if (!templateDirty) input.value = settings.draft.titleTemplate;
      autoRecord.toggle.setAttribute("aria-checked", String(settings.draft.autoRecord));
      livePanel.toggle.setAttribute("aria-checked", String(settings.draft.livePanel));
      summaryToggle.setAttribute("aria-checked", String(settings.draft.autoSummary));
      status.textContent = settings.pending || settings.saving ? "Сохраняем…" : settings.message;
      status.classList.toggle("folder-error", settings.error);
      syncTemplate();
      syncRetention();
    };
    this.syncDrawer();
    this.syncLinks();
    links.input.focus();
  }
  private nameDialog(folder?: Folder, parentId?: string) {
    if (this.dialog) return;
    const trigger = document.getElementById(folder ? "folder-actions" : "new-folder") ?? undefined;
    const dialog = this.createDialog(
      folder
        ? "Переименовать папку"
        : parentId
          ? `Новая подпапка в «${this.folder(parentId)?.name ?? ""}»`
          : "Новая папка",
      trigger,
    );
    const form = element("form", "folder-form");
    const input = element("input", "folder-name-input");
    input.setAttribute("aria-label", "Название папки");
    input.required = true;
    input.value = folder?.name ?? "";
    const actions = element("div", "dialog-actions");
    const save = button("Сохранить", () => undefined, "folder-button primary");
    save.type = "submit";
    actions.append(
      button("Отмена", () => dialog.close(), "folder-button"),
      save,
    );
    form.append(input, actions);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!input.value.trim()) {
        input.focus();
        return;
      }
      save.disabled = true;
      this.run(
        async () => {
          const result = folder
            ? await this.api.renameFolder(folder.id, input.value)
            : parentId
              ? await this.api.createFolder(input.value, parentId)
              : await this.api.createFolder(input.value);
          this.select(result.id, false);
          dialog.close();
        },
        () => {
          save.disabled = false;
        },
      );
    });
    dialog.append(form);
    input.focus();
  }
  private askPast(folder: Folder, url: string, ids: string[], trigger: HTMLElement) {
    const dialog = this.createDialog("Правило добавлено", trigger);
    dialog.append(
      element(
        "p",
        "",
        `Новые записи по этой ссылке будут попадать в «${folder.name}». По ней уже есть прошлые созвоны:`,
      ),
      element("span", "folder-rule", url),
    );
    const list = element("ul", "past-sessions");
    for (const id of ids) {
      const session = this.sessions.find((s) => s.sessionId === id);
      const item = element("li", "");
      const when = session ? formatDateTime(new Date(session.createdAt)) : null;
      item.append(
        element(
          "span",
          "",
          session ? `${session.title || "Без названия"} · ${when?.date} ${when?.time}` : id,
        ),
        element("span", "folder-hint", this.folder(session?.folderId)?.name ?? "Входящие"),
      );
      list.append(item);
    }
    const actions = element("div", "dialog-actions");
    const move = button(
      `Перенести ${ids.length} ${plural(ids.length, "созвон", "созвона", "созвонов")}`,
      () => {
        move.disabled = true;
        this.run(
          async () => {
            await this.api.moveFolderSessions(folder.id, ids, true);
            dialog.close();
          },
          () => {
            move.disabled = false;
          },
        );
      },
      "folder-button primary",
    );
    actions.append(
      button("Только новые", () => dialog.close(), "folder-button"),
      move,
    );
    dialog.append(list, actions);
    actions.querySelector("button")?.focus();
  }
  private run(action: () => Promise<void>, onError?: () => void) {
    void (async () => {
      try {
        const error = document.getElementById("history-error");
        if (error) error.hidden = true;
        await action();
        await this.refresh();
      } catch (error) {
        onError?.();
        const message = error instanceof Error ? error.message : String(error);
        const target = this.dialog ?? document.getElementById("history-error");
        if (target instanceof HTMLDialogElement) {
          const alert = element("p", "folder-error", message);
          alert.setAttribute("role", "alert");
          target.append(alert);
        } else if (target) {
          target.hidden = false;
          target.textContent = message;
        }
      }
    })();
  }
}
