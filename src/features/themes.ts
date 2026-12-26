import type { ThemeManifest } from "@obsidian-typings/obsidian-public-1.13.4";
import { Notice, normalizePath } from "obsidian";
import { confirm } from "src/ui/ConfirmModal";
import { getTranslations } from "../i18n";
import type BratPlugin from "../main";
import { addBetaThemeToList, type ThemeInforamtion, updateBetaThemeLastUpdateChecksum } from "../settings";
import { isConnectedToInternet } from "../utils/internetconnection";
import { toastMessage } from "../utils/notifications";
import { isSafeVaultFolderName } from "../utils/utils";
import {
	checksumForString,
	grabChecksumOfThemeCssFile,
	grabCommmunityThemeCssFile,
	grabCommmunityThemeManifestFile,
	grabLastCommitDateForFile,
} from "./githubUtils";
import { getMinimumReleaseAge, getReleaseAgeCutoff, isOldEnough } from "./releaseAge";
import { isAllowedByPause, removeUpdatePause } from "./updatePause";

type ThemeCssFile = "theme.css" | "theme-beta.css";

const getThemeCssFileOrder = (preferStableThemeCss: boolean): ThemeCssFile[] => {
	return preferStableThemeCss ? ["theme.css", "theme-beta.css"] : ["theme-beta.css", "theme.css"];
};

const grabPreferredThemeCssFile = async (
	plugin: BratPlugin,
	repository: string,
): Promise<{ fileName: ThemeCssFile; css: string } | null> => {
	for (const fileName of getThemeCssFileOrder(plugin.settings.preferStableThemeCss)) {
		const themeCss = await grabCommmunityThemeCssFile(repository, fileName === "theme-beta.css", plugin.settings.debuggingMode);
		if (themeCss) return { fileName, css: themeCss };
	}

	return null;
};

/** Whether the last change to a theme file is old enough. An unknown date is not, as long as there is a waiting period */
const isThemeFileOldEnough = async (repository: string, fileName: ThemeCssFile, minimumAge: number): Promise<boolean> => {
	const cutoff = getReleaseAgeCutoff(minimumAge);
	return !cutoff || isOldEnough(new Date(await grabLastCommitDateForFile(repository, fileName)), cutoff);
};

/** Records the name of a theme tracked before BRAT stored names. The next check retries when the manifest cannot be read */
const recordMissingThemeName = async (plugin: BratPlugin, theme: ThemeInforamtion): Promise<void> => {
	if (theme.themeName) return;
	const themeManifest = await grabCommmunityThemeManifestFile(theme.repo, plugin.settings.debuggingMode);
	if (!themeManifest) return;
	try {
		const { name } = JSON.parse(themeManifest) as Partial<ThemeManifest>;
		if (name) updateBetaThemeLastUpdateChecksum(plugin, theme.repo, theme.lastUpdate, name);
	} catch (error) {
		console.error("BRAT - invalid theme manifest.json", theme.repo, error);
	}
};

/**
 * Installs or updates a theme
 *
 * @param plugin              - ThePlugin
 * @param cssGithubRepository - The repository with the theme
 * @param newInstall          - true = New theme install, false update the theme
 *
 * @returns true for succcess
 */
export const themeSave = async (plugin: BratPlugin, cssGithubRepository: string, newInstall: boolean): Promise<boolean> => {
	const text = getTranslations().themeMessages;
	const themeFile = await grabPreferredThemeCssFile(plugin, cssGithubRepository);

	if (!themeFile) {
		toastMessage(plugin, text.noThemeCssFile);
		return false;
	}
	const themeCss = themeFile.css;

	// Updates are checked before they get here
	if (newInstall) {
		const minimumAge = getMinimumReleaseAge(plugin);
		if (!(await isThemeFileOldEnough(cssGithubRepository, themeFile.fileName, minimumAge))) {
			const installAnyway = await confirm({
				app: plugin.app,
				title: "New theme version",
				okButtonText: "Install anyway",
				message: `${cssGithubRepository} changed recently, or its last change could not be checked. You chose to wait until changes are at least ${minimumAge} days old. Do you want to install it anyway?`,
			});
			if (!installAnyway) return false;
		}
	}

	const themeManifest = await grabCommmunityThemeManifestFile(cssGithubRepository, plugin.settings.debuggingMode);
	if (!themeManifest) {
		toastMessage(plugin, text.noManifestFile);
		return false;
	}

	let manifestInfo: ThemeManifest;
	try {
		manifestInfo = JSON.parse(themeManifest) as ThemeManifest;
	} catch (error) {
		console.error("BRAT - invalid theme manifest.json", cssGithubRepository, error);
		toastMessage(plugin, text.noManifestFile);
		return false;
	}

	// Security: the theme name comes verbatim from the remote manifest and is
	// concatenated into the install path (.obsidian/themes/<name>). Reject names
	// containing path separators or ".." so a malicious theme cannot escape the
	// themes folder and overwrite other files.
	if (!isSafeVaultFolderName(manifestInfo.name)) {
		const msg = text.unsafeThemeName(cssGithubRepository, manifestInfo.name);
		console.error("BRAT - unsafe theme name", cssGithubRepository, manifestInfo.name);
		toastMessage(plugin, msg);
		return false;
	}

	const themeTargetFolderPath = normalizePath(themesRootPath(plugin) + manifestInfo.name);

	const { adapter } = plugin.app.vault;
	if (!(await adapter.exists(themeTargetFolderPath))) await adapter.mkdir(themeTargetFolderPath);

	await adapter.write(normalizePath(`${themeTargetFolderPath}/theme.css`), themeCss);
	await adapter.write(normalizePath(`${themeTargetFolderPath}/manifest.json`), themeManifest);

	// Obsidian notices the new files only seconds later. Until then the settings would show the old version.
	// The typings declare void, but readThemes returns a promise
	await (plugin.app.customCss.readThemes() as unknown as Promise<void>);

	updateBetaThemeLastUpdateChecksum(plugin, cssGithubRepository, checksumForString(themeCss), manifestInfo.name);

	let msg = "";

	if (newInstall) {
		addBetaThemeToList(plugin, cssGithubRepository, themeCss, manifestInfo.name);
		msg = text.installed(manifestInfo.name, cssGithubRepository);
		window.setTimeout(() => {
			plugin.app.customCss.setTheme(manifestInfo.name);
		}, 500);
	} else {
		msg = text.updated(manifestInfo.name, cssGithubRepository);
	}

	void plugin.log(`${msg}[Theme Info](https://github.com/${cssGithubRepository})`, false);
	toastMessage(plugin, msg, 20, (): void => {
		window.open(`https://github.com/${cssGithubRepository}`);
	});
	return true;
};

/**
 * Checks  if there  are theme updates based on the commit date of the obsidian.css file on github in comparison to what is stored in the BRAT theme list
 *
 * @param plugin   - ThePlugin
 * @param showInfo - provide  notices during the update proces
 * @param trigger  - what started the update, as a paused theme can allow one and not the other
 *
 */
export const themesCheckAndUpdates = async (
	plugin: BratPlugin,
	showInfo: boolean,
	trigger: "startup" | "updateAll" = "updateAll",
): Promise<void> => {
	if (!(await isConnectedToInternet())) {
		console.debug("BRAT: No internet detected.");
		return;
	}
	let newNotice: Notice | undefined;
	const msg1 = "Checking for theme updates STARTED";
	await plugin.log(msg1, true);
	if (showInfo && plugin.settings.notificationsEnabled) newNotice = new Notice(`BRAT\n${msg1}`, 30000);
	const waitingThemes: string[] = [];
	const pausedThemes: string[] = [];
	for (const t of plugin.settings.themesList) {
		if (!isAllowedByPause(plugin, "theme", t.repo, trigger)) {
			pausedThemes.push(t.repo);
			continue;
		}
		// Guard each theme independently so one bad manifest/repo doesn't abort the
		// whole update loop (and leave the "STARTED" notice hanging).
		try {
			const themeFile = await grabPreferredThemeCssFile(plugin, t.repo);
			const lastUpdateOnline = themeFile ? checksumForString(themeFile.css) : "0";
			console.debug("BRAT: lastUpdateOnline", lastUpdateOnline);
			if (lastUpdateOnline === t.lastUpdate) {
				await recordMissingThemeName(plugin, t);
				continue;
			}
			if (themeFile && !(await isThemeFileOldEnough(t.repo, themeFile.fileName, getMinimumReleaseAge(plugin, t.minimumReleaseAgeDays)))) {
				waitingThemes.push(t.repo);
				await recordMissingThemeName(plugin, t);
				continue;
			}
			await themeSave(plugin, t.repo, false);
		} catch (error) {
			console.error("BRAT - theme update failed", t.repo, error);
		}
	}
	const waitingText = waitingThemes.length ? `\nChanged, but not old enough yet: ${waitingThemes.join(", ")}` : "";
	const pausedText = pausedThemes.length ? `\nSkipped because updates are paused: ${pausedThemes.join(", ")}` : "";
	const msg2 = `Checking for theme updates COMPLETED${waitingText}${pausedText}`;
	await plugin.log(msg2, true);
	if (showInfo) {
		if (plugin.settings.notificationsEnabled && newNotice) newNotice.hide();
		toastMessage(plugin, msg2);
	}
};

/**
 * Deletes a theme from the BRAT list (Does not physically delete the theme)
 *
 * @param plugin              - ThePlugin
 * @param cssGithubRepository - Repository path
 *
 */
export const themeDelete = (plugin: BratPlugin, cssGithubRepository: string): void => {
	const text = getTranslations().themeMessages;
	removeUpdatePause(plugin, "theme", cssGithubRepository);
	plugin.settings.themesList = plugin.settings.themesList.filter((t) => t.repo !== cssGithubRepository);
	void plugin.saveSettings();
	const msg = text.removed(cssGithubRepository);
	void plugin.log(msg, true);
	toastMessage(plugin, msg);
};

/**
 * Get the path to the themes folder fo rthis vault
 *
 * @param plugin - ThPlugin
 *
 * @returns path to themes folder
 */
export const themesRootPath = (plugin: BratPlugin): string => {
	return `${normalizePath(`${plugin.app.vault.configDir}/themes`)}/`;
};
