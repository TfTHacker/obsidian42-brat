import { strict as assert } from "node:assert";
import { afterEach, test } from "node:test";
import { __makeResponse, __notices, __resetNotices, __resetRequestUrl, __setDefaultRequestUrlHandler, Modal } from "obsidian";
import BetaPlugins, { type AddPluginOptions } from "../../src/features/BetaPlugins";
import { checksumForString } from "../../src/features/githubUtils";
import { themeSave, themesCheckAndUpdates } from "../../src/features/themes";
import type BratPlugin from "../../src/main";
import { DEFAULT_SETTINGS, type PluginVersion, type Settings, type ThemeInforamtion } from "../../src/settings";

const REPO = "owner/example";
const THEME_REPO = "owner/theme";
const ID = "example-plugin";
const FOLDER = `.obsidian/plugins/${ID}`;
const RELEASES_URL = `https://api.github.com/repos/${REPO}/releases`;
const DAY = 24 * 60 * 60 * 1000;

const daysAgo = (days: number): string => new Date(Date.now() - days * DAY).toISOString();

interface FakeRelease {
	url: string;
	tag_name: string;
	name: string;
	published_at: string;
	prerelease: boolean;
	assets: { name: string; url: string; browser_download_url: string; updated_at: string }[];
}

/** A release published `age` days ago. `filesAge` sets when its files were last replaced. */
function release(version: string, age: number, options: { prerelease?: boolean; filesAge?: number } = {}): FakeRelease {
	return {
		url: `${RELEASES_URL}/tags/${version}`,
		tag_name: version,
		name: version,
		published_at: daysAgo(age),
		prerelease: options.prerelease ?? false,
		assets: ["manifest.json", "main.js"].map((name) => ({
			name,
			url: `https://download.test/${version}/${name}`,
			browser_download_url: `https://download.test/${version}/${name}`,
			updated_at: daysAgo(options.filesAge ?? age),
		})),
	};
}

interface GitHubOptions {
	brokenManifest?: string;
	themeCss?: string;
	/** date of the last commit to theme.css, or "" when GitHub returns none */
	themeCommitDate?: string;
}

/** Serves a paged release list, release files and the theme files of a fake repository. */
function mockGitHub(releases: FakeRelease[], options: GitHubOptions = {}): void {
	__setDefaultRequestUrlHandler((request) => {
		const url = new URL(request.url);
		if (url.hostname === "obsidian.md") return __makeResponse(200, "");
		if (request.url === `https://api.github.com/repos/${REPO}`) {
			return __makeResponse(200, { private: false });
		}
		if (`${url.origin}${url.pathname}` === RELEASES_URL) {
			const perPage = Number(url.searchParams.get("per_page") ?? 30);
			const page = Number(url.searchParams.get("page") ?? 1);
			return __makeResponse(200, releases.slice((page - 1) * perPage, page * perPage));
		}
		const tag = url.pathname.match(/\/releases\/tags\/(.+)$/);
		if (tag) {
			const match = releases.find((candidate) => candidate.tag_name === tag[1]);
			return match ? __makeResponse(200, match) : __makeResponse(404, "not found");
		}
		if (url.pathname === `/repos/${THEME_REPO}/commits`) {
			const date = options.themeCommitDate ?? "";
			return __makeResponse(200, date ? [{ commit: { committer: { date } } }] : []);
		}
		if (url.hostname === "raw.githubusercontent.com") {
			if (url.pathname === `/${THEME_REPO}/HEAD/theme.css` && options.themeCss) return __makeResponse(200, options.themeCss);
			if (url.pathname === `/${THEME_REPO}/HEAD/manifest.json`) {
				return __makeResponse(200, JSON.stringify({ name: "Theme", version: "1.0.0" }));
			}
			return __makeResponse(404, "");
		}
		const asset = request.url.match(/^https:\/\/download\.test\/([^/]+)\/(.+)$/);
		if (asset) {
			const [, version, name] = asset;
			if (name === "main.js") return __makeResponse(200, `MAIN ${version}`);
			if (version === options.brokenManifest) return __makeResponse(200, "{broken");
			return __makeResponse(200, JSON.stringify({ id: ID, name: "Example", version, minAppVersion: "1.0.0" }));
		}
		throw new Error(`Unexpected request: ${request.url}`);
	});
}

interface Harness {
	bp: BetaPlugins;
	plugin: BratPlugin;
	settings: Settings;
	installedVersion: () => string | undefined;
	tracked: () => PluginVersion | undefined;
}

function makeHarness(
	options: {
		installed?: string;
		tracked?: boolean;
		trackedVersion?: string;
		minimumReleaseAgeDays?: number;
		ownMinimumReleaseAgeDays?: number;
		stableReleasesOnly?: boolean;
		themes?: ThemeInforamtion[];
	} = {},
): Harness {
	const files = new Map<string, string>();
	const directories = new Set<string>();
	if (options.installed) {
		files.set(`${FOLDER}/manifest.json`, JSON.stringify({ id: ID, name: "Example", version: options.installed }));
		files.set(`${FOLDER}/main.js`, `MAIN ${options.installed}`);
	}
	const settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS)) as Settings;
	settings.minimumReleaseAgeDays = options.minimumReleaseAgeDays ?? 0;
	settings.stableReleasesOnly = options.stableReleasesOnly ?? false;
	settings.themesList = options.themes ?? [];
	const tracked = options.tracked ?? true;
	settings.pluginList = tracked ? [REPO] : [];
	settings.pluginSubListFrozenVersion = tracked
		? [
				{
					repo: REPO,
					version: options.trackedVersion ?? "latest",
					minimumReleaseAgeDays: options.ownMinimumReleaseAgeDays,
				},
			]
		: [];
	const plugin = {
		settings,
		log: async () => {},
		saveSettings: async () => {},
		app: {
			vault: {
				configDir: ".obsidian",
				adapter: {
					exists: async (path: string) => directories.has(path) || files.has(path),
					mkdir: async (path: string) => {
						directories.add(path);
					},
					write: async (path: string, data: string) => {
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
			customCss: { setTheme: () => {}, readThemes: async () => {} },
			plugins: {
				manifests: {},
				getPluginFolder: () => ".obsidian/plugins",
				loadManifest: async () => {},
				enablePluginAndSave: async () => {},
				enablePlugin: async () => {},
				disablePlugin: async () => {},
				loadManifests: async () => {},
			},
		},
	} as unknown as BratPlugin;
	return {
		bp: new BetaPlugins(plugin),
		plugin,
		settings,
		installedVersion: () => {
			const manifest = files.get(`${FOLDER}/manifest.json`);
			return manifest ? (JSON.parse(manifest) as { version: string }).version : undefined;
		},
		tracked: () => settings.pluginSubListFrozenVersion.find((entry) => entry.repo === REPO),
	};
}

interface FragmentBuilder {
	appendText: (text: string) => void;
	createEl: (tag: string, options?: { text?: string }) => void;
}

type CreateFragment = (callback: (fragment: FragmentBuilder) => void) => { text: string };

/** Answers every confirmation dialog with `answer` and records the messages it showed. */
async function withConfirm<T>(answer: boolean, run: (messages: string[]) => Promise<T>): Promise<T> {
	const messages: string[] = [];
	const originalOpen = Modal.prototype.open;
	const globals = globalThis as unknown as {
		createFragment?: CreateFragment;
		window?: unknown;
	};
	const originalCreateFragment = globals.createFragment;
	const originalWindow = globals.window;
	const modalPrototype = Modal.prototype as unknown as {
		containerEl?: { addClass: (name: string) => void };
	};
	const originalContainerEl = modalPrototype.containerEl;
	modalPrototype.containerEl = { addClass: () => {} };
	// themeSave switches to a newly installed theme with window.setTimeout
	globals.window = { setTimeout: () => 0, open: () => null };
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
			options: { message: string | { text: string } };
			isConfirmed: boolean;
			onClose: () => void;
		};
		messages.push(typeof modal.options.message === "string" ? modal.options.message : modal.options.message.text);
		modal.isConfirmed = answer;
		modal.onClose();
	};
	try {
		return await run(messages);
	} finally {
		Modal.prototype.open = originalOpen;
		if (originalContainerEl === undefined) delete modalPrototype.containerEl;
		else modalPrototype.containerEl = originalContainerEl;
		if (originalCreateFragment === undefined) delete globals.createFragment;
		else globals.createFragment = originalCreateFragment;
		if (originalWindow === undefined) delete globals.window;
		else globals.window = originalWindow;
	}
}

const addLatest = (options: Partial<AddPluginOptions> = {}): AddPluginOptions => ({
	repositoryPath: REPO,
	specifyVersion: "latest",
	...options,
});

/** Published 1, 10 and 30 days ago. */
const RELEASES = [release("1.2.0", 1), release("1.1.0", 10), release("1.0.0", 30)];

afterEach(() => {
	__resetRequestUrl();
	__resetNotices();
});

test("without a minimum age an update installs the newest release without asking", async () => {
	mockGitHub(RELEASES);
	const h = makeHarness({ installed: "1.0.0" });
	await withConfirm(false, async (messages) => {
		await h.bp.updatePlugin(REPO);
		assert.deepEqual(messages, []);
	});
	assert.equal(h.installedVersion(), "1.2.0");
});

test("an update installs the newest release that is old enough, without asking", async () => {
	mockGitHub(RELEASES);
	const h = makeHarness({ installed: "1.0.0", minimumReleaseAgeDays: 7 });
	await withConfirm(false, async (messages) => {
		await h.bp.updatePlugin(REPO);
		assert.deepEqual(messages, []);
	});
	assert.equal(h.installedVersion(), "1.1.0");
});

test("a plugin's own minimum age overrides the global one", async () => {
	mockGitHub(RELEASES);
	const h = makeHarness({ installed: "1.0.0", minimumReleaseAgeDays: 7, ownMinimumReleaseAgeDays: 20 });
	await h.bp.updatePlugin(REPO);
	assert.equal(h.installedVersion(), "1.0.0");
});

test("a plugin's own minimum age of 0 turns waiting off for that plugin", async () => {
	mockGitHub(RELEASES);
	const followsGlobal = makeHarness({ installed: "1.0.0", minimumReleaseAgeDays: 7 });
	await followsGlobal.bp.updatePlugin(REPO);
	assert.equal(followsGlobal.installedVersion(), "1.1.0");
	const h = makeHarness({ installed: "1.0.0", minimumReleaseAgeDays: 7, ownMinimumReleaseAgeDays: 0 });
	await h.bp.updatePlugin(REPO);
	assert.equal(h.installedVersion(), "1.2.0");
});

test("a minimum age in fractions of a day is honoured", async () => {
	mockGitHub([release("1.3.0", 0.25), ...RELEASES]);
	const h = makeHarness({ installed: "1.0.0", minimumReleaseAgeDays: 0.5 });
	await h.bp.updatePlugin(REPO);
	assert.equal(h.installedVersion(), "1.2.0");
});

test("a release whose files were replaced recently counts as new", async () => {
	mockGitHub([release("1.1.0", 10, { filesAge: 1 }), release("1.0.0", 30)]);
	const h = makeHarness({ installed: "0.9.0", minimumReleaseAgeDays: 7 });
	await h.bp.updatePlugin(REPO);
	assert.equal(h.installedVersion(), "1.0.0");
});

test("an update never replaces a newer installed version with an older allowed one", async () => {
	mockGitHub(RELEASES);
	const h = makeHarness({ installed: "1.2.0", minimumReleaseAgeDays: 7 });
	await h.bp.updatePlugin(REPO);
	assert.equal(h.installedVersion(), "1.2.0");
});

test("a reinstall keeps a newer installed version and says why", async () => {
	mockGitHub(RELEASES);
	const h = makeHarness({ installed: "1.2.0", minimumReleaseAgeDays: 7 });
	assert.equal(await h.bp.addPlugin(addLatest({ forceReinstall: true })), true);
	assert.equal(h.installedVersion(), "1.2.0");
	assert.match(__notices[0]?.message ?? "", /at least 7 days old \(1\.1\.0\), so it stays installed/);
});

test("an old enough release behind more than a page of new ones is still found", async () => {
	mockGitHub([...Array.from({ length: 45 }, (_, index) => release(`2.0.${45 - index}`, 1)), release("1.1.0", 10)]);
	const h = makeHarness({ installed: "1.0.0", minimumReleaseAgeDays: 7 });
	await h.bp.updatePlugin(REPO);
	assert.equal(h.installedVersion(), "1.1.0");
});

test("a first install uses the newest old enough release without asking", async () => {
	mockGitHub(RELEASES);
	const h = makeHarness({ tracked: false, minimumReleaseAgeDays: 7 });
	await withConfirm(false, async (messages) => {
		assert.equal(await h.bp.addPlugin(addLatest()), true);
		assert.deepEqual(messages, []);
	});
	assert.equal(h.installedVersion(), "1.1.0");
});

test("a first install with only too-new releases asks, and declining installs nothing", async () => {
	mockGitHub([release("1.2.0", 1)]);
	const h = makeHarness({ tracked: false, minimumReleaseAgeDays: 7 });
	await withConfirm(false, async (messages) => {
		assert.equal(await h.bp.addPlugin(addLatest()), false);
		assert.equal(messages.length, 1);
		assert.match(messages[0] ?? "", /Version 1\.2\.0 of owner\/example .*at least 7 days old/);
	});
	assert.equal(h.installedVersion(), undefined);
	assert.deepEqual(h.settings.pluginList, []);
});

test("a first install with only too-new releases installs the newest after the user agrees", async () => {
	mockGitHub([release("1.2.0", 1)]);
	const h = makeHarness({ tracked: false, minimumReleaseAgeDays: 7 });
	await withConfirm(true, async (messages) => {
		assert.equal(await h.bp.addPlugin(addLatest({ minimumReleaseAgeDays: 5 })), true);
		assert.equal(messages.length, 1);
	});
	assert.equal(h.installedVersion(), "1.2.0");
	assert.equal(h.tracked()?.minimumReleaseAgeDays, 5);
});

test("a routine update check never asks and stays quiet when nothing is old enough", async () => {
	mockGitHub([release("1.2.0", 1)]);
	const h = makeHarness({ installed: "0.9.0", minimumReleaseAgeDays: 7 });
	await withConfirm(true, async (messages) => {
		assert.equal(await h.bp.updatePlugin(REPO), true);
		assert.deepEqual(messages, []);
	});
	assert.equal(h.installedVersion(), "0.9.0");
	assert.deepEqual(__notices, []);
});

test("pinning a too-new version asks, and declining keeps the installed one", async () => {
	mockGitHub(RELEASES);
	const h = makeHarness({ installed: "1.0.0", minimumReleaseAgeDays: 7 });
	await withConfirm(false, async (messages) => {
		assert.equal(await h.bp.addPlugin(addLatest({ specifyVersion: "1.2.0", forceReinstall: true })), false);
		assert.equal(messages.length, 1);
	});
	assert.equal(h.installedVersion(), "1.0.0");
});

test("pinning a too-new version installs it after the user agrees", async () => {
	mockGitHub(RELEASES);
	const h = makeHarness({ installed: "1.0.0", minimumReleaseAgeDays: 7 });
	await withConfirm(true, async (messages) => {
		await h.bp.addPlugin(addLatest({ specifyVersion: "1.2.0", forceReinstall: true }));
		assert.equal(messages.length, 1);
	});
	assert.equal(h.installedVersion(), "1.2.0");
	assert.equal(h.tracked()?.version, "1.2.0");
});

test("pinning an old enough version installs it without asking", async () => {
	mockGitHub(RELEASES);
	const h = makeHarness({ installed: "1.0.0", minimumReleaseAgeDays: 7 });
	await withConfirm(false, async (messages) => {
		await h.bp.addPlugin(addLatest({ specifyVersion: "1.1.0", forceReinstall: true }));
		assert.deepEqual(messages, []);
	});
	assert.equal(h.installedVersion(), "1.1.0");
});

test("pinning a version whose files were replaced recently asks", async () => {
	mockGitHub([release("1.0.0", 30, { filesAge: 1 })]);
	const h = makeHarness({ installed: "1.0.0", trackedVersion: "1.0.0", minimumReleaseAgeDays: 7 });
	await withConfirm(false, async (messages) => {
		assert.equal(await h.bp.addPlugin(addLatest({ specifyVersion: "1.0.0", forceReinstall: true })), false);
		assert.equal(messages.length, 1);
	});
});

test("the minimum age works together with stable releases only", async () => {
	mockGitHub([release("3.0.0", 1), release("2.0.0-beta.1", 10, { prerelease: true }), release("1.1.0", 20)]);
	const h = makeHarness({ installed: "1.0.0", minimumReleaseAgeDays: 7, stableReleasesOnly: true });
	await h.bp.updatePlugin(REPO);
	assert.equal(h.installedVersion(), "1.1.0");
});

test("a plugin's own minimum age is saved even when nothing gets installed", async () => {
	mockGitHub(RELEASES);
	const h = makeHarness({ installed: "1.2.0" });
	await h.bp.addPlugin(addLatest({ forceReinstall: true, minimumReleaseAgeDays: 7 }));
	assert.equal(h.installedVersion(), "1.2.0");
	assert.equal(h.tracked()?.minimumReleaseAgeDays, 7);
});

test("an untouched minimum age is kept, and choosing default clears it", async () => {
	mockGitHub(RELEASES);
	const h = makeHarness({ installed: "1.0.0", ownMinimumReleaseAgeDays: 7 });
	await h.bp.addPlugin(addLatest({ forceReinstall: true }));
	assert.equal(h.tracked()?.minimumReleaseAgeDays, 7);
	assert.equal(h.installedVersion(), "1.1.0");
	await h.bp.addPlugin(addLatest({ forceReinstall: true, minimumReleaseAgeDays: "default" }));
	assert.equal(h.tracked()?.minimumReleaseAgeDays, undefined);
	assert.equal(h.installedVersion(), "1.2.0");
});

test("versions without numbers are not replaced by an older allowed release", async () => {
	mockGitHub([release("nightly-b", 1), release("nightly-a", 10)]);
	const h = makeHarness({ installed: "nightly-b", minimumReleaseAgeDays: 7 });
	await h.bp.updatePlugin(REPO);
	assert.equal(h.installedVersion(), "nightly-b");
});

test("versions that differ only in a fourth number are not replaced by an older allowed release", async () => {
	mockGitHub([release("1.2.3.5", 1), release("1.2.3.4", 10)]);
	const h = makeHarness({ installed: "1.2.3.5", minimumReleaseAgeDays: 7 });
	await h.bp.addPlugin(addLatest({ forceReinstall: true }));
	assert.equal(h.installedVersion(), "1.2.3.5");
});

test("a broken old enough release is reported as an error, not asked about", async () => {
	mockGitHub([release("9.9.9", 30)], { brokenManifest: "9.9.9" });
	const h = makeHarness({ tracked: false, minimumReleaseAgeDays: 7 });
	await withConfirm(true, async (messages) => {
		assert.equal(await h.bp.addPlugin(addLatest()), false);
		assert.deepEqual(messages, []);
	});
	assert.match(__notices.map((notice) => notice.message).join("\n"), /manifest\.json file does not exist/);
});

test("installing over an untracked newer copy warns that the version is older", async () => {
	mockGitHub(RELEASES);
	const h = makeHarness({ installed: "1.2.0", tracked: false, minimumReleaseAgeDays: 7 });
	(h.plugin.app.plugins.manifests as Record<string, { name: string }>)[ID] = { name: "Example" };
	await withConfirm(false, async (messages) => {
		assert.equal(await h.bp.addPlugin(addLatest()), false);
		assert.equal(messages.length, 1);
		assert.match(messages[0] ?? "", /replaces version 1\.2\.0 with the older version 1\.1\.0/);
	});
	assert.equal(h.installedVersion(), "1.2.0");
});

test("a changed theme waits until its last change is old enough, then updates", async () => {
	const theme = { repo: THEME_REPO, lastUpdate: checksumForString("old") };
	const h = makeHarness({ minimumReleaseAgeDays: 7, themes: [theme] });
	mockGitHub([], { themeCss: "new", themeCommitDate: daysAgo(1) });
	await themesCheckAndUpdates(h.plugin, false);
	assert.equal(theme.lastUpdate, checksumForString("old"));
	__resetRequestUrl();
	mockGitHub([], { themeCss: "new", themeCommitDate: daysAgo(10) });
	await themesCheckAndUpdates(h.plugin, false);
	assert.equal(theme.lastUpdate, checksumForString("new"));
});

test("a theme's own minimum age applies, and an unknown change date waits", async () => {
	const theme: ThemeInforamtion = { repo: THEME_REPO, lastUpdate: checksumForString("old"), minimumReleaseAgeDays: 3 };
	const h = makeHarness({ themes: [theme] });
	mockGitHub([], { themeCss: "new", themeCommitDate: "" });
	await themesCheckAndUpdates(h.plugin, false);
	assert.equal(theme.lastUpdate, checksumForString("old"));
	theme.minimumReleaseAgeDays = undefined;
	await themesCheckAndUpdates(h.plugin, false);
	assert.equal(theme.lastUpdate, checksumForString("new"));
});

test("a new theme that changed recently asks first, and declining installs nothing", async () => {
	mockGitHub([], { themeCss: "new", themeCommitDate: daysAgo(1) });
	const h = makeHarness({ minimumReleaseAgeDays: 7 });
	await withConfirm(false, async (messages) => {
		assert.equal(await themeSave(h.plugin, THEME_REPO, true), false);
		assert.equal(messages.length, 1);
		assert.match(messages[0] ?? "", /at least 7 days old/);
	});
	assert.deepEqual(h.settings.themesList, []);
});

test("a new theme whose last change is old enough installs without asking", async () => {
	mockGitHub([], { themeCss: "new", themeCommitDate: daysAgo(9) });
	const h = makeHarness({ minimumReleaseAgeDays: 7 });
	await withConfirm(false, async (messages) => {
		assert.equal(await themeSave(h.plugin, THEME_REPO, true), true);
		assert.deepEqual(messages, []);
	});
	assert.equal(h.settings.themesList.length, 1);
});
