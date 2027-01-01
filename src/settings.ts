import { checksumForString } from "./features/githubUtils";
import type BratPlugin from "./main";

export interface SnippetInformation {
	repo: string;
	path: string; // path of the CSS file in the repository
	branch?: string; // not set: the default branch
	// The versions installed so far, newest first, to notice changes made in the vault. Sync can bring
	// this list and the file at different times, so a file can be a version behind
	checksums: string[];
}

export interface ThemeInforamtion {
	repo: string;
	// checksum of theme file (either theme.css or theme-beta.css)
	lastUpdate: string;
	minimumReleaseAgeDays?: number; // not set: follow the minimumReleaseAgeDays setting
	themeName?: string; // name in the manifest of the installed theme, used to look up its installed version
}

/**
 * Which releases a plugin that follows the latest version receives.
 * "betaUntilStable" becomes "stable" once the stable release of a received beta is installed
 */
export type ReleaseChannel = "stable" | "beta" | "betaUntilStable";

export interface ReceivedBeta {
	tag: string;
	version: string; // from the manifest, which can differ from the tag
	publishedAt: string;
}

export interface PluginVersion {
	repo: string; // path to the GitHub repository
	// eslint-disable-next-line @typescript-eslint/no-redundant-type-constituents
	version: "latest" | string; // version of the plugin (semver or latest)
	/** @deprecated Tokens are now stored in SecretStorage (Obsidian 1.11.4+) */
	token?: string; // optional private API key
	tokenName?: string; // name of secret in SecretStorage for per-repo token
	isIncompatible?: boolean; // if the plugin is incompatible
	releaseChannel?: ReleaseChannel; // not set: follow the stableReleasesOnly setting
	receivedBeta?: ReceivedBeta; // for "betaUntilStable": the beta received last. Its stable release ends the period
	minimumReleaseAgeDays?: number; // not set: follow the minimumReleaseAgeDays setting
	pluginId?: string; // id in the manifest of the installed plugin, used to notice when a repository changes it
}

/** Something a pause can still let through */
export type PauseException = "startup" | "updateAll" | "manual" | "notices";

export interface UpdatePause {
	type: "plugin" | "theme";
	repo: string; // path to the GitHub repository
	exceptions: PauseException[];
}

export interface Settings {
	pluginList: string[];
	pluginSubListFrozenVersion: PluginVersion[];
	themesList: ThemeInforamtion[];
	pausedUpdates: UpdatePause[];
	snippetsList: SnippetInformation[];
	updateAtStartup: boolean;
	updateThemesAtStartup: boolean;
	updateSnippetsAtStartup: boolean;
	preferStableThemeCss: boolean;
	enableAfterInstall: boolean;
	loggingEnabled: boolean;
	loggingPath: string;
	loggingVerboseEnabled: boolean;
	debuggingMode: boolean;
	notificationsEnabled: boolean;
	notifyOnPluginGraduation: boolean;
	/** @deprecated Tokens are now stored in SecretStorage (Obsidian 1.11.4+) */
	personalAccessToken?: string;
	globalTokenName?: string; // name of secret in SecretStorage for global PAT
	selectLatestPluginVersionByDefault: boolean;
	stableReleasesOnly: boolean; // default for plugins without their own releaseChannel
	minimumReleaseAgeDays: number; // default for plugins and themes without their own number, 0 = no waiting period
	allowIncompatiblePlugins: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
	pluginList: [],
	pluginSubListFrozenVersion: [],
	themesList: [],
	pausedUpdates: [],
	snippetsList: [],
	updateAtStartup: true,
	updateThemesAtStartup: true,
	updateSnippetsAtStartup: true,
	preferStableThemeCss: false,
	enableAfterInstall: true,
	loggingEnabled: false,
	loggingPath: "BRAT-log",
	loggingVerboseEnabled: false,
	debuggingMode: false,
	notificationsEnabled: true,
	notifyOnPluginGraduation: true,
	globalTokenName: "",
	personalAccessToken: "",
	selectLatestPluginVersionByDefault: false,
	stableReleasesOnly: false,
	minimumReleaseAgeDays: 0,
	allowIncompatiblePlugins: false,
};

export function isSameRepo(a: string, b: string): boolean {
	return a.toLowerCase() === b.toLowerCase();
}

/**
 * Adds a plugin for beta testing to the data.json file of this  plugin
 *
 * @param  plugin - the plugin object
 * @param  repositoryPath - path to the GitHub repository
 * @param  specifyVersion  - if the plugin needs to stay at the frozen version, we need to also record the version
 * @param  isIncompatible - if the plugin is incompatible
 * @param  secretName - optional: name of secret in SecretStorage for this repo
 * @param  pluginId - optional: id in the manifest of the installed plugin
 */
export function addBetaPluginToList(
	plugin: BratPlugin,
	repositoryPath: string,
	specifyVersion = "latest",
	isIncompatible = false,
	secretName = "",
	pluginId?: string,
): void {
	if (!plugin.settings.pluginList.some((r) => isSameRepo(r, repositoryPath))) {
		plugin.settings.pluginList.unshift(repositoryPath);
	}

	// If it's an existing frozen version plugin, update it instead of checking for duplicates
	const existingFrozenPlugin = plugin.settings.pluginSubListFrozenVersion.find((p) => isSameRepo(p.repo, repositoryPath));
	if (existingFrozenPlugin) {
		Object.assign(existingFrozenPlugin, {
			repo: existingFrozenPlugin.repo,
			version: specifyVersion,
			token: undefined, // Don't store token in settings
			tokenName: secretName || existingFrozenPlugin.tokenName,
			isIncompatible: isIncompatible || undefined,
			// Choosing a specific version ends the wait for the stable release of an earlier beta
			receivedBeta:
				!specifyVersion || specifyVersion === "latest"
					? existingFrozenPlugin.receivedBeta
					: undefined,
			pluginId: pluginId ?? existingFrozenPlugin.pluginId,
		});
	} else {
		plugin.settings.pluginSubListFrozenVersion.unshift({
			repo: repositoryPath,
			version: specifyVersion,
			token: undefined, // Don't store token in settings
			tokenName: secretName || undefined,
			isIncompatible: isIncompatible || undefined,
			pluginId,
		});
	}
	// Every branch above mutates settings, so always persist.
	void plugin.saveSettings();
}

/**
 * Tests if  a  plugin  is in data.json
 *
 * @param plugin - the plugin object
 * @param repositoryPath - path to the GitHub repository
 *
 */
export function existBetaPluginInList(plugin: BratPlugin, repositoryPath: string): boolean {
	return plugin.settings.pluginList.some((r) => isSameRepo(r, repositoryPath));
}

/**
 * Adds a theme for beta testing to the data.json file of this  plugin
 *
 * @param plugin - the plugin object
 * @param repositoryPath - path to the GitHub repository
 * @param themeCss - raw text of the theme. It is checksummed and this is used for tracking if changes occurred to the theme
 * @param themeName - optional: name in the manifest of the installed theme
 *
 */
export function addBetaThemeToList(plugin: BratPlugin, repositoryPath: string, themeCss: string, themeName?: string): void {
	const existing = plugin.settings.themesList.find((t) => isSameRepo(t.repo, repositoryPath));
	if (existing) {
		existing.lastUpdate = checksumForString(themeCss);
		if (themeName) existing.themeName = themeName;
	} else {
		const newTheme: ThemeInforamtion = {
			repo: repositoryPath,
			lastUpdate: checksumForString(themeCss),
		};
		if (themeName) newTheme.themeName = themeName;
		plugin.settings.themesList.unshift(newTheme);
	}
	void plugin.saveSettings();
}

/**
 * Tests if a  theme  is in data.json
 *
 * @param plugin - the plugin object
 * @param repositoryPath - path to the GitHub repository
 *
 */
export function existBetaThemeinInList(plugin: BratPlugin, repositoryPath: string): boolean {
	const testIfThemExists = plugin.settings.themesList.find((t) => isSameRepo(t.repo, repositoryPath));
	return !!testIfThemExists;
}

/**
 * The release channel set for one plugin
 *
 * @returns the channel, or undefined if the plugin follows the global setting
 */
export function getPluginReleaseChannel(plugin: BratPlugin, repositoryPath: string): ReleaseChannel | undefined {
	return plugin.settings.pluginSubListFrozenVersion.find((p) => isSameRepo(p.repo, repositoryPath))?.releaseChannel;
}

/**
 * Sets the release channel for a plugin
 *
 * @param plugin - the plugin object
 * @param repositoryPath - path to the GitHub repository
 * @param releaseChannel - the channel, or undefined to follow the global setting
 */
export function updatePluginReleaseChannel(plugin: BratPlugin, repositoryPath: string, releaseChannel: ReleaseChannel | undefined): void {
	const trackedPlugin = plugin.settings.pluginSubListFrozenVersion.find((p) => isSameRepo(p.repo, repositoryPath));
	if (trackedPlugin) {
		if (trackedPlugin.releaseChannel !== releaseChannel) trackedPlugin.receivedBeta = undefined;
		trackedPlugin.releaseChannel = releaseChannel;
		void plugin.saveSettings();
	}
}

/**
 * Sets how old a release must be before a plugin gets it
 *
 * @param plugin - the plugin object
 * @param repositoryPath - path to the GitHub repository
 * @param days - the number of days, or undefined to follow the global setting
 */
export function updatePluginMinimumReleaseAge(plugin: BratPlugin, repositoryPath: string, days: number | undefined): void {
	const trackedPlugin = plugin.settings.pluginSubListFrozenVersion.find((p) => isSameRepo(p.repo, repositoryPath));
	if (trackedPlugin) {
		trackedPlugin.minimumReleaseAgeDays = days;
		void plugin.saveSettings();
	}
}

/**
 * Remembers which plugin id a repository installs
 *
 * @param plugin - the plugin object
 * @param repositoryPath - path to the GitHub repository
 * @param pluginId - the id in the plugin's manifest
 */
export function updatePluginId(plugin: BratPlugin, repositoryPath: string, pluginId: string): void {
	const versions = plugin.settings.pluginSubListFrozenVersion;
	const trackedPlugin = versions.find((p) => isSameRepo(p.repo, repositoryPath));
	if (trackedPlugin?.pluginId === pluginId) return;
	// Plugins added by old BRAT versions can be missing here
	if (trackedPlugin) trackedPlugin.pluginId = pluginId;
	else versions.unshift({ repo: repositoryPath, version: "latest", pluginId });
	void plugin.saveSettings();
}

/**
 * Updates the token name for a plugin
 *
 * @param plugin - the plugin object
 * @param repositoryPath - path to the GitHub repository
 * @param tokenName - name of secret in SecretStorage for this repo (empty string to clear)
 */
export function updatePluginTokenName(plugin: BratPlugin, repositoryPath: string, tokenName: string): void {
	const existingFrozenPlugin = plugin.settings.pluginSubListFrozenVersion.find((p) => isSameRepo(p.repo, repositoryPath));
	if (existingFrozenPlugin) {
		existingFrozenPlugin.tokenName = tokenName || undefined;
		void plugin.saveSettings();
	}
}

/**
 * Update the lastUpate field for the theme
 *
 * @param plugin - the plugin object
 * @param repositoryPath - path to the GitHub repository
 * @param checksum - checksum of file. In past we used the date of file update, but this proved to not be consisent with the GitHub cache.
 * @param themeName - optional: name in the manifest of the installed theme
 *
 */
export function updateBetaThemeLastUpdateChecksum(plugin: BratPlugin, repositoryPath: string, checksum: string, themeName?: string): void {
	const themes = plugin.settings.themesList.filter((t) => isSameRepo(t.repo, repositoryPath));
	if (themes.length > 0) {
		for (const theme of themes) {
			theme.lastUpdate = checksum;
			if (themeName) theme.themeName = themeName;
		}
		void plugin.saveSettings();
	}
}
