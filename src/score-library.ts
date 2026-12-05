import {ItemView, setIcon, TFile, WorkspaceLeaf} from "obsidian";
import {isPdfPath} from "./file-types";

export const VIEW_TYPE_SCORE_LIBRARY = "partitura-library";

export class ScoreLibraryView extends ItemView {
  private searchEl?: HTMLInputElement;
  private listEl?: HTMLElement;
  private files: TFile[] = [];
  private refreshTimer?: number;

  constructor(leaf: WorkspaceLeaf, private readonly openScore: (file: TFile) => void) {
    super(leaf);
  }

  getViewType(): string { return VIEW_TYPE_SCORE_LIBRARY; }
  getDisplayText(): string { return "Partitura scores"; }
  getIcon(): string { return "music-2"; }

  async onOpen(): Promise<void> {
    this.contentEl.empty();
    this.contentEl.addClass("partitura-library");
    const search = this.contentEl.createDiv({cls: "search-input-container partitura-library-search"});
    this.searchEl = search.createEl("input", {
      type: "search",
      placeholder: "Filter scores…",
      attr: {"aria-label": "Filter PDF scores by name or folder"}
    });
    this.listEl = this.contentEl.createDiv({cls: "partitura-library-list"});
    this.registerDomEvent(this.searchEl, "input", () => this.render());
    this.registerEvent(this.app.vault.on("create", file => {
      if (isPdfPath(file.path)) this.scheduleRefresh();
    }));
    this.registerEvent(this.app.vault.on("delete", () => this.scheduleRefresh()));
    // A folder rename can change the paths of scores anywhere in its subtree.
    this.registerEvent(this.app.vault.on("rename", () => this.scheduleRefresh()));
    this.refresh();
  }

  async onClose(): Promise<void> {
    window.clearTimeout(this.refreshTimer);
    this.searchEl = undefined;
    this.listEl = undefined;
    this.files = [];
  }

  private scheduleRefresh(): void {
    window.clearTimeout(this.refreshTimer);
    this.refreshTimer = window.setTimeout(() => this.refresh(), 80);
  }

  private refresh(): void {
    if (!this.listEl) return;
    this.files = this.app.vault.getFiles().filter(file => isPdfPath(file.path)).sort((a, b) =>
      a.basename.localeCompare(b.basename, undefined, {numeric: true, sensitivity: "base"})
      || a.path.localeCompare(b.path)
    );
    this.render();
  }

  private render(): void {
    const list = this.listEl;
    if (!list) return;
    const terms = this.searchEl?.value.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean) ?? [];
    const matches = terms.length ? this.files.filter(file => {
      const path = file.path.toLocaleLowerCase();
      return terms.every(term => path.includes(term));
    }) : this.files;

    const fragment = list.ownerDocument.adoptNode(createFragment());
    for (const file of matches) {
      const row = fragment.createEl("button", {
        type: "button",
        cls: "tree-item-self is-clickable partitura-library-row",
        attr: {"aria-label": file.path},
        title: file.path
      });
      setIcon(row.createSpan({cls: "partitura-library-icon", attr: {"aria-hidden": "true"}}), "file-music");
      const text = row.createSpan({cls: "partitura-library-label"});
      text.createSpan({cls: "partitura-library-title", text: file.basename});
      if (file.parent && !file.parent.isRoot()) {
        text.createSpan({cls: "partitura-library-path", text: file.parent.path});
      }
      row.addEventListener("click", () => this.openScore(file));
    }

    if (!matches.length) fragment.createDiv({
      cls: "partitura-library-empty",
      text: this.files.length ? "No matching scores." : "No PDFs found in this vault."
    });
    list.replaceChildren(fragment);
  }
}

