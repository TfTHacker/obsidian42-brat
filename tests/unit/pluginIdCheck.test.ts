import { strict as assert } from "node:assert";
import { afterEach, test } from "node:test";
import {
	__makeResponse,
	__notices,
	__registerRequestUrlHandler,
	__resetNotices,
	__resetRequestUrl,
	__setDefaultRequestUrlHandler,
	Modal,
} from "obsidian";
import BetaPlugins from "../../src/features/BetaPlugins";
import type BratPlugin from "../../src/main";
import { addBetaPluginToList, DEFAULT_SETTINGS, type PluginVersion, type Settings, updatePluginId } from "../../src/settings";

const REPO = "owner/example";
const ID = "example-plugin";
const NEW_ID = "example-next";

interface Harness {
	bp: BetaPlugins;
	settings: Settings;
	files: Map<string, string>;
	writes: string[];
	logs: string[];
	manifests: Record<string, { name: string }>;
	saveSettingsCalls: number;
}

function makeHarness(options: { localVersion?: string; tracked?: PluginVersion[] | null } = {}): Harness {
	const files = new Map<string, string>();
	const directories = new Set<string>();
	const writes: string[] = [];
	const manifests: Record<string, { name: string }> = {};
	if (options.localVersion) {
		files.set(
			`.obsidian/plugins/${ID}/manifest.json`,
			JSON.stringify({ id: ID, name: "Example", version: options.localVersion }),
		);
		manifests[ID] = { name: "Example" };
	}
	const settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS)) as Settings;
	settings.pluginList = options.tracked ? [REPO] : [];
	settings.pluginSubListFrozenVersion = options.tracked ?? [];
	const harness = { settings, files, writes, logs: [], manifests, saveSettingsCalls: 0 } as unknown as Harness;
	const plugin = {
		settings,
		log: async (message: string) => {
			harness.logs.push(message);
		},
		saveSettings: async () => {
			harness.saveSettingsCalls++;
		},
		app: {
			vault: {
				configDir: ".obsidian",
				adapter: {
					exists: async (path: string) => directories.has(path) || files.has(path),
					mkdir: async (path: string) => {
						directories.add(path);
					},
					write: async (path: string, data: string) => {
						writes.push(path);
						files.set(path, data);
					},
					read: async (path: string) => {
						const contents = files.get(path);
						if (contents !== undefined) return contents;
						throw Object.assign(new Error("ENOENT"), { errno: -2 });
					},
				},
			},
			secretStorage: { getSecret: () => "" },
			plugins: {
				manifests,
				getPluginFolder: () => ".obsidian/plugins",
				loadManifest: async () => {},
				enablePluginAndSave: async () => {},
				enablePlugin: async () => {},
				disablePlugin: async () => {},
				loadManifests: async () => {},
			},
		},
	} as unknown as BratPlugin;
	harness.bp = new BetaPlugins(plugin);
	return harness;
}

function mockRelease(options: { id?: string; version?: string; manifest?: string } = {}): void {
	const version = options.version ?? "2.0.0";
	const manifest =
		options.manifest ?? JSON.stringify({ id: options.id ?? ID, name: "Example", version, minAppVersion: "1.0.0" });
	const assets: Record<string, string> = { "manifest.json": manifest, "main.js": `MAIN ${version}` };
	const release = {
		url: `https://api.github.com/repos/${REPO}/releases/1`,
		tag_name: version,
		name: version,
		published_at: "2026-01-01T00:00:00Z",
		prerelease: false,
		assets: Object.keys(assets).map((name) => ({
			name,
			url: `https://api.github.com/repos/${REPO}/releases/assets/${name}`,
			browser_download_url: `https://download.test/${version}/${name}`,
		})),
	};
	__setDefaultRequestUrlHandler((request) => {
		if (request.url === `https://api.github.com/repos/${REPO}`) return __makeResponse(200, { private: false });
		if (request.url === `https://api.github.com/repos/${REPO}/releases`) return __makeResponse(200, [release]);
		if (request.url === `https://api.github.com/repos/${REPO}/releases/tags/${version}`) {
			return __makeResponse(200, release);
		}
		const name = request.url.replace(`https://download.test/${version}/`, "");
		if (name in assets) return __makeResponse(200, assets[name]);
		throw new Error(`Unexpected request: ${request.url}`);
	});
}

type CreateFragment = (
	callback: (fragment: {
		appendText: (text: string) => void;
		createEl: (tag: string, options?: { text?: string }) => void;
	}) => void,
) => { text: string };

/** Answers every confirm dialog with `result` and records title and message text. */
async function withConfirm<T>(
	result: boolean,
	run: (calls: { title: unknown; message: string }[]) => Promise<T>,
): Promise<T> {
	const calls: { title: unknown; message: string }[] = [];
	const originalOpen = Modal.prototype.open;
	const globals = globalThis as unknown as { createFragment?: CreateFragment };
	const originalCreateFragment = globals.createFragment;
	const modalPrototype = Modal.prototype as unknown as { containerEl?: { addClass: (name: string) => void } };
	const originalContainerEl = modalPrototype.containerEl;
	modalPrototype.containerEl = { addClass: () => {} };
	globals.createFragment = (callback) => {
		let text = "";
		callback({
			appendText: (value) => {
				text += value;
			},
			createEl: (_tag, options) => {
				text += options?.text ?? "";
			},
		});
		return { text };
	};
	Modal.prototype.open = function (this: Modal): void {
		const modal = this as unknown as {
			options: { title?: unknown; message: string | { text: string } };
			isConfirmed: boolean;
			onClose: () => void;
		};
		calls.push({
			title: modal.options.title,
			message: typeof modal.options.message === "string" ? modal.options.message : modal.options.message.text,
		});
		modal.isConfirmed = result;
		modal.onClose();
	};
	try {
		return await run(calls);
	} finally {
		Modal.prototype.open = originalOpen;
		if (originalContainerEl === undefined) delete modalPrototype.containerEl;
		else modalPrototype.containerEl = originalContainerEl;
		if (originalCreateFragment === undefined) delete globals.createFragment;
		else globals.createFragment = originalCreateFragment;
	}
}

function trackedEntry(h: Harness): PluginVersion | undefined {
	return h.settings.pluginSubListFrozenVersion.find((p) => p.repo === REPO);
}

afterEach(() => {
	__resetRequestUrl();
	__resetNotices();
});

// --- settings helpers ------------------------------------------------------

test("updatePluginId stores the id on the tracked entry and saves", () => {
	const h = makeHarness({ tracked: [{ repo: REPO, version: "1.0.0" }] });
	updatePluginId(h.bp.plugin, REPO, ID);
	assert.deepEqual(h.settings.pluginSubListFrozenVersion, [{ repo: REPO, version: "1.0.0", pluginId: ID }]);
	assert.equal(h.saveSettingsCalls, 1);
});

test("updatePluginId does not save when the stored id is unchanged", () => {
	const h = makeHarness({ tracked: [{ repo: REPO, version: "latest", pluginId: ID }] });
	updatePluginId(h.bp.plugin, REPO, ID);
	assert.equal(h.saveSettingsCalls, 0);
});

test("updatePluginId adds a latest entry for a repository tracked without one", () => {
	const h = makeHarness();
	h.settings.pluginList = [REPO];
	updatePluginId(h.bp.plugin, REPO, ID);
	assert.deepEqual(h.settings.pluginSubListFrozenVersion, [{ repo: REPO, version: "latest", pluginId: ID }]);
	assert.equal(h.saveSettingsCalls, 1);
});

test("addBetaPluginToList keeps a stored id when none is passed and replaces it when one is", () => {
	const h = makeHarness({ tracked: [{ repo: REPO, version: "latest", pluginId: ID }] });
	addBetaPluginToList(h.bp.plugin, REPO, "1.0.0");
	assert.equal(trackedEntry(h)?.pluginId, ID);
	addBetaPluginToList(h.bp.plugin, REPO, "1.0.0", false, "", NEW_ID);
	assert.equal(trackedEntry(h)?.pluginId, NEW_ID);
});

// --- installing and updating ----------------------------------------------

test("installing a plugin stores the id from its manifest and saves settings once", async () => {
	mockRelease();
	const h = makeHarness();
	assert.equal(await h.bp.addPlugin({ repositoryPath: REPO, enableAfterInstall: false }), true);
	assert.equal(trackedEntry(h)?.pluginId, ID);
	assert.equal(h.saveSettingsCalls, 1);
});

test("an update with an unchanged id installs without asking", async () => {
	mockRelease({ version: "2.1.0" });
	const h = makeHarness({ localVersion: "2.0.0", tracked: [{ repo: REPO, version: "latest", pluginId: ID }] });
	await withConfirm(false, async (calls) => {
		assert.equal(await h.bp.updatePlugin(REPO), true);
		assert.equal(calls.length, 0);
	});
	assert.equal(h.files.get(`.obsidian/plugins/${ID}/main.js`), "MAIN 2.1.0");
});

test("an update check stores the id of a plugin installed before ids were stored", async () => {
	mockRelease({ version: "2.0.0" });
	const h = makeHarness({ localVersion: "2.0.0", tracked: [{ repo: REPO, version: "latest" }] });
	await h.bp.updatePlugin(REPO);
	assert.equal(trackedEntry(h)?.pluginId, ID);
	assert.deepEqual(h.writes, []);
});

test("an update check stores the id even when the version is frozen", async () => {
	mockRelease({ version: "2.0.0" });
	const h = makeHarness({ localVersion: "1.0.0", tracked: [{ repo: REPO, version: "2.0.0" }] });
	assert.equal(await h.bp.addPlugin({ repositoryPath: REPO, updatePluginFiles: true, specifyVersion: "2.0.0" }), false);
	assert.equal(trackedEntry(h)?.pluginId, ID);
	assert.equal(trackedEntry(h)?.version, "2.0.0");
});

test("an update check adds an entry with the id for a repository tracked without one", async () => {
	mockRelease({ version: "2.0.0" });
	const h = makeHarness({ localVersion: "2.0.0", tracked: [] });
	h.settings.pluginList = [REPO];
	await h.bp.updatePlugin(REPO);
	assert.deepEqual(trackedEntry(h), { repo: REPO, version: "latest", pluginId: ID });
});

test("an automatic update refuses a release whose plugin id changed, without asking or writing", async () => {
	mockRelease({ id: NEW_ID, version: "2.1.0" });
	const h = makeHarness({ localVersion: "2.0.0", tracked: [{ repo: REPO, version: "latest", pluginId: ID }] });
	h.manifests[NEW_ID] = { name: "Another plugin" };
	await withConfirm(true, async (calls) => {
		assert.equal(await h.bp.updatePlugin(REPO), false);
		assert.equal(calls.length, 0);
	});
	assert.deepEqual(h.writes, []);
	assert.equal(trackedEntry(h)?.pluginId, ID);
	assert.ok(
		__notices.some((notice) => notice.message.includes('plugin id changed from "example-plugin" to "example-next"')),
	);
	assert.ok(h.logs.some((entry) => entry.includes("Not updated")));
});

test("checking for updates reports a changed plugin id once and writes nothing", async () => {
	mockRelease({ id: NEW_ID, version: "2.1.0" });
	const h = makeHarness({ localVersion: "2.0.0", tracked: [{ repo: REPO, version: "latest", pluginId: ID }] });
	assert.equal(await h.bp.updatePlugin(REPO, true), false);
	assert.deepEqual(h.writes, []);
	assert.equal(__notices.length, 1);
	assert.match(__notices[0]?.message ?? "", /plugin id changed/);
});

test("reinstalling by hand asks before using a changed id, and declining keeps everything", async () => {
	mockRelease({ id: NEW_ID, version: "2.1.0" });
	const h = makeHarness({ localVersion: "2.0.0", tracked: [{ repo: REPO, version: "latest", pluginId: ID }] });
	h.manifests[NEW_ID] = { name: "Another plugin" };
	await withConfirm(false, async (calls) => {
		assert.equal(await h.bp.updatePlugin(REPO, false, false, true), false);
		assert.equal(calls.length, 1);
		assert.equal(calls[0]?.title, "Plugin id changed");
		assert.match(calls[0]?.message ?? "", /changed from example-plugin to example-next/);
		assert.match(calls[0]?.message ?? "", /overwrite the installed plugin Another plugin/);
	});
	assert.deepEqual(h.writes, []);
	assert.equal(trackedEntry(h)?.pluginId, ID);
	assert.ok(h.logs.some((entry) => entry.includes("Install cancelled: its plugin id changed")));
});

test("adding a tracked repository again with a changed id installs it separately once confirmed", async () => {
	mockRelease({ id: NEW_ID, version: "2.1.0" });
	const h = makeHarness({ localVersion: "2.0.0", tracked: [{ repo: REPO, version: "latest", pluginId: ID }] });
	await withConfirm(true, async (calls) => {
		assert.equal(await h.bp.addPlugin({ repositoryPath: REPO, enableAfterInstall: false }), true);
		assert.equal(calls.length, 1);
		assert.match(calls[0]?.message ?? "", /installed as a separate plugin/);
	});
	assert.equal(h.files.get(`.obsidian/plugins/${NEW_ID}/main.js`), "MAIN 2.1.0");
	assert.equal(JSON.parse(h.files.get(`.obsidian/plugins/${ID}/manifest.json`) ?? "{}").version, "2.0.0");
	assert.equal(trackedEntry(h)?.pluginId, NEW_ID);
});

// --- looking up the id for the Add Plugin window ---------------------------

test("getReleasePluginId returns the id of the latest release and of a chosen tag", async () => {
	mockRelease({ id: NEW_ID, version: "2.1.0" });
	const h = makeHarness();
	assert.equal(await h.bp.getReleasePluginId(REPO, "latest"), NEW_ID);
	assert.equal(await h.bp.getReleasePluginId(REPO, "2.1.0"), NEW_ID);
});

test("getReleasePluginId returns null for a missing release", async () => {
	mockRelease();
	__registerRequestUrlHandler(
		(url) => url.endsWith("/releases/tags/9.9.9"),
		() => __makeResponse(404, "not found"),
	);
	const h = makeHarness();
	assert.equal(await h.bp.getReleasePluginId(REPO, "9.9.9"), null);
});

test("getReleasePluginId returns null when the manifest has no string id", async () => {
	mockRelease({ manifest: JSON.stringify({ id: 42, name: "Example", version: "2.0.0" }) });
	const h = makeHarness();
	assert.equal(await h.bp.getReleasePluginId(REPO, "latest"), null);
});
