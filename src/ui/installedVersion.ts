import type { PluginManifest } from "obsidian";

export type InstalledVersion =
	| { state: "installed"; version: string }
	| { state: "missing" }
	| { state: "unknown" };

/**
 * Resolves the version installed in the vault for a tracked plugin
 *
 * @param manifests - Obsidian's record of installed plugin manifests, keyed by plugin id
 * @param pluginId - the plugin id BRAT recorded for the repository, when it has one
 *
 * @returns the installed version, or why it could not be read
 */
export function installedPluginVersion(
	manifests: Record<string, PluginManifest>,
	pluginId: string | undefined,
): InstalledVersion {
	if (!pluginId) return { state: "unknown" };
	const manifest = manifests[pluginId];
	return manifest ? { state: "installed", version: manifest.version } : { state: "missing" };
}
