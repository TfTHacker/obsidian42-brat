import { Modal, Setting } from "obsidian";
import { getTranslations } from "../i18n";
import type BratPlugin from "../main";
import type { ThemeInforamtion } from "../settings";
import { addReleaseAgeInput } from "./releaseAgeInput";

/**
 * Set how old a change to one theme must be before BRAT installs it
 */
export default class ThemeReleaseAgeModal extends Modal {
	private hasChanged = false;

	constructor(
		private readonly plugin: BratPlugin,
		private readonly theme: ThemeInforamtion,
		private readonly onChanged: () => void,
	) {
		super(plugin.app);
	}

	override onOpen(): void {
		const text = getTranslations().releaseAge;
		this.setTitle(this.theme.repo);
		const setting = new Setting(this.contentEl).setName(text.name).setDesc(text.themeDesc);
		addReleaseAgeInput(setting, this.theme.minimumReleaseAgeDays, text.useDefault(this.plugin.settings.minimumReleaseAgeDays), (days) => {
			this.theme.minimumReleaseAgeDays = days;
			this.hasChanged = true;
			void this.plugin.saveSettings();
		});
	}

	override onClose(): void {
		this.contentEl.empty();
		if (this.hasChanged) this.onChanged();
	}
}
