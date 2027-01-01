/**
 * id-collision protection.
 *
 * BRAT derives a plugin's install folder from the release's self-declared
 * manifest `id`. Without a guard, a repository could declare a popular
 * plugin's id (e.g. "dataview") and silently overwrite that other plugin's
 * installed files. A collision exists when a plugin with `pluginId` is already
 * installed in the vault, yet the repository being installed is not one BRAT
 * tracks — meaning some other, non-BRAT-managed plugin currently owns that id.
 */
export function isNonBratPluginIdCollision({
	pluginId,
	repositoryPath,
	installedPluginIds,
	bratTrackedRepos,
}: {
	pluginId: string;
	repositoryPath: string;
	installedPluginIds: string[];
	bratTrackedRepos: string[];
}): boolean {
	return installedPluginIds.includes(pluginId) && !bratTrackedRepos.includes(repositoryPath);
}

/**
 * Validates a plugin id or theme folder name that will be concatenated into a
 * filesystem path inside the vault (e.g. `.obsidian/plugins/<id>`). These values
 * come from a remote, attacker-controllable manifest.json, and Obsidian's
 * `normalizePath` does not strip `..`, so an unchecked value like
 * `"../../.obsidian/plugins/other"` can escape the intended folder and overwrite
 * unrelated files. Returns true only for plain identifiers with no path
 * separators or `..` segments.
 */
export function isSafeVaultFolderName(name: string): boolean {
	if (typeof name !== "string" || !name || name.length > 100) return false;
	// Allow only letters, numbers, spaces, dot, underscore and hyphen. This
	// excludes "/" and "\", so no path separators can slip through.
	if (!/^[A-Za-z0-9 ._-]+$/.test(name)) return false;
	// Reject "." / ".." and any embedded parent-directory traversal.
	if (name === "." || name.includes("..")) return false;
	return true;
}

/**
 * Validates the name of a file that is written to the vault. Less strict than
 * isSafeVaultFolderName, as file names like "Theme - D&D.css" are common. No path
 * separators, and nothing that is not allowed in file names on some systems.
 */
export function isSafeVaultFileName(name: string): boolean {
	if (!name || name.length > 100 || name.startsWith(".")) return false;
	return !/[\\/:*?"<>|\p{Cc}]/u.test(name);
}

export function createGitHubResourceLink(
	githubResource: string,
	optionalText?: string,
): DocumentFragment {
	const newLink = new DocumentFragment();
	// eslint-disable-next-line obsidianmd/prefer-active-doc -- BRAT compatibility: activeDocument breaks utility rendering call sites
	const linkElement = document.createElement("a");
	linkElement.textContent = githubResource;
	linkElement.href = `https://github.com/${githubResource}`;
	linkElement.target = "_blank";
	newLink.appendChild(linkElement);
	if (optionalText) {
		// eslint-disable-next-line obsidianmd/prefer-active-doc -- BRAT compatibility: activeDocument breaks utility rendering call sites
		const textNode = document.createTextNode(optionalText);
		newLink.appendChild(textNode);
	}
	return newLink;
}

export function createLink({
	prependText,
	url,
	text,
	appendText,
}: {
	prependText?: string;
	url: string;
	text: string;
	appendText?: string;
}): DocumentFragment {
	const newLink = new DocumentFragment();
	// eslint-disable-next-line obsidianmd/prefer-active-doc -- BRAT compatibility: activeDocument breaks utility rendering call sites
	const linkElement = document.createElement("a");
	linkElement.textContent = text;
	linkElement.href = url;
	if (prependText) {
		// eslint-disable-next-line obsidianmd/prefer-active-doc -- BRAT compatibility: activeDocument breaks utility rendering call sites
		const textNode = document.createTextNode(prependText);
		newLink.appendChild(textNode);
	}
	newLink.appendChild(linkElement);
	if (appendText) {
		// eslint-disable-next-line obsidianmd/prefer-active-doc -- BRAT compatibility: activeDocument breaks utility rendering call sites
		const textNode = document.createTextNode(appendText);
		newLink.appendChild(textNode);
	}
	return newLink;
}
