import { type ButtonComponent, Modal, SearchComponent, Setting } from "obsidian";
import type { SnippetSource } from "../features/githubUtils";
import { getSnippetLabel } from "../features/snippets";
import { getTranslations } from "../i18n";
import type BratPlugin from "../main";

interface SnippetRow {
	path: string;
	rowEl: HTMLElement;
	checkboxEl: HTMLInputElement;
	matchesFilter: boolean;
}

/** Lets the user tick the CSS files of a repository that BRAT should install */
export class PickSnippets extends Modal {
	private rows: SnippetRow[] = [];
	private selectAllEl?: HTMLInputElement;
	private addButton?: ButtonComponent;

	constructor(
		private readonly plugin: BratPlugin,
		private readonly repository: SnippetSource,
		private readonly paths: string[],
		private readonly onPicked: (sources: SnippetSource[]) => void,
	) {
		super(plugin.app);
	}

	onOpen(): void {
		const text = getTranslations();
		this.setTitle(text.pickSnippetsModal.title);
		this.contentEl.addClass("brat-modal", "brat-pick-snippets");
		this.contentEl.createEl("p", { cls: "setting-item-description", text: this.repository.repo });

		const search = new SearchComponent(this.contentEl);
		search.setPlaceholder(text.settings.snippetList.filterPlaceholder).onChange((value) => {
			this.filter(value);
		});
		search.inputEl.setAttribute("aria-label", text.settings.snippetList.filterPlaceholder);

		this.selectAllEl = this.createRow(this.contentEl, text.pickSnippetsModal.selectAll).checkboxEl;
		this.selectAllEl.addEventListener("change", () => {
			const isChecked = this.selectAllEl?.checked ?? false;
			for (const { checkboxEl } of this.getAvailableRows()) checkboxEl.checked = isChecked;
			this.refresh();
		});

		const listEl = this.contentEl.createDiv({ cls: "brat-pick-snippets-list" });
		// GitHub ignores upper and lower case in repository names
		const getKey = (source: SnippetSource): string => getSnippetLabel({ ...source, repo: source.repo.toLowerCase() });
		const tracked = new Set(this.plugin.settings.snippetsList.map(getKey));
		this.rows = this.paths.map((path) => {
			const row: SnippetRow = { path, matchesFilter: true, ...this.createRow(listEl, path) };
			if (tracked.has(getKey({ ...this.repository, path }))) {
				row.checkboxEl.disabled = true;
				row.rowEl.createSpan({ cls: "brat-pick-snippets-note", text: text.pickSnippetsModal.alreadyInList });
			}
			row.checkboxEl.addEventListener("change", () => {
				this.refresh();
			});
			return row;
		});

		new Setting(this.contentEl)
			.addButton((button) => {
				button.setButtonText(text.addBetaPluginModal.buttons.neverMind).onClick(() => {
					this.close();
				});
			})
			.addButton((button) => {
				this.addButton = button;
				button.setCta().onClick(() => {
					const picked = this.getPickedPaths().map((path) => ({ ...this.repository, path }));
					this.close();
					this.onPicked(picked);
				});
			});
		this.refresh();
	}

	onClose(): void {
		this.contentEl.empty();
	}

	private createRow(parentEl: HTMLElement, label: string): Pick<SnippetRow, "rowEl" | "checkboxEl"> {
		const rowEl = parentEl.createEl("label", { cls: "brat-pick-snippets-row" });
		const checkboxEl = rowEl.createEl("input", { type: "checkbox" });
		rowEl.createSpan({ text: label });
		return { rowEl, checkboxEl };
	}

	/** Shows the files that contain every word. Files that were ticked before stay ticked */
	private filter(query: string): void {
		const words = query.toLowerCase().split(/\s+/);
		for (const row of this.rows) {
			row.matchesFilter = words.every((word) => row.path.toLowerCase().includes(word));
			row.rowEl.toggle(row.matchesFilter);
		}
		this.refresh();
	}

	/** The rows that "select all" applies to */
	private getAvailableRows(): SnippetRow[] {
		return this.rows.filter(({ matchesFilter, checkboxEl }) => matchesFilter && !checkboxEl.disabled);
	}

	private getPickedPaths(): string[] {
		return this.rows.filter(({ checkboxEl }) => checkboxEl.checked).map(({ path }) => path);
	}

	private refresh(): void {
		const available = this.getAvailableRows();
		const checkedCount = available.filter(({ checkboxEl }) => checkboxEl.checked).length;
		if (this.selectAllEl) {
			this.selectAllEl.disabled = available.length === 0;
			this.selectAllEl.checked = available.length > 0 && checkedCount === available.length;
			this.selectAllEl.indeterminate = checkedCount > 0 && checkedCount < available.length;
		}
		const pickedCount = this.getPickedPaths().length;
		this.addButton?.setButtonText(getTranslations().pickSnippetsModal.add(pickedCount)).setDisabled(pickedCount === 0);
	}
}
