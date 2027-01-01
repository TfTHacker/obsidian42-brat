import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
	__makeResponse,
	__registerRequestUrlHandler,
	__resetRequestUrl,
} from "obsidian";
import type BratPlugin from "../../src/main";
import BetaPlugins from "../../src/features/BetaPlugins";
import { themeSave } from "../../src/features/themes";
import { DEFAULT_SETTINGS, type Settings } from "../../src/settings";

interface FakeAdapter {
	exists: (path: string) => Promise<boolean>;
	mkdir: (path: string) => Promise<void>;
	write: (path: string, data: string) => Promise<void>;
	read: (path: string) => Promise<string>;
}

function makeAdapter(): { adapter: FakeAdapter; files: Map<string, string> } {
	const files = new Map<string, string>();
	const adapter: FakeAdapter = {
		async exists(path: string) {
			return files.has(path);
		},
		async mkdir() {},
		async write(path: string, data: string) {
			files.set(path, data);
		},
		async read(path: string) {
			if (files.has(path)) return files.get(path) as string;
			throw new Error("ENOENT");
		},
	};
	return { adapter, files };
}

function makeSettings(): Settings {
	return JSON.parse(JSON.stringify(DEFAULT_SETTINGS)) as Settings;
}

// --- BetaPlugins.writeReleaseFilesToPluginFolder --------------------------

test("writeReleaseFilesToPluginFolder writes all files when styles present", async () => {
	const { adapter, files } = makeAdapter();
	const plugin = {
		app: { vault: { configDir: ".obsidian", adapter } },
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
	} as unknown as BratPlugin;
	const bp = new BetaPlugins(plugin);
	await bp.writeReleaseFilesToPluginFolder("myplugin", {
		mainJs: "MAIN",
		manifest: "MANIFEST",
		styles: "STYLES",
	});
	assert.equal(files.get(".obsidian/plugins/myplugin/main.js"), "MAIN");
	assert.equal(files.get(".obsidian/plugins/myplugin/manifest.json"), "MANIFEST");
	assert.equal(files.get(".obsidian/plugins/myplugin/styles.css"), "STYLES");
});

test("writeReleaseFilesToPluginFolder skips styles.css when absent", async () => {
	const { adapter, files } = makeAdapter();
	const plugin = {
		app: { vault: { configDir: ".obsidian", adapter } },
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
	} as unknown as BratPlugin;
	const bp = new BetaPlugins(plugin);
	await bp.writeReleaseFilesToPluginFolder("p2", {
		mainJs: "MAIN",
		manifest: null,
		styles: null,
	});
	assert.equal(files.get(".obsidian/plugins/p2/main.js"), "MAIN");
	assert.equal(files.get(".obsidian/plugins/p2/manifest.json"), "");
	assert.equal(files.has(".obsidian/plugins/p2/styles.css"), false);
});

// --- BetaPlugins.getOfficiallyReleasedPlugins -----------------------------

test("getOfficiallyReleasedPlugins returns [] when community list unavailable", async () => {
	__resetRequestUrl();
	__registerRequestUrlHandler(
		(u: string) => u.includes("community-plugins.json"),
		() => __makeResponse(404, "not found"),
	);
	const settings = makeSettings();
	const plugin = {
		settings,
		app: { plugins: { manifests: {} }, secretStorage: { getSecret: () => "" } },
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
	} as unknown as BratPlugin;
	const bp = new BetaPlugins(plugin);
	assert.deepEqual(await bp.getOfficiallyReleasedPlugins(), []);
});

// --- BetaPlugins.checkForPluginUpdatesAndInstallUpdates -------------------

test("checkForPluginUpdatesAndInstallUpdates skips frozen versions", async () => {
	__resetRequestUrl();
	// isConnectedToInternet issues requestUrl("https://obsidian.md/?..."); satisfy it.
	__registerRequestUrlHandler(
		(u: string) => u.includes("obsidian.md"),
		() => __makeResponse(200, ""),
	);
	const settings = makeSettings();
	settings.pluginList = ["frozen/repo", "latest/repo"];
	settings.pluginSubListFrozenVersion = [
		{ repo: "frozen/repo", version: "1.2.3" },
		{ repo: "latest/repo", version: "latest" },
	];
	settings.notifyOnPluginGraduation = false;
	settings.notificationsEnabled = false;
	const logs: string[] = [];
	const plugin = {
		settings,
		log: async (text: string) => {
			logs.push(text);
		},
		app: { vault: {}, plugins: { manifests: {} }, secretStorage: { getSecret: () => "" } },
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
	} as unknown as BratPlugin;
	const bp = new BetaPlugins(plugin);
	const updated: string[] = [];
	bp.updatePlugin = async (repo: string) => {
		updated.push(repo);
		return true;
	};
	await bp.checkForPluginUpdatesAndInstallUpdates(false, false);
	assert.deepEqual(updated, ["latest/repo"]);
	assert.ok(logs.some((l) => l.includes("STARTED")));
	assert.ok(logs.some((l) => l.includes("COMPLETED")));
});

// --- themes.themeSave ----------------------------------------------------

function makeThemePlugin(): {
	plugin: BratPlugin;
	settings: Settings;
	files: Map<string, string>;
} {
	const settings = makeSettings();
	settings.notificationsEnabled = false;
	const { adapter, files } = makeAdapter();
	const plugin = {
		settings,
		app: {
			vault: { configDir: ".obsidian", adapter },
			customCss: { setTheme: () => {}, readThemes: async () => {} },
		},
		log: async () => {},
		saveSettings: async () => {},
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
	} as unknown as BratPlugin;
	return { plugin, settings, files };
}

test("themeSave rejects a missing theme css file", async () => {
	__resetRequestUrl();
	__registerRequestUrlHandler(
		(u: string) => u.endsWith("/theme-beta.css"),
		() => __makeResponse(404, null),
	);
	__registerRequestUrlHandler(
		(u: string) => u.endsWith("/theme.css"),
		() => __makeResponse(404, null),
	);
	const { plugin } = makeThemePlugin();
	assert.equal(await themeSave(plugin, "theme/repo", false), false);
});

test("themeSave rejects a missing manifest file", async () => {
	__resetRequestUrl();
	__registerRequestUrlHandler(
		(u: string) => u.endsWith("/theme-beta.css"),
		() => __makeResponse(404, null),
	);
	__registerRequestUrlHandler(
		(u: string) => u.endsWith("/theme.css"),
		() => __makeResponse(200, "body{}"),
	);
	__registerRequestUrlHandler(
		(u: string) => u.endsWith("/manifest.json"),
		() => __makeResponse(404, null),
	);
	const { plugin } = makeThemePlugin();
	assert.equal(await themeSave(plugin, "theme/repo", false), false);
});

test("themeSave rejects an unsafe theme name and writes nothing", async () => {
	__resetRequestUrl();
	__registerRequestUrlHandler(
		(u: string) => u.endsWith("/theme-beta.css"),
		() => __makeResponse(404, null),
	);
	__registerRequestUrlHandler(
		(u: string) => u.endsWith("/theme.css"),
		() => __makeResponse(200, "body{}"),
	);
	__registerRequestUrlHandler(
		(u: string) => u.endsWith("/manifest.json"),
		() =>
			__makeResponse(
				200,
				JSON.stringify({ name: "../../evil", version: "1.0.0" }),
			),
	);
	const { plugin, files } = makeThemePlugin();
	assert.equal(await themeSave(plugin, "theme/repo", false), false);
	assert.equal(files.size, 0);
});

test("themeSave writes theme.css and manifest.json on success", async () => {
	__resetRequestUrl();
	const manifestText = JSON.stringify({
		name: "Valid Theme Name",
		version: "1.0.0",
		minAppVersion: "1.0.0",
	});
	__registerRequestUrlHandler(
		(u: string) => u.endsWith("/theme-beta.css"),
		() => __makeResponse(404, null),
	);
	__registerRequestUrlHandler(
		(u: string) => u.endsWith("/theme.css"),
		() => __makeResponse(200, "body{color:red}"),
	);
	__registerRequestUrlHandler(
		(u: string) => u.endsWith("/manifest.json"),
		() => __makeResponse(200, manifestText),
	);
	const { plugin, files } = makeThemePlugin();
	assert.equal(await themeSave(plugin, "theme/repo", false), true);
	assert.equal(
		files.get(".obsidian/themes/Valid Theme Name/theme.css"),
		"body{color:red}",
	);
	assert.equal(
		files.get(".obsidian/themes/Valid Theme Name/manifest.json"),
		manifestText,
	);
});

test("preferStableThemeCss=true prefers theme.css", async () => {
	__resetRequestUrl();
	const manifestText = JSON.stringify({ name: "T", version: "1.0.0" });
	__registerRequestUrlHandler(
		(u: string) => u.endsWith("/theme.css"),
		() => __makeResponse(200, "STABLE"),
	);
	__registerRequestUrlHandler(
		(u: string) => u.endsWith("/theme-beta.css"),
		() => __makeResponse(200, "BETA"),
	);
	__registerRequestUrlHandler(
		(u: string) => u.endsWith("/manifest.json"),
		() => __makeResponse(200, manifestText),
	);
	const { plugin, settings, files } = makeThemePlugin();
	settings.preferStableThemeCss = true;
	await themeSave(plugin, "theme/repo", false);
	assert.equal(files.get(".obsidian/themes/T/theme.css"), "STABLE");
});

test("preferStableThemeCss=false prefers theme-beta.css", async () => {
	__resetRequestUrl();
	const manifestText = JSON.stringify({ name: "T", version: "1.0.0" });
	__registerRequestUrlHandler(
		(u: string) => u.endsWith("/theme.css"),
		() => __makeResponse(200, "STABLE"),
	);
	__registerRequestUrlHandler(
		(u: string) => u.endsWith("/theme-beta.css"),
		() => __makeResponse(200, "BETA"),
	);
	__registerRequestUrlHandler(
		(u: string) => u.endsWith("/manifest.json"),
		() => __makeResponse(200, manifestText),
	);
	const { plugin, files } = makeThemePlugin();
	await themeSave(plugin, "theme/repo", false);
	assert.equal(files.get(".obsidian/themes/T/theme.css"), "BETA");
});
