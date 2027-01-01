import { getTranslations } from "../i18n";
import type { PluginVersion } from "../settings";
import type { InstalledVersion } from "./installedVersion";

export interface DescriptionLine {
	text: string;
	cls?: "mod-warning";
	title?: string;
}

/** Names the installed version, or says why there is none */
export function describeInstalledVersion(installed: InstalledVersion): string {
	const text = getTranslations().settings.betaPluginList;
	if (installed.state === "installed") return text.installedVersion(installed.version);
	return installed.state === "missing" ? text.installedMissing : text.installedUnknown;
}

/**
 * Builds the description lines for a tracked plugin row
 *
 * @param trackedPlugin - the settings entry for the repository, when it has one
 * @param installed - the version found in the vault
 * @param secretName - name of the per-repository secret, when one is configured
 * @param secretMissing - whether that secret is empty
 *
 * @returns one line for the versions, plus one for a missing secret
 */
export function describeTrackedPlugin(
	trackedPlugin: PluginVersion | undefined,
	installed: InstalledVersion,
	secretName: string,
	secretMissing: boolean,
): DescriptionLine[] {
	const text = getTranslations().settings.betaPluginList;

	const trackedParts: string[] = [];
	if (trackedPlugin?.version) {
		trackedParts.push(text.trackedVersion(trackedPlugin.version, trackedPlugin.version !== "latest").trim());
		if (trackedPlugin.isIncompatible) trackedParts.push(text.incompatible.trim());
	}
	const trackedText = trackedParts.filter(Boolean).join(" ");

	const installedText = describeInstalledVersion(installed);

	const mismatch =
		installed.state === "installed" &&
		Boolean(trackedPlugin?.version) &&
		trackedPlugin?.version !== "latest" &&
		trackedPlugin?.version !== installed.version;

	const versionLine: DescriptionLine = { text: trackedText ? `${trackedText} · ${installedText}` : installedText };
	if (mismatch) versionLine.cls = "mod-warning";

	const lines: DescriptionLine[] = [versionLine];
	if (secretMissing) lines.push({ text: text.secretMissing(secretName).trim(), cls: "mod-warning", title: text.secretMissingTitle });
	return lines;
}
