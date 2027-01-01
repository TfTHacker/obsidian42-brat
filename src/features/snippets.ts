import { Notice, normalizePath } from "obsidian";
import { getTranslations } from "../i18n";
import type BratPlugin from "../main";
import type { SnippetInformation } from "../settings";
import { confirm } from "../ui/ConfirmModal";
import { isConnectedToInternet } from "../utils/internetconnection";
import { toastMessage } from "../utils/notifications";
import { isSafeVaultFileName } from "../utils/utils";
import { grabSnippetCssFile, type SnippetSource } from "./githubUtils";

const MAX_CHECKSUMS = 20;
const MAX_LISTED_PROBLEMS = 5;

/** The file name in the snippets folder. Snippets from different folders can share it */
const getFileName = (source: SnippetSource): string => source.path.split("/").pop() ?? "";

const getVaultPath = (plugin: BratPlugin, source: SnippetSource): string =>
	normalizePath(`${plugin.app.vault.configDir}/snippets/${getFileName(source)}`);

const isSameFile = (a: SnippetSource, b: SnippetSource): boolean => getFileName(a).toLowerCase() === getFileName(b).toLowerCase();

const getChecksum = async (css: string): Promise<string> => {
	const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(css));
	return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
};

const readInstalledSnippet = async (plugin: BratPlugin, source: SnippetSource): Promise<string | null> => {
	const { adapter } = plugin.app.vault;
	const path = getVaultPath(plugin, source);
	return (await adapter.exists(path)) ? await adapter.read(path) : null;
};

const writeSnippet = async (plugin: BratPlugin, source: SnippetSource, css: string): Promise<void> => {
	const { adapter, configDir } = plugin.app.vault;
	const folder = normalizePath(`${configDir}/snippets`);
	if (!(await adapter.exists(folder))) await adapter.mkdir(folder);
	await adapter.write(getVaultPath(plugin, source), css);
};

/** Systems that ignore upper and lower case keep the name of the file that was there before */
const getInstalledName = async (plugin: BratPlugin, fileName: string): Promise<string> => {
	const { files } = await plugin.app.vault.adapter.list(normalizePath(`${plugin.app.vault.configDir}/snippets`));
	const names = files.map((path) => path.split("/").pop() ?? "");
	const installedName = names.includes(fileName) ? fileName : names.find((name) => name.toLowerCase() === fileName.toLowerCase());
	return (installedName ?? fileName).slice(0, -".css".length);
};

export const getSnippetLabel = (source: SnippetSource): string => `${source.repo}/${source.path}`;

export const getSnippetUrl = (source: SnippetSource): string =>
	`https://github.com/${source.repo}/blob/${encodeURIComponent(source.branch ?? "HEAD")}/${source.path.split("/").map(encodeURIComponent).join("/")}`;

/** The message is empty if the user chose to keep their own file */
interface InstallResult {
	isInstalled: boolean;
	message: string;
}

const installSnippet = async (plugin: BratPlugin, source: SnippetSource): Promise<InstallResult> => {
	const failed = (message: string): InstallResult => ({ isInstalled: false, message });
	const text = getTranslations().snippetMessages;
	const label = getSnippetLabel(source);
	const fileName = getFileName(source);

	// Security: the file name becomes part of a path in the vault
	if (!isSafeVaultFileName(fileName)) {
		return failed(text.unsafeName(label));
	}
	const existing = plugin.settings.snippetsList.find((snippet) => isSameFile(snippet, source));
	if (existing) {
		return failed(getSnippetLabel(existing) === label ? text.alreadyInList : text.sameFileName(fileName, getSnippetLabel(existing)));
	}

	const css = await grabSnippetCssFile(source, plugin.settings.debuggingMode);
	if (!css) {
		return failed(text.notFound(label));
	}

	const installed = await readInstalledSnippet(plugin, source);
	if (installed !== null && installed !== css) {
		const overwrite = await confirm({
			app: plugin.app,
			title: text.overwriteTitle,
			message: text.overwrite(fileName, label),
			okButtonText: text.overwriteButton,
		});
		if (!overwrite) return failed("");
	}

	await writeSnippet(plugin, source, css);
	plugin.settings.snippetsList.unshift({ ...source, checksums: [await getChecksum(css)] });
	await plugin.saveSettings();
	plugin.app.customCss.setCssEnabledStatus(await getInstalledName(plugin, fileName), true);

	const message = text.installed(label);
	void plugin.log(message, false);
	return { isInstalled: true, message };
};

/**
 * Installs a CSS snippet, turns it on and keeps it up to date from now on
 *
 * @returns true for success
 */
export const snippetAdd = async (plugin: BratPlugin, source: SnippetSource): Promise<boolean> => {
	const { isInstalled, message } = await installSnippet(plugin, source);
	if (message) toastMessage(plugin, message, 10);
	return isInstalled;
};

/**
 * Adds several CSS snippets and reports the result in one message. A failure does not stop the others
 *
 * @returns true if at least one was installed
 */
export const snippetsAdd = async (plugin: BratPlugin, sources: SnippetSource[]): Promise<boolean> => {
	const text = getTranslations().snippetMessages;
	const notice = plugin.settings.notificationsEnabled ? new Notice(`BRAT\n${text.installing}`, 0) : undefined;
	const problems: string[] = [];
	let installedCount = 0;
	for (const source of sources) {
		try {
			const { isInstalled, message } = await installSnippet(plugin, source);
			if (isInstalled) installedCount++;
			else if (message) problems.push(message);
		} catch (error) {
			// The file was found, but could not be installed
			console.error("BRAT - could not install the snippet", source, error);
			problems.push(`${getSnippetLabel(source)}: ${error instanceof Error ? error.message : String(error)}`);
		}
	}
	notice?.hide();

	const lines = [text.installedCount(installedCount, sources.length), ...problems.slice(0, MAX_LISTED_PROBLEMS)];
	if (problems.length > MAX_LISTED_PROBLEMS) {
		console.error("BRAT - snippets that were not installed", problems);
		lines.push(text.moreProblems(problems.length - MAX_LISTED_PROBLEMS));
	}
	toastMessage(plugin, lines.join("\n"), problems.length > 0 ? 30 : 10);
	return installedCount > 0;
};

/** Updates one snippet, unless it was edited in this vault */
const updateSnippet = async (plugin: BratPlugin, snippet: SnippetInformation, showInfo: boolean): Promise<void> => {
	const text = getTranslations().snippetMessages;
	const label = getSnippetLabel(snippet);
	// The list can be edited outside of BRAT
	if (!isSafeVaultFileName(getFileName(snippet))) {
		toastMessage(plugin, text.unsafeName(label));
		return;
	}
	const css = await grabSnippetCssFile(snippet, plugin.settings.debuggingMode);
	if (!css) {
		const msg = text.notFound(label);
		void plugin.log(msg, true);
		if (showInfo) toastMessage(plugin, msg);
		return;
	}

	const checksum = await getChecksum(css);
	const isNewVersion = !snippet.checksums.includes(checksum);
	const installed = await readInstalledSnippet(plugin, snippet);
	const isEdited = installed !== null && installed !== css && !snippet.checksums.includes(await getChecksum(installed));
	if (isEdited) {
		// Only worth mentioning if there is something new to miss
		if (!isNewVersion) return;
		const msg = text.editedLocally(label);
		void plugin.log(msg, true);
		if (showInfo) toastMessage(plugin, msg);
		return;
	}
	// While this is running, the user can remove the snippet, and Sync can replace the settings
	const current = plugin.settings.snippetsList.find((s) => isSameFile(s, snippet));
	if (!current) return;

	// Save first: if writing the file fails, the old file is still a known version and the next check tries again
	if (isNewVersion) {
		current.checksums = [checksum, ...current.checksums.filter((c) => c !== checksum)].slice(0, MAX_CHECKSUMS);
		await plugin.saveSettings();
	}
	if (installed !== css) {
		await writeSnippet(plugin, snippet, css);
		const msg = text.updated(label);
		void plugin.log(msg, false);
		toastMessage(plugin, msg);
	}
};

/**
 * Checks all snippets for updates and installs them
 *
 * @param showInfo - also show a message when there is nothing to update
 */
export const snippetsCheckAndUpdate = async (plugin: BratPlugin, showInfo: boolean): Promise<void> => {
	if (plugin.settings.snippetsList.length === 0 && !showInfo) return;
	if (!(await isConnectedToInternet())) {
		console.debug("BRAT: No internet detected.");
		return;
	}
	const text = getTranslations().snippetMessages;
	const notice = showInfo && plugin.settings.notificationsEnabled ? new Notice(`BRAT\n${text.checking}`, 30000) : undefined;
	for (const snippet of [...plugin.settings.snippetsList]) {
		try {
			await updateSnippet(plugin, snippet, showInfo);
		} catch (error) {
			console.error("BRAT - snippet update failed", getSnippetLabel(snippet), error);
		}
	}
	notice?.hide();
	if (showInfo) toastMessage(plugin, text.checked);
};

/** Removes a snippet from the BRAT list. The file stays in the vault */
export const snippetDelete = async (plugin: BratPlugin, snippet: SnippetInformation): Promise<void> => {
	plugin.settings.snippetsList = plugin.settings.snippetsList.filter((s) => !isSameFile(s, snippet));
	await plugin.saveSettings();
	const msg = getTranslations().snippetMessages.removed(getSnippetLabel(snippet));
	void plugin.log(msg, true);
	toastMessage(plugin, msg);
};
