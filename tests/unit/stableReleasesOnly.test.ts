import { strict as assert } from "node:assert";
import { afterEach, test } from "node:test";
import { __makeResponse, __notices, __resetNotices, __resetRequestUrl, __setDefaultRequestUrlHandler } from "obsidian";
import BetaPlugins from "../../src/features/BetaPlugins";
import { grabReleaseFromRepository } from "../../src/features/githubUtils";
import type BratPlugin from "../../src/main";
import { DEFAULT_SETTINGS, type PluginVersion, type Settings } from "../../src/settings";

const REPO = "owner/example";
const ID = "example-plugin";
const FOLDER = `.obsidian/plugins/${ID}`;
const RELEASES_URL = `https://api.github.com/repos/${REPO}/releases`;

interface FakeRelease {
	url: string;
	tag_name: string;
	name: string;
	published_at: string;
	prerelease: boolean;
	assets: { name: string; url: string; browser_download_url: string }[];
}

function release(version: string, prerelease: boolean): FakeRelease {
	return {
		url: `${RELEASES_URL}/tags/${version}`,
		tag_name: version,
		name: version,
		published_at: "2026-01-01T00:00:00Z",
		prerelease,
		assets: ["manifest.json", "main.js"].map((name) => ({
			name,
			url: `https://download.test/${version}/${name}`,
			browser_download_url: `https://download.test/${version}/${name}`,
		})),
	};
}

/** Serves a paged release list like GitHub does (30 per page unless per_page is set). */
function mockGitHub(releases: FakeRelease[], options: { brokenManifest?: string } = {}): { releaseListRequests: string[] } {
	const releaseListRequests: string[] = [];
	__setDefaultRequestUrlHandler((request) => {
		const url = new URL(request.url);
		if (request.url === `https://api.github.com/repos/${REPO}`) {
			return __makeResponse(200, { private: false });
		}
		if (`${url.origin}${url.pathname}` === RELEASES_URL) {
			releaseListRequests.push(request.url);
			const perPage = Number(url.searchParams.get("per_page") ?? 30);
			const page = Number(url.searchParams.get("page") ?? 1);
			return __makeResponse(200, releases.slice((page - 1) * perPage, page * perPage));
		}
		const tag = url.pathname.match(/\/releases\/tags\/(.+)$/);
		if (tag) {
			const match = releases.find((candidate) => candidate.tag_name === tag[1]);
			return match ? __makeResponse(200, match) : __makeResponse(404, "not found");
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
	return { releaseListRequests };
}

interface Harness {
	bp: BetaPlugins;
	settings: Settings;
	files: Map<string, string>;
	logs: string[];
	installedVersion: () => string | undefined;
	tracked: () => PluginVersion | undefined;
}

function makeHarness(
	options: {
		installed?: string;
		tracked?: boolean;
		releaseChannel?: "stable" | "beta";
		stableReleasesOnly?: boolean;
		trackedVersion?: string;
	} = {},
): Harness {
	const files = new Map<string, string>();
	const directories = new Set<string>();
	if (options.installed) {
		files.set(`${FOLDER}/manifest.json`, JSON.stringify({ id: ID, name: "Example", version: options.installed }));
		files.set(`${FOLDER}/main.js`, `MAIN ${options.installed}`);
	}
	const settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS)) as Settings;
	settings.stableReleasesOnly = options.stableReleasesOnly ?? false;
	const tracked = options.tracked ?? true;
	settings.pluginList = tracked ? [REPO] : [];
	settings.pluginSubListFrozenVersion = tracked
		? [{ repo: REPO, version: options.trackedVersion ?? "latest", releaseChannel: options.releaseChannel }]
		: [];
	const logs: string[] = [];
	const plugin = {
		settings,
		log: async (message: string) => {
			logs.push(message);
		},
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
		settings,
		files,
		logs,
		installedVersion: () => {
			const manifest = files.get(`${FOLDER}/manifest.json`);
			return manifest ? (JSON.parse(manifest) as { version: string }).version : undefined;
		},
		tracked: () => settings.pluginSubListFrozenVersion.find((entry) => entry.repo === REPO),
	};
}

const WITH_BETA = [release("2.0.0-beta.1", true), release("1.1.0", false), release("1.0.0", false)];
const ONLY_BETAS = [release("0.2.0-beta.1", true), release("0.1.0", true)];
const BETAS_BEFORE_STABLE = [
	...Array.from({ length: 45 }, (_, index) => release(`2.0.0-beta.${45 - index}`, true)),
	release("1.1.0", false),
];

afterEach(() => {
	__resetRequestUrl();
	__resetNotices();
});

test("a plugin on the default release type still updates to the newest beta", async () => {
	mockGitHub(WITH_BETA);
	const h = makeHarness({ installed: "1.0.0" });
	assert.equal(await h.bp.updatePlugin(REPO), true);
	assert.equal(h.installedVersion(), "2.0.0-beta.1");
});

test("the global stable-only setting makes an update skip betas", async () => {
	mockGitHub(WITH_BETA);
	const h = makeHarness({ installed: "1.0.0", stableReleasesOnly: true });
	assert.equal(await h.bp.updatePlugin(REPO), true);
	assert.equal(h.installedVersion(), "1.1.0");
});

test("a plugin set to stable skips betas while the global setting allows them", async () => {
	mockGitHub(WITH_BETA);
	const h = makeHarness({ installed: "1.0.0", releaseChannel: "stable" });
	await h.bp.updatePlugin(REPO);
	assert.equal(h.installedVersion(), "1.1.0");
});

test("a plugin set to beta receives betas while the global setting is stable only", async () => {
	mockGitHub(WITH_BETA);
	const followsGlobal = makeHarness({ installed: "1.0.0", stableReleasesOnly: true });
	await followsGlobal.bp.updatePlugin(REPO);
	assert.equal(followsGlobal.installedVersion(), "1.1.0");
	const h = makeHarness({ installed: "1.0.0", releaseChannel: "beta", stableReleasesOnly: true });
	await h.bp.updatePlugin(REPO);
	assert.equal(h.installedVersion(), "2.0.0-beta.1");
});

test("an update keeps an installed beta that is newer than the latest stable release, without moving to newer betas", async () => {
	mockGitHub([release("2.0.0-beta.2", true), ...WITH_BETA]);
	const h = makeHarness({ installed: "2.0.0-beta.1", releaseChannel: "stable" });
	assert.equal(await h.bp.updatePlugin(REPO), true);
	assert.equal(h.installedVersion(), "2.0.0-beta.1");
});

test("an installed beta moves to its stable release once it is published", async () => {
	mockGitHub([release("2.1.0-beta.1", true), release("2.0.0", false), ...WITH_BETA]);
	const h = makeHarness({ installed: "2.0.0-beta.1", releaseChannel: "stable" });
	await h.bp.updatePlugin(REPO);
	assert.equal(h.installedVersion(), "2.0.0");
});

test("a stable release behind more than a page of betas is still found", async () => {
	const { releaseListRequests } = mockGitHub(BETAS_BEFORE_STABLE);
	const h = makeHarness({ installed: "1.0.0", releaseChannel: "stable" });
	await h.bp.updatePlugin(REPO);
	assert.equal(h.installedVersion(), "1.1.0");
	assert.ok(releaseListRequests.some((url) => url.includes("page=2")));
});

test("plugins that accept betas never page through older releases", async () => {
	const { releaseListRequests } = mockGitHub(BETAS_BEFORE_STABLE);
	const h = makeHarness({ installed: "1.0.0" });
	await h.bp.updatePlugin(REPO);
	assert.equal(h.installedVersion(), "2.0.0-beta.45");
	assert.equal(
		releaseListRequests.some((url) => url.includes("page=")),
		false,
	);
});

test("the search for older stable releases stops after ten pages", async () => {
	const { releaseListRequests } = mockGitHub(Array.from({ length: 400 }, (_, index) => release(`0.0.${400 - index}-beta`, true)));
	assert.equal(await grabReleaseFromRepository(REPO, "latest", false, false, false, "", true), null);
	assert.equal(releaseListRequests.length, 10);
});

test("a routine update with no stable release keeps the installed version and stays quiet", async () => {
	mockGitHub(ONLY_BETAS);
	const h = makeHarness({ installed: "0.1.0", releaseChannel: "stable" });
	assert.equal(await h.bp.updatePlugin(REPO), true);
	assert.equal(h.installedVersion(), "0.1.0");
	assert.deepEqual(__notices, []);
});

test("adding a stable-only plugin with no stable release explains why and installs nothing", async () => {
	mockGitHub(ONLY_BETAS);
	const h = makeHarness({ tracked: false, stableReleasesOnly: true });
	assert.equal(await h.bp.addPlugin({ repositoryPath: REPO, specifyVersion: "latest" }), false);
	assert.equal(h.installedVersion(), undefined);
	assert.deepEqual(h.settings.pluginList, []);
	assert.equal(__notices.length, 1);
	assert.match(__notices[0]?.message ?? "", /No stable release was found/);
});

test("choosing stable for a plugin with only betas saves the choice and keeps the installed beta", async () => {
	mockGitHub(ONLY_BETAS);
	const h = makeHarness({ installed: "0.1.0" });
	assert.equal(
		await h.bp.addPlugin({
			repositoryPath: REPO,
			specifyVersion: "latest",
			forceReinstall: true,
			releaseChannel: "stable",
		}),
		true,
	);
	assert.equal(h.tracked()?.releaseChannel, "stable");
	assert.equal(h.installedVersion(), "0.1.0");
	assert.match(__notices[0]?.message ?? "", /No stable release was found/);
});

test("switching an installed beta to stable in the edit window does not downgrade it", async () => {
	mockGitHub(WITH_BETA);
	const h = makeHarness({ installed: "2.0.0-beta.1" });
	assert.equal(
		await h.bp.addPlugin({
			repositoryPath: REPO,
			specifyVersion: "latest",
			forceReinstall: true,
			releaseChannel: "stable",
		}),
		true,
	);
	assert.equal(h.installedVersion(), "2.0.0-beta.1");
	assert.equal(h.tracked()?.releaseChannel, "stable");
	assert.match(__notices[0]?.message ?? "", /latest stable release \(1\.1\.0\), so it stays installed/);
});

test("setting the release type back to default clears the plugin's own choice", async () => {
	mockGitHub(WITH_BETA);
	const h = makeHarness({ installed: "1.1.0", releaseChannel: "stable" });
	await h.bp.addPlugin({ repositoryPath: REPO, specifyVersion: "latest", forceReinstall: true, releaseChannel: "default" });
	assert.equal(h.tracked()?.releaseChannel, undefined);
	assert.equal(h.installedVersion(), "2.0.0-beta.1");
});

test("reinstalling without choosing a release type keeps the stored choice", async () => {
	mockGitHub(WITH_BETA);
	const h = makeHarness({ installed: "1.0.0", releaseChannel: "stable" });
	await h.bp.addPlugin({ repositoryPath: REPO, specifyVersion: "latest", forceReinstall: true });
	assert.equal(h.tracked()?.releaseChannel, "stable");
	assert.equal(h.installedVersion(), "1.1.0");
});

test("a newly added plugin stores its chosen release type and installs the stable release", async () => {
	mockGitHub(WITH_BETA);
	const h = makeHarness({ tracked: false });
	assert.equal(await h.bp.addPlugin({ repositoryPath: REPO, specifyVersion: "latest", releaseChannel: "stable" }), true);
	assert.equal(h.installedVersion(), "1.1.0");
	assert.equal(h.tracked()?.releaseChannel, "stable");
});

test("a specifically chosen beta version installs even when stable only is on", async () => {
	mockGitHub(WITH_BETA);
	const h = makeHarness({ installed: "1.1.0", stableReleasesOnly: true });
	await h.bp.addPlugin({ repositoryPath: REPO, specifyVersion: "2.0.0-beta.1", forceReinstall: true });
	assert.equal(h.installedVersion(), "2.0.0-beta.1");
	assert.equal(h.tracked()?.version, "2.0.0-beta.1");
});

test("a stable-only reinstall restores missing plugin files with the stable release", async () => {
	mockGitHub(WITH_BETA);
	const h = makeHarness({ releaseChannel: "stable" });
	await h.bp.updatePlugin(REPO, false, false, true);
	assert.equal(h.installedVersion(), "1.1.0");
	assert.equal(h.files.get(`${FOLDER}/main.js`), "MAIN 1.1.0");
});

test("a stable release with a broken manifest is reported as an error and saves nothing", async () => {
	mockGitHub([release("9.9.9", false)], { brokenManifest: "9.9.9" });
	const h = makeHarness({ installed: "1.0.0", trackedVersion: "1.0.0" });
	assert.equal(
		await h.bp.addPlugin({
			repositoryPath: REPO,
			specifyVersion: "latest",
			forceReinstall: true,
			releaseChannel: "stable",
		}),
		false,
	);
	assert.equal(h.tracked()?.version, "1.0.0");
	assert.equal(h.tracked()?.releaseChannel, undefined);
	const messages = __notices.map((notice) => notice.message).join("\n");
	assert.match(messages, /manifest\.json file does not exist/);
	assert.doesNotMatch(messages, /No stable release/);
});
