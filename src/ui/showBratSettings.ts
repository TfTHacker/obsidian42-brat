import type BratPlugin from "../main";

/**
 * Shows BRAT's settings after a dialog, with the changes made in it.
 *
 * If they are still open, only their content is refreshed: openTabById() would go
 * back to the first page and lose the page the user came from.
 */
export function showBratSettings(plugin: BratPlugin): void {
	const { setting } = plugin.app;
	// Also needed after a cancelled dialog: the plugin dialog saves a changed token right away.
	plugin.settingsTab.update();
	setting.open();
	if (setting.activeTab?.id !== plugin.APP_ID) {
		setting.openTabById(plugin.APP_ID);
	}
}
