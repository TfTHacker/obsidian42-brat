import type { PluginManifest } from "obsidian";

export type InstalledVersion = { state: "installed"; version: string } | { state: "missing" } | { state: "unknown" };

/**
 * Resolves the version installed in the vault for a tracked plugin
 *
 * @param manifests - Obsidian's record of installed plugin manifests, keyed by plugin id
 * @param pluginId - the plugin id BRAT recorded for the repository, when it has one
 *
 * @returns the installed version, or why it could not be read
 */
export function installedPluginVersion(manifests: Record<string, PluginManifest>, pluginId: string | undefined): InstalledVersion {
	if (!pluginId) return { state: "unknown" };
	const manifest = manifests[pluginId];
	return manifest ? { state: "installed", version: manifest.version } : { state: "missing" };
}

/**
 * Resolves the version installed in the vault for a tracked theme
 *
 * @param themes - Obsidian's record of installed theme manifests, keyed by theme name
 * @param themeName - the theme name BRAT recorded for the repository, when it has one
 *
 * @returns the installed version, or why it could not be read. A theme manifest can lack a version
 */
export function installedThemeVersion(themes: Record<string, { version?: string }>, themeName: string | undefined): InstalledVersion {
	if (!themeName) return { state: "unknown" };
	const manifest = themes[themeName];
	if (!manifest) return { state: "missing" };
	return manifest.version ? { state: "installed", version: manifest.version } : { state: "unknown" };
}
