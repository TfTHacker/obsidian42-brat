import { type ButtonComponent, Modal, Setting } from "obsidian";
import { grabSnippetList, parseSnippetAddress, type SnippetSource } from "../features/githubUtils";
import { snippetAdd, snippetsAdd } from "../features/snippets";
import { getTranslations } from "../i18n";
import type BratPlugin from "../main";
import { GHRateLimitError } from "../utils/GitHubAPIErrors";
import { toastMessage } from "../utils/notifications";
import { PickSnippets } from "./PickSnippets";

/**
 * Asks for a CSS snippet on GitHub. If only a repository is given, the user picks from its CSS files
 */
export default class AddNewSnippet extends Modal {
	private address = "";
	private addButton?: ButtonComponent;

	constructor(
		private readonly plugin: BratPlugin,
		private readonly openSettingsTabAfterwards = false,
		private readonly onSubmitted?: () => void,
	) {
		super(plugin.app);
	}

	onOpen(): void {
		const text = getTranslations();
		this.setTitle(text.addSnippetModal.title);
		this.contentEl.addClass("brat-modal");

		new Setting(this.contentEl)
			.setName(text.addSnippetModal.address)
			.setDesc(text.addSnippetModal.addressDesc)
			.setClass("brat-snippet-address")
			.addText((textEl) => {
				textEl.setPlaceholder("https://github.com/user/repository/blob/main/snippet.css").onChange((value) => {
					this.address = value.trim();
				});
				textEl.inputEl.addClass("brat-full-width-input");
				textEl.inputEl.addEventListener("keydown", (e: KeyboardEvent) => {
					if (e.key !== "Enter" || e.isComposing) return;
					e.preventDefault();
					void this.submit();
				});
			});

		new Setting(this.contentEl)
			.addButton((button) => {
				button.setButtonText(text.addBetaPluginModal.buttons.neverMind).onClick(() => {
					this.close();
				});
			})
			.addButton((button) => {
				this.addButton = button;
				button
					.setButtonText(text.settings.snippetList.add)
					.setCta()
					.onClick(() => this.submit());
			});
	}

	private async submit(): Promise<void> {
		if (this.address === "" || this.addButton?.disabled) return;
		const text = getTranslations().snippetMessages;
		const source = parseSnippetAddress(this.address);
		if (!source) {
			toastMessage(this.plugin, text.invalidAddress);
			return;
		}

		this.addButton?.setDisabled(true);
		try {
			if (source.path) {
				await this.add(source);
				return;
			}
			const paths = await grabSnippetList(source, this.getToken());
			if (paths.length === 0) toastMessage(this.plugin, text.noCssFiles(source.repo));
			else if (paths.length === 1) await this.add({ ...source, path: paths[0] });
			else new PickSnippets(this.plugin, source, paths, (picked) => void this.addPicked(picked)).open();
		} catch (error) {
			this.reportError(error);
		} finally {
			this.addButton?.setDisabled(false);
		}
	}

	/** The token raises GitHub's limit for requests */
	private getToken(): string {
		const { globalTokenName } = this.plugin.settings;
		return (globalTokenName && this.app.secretStorage.getSecret(globalTokenName)) || "";
	}

	private reportError(error: unknown): void {
		console.error("BRAT - could not add the snippet", this.address, error);
		const message = error instanceof GHRateLimitError ? error.message : getTranslations().snippetMessages.notFound(this.address);
		toastMessage(this.plugin, message);
	}

	private async addPicked(sources: SnippetSource[]): Promise<void> {
		if (sources.length === 1) {
			await this.add(sources[0]);
			return;
		}
		this.addButton?.setDisabled(true);
		try {
			if (await snippetsAdd(this.plugin, sources)) this.finish();
		} finally {
			this.addButton?.setDisabled(false);
		}
	}

	private async add(source: SnippetSource): Promise<void> {
		try {
			if (!(await snippetAdd(this.plugin, source))) return;
		} catch (error) {
			// The file was found, but could not be installed
			console.error("BRAT - could not install the snippet", source, error);
			toastMessage(this.plugin, error instanceof Error ? error.message : String(error));
			return;
		}
		this.finish();
	}

	private finish(): void {
		this.onSubmitted?.();
		// The user can close the window while snippets are being installed
		if (this.contentEl.isConnected) this.close();
	}

	onClose(): void {
		this.contentEl.empty();
		if (this.openSettingsTabAfterwards) {
			this.plugin.app.setting.open();
			this.plugin.app.setting.openTabById(this.plugin.APP_ID);
		}
	}
}
