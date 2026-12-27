import type BratPlugin from "../main";

const MARK_CLASS = "brat-tracked-plugin";

/**
 * Marks the plugins that BRAT tracks in the sidebar of Obsidian's settings
 */
export default class TrackedPluginMarks {
	// Obsidian adds a new entry whenever a plugin is enabled or reloaded
	private observer: MutationObserver | null = null;

	private isStopped = false;

	constructor(private readonly plugin: BratPlugin) {}

	start(): void {
		const container = this.getContainer();
		if (container && !this.isStopped) {
			this.observer ??= new MutationObserver(() => {
				this.refresh();
			});
			this.observer.observe(container, { childList: true });
		}
		this.refresh();
	}

	stop(): void {
		this.isStopped = true;
		this.observer?.disconnect();
		for (const entry of this.getEntries()) entry.removeClass(MARK_CLASS);
	}

	refresh(): void {
		// An install can still finish and save after BRAT was turned off
		if (this.isStopped) return;
		const trackedIds = new Set(this.plugin.settings.pluginSubListFrozenVersion.map((p) => p.pluginId));
		for (const entry of this.getEntries()) entry.toggleClass(MARK_CLASS, trackedIds.has(entry.dataset.settingId));
	}

	/** Not part of Obsidian's public API, so it can be missing. Then nothing is marked */
	private getContainer(): HTMLElement | undefined {
		const container: HTMLElement | undefined = this.plugin.app.setting.communityPluginTabContainer;
		return container;
	}

	private getEntries(): HTMLElement[] {
		return Array.from(this.getContainer()?.querySelectorAll<HTMLElement>("[data-setting-id]") ?? []);
	}
}
