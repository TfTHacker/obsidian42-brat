import { strict as assert } from "node:assert";
import { afterEach, test } from "node:test";
import {
	__makeResponse,
	__notices,
	__resetNotices,
	__resetRequestUrl,
	__setApiVersion,
	__setDefaultRequestUrlHandler,
	Modal,
	type RequestUrlParam,
} from "obsidian";
import BetaPlugins from "../../src/features/BetaPlugins";
import type BratPlugin from "../../src/main";
import { DEFAULT_SETTINGS, type Settings } from "../../src/settings";

const REPO = "owner/example";
const ID = "example-plugin";
const FOLDER = `.obsidian/plugins/${ID}`;

interface WriteCall {
	path: string;
	data: string;
}

interface FakeAdapter {
	exists: (path: string) => Promise<boolean>;
	mkdir: (path: string) => Promise<void>;
	write: (path: string, data: string) => Promise<void>;
	read: (path: string) => Promise<string>;
}

interface Harness {
	bp: BetaPlugins;
	settings: Settings;
	files: Map<string, string>;
	writes: WriteCall[];
	logs: string[];
	noticesEnabled: boolean;
	loadManifestCalls: string[];
	enableAndSaveCalls: string[];
	enableCalls: string[];
	disableCalls: string[];
	loadManifestsCalls: number;
	saveSettingsCalls: number;
}

function makeHarness(options: { localVersion?: string; tracked?: boolean } = {}): Harness {
	const files = new Map<string, string>();
	const directories = new Set<string>();
	const writes: WriteCall[] = [];
	if (options.localVersion) {
		files.set(
			`${FOLDER}/manifest.json`,
			JSON.stringify({ id: ID, name: "Example", version: options.localVersion }),
		);
	}
	const adapter: FakeAdapter = {
		async exists(path: string) {
			return directories.has(path) || files.has(path);
		},
		async mkdir(path: string) {
			directories.add(path);
		},
		async write(path: string, data: string) {
			writes.push({ path, data });
			files.set(path, data);
		},
		async read(path: string) {
			const contents = files.get(path);
			if (contents !== undefined) return contents;
			throw Object.assign(new Error("ENOENT"), { errno: -2 });
		},
	};
	const settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS)) as Settings;
	settings.pluginList = options.tracked ? [REPO] : [];
	settings.pluginSubListFrozenVersion = options.tracked
		? [{ repo: REPO, version: "latest" }]
		: [];
	const logs: string[] = [];
	const loadManifestCalls: string[] = [];
	const enableAndSaveCalls: string[] = [];
	const enableCalls: string[] = [];
	const disableCalls: string[] = [];
	const installedManifests: Record<string, { name: string }> = {};
	const harness = {
		settings,
		files,
		writes,
		logs,
		noticesEnabled: true,
		loadManifestCalls,
		enableAndSaveCalls,
		enableCalls,
		disableCalls,
		loadManifestsCalls: 0,
		saveSettingsCalls: 0,
	} as Harness;
	const plugin = {
		settings,
		log: async (message: string) => {
			logs.push(message);
		},
		saveSettings: async () => {
			harness.saveSettingsCalls++;
		},
		app: {
			vault: { configDir: ".obsidian", adapter },
			secretStorage: { getSecret: () => "" },
			plugins: {
				manifests: installedManifests,
				getPluginFolder: () => ".obsidian/plugins",
				loadManifest: async (path: string) => {
					loadManifestCalls.push(path);
				},
				enablePluginAndSave: async (id: string) => {
					enableAndSaveCalls.push(id);
				},
				enablePlugin: async (id: string) => {
					enableCalls.push(id);
				},
				disablePlugin: async (id: string) => {
					disableCalls.push(id);
				},
				loadManifests: async () => {
					harness.loadManifestsCalls++;
				},
			},
		},
	} as unknown as BratPlugin;
	harness.bp = new BetaPlugins(plugin);
	return harness;
}

interface ReleaseMock {
	id?: string;
	version?: string;
	manifest?: string;
	main?: string;
	styles?: string | null;
	minAppVersion?: string;
	omitMain?: boolean;
	mainStatus?: number;
	stableOnly?: boolean;
}

function mockRelease(options: ReleaseMock = {}): { requests: RequestUrlParam[] } {
	const version = options.version ?? "2.0.0";
	const manifest = options.manifest ?? JSON.stringify({
		id: options.id ?? ID,
		name: "Example",
		version,
		minAppVersion: options.minAppVersion ?? "1.0.0",
	});
	const assets = [
		{ name: "manifest.json", contents: manifest, status: 200 },
		...(options.omitMain ? [] : [{ name: "main.js", contents: options.main ?? `MAIN ${version}`, status: options.mainStatus ?? 200 }]),
		...(options.styles === null ? [] : [{ name: "styles.css", contents: options.styles ?? `STYLES ${version}`, status: 200 }]),
	];
	const release = {
		url: `https://api.github.com/repos/${REPO}/releases/1`,
		tag_name: version,
		name: version,
		published_at: "2026-01-01T00:00:00Z",
		prerelease: false,
		assets: assets.map((asset) => ({
			name: asset.name,
			url: `https://api.github.com/repos/${REPO}/releases/assets/${asset.name}`,
			browser_download_url: `https://download.test/${version}/${asset.name}`,
		})),
	};
	const requests: RequestUrlParam[] = [];
	let releaseRequestCount = 0;
	__setDefaultRequestUrlHandler((request) => {
		requests.push(request);
		if (request.url === `https://api.github.com/repos/${REPO}`) {
			return __makeResponse(200, { private: false });
		}
		if (
			request.url === `https://api.github.com/repos/${REPO}/releases` ||
			request.url === `https://api.github.com/repos/${REPO}/releases/tags/${version}`
		) {
			releaseRequestCount++;
			if (options.stableOnly && releaseRequestCount === 1) {
				return __makeResponse(404, "not found");
			}
			return __makeResponse(
				200,
				request.url.endsWith(`/tags/${version}`) ? release : [release],
			);
		}
		const asset = assets.find(
			(candidate) => request.url === `https://download.test/${version}/${candidate.name}`,
		);
		if (asset) return __makeResponse(asset.status, asset.contents);
		throw new Error(`Unexpected request: ${request.url}`);
	});
	return { requests };
}

interface ConfirmCall {
	title: unknown;
	message: string;
}

interface FragmentBuilder {
	appendText: (text: string) => void;
	createEl: (tag: string, options?: { text?: string }) => void;
}

type CreateFragment = (callback: (fragment: FragmentBuilder) => void) => { text: string };

async function withConfirm<T>(
	result: boolean,
	run: (calls: ConfirmCall[]) => Promise<T>,
): Promise<T> {
	const calls: ConfirmCall[] = [];
	const originalOpen = Modal.prototype.open;
	const globals = globalThis as unknown as { createFragment?: CreateFragment };
	const originalCreateFragment = globals.createFragment;
	const modalPrototype = Modal.prototype as unknown as {
		containerEl?: { addClass: (name: string) => void };
	};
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
			message: typeof modal.options.message === "string"
				? modal.options.message
				: modal.options.message.text,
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

afterEach(() => {
	__resetRequestUrl();
	__resetNotices();
	__setApiVersion("1.13.4");
});

test("addPlugin installs release files, tracks the repository, enables it, and reports success", async () => {
	mockRelease();
	const h = makeHarness();
	assert.equal(await h.bp.addPlugin({ repositoryPath: REPO, enableAfterInstall: true }), true);
	assert.equal(h.files.get(`${FOLDER}/main.js`), "MAIN 2.0.0");
	assert.equal(JSON.parse(h.files.get(`${FOLDER}/manifest.json`) ?? "{}").version, "2.0.0");
	assert.equal(h.files.get(`${FOLDER}/styles.css`), "STYLES 2.0.0");
	assert.deepEqual(h.settings.pluginList, [REPO]);
	assert.equal(h.settings.pluginSubListFrozenVersion[0]?.repo, REPO);
	assert.equal(h.saveSettingsCalls, 1);
	assert.deepEqual(h.loadManifestCalls, [FOLDER]);
	assert.deepEqual(h.enableAndSaveCalls, [ID]);
	assert.equal(h.loadManifestsCalls, 1);
	assert.ok(h.logs.some((entry) => entry.includes("registered with BRAT")));
	assert.ok(__notices.some((notice) => notice.message.includes("registered with BRAT")));
});

test("addPlugin update writes a newer remote release and reloads the tracked plugin", async () => {
	mockRelease({ version: "2.1.0" });
	const h = makeHarness({ localVersion: "2.0.0", tracked: true });
	assert.equal(await h.bp.addPlugin({ repositoryPath: REPO, updatePluginFiles: true }), true);
	assert.equal(h.files.get(`${FOLDER}/main.js`), "MAIN 2.1.0");
	assert.equal(JSON.parse(h.files.get(`${FOLDER}/manifest.json`) ?? "{}").version, "2.1.0");
	assert.deepEqual(h.settings.pluginList, [REPO]);
	assert.deepEqual(h.disableCalls, [ID]);
	assert.deepEqual(h.enableCalls, [ID]);
	assert.ok(h.logs.some((entry) => entry.includes("updated from version 2.0.0 to 2.1.0")));
});

test("addPlugin update does not write when local and remote versions are equal", async () => {
	mockRelease({ version: "2.0.0" });
	const h = makeHarness({ localVersion: "2.0.0", tracked: true });
	assert.equal(await h.bp.addPlugin({ repositoryPath: REPO, updatePluginFiles: true }), true);
	assert.deepEqual(h.writes, []);
	assert.deepEqual(h.disableCalls, []);
	assert.deepEqual(h.enableCalls, []);
});

test("addPlugin update does not write when the remote release is older", async () => {
	mockRelease({ version: "2.0.0" });
	const h = makeHarness({ localVersion: "2.1.0", tracked: true });
	assert.equal(await h.bp.addPlugin({ repositoryPath: REPO, updatePluginFiles: true }), true);
	assert.deepEqual(h.writes, []);
});

test("addPlugin seeIfUpdatedOnly reports a newer release without writing it", async () => {
	mockRelease({ version: "2.1.0" });
	const h = makeHarness({ localVersion: "2.0.0", tracked: true });
	assert.equal(await h.bp.addPlugin({
		repositoryPath: REPO,
		updatePluginFiles: true,
		seeIfUpdatedOnly: true,
	}), false);
	assert.deepEqual(h.writes, []);
	assert.ok(h.logs.some((entry) => entry.includes("update available for example-plugin")));
	assert.ok(__notices.some((notice) => notice.message.includes("update available")));
});

test("addPlugin update skips a frozen version without downloading main.js", async () => {
	const { requests } = mockRelease({ version: "2.0.0" });
	const h = makeHarness({ localVersion: "1.9.0", tracked: true });
	assert.equal(await h.bp.addPlugin({
		repositoryPath: REPO,
		updatePluginFiles: true,
		specifyVersion: "2.0.0",
	}), false);
	assert.deepEqual(h.writes, []);
	assert.equal(requests.some((request) => request.url.endsWith("/main.js")), false);
	assert.ok(__notices.some((notice) => notice.message.includes("frozen, not updating")));
});

test("addPlugin falls back to the stable release manifest after the prerelease probe fails", async () => {
	const { requests } = mockRelease({ stableOnly: true });
	const h = makeHarness();
	assert.equal(await h.bp.addPlugin({ repositoryPath: REPO, enableAfterInstall: false }), true);
	assert.equal(requests.filter((request) => request.url.endsWith("/releases")).length, 3);
	assert.equal(h.files.get(`${FOLDER}/main.js`), "MAIN 2.0.0");
	assert.equal(JSON.parse(h.files.get(`${FOLDER}/manifest.json`) ?? "{}").id, ID);
});

test("addPlugin rejects a traversal plugin id and writes nothing", async () => {
	mockRelease({ id: "../../outside" });
	const h = makeHarness();
	assert.equal(await h.bp.addPlugin({ repositoryPath: REPO }), false);
	assert.deepEqual(h.writes, []);
	assert.deepEqual(h.settings.pluginList, []);
	assert.ok(h.logs.some((entry) => entry.includes("unsafe plugin id")));
});

test("addPlugin rejects an array manifest id without overwriting an installed plugin", async () => {
	mockRelease({
		manifest: JSON.stringify({ id: ["dataview"], name: "Spoofed", version: "2.0.0", minAppVersion: "1.0.0" }),
	});
	const h = makeHarness();
	(h.bp.plugin.app.plugins.manifests as Record<string, { name: string }>).dataview = { name: "Dataview" };
	await withConfirm(false, async (calls) => {
		assert.equal(await h.bp.addPlugin({ repositoryPath: REPO }), false);
		assert.equal(calls.length, 0);
	});
	assert.deepEqual(h.writes, []);
	assert.deepEqual(h.settings.pluginList, []);
	assert.equal(h.files.get(".obsidian/plugins/dataview/main.js"), undefined);
});

test("addPlugin rejects an array manifest id containing embedded parent traversal", async () => {
	mockRelease({
		manifest: JSON.stringify({ id: ["a..b"], name: "Traversal", version: "2.0.0", minAppVersion: "1.0.0" }),
	});
	const h = makeHarness();
	assert.equal(await h.bp.addPlugin({ repositoryPath: REPO }), false);
	assert.deepEqual(h.writes, []);
	assert.deepEqual(h.settings.pluginList, []);
});

test("addPlugin aborts an incompatible pinned install when confirmation is declined", async () => {
	mockRelease({ minAppVersion: "99.0.0" });
	const h = makeHarness();
	h.settings.allowIncompatiblePlugins = true;
	await withConfirm(false, async (calls) => {
		assert.equal(await h.bp.addPlugin({ repositoryPath: REPO, specifyVersion: "2.0.0" }), false);
		assert.equal(calls.length, 1);
		assert.match(calls[0]?.message ?? "", /99\.0\.0/);
	});
	assert.deepEqual(h.writes, []);
	assert.deepEqual(h.settings.pluginList, []);
});

test("addPlugin installs an incompatible pinned release after confirmation and records compatibility metadata", async () => {
	mockRelease({ minAppVersion: "99.0.0" });
	const h = makeHarness();
	h.settings.allowIncompatiblePlugins = true;
	await withConfirm(true, async (calls) => {
		assert.equal(await h.bp.addPlugin({ repositoryPath: REPO, specifyVersion: "2.0.0" }), true);
		assert.equal(calls.length, 1);
	});
	const manifest = JSON.parse(h.files.get(`${FOLDER}/manifest.json`) ?? "{}");
	assert.equal(manifest.minAppVersion, "1.13.4");
	assert.deepEqual(manifest.brat, {
		isIncompatible: true,
		minAppVersionOriginal: "99.0.0",
	});
	assert.equal(h.settings.pluginSubListFrozenVersion[0]?.isIncompatible, true);
});

test("addPlugin aborts a non-BRAT id collision when confirmation is declined", async () => {
	mockRelease();
	const h = makeHarness();
	(h.bp.plugin.app.plugins.manifests as Record<string, { name: string }>)[ID] = { name: "Community Example" };
	await withConfirm(false, async (calls) => {
		assert.equal(await h.bp.addPlugin({ repositoryPath: REPO }), false);
		assert.equal(calls.length, 1);
		assert.equal(calls[0]?.title, "Plugin id conflict");
		assert.match(calls[0]?.message ?? "", /Community Example/);
	});
	assert.deepEqual(h.writes, []);
	assert.deepEqual(h.settings.pluginList, []);
	assert.ok(h.logs.some((entry) => entry.includes("Install cancelled")));
});

test("addPlugin overwrites a non-BRAT id collision after confirmation and logs the decision", async () => {
	mockRelease();
	const h = makeHarness();
	(h.bp.plugin.app.plugins.manifests as Record<string, { name: string }>)[ID] = { name: "Community Example" };
	await withConfirm(true, async (calls) => {
		assert.equal(await h.bp.addPlugin({ repositoryPath: REPO }), true);
		assert.equal(calls.length, 1);
		assert.equal(calls[0]?.title, "Plugin id conflict");
	});
	assert.equal(h.files.get(`${FOLDER}/main.js`), "MAIN 2.0.0");
	assert.deepEqual(h.settings.pluginList, [REPO]);
	assert.ok(h.logs.some((entry) => entry.includes("User confirmed overwrite")));
});

test("addPlugin update returns false when the recursive install on missing manifest fails", async () => {
	mockRelease({ omitMain: true });
	const h = makeHarness({ tracked: true });
	assert.equal(await h.bp.addPlugin({ repositoryPath: REPO, updatePluginFiles: true }), false);
	assert.deepEqual(h.writes, []);
});

test("addPlugin returns false and writes nothing when main.js is absent", async () => {
	mockRelease({ omitMain: true });
	const h = makeHarness();
	assert.equal(await h.bp.addPlugin({ repositoryPath: REPO }), false);
	assert.deepEqual(h.writes, []);
	assert.deepEqual(h.settings.pluginList, []);
	assert.ok(h.logs.some((entry) => entry.includes("main.js is missing")));
});

test("addPlugin returns false and writes nothing when the main.js asset download fails", async () => {
	mockRelease({ mainStatus: 404 });
	const h = makeHarness();
	assert.equal(await h.bp.addPlugin({ repositoryPath: REPO }), false);
	assert.deepEqual(h.writes, []);
	assert.deepEqual(h.settings.pluginList, []);
	assert.ok(h.logs.some((entry) => entry.includes("main.js is missing")));
});
