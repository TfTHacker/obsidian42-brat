import { Modal, Setting } from "obsidian";
import { DEFAULT_PAUSE_EXCEPTIONS, getUpdatePause, PAUSE_EXCEPTIONS, setUpdatePause } from "../features/updatePause";
import { getTranslations } from "../i18n";
import type BratPlugin from "../main";
import type { PauseException, UpdatePause } from "../settings";

/**
 * Pause the updates of one plugin or theme, and choose what the pause still lets through
 */
export default class PauseUpdatesModal extends Modal {
	private isPaused: boolean;
	private hasChanged = false;
	private readonly exceptions: Set<PauseException>;

	constructor(
		private readonly plugin: BratPlugin,
		private readonly type: UpdatePause["type"],
		private readonly repo: string,
		private readonly onChanged: () => void,
	) {
		super(plugin.app);
		const pause = getUpdatePause(plugin, type, repo);
		this.isPaused = Boolean(pause);
		this.exceptions = new Set(pause?.exceptions ?? DEFAULT_PAUSE_EXCEPTIONS[type]);
	}

	override onOpen(): void {
		const text = getTranslations().pauseUpdatesModal;
		this.setTitle(text.title(this.repo));

		new Setting(this.contentEl)
			.setName(text.pause.name)
			.setDesc(text.pause.desc)
			.addToggle((toggle) => {
				toggle.setValue(this.isPaused).onChange((value) => {
					this.isPaused = value;
					exceptionsEl.toggle(value);
					this.save();
				});
			});

		const exceptionsEl = this.contentEl.createDiv();
		exceptionsEl.toggle(this.isPaused);
		new Setting(exceptionsEl).setName(text.exceptionsHeading).setHeading();
		for (const exception of PAUSE_EXCEPTIONS[this.type]) {
			const { name, desc } = text.exceptions[exception];
			new Setting(exceptionsEl)
				.setName(name)
				.setDesc(desc)
				.addToggle((toggle) => {
					toggle.setValue(this.exceptions.has(exception)).onChange((value) => {
						if (value) this.exceptions.add(exception);
						else this.exceptions.delete(exception);
						this.save();
					});
				});
		}
	}

	override onClose(): void {
		this.contentEl.empty();
		if (this.hasChanged) this.onChanged();
	}

	private save(): void {
		this.hasChanged = true;
		setUpdatePause(this.plugin, this.type, this.repo, this.isPaused ? [...this.exceptions] : null);
	}
}
