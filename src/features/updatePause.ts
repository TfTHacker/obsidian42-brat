import type BratPlugin from "../main";
import { isSameRepo, type PauseException, type UpdatePause } from "../settings";

/** What a pause can let through. Themes have no single update and no update notices */
export const PAUSE_EXCEPTIONS: Record<UpdatePause["type"], PauseException[]> = {
	plugin: ["startup", "updateAll", "manual", "notices"],
	theme: ["startup", "updateAll"],
};

/** What a new pause lets through: nothing automatic, but plugins can still be updated by hand */
export const DEFAULT_PAUSE_EXCEPTIONS: Record<UpdatePause["type"], PauseException[]> = {
	plugin: ["manual"],
	theme: [],
};

/**
 * The pause set for a plugin or theme
 *
 * @returns the pause, or undefined if its updates are not paused
 */
export const getUpdatePause = (plugin: BratPlugin, type: UpdatePause["type"], repo: string): UpdatePause | undefined =>
	plugin.settings.pausedUpdates.find((pause) => pause.type === type && isSameRepo(pause.repo, repo));

/** Whether something may happen for a plugin or theme, given its pause and the exceptions to it */
export const isAllowedByPause = (plugin: BratPlugin, type: UpdatePause["type"], repo: string, action: PauseException): boolean =>
	getUpdatePause(plugin, type, repo)?.exceptions.includes(action) ?? true;

/** Ends a plugin's or theme's pause without saving, for callers that save the settings themselves */
export const removeUpdatePause = (plugin: BratPlugin, type: UpdatePause["type"], repo: string): void => {
	plugin.settings.pausedUpdates = plugin.settings.pausedUpdates.filter((pause) => pause.type !== type || !isSameRepo(pause.repo, repo));
};

/**
 * Pauses a plugin's or theme's updates, or ends the pause
 *
 * @param plugin     - ThePlugin
 * @param type       - plugin or theme
 * @param repo       - repository path
 * @param exceptions - what the pause lets through, or null to end the pause
 */
export const setUpdatePause = (plugin: BratPlugin, type: UpdatePause["type"], repo: string, exceptions: PauseException[] | null): void => {
	removeUpdatePause(plugin, type, repo);
	if (exceptions) plugin.settings.pausedUpdates = [...plugin.settings.pausedUpdates, { type, repo, exceptions }];
	void plugin.saveSettings();
};
