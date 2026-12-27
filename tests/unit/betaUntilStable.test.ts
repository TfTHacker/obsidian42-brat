import { strict as assert } from "node:assert";
import { afterEach, test } from "node:test";
import { __makeResponse, __notices, __resetNotices, __resetRequestUrl, __setDefaultRequestUrlHandler } from "obsidian";
import BetaPlugins, { type AddPluginOptions } from "../../src/features/BetaPlugins";
import type BratPlugin from "../../src/main";
import { DEFAULT_SETTINGS, type PluginVersion, type ReleaseChannel, type Settings } from "../../src/settings";

const REPO = "owner/example";
const ID = "example-plugin";
const FOLDER = `.obsidian/plugins/${ID}`;
const RELEASES_URL = `https://api.github.com/repos/${REPO}/releases`;
const DAY = 24 * 60 * 60 * 1000;
const UNTIL_STABLE: ReleaseChannel = "betaUntilStable";

const daysAgo = (days: number): string => new Date(Date.now() - days * DAY).toISOString();

interface FakeRelease {
	url: string;
	tag_name: string;
	name: string;
	published_at: string;
	prerelease: boolean;
	assets: { name: string; url: string; browser_download_url: string; updated_at: string }[];
}

/**
 * A release published `age` days ago. Its files carry `version` (default: the tag), so a
 * tag can differ from the version in its manifest.
 */
function release(tag: string, age: number, options: { prerelease?: boolean; version?: string } = {}): FakeRelease {
	const version = options.version ?? tag;
	return {
		url: `${RELEASES_URL}/tags/${tag}`,
		tag_name: tag,
		name: tag,
		published_at: daysAgo(age),
		prerelease: options.prerelease ?? false,
		assets: ["manifest.json", "main.js"].map((name) => ({
			name,
			url: `https://download.test/${version}/${name}`,
			browser_download_url: `https://download.test/${version}/${name}`,
			updated_at: daysAgo(age),
		})),
	};
}

const beta = (tag: string, age: number, version?: string): FakeRelease => release(tag, age, { prerelease: true, version });

interface FakeGitHub {
	/** the releases GitHub currently lists, newest first; may be replaced between checks */
	releases: FakeRelease[];
	requestCount: number;
	/** the next request for the release list fails */
	failNextReleaseList: boolean;
}

/** Serves the paged release list and release files. A release for version "9.9.9" has a broken manifest. */
function mockGitHub(releases: FakeRelease[]): FakeGitHub {
	const github: FakeGitHub = { releases, requestCount: 0, failNextReleaseList: false };
	__setDefaultRequestUrlHandler((request) => {
		github.requestCount++;
		const url = new URL(request.url);
		if (request.url === `https://api.github.com/repos/${REPO}`) {
			return __makeResponse(200, { private: false });
		}
		if (`${url.origin}${url.pathname}` === RELEASES_URL) {
			if (github.failNextReleaseList) {
				github.failNextReleaseList = false;
				throw Object.assign(new Error("GitHub is unavailable"), { status: 503, headers: {} });
			}
			const perPage = Number(url.searchParams.get("per_page") ?? 30);
			const page = Number(url.searchParams.get("page") ?? 1);
			return __makeResponse(200, github.releases.slice((page - 1) * perPage, page * perPage));
		}
		const tag = url.pathname.match(/\/releases\/tags\/(.+)$/);
		if (tag) {
			const match = github.releases.find((candidate) => candidate.tag_name === tag[1]);
			return match ? __makeResponse(200, match) : __makeResponse(404, "not found");
		}
		const asset = request.url.match(/^https:\/\/download\.test\/([^/]+)\/(.+)$/);
		if (asset) {
			const [, version, name] = asset;
			if (name === "main.js") return __makeResponse(200, `MAIN ${version}`);
			if (version === "9.9.9") return __makeResponse(200, "{broken");
			return __makeResponse(200, JSON.stringify({ id: ID, name: "Example", version, minAppVersion: "1.0.0" }));
		}
		throw new Error(`Unexpected request: ${request.url}`);
	});
	return github;
}

interface Harness {
	bp: BetaPlugins;
	settings: Settings;
	files: Map<string, string>;
	installedVersion: () => string | undefined;
	tracked: () => PluginVersion;
	/** the plugin's release channel at the moment it was last reloaded */
	channelAtReload: () => ReleaseChannel | undefined;
}

function makeHarness(
	options: {
		installed?: string;
		releaseChannel?: ReleaseChannel;
		receivedBeta?: string;
		stableReleasesOnly?: boolean;
		minimumReleaseAgeDays?: number;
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
	settings.minimumReleaseAgeDays = options.minimumReleaseAgeDays ?? 0;
	settings.pluginList = [REPO];
	settings.pluginSubListFrozenVersion = [
		{
			repo: REPO,
			version: "latest",
			releaseChannel: options.releaseChannel,
			receivedBeta: options.receivedBeta
				? { tag: options.receivedBeta, version: options.receivedBeta, publishedAt: daysAgo(2) }
				: undefined,
		},
	];
	const tracked = (): PluginVersion => {
		const entry = settings.pluginSubListFrozenVersion.find((candidate) => candidate.repo === REPO);
		assert.ok(entry, "the plugin stays tracked");
		return entry;
	};
	let channelAtReload: ReleaseChannel | undefined;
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
			plugins: {
				manifests: {},
				getPluginFolder: () => ".obsidian/plugins",
				loadManifest: async () => {},
				enablePluginAndSave: async () => {},
				enablePlugin: async () => {},
				disablePlugin: async () => {
					channelAtReload = tracked().releaseChannel;
				},
				loadManifests: async () => {},
			},
		},
	} as unknown as BratPlugin;
	return {
		bp: new BetaPlugins(plugin),
		settings,
		files,
		installedVersion: () => {
			const manifest = files.get(`${FOLDER}/manifest.json`);
			return manifest ? (JSON.parse(manifest) as { version: string }).version : undefined;
		},
		tracked,
		channelAtReload: () => channelAtReload,
	};
}

const addLatest = (options: Partial<AddPluginOptions> = {}): AddPluginOptions => ({
	repositoryPath: REPO,
	specifyVersion: "latest",
	...options,
});

const STABLE_1 = release("1.0.0", 60);
const BETA_1 = beta("2.0.0-beta.1", 2);
const BETA_2 = beta("2.0.0-beta.2", 1);
const STABLE_2 = release("2.0.0", 0);
const NEXT_BETA = beta("2.1.0-beta.1", 0);

afterEach(() => {
	__resetRequestUrl();
	__resetNotices();
});

test("betas arrive right away until their stable release, which switches the plugin to stable only", async () => {
	const github = mockGitHub([BETA_1, STABLE_1]);
	const h = makeHarness({ installed: "1.0.0", stableReleasesOnly: true, minimumReleaseAgeDays: 7 });

	assert.equal(await h.bp.addPlugin(addLatest({ forceReinstall: true, releaseChannel: UNTIL_STABLE })), true);
	assert.equal(h.installedVersion(), "2.0.0-beta.1");
	assert.equal(h.tracked().releaseChannel, UNTIL_STABLE);
	assert.equal(h.tracked().receivedBeta?.tag, "2.0.0-beta.1");

	github.releases = [BETA_2, BETA_1, STABLE_1];
	await h.bp.updatePlugin(REPO);
	assert.equal(h.installedVersion(), "2.0.0-beta.2");
	assert.equal(h.tracked().releaseChannel, UNTIL_STABLE);

	github.releases = [STABLE_2, BETA_2, BETA_1, STABLE_1];
	await h.bp.updatePlugin(REPO);
	assert.equal(h.installedVersion(), "2.0.0");
	assert.equal(h.tracked().releaseChannel, "stable");
	assert.equal(h.tracked().receivedBeta, undefined);
	assert.ok(__notices.some((notice) => /now gets stable releases only/.test(notice.message)));

	github.releases = [NEXT_BETA, STABLE_2, BETA_2, BETA_1, STABLE_1];
	await h.bp.updatePlugin(REPO);
	assert.equal(h.installedVersion(), "2.0.0");
});

test("a stable update before any beta was received does not end the beta period", async () => {
	const github = mockGitHub([release("1.0.1", 1), STABLE_1]);
	const h = makeHarness({ installed: "1.0.0", releaseChannel: UNTIL_STABLE });
	await h.bp.updatePlugin(REPO);
	assert.equal(h.installedVersion(), "1.0.1");
	assert.equal(h.tracked().releaseChannel, UNTIL_STABLE);

	github.releases = [BETA_1, ...github.releases];
	await h.bp.updatePlugin(REPO);
	assert.equal(h.installedVersion(), "2.0.0-beta.1");
});

test("a stable release before any beta still waits for the minimum age", async () => {
	const github = mockGitHub([release("1.0.1", 1), STABLE_1]);
	const h = makeHarness({ installed: "1.0.0", releaseChannel: UNTIL_STABLE, minimumReleaseAgeDays: 7 });
	await h.bp.updatePlugin(REPO);
	assert.equal(h.installedVersion(), "1.0.0");

	github.releases = [BETA_1, ...github.releases];
	await h.bp.updatePlugin(REPO);
	assert.equal(h.installedVersion(), "2.0.0-beta.1");
});

test("a stable fix for the older version line does not end the beta period", async () => {
	const github = mockGitHub([BETA_1, STABLE_1]);
	const h = makeHarness({ installed: "1.0.0", releaseChannel: UNTIL_STABLE });
	await h.bp.updatePlugin(REPO);
	github.releases = [release("1.0.1", 0), BETA_1, STABLE_1];
	await h.bp.updatePlugin(REPO);
	assert.equal(h.installedVersion(), "2.0.0-beta.1");
	assert.equal(h.tracked().releaseChannel, UNTIL_STABLE);
});

test("a beta that was already installed is remembered, and its stable release ends the period", async () => {
	const github = mockGitHub([BETA_1, STABLE_1]);
	const h = makeHarness({ installed: "2.0.0-beta.1", releaseChannel: UNTIL_STABLE });
	await h.bp.updatePlugin(REPO);
	assert.equal(h.tracked().receivedBeta?.tag, "2.0.0-beta.1");

	github.releases = [STABLE_2, BETA_1, STABLE_1];
	await h.bp.updatePlugin(REPO);
	assert.equal(h.tracked().releaseChannel, "stable");
	assert.equal(h.installedVersion(), "2.0.0");
});

test("a received beta that is promoted to stable in place ends the period", async () => {
	const promoted = beta("2.0.0", 1);
	const github = mockGitHub([promoted, STABLE_1]);
	const h = makeHarness({ installed: "1.0.0", releaseChannel: UNTIL_STABLE });
	await h.bp.updatePlugin(REPO);
	assert.equal(h.installedVersion(), "2.0.0");
	assert.equal(h.tracked().releaseChannel, UNTIL_STABLE);

	github.releases = [{ ...promoted, prerelease: false }, STABLE_1];
	await h.bp.updatePlugin(REPO);
	assert.equal(h.tracked().releaseChannel, "stable");
});

test("the period ends when the received beta's stable release is out, even with a newer beta", async () => {
	mockGitHub([NEXT_BETA, STABLE_2, BETA_1, STABLE_1]);
	const h = makeHarness({ installed: "2.0.0-beta.1", releaseChannel: UNTIL_STABLE, receivedBeta: "2.0.0-beta.1" });
	await h.bp.updatePlugin(REPO);
	assert.equal(h.installedVersion(), "2.0.0");
	assert.equal(h.tracked().releaseChannel, "stable");
});

test("a promoted beta ends the period even when a newer beta is out", async () => {
	mockGitHub([NEXT_BETA, STABLE_2, STABLE_1]);
	const h = makeHarness({ installed: "2.0.0", releaseChannel: UNTIL_STABLE, receivedBeta: "2.0.0" });
	await h.bp.updatePlugin(REPO);
	assert.equal(h.installedVersion(), "2.0.0");
	assert.equal(h.tracked().releaseChannel, "stable");
});

test("checking for updates only changes nothing", async () => {
	mockGitHub([STABLE_2, BETA_1]);
	const h = makeHarness({ installed: "2.0.0-beta.1", releaseChannel: UNTIL_STABLE, receivedBeta: "2.0.0-beta.1" });
	await h.bp.updatePlugin(REPO, true);
	assert.equal(h.installedVersion(), "2.0.0-beta.1");
	assert.equal(h.tracked().releaseChannel, UNTIL_STABLE);
	assert.equal(h.tracked().receivedBeta?.tag, "2.0.0-beta.1");
});

test("pinning a specific version keeps the release type but forgets the received beta", async () => {
	mockGitHub([NEXT_BETA, BETA_1, STABLE_1]);
	const h = makeHarness({ installed: "2.0.0-beta.1", releaseChannel: UNTIL_STABLE, receivedBeta: "2.0.0-beta.1" });
	await h.bp.addPlugin(addLatest({ specifyVersion: "2.1.0-beta.1", forceReinstall: true }));
	assert.equal(h.installedVersion(), "2.1.0-beta.1");
	assert.equal(h.tracked().releaseChannel, UNTIL_STABLE);
	assert.equal(h.tracked().receivedBeta, undefined);
});

test("choosing another release type forgets the received beta", async () => {
	mockGitHub([BETA_1, STABLE_1]);
	const h = makeHarness({ installed: "2.0.0-beta.1", releaseChannel: UNTIL_STABLE });
	await h.bp.updatePlugin(REPO);
	assert.equal(h.tracked().receivedBeta?.tag, "2.0.0-beta.1");
	await h.bp.addPlugin(addLatest({ forceReinstall: true, releaseChannel: "beta" }));
	assert.equal(h.tracked().receivedBeta, undefined);
	assert.equal(h.tracked().releaseChannel, "beta");
});

test("only betas-until-stable plugins pay for the extra release lookup", async () => {
	const github = mockGitHub([BETA_1, STABLE_1]);
	await makeHarness({ installed: "2.0.0-beta.1", releaseChannel: "beta" }).bp.updatePlugin(REPO);
	const betaRequests = github.requestCount;
	github.requestCount = 0;
	await makeHarness({ installed: "2.0.0-beta.1", releaseChannel: UNTIL_STABLE }).bp.updatePlugin(REPO);
	assert.equal(github.requestCount, betaRequests + 1);
});

test("a beta with an unorderable version (2.0.0b1) is replaced by its stable release", async () => {
	mockGitHub([STABLE_2, beta("2.0.0b1", 2)]);
	const h = makeHarness({ installed: "2.0.0b1", releaseChannel: UNTIL_STABLE, receivedBeta: "2.0.0b1" });
	await h.bp.updatePlugin(REPO);
	assert.equal(h.installedVersion(), "2.0.0");
	assert.equal(h.tracked().releaseChannel, "stable");
});

test("2.0.0b2 replaces 2.0.0b1 by date, and 2.0.0 then ends the period", async () => {
	const beta1 = beta("2.0.0b1", 2);
	const github = mockGitHub([beta1, STABLE_1]);
	const h = makeHarness({ installed: "1.0.0", releaseChannel: UNTIL_STABLE });
	await h.bp.updatePlugin(REPO);
	github.releases = [beta("2.0.0b2", 1), beta1, STABLE_1];
	await h.bp.updatePlugin(REPO);
	assert.equal(h.installedVersion(), "2.0.0b2");
	assert.equal(h.tracked().receivedBeta?.tag, "2.0.0b2");
	assert.equal(h.tracked().releaseChannel, UNTIL_STABLE);

	github.releases = [STABLE_2, ...github.releases];
	await h.bp.updatePlugin(REPO);
	assert.equal(h.installedVersion(), "2.0.0");
	assert.equal(h.tracked().releaseChannel, "stable");
});

test("an older stable with the same number (1.2.3.4) does not replace the received beta 1.2.3.5", async () => {
	mockGitHub([beta("1.2.3.5", 2), release("1.2.3.4", 9)]);
	const h = makeHarness({ installed: "1.2.3.5", releaseChannel: UNTIL_STABLE, receivedBeta: "1.2.3.5" });
	await h.bp.updatePlugin(REPO);
	assert.equal(h.installedVersion(), "1.2.3.5");
	assert.equal(h.tracked().releaseChannel, UNTIL_STABLE);
});

test("after a received beta is withdrawn, an older stable never replaces it", async () => {
	const cases: [string, string][] = [
		["1.2.3.5", "1.2.3.4"],
		["beta-x", "release-w"],
	];
	for (const [receivedBeta, olderStable] of cases) {
		for (const reinstall of [false, true]) {
			__resetRequestUrl();
			mockGitHub([release(olderStable, 9)]);
			const h = makeHarness({ installed: receivedBeta, releaseChannel: UNTIL_STABLE, receivedBeta });
			if (reinstall) await h.bp.addPlugin(addLatest({ forceReinstall: true }));
			else await h.bp.updatePlugin(REPO);
			assert.equal(h.installedVersion(), receivedBeta, `${olderStable} must not replace ${receivedBeta}`);
			assert.equal(h.tracked().releaseChannel, UNTIL_STABLE);
		}
	}
});

test("a withdrawn beta is kept on reinstall and does not end the period", async () => {
	mockGitHub([STABLE_1]);
	const h = makeHarness({ installed: "2.0.0-beta.1", releaseChannel: UNTIL_STABLE, receivedBeta: "2.0.0-beta.1" });
	await h.bp.addPlugin(addLatest({ forceReinstall: true }));
	assert.equal(h.installedVersion(), "2.0.0-beta.1");
	assert.equal(h.tracked().releaseChannel, UNTIL_STABLE);
});

test("a failed release lookup installs nothing, and the next check catches up", async () => {
	const github = mockGitHub([BETA_1, STABLE_1]);
	const h = makeHarness({ installed: "1.0.0", releaseChannel: UNTIL_STABLE });
	github.failNextReleaseList = true;
	await h.bp.updatePlugin(REPO);
	assert.equal(h.installedVersion(), "1.0.0");
	assert.equal(h.tracked().receivedBeta, undefined);

	await h.bp.updatePlugin(REPO);
	assert.equal(h.installedVersion(), "2.0.0-beta.1");
	assert.equal(h.tracked().receivedBeta?.tag, "2.0.0-beta.1");
});

test("a beta whose tag differs from its manifest version is remembered by tag and ended by its stable release", async () => {
	const oddBeta = beta("2.0.0b1", 2, "2.0.0");
	const github = mockGitHub([oddBeta, STABLE_1]);
	const h = makeHarness({ installed: "1.0.0", releaseChannel: UNTIL_STABLE });
	await h.bp.updatePlugin(REPO);
	assert.equal(h.tracked().receivedBeta?.tag, "2.0.0b1");
	assert.equal(h.tracked().receivedBeta?.version, "2.0.0");

	h.files.set(`${FOLDER}/main.js`, "beta code");
	github.releases = [STABLE_2, oddBeta, STABLE_1];
	await h.bp.updatePlugin(REPO);
	assert.equal(h.tracked().releaseChannel, "stable");
	assert.equal(h.files.get(`${FOLDER}/main.js`), "MAIN 2.0.0");
});

test("an outdated beta is not used while the newer stable release waits for the minimum age", async () => {
	const older = release("1.9.0", 30);
	for (const outdatedBeta of [beta("2.0.0-beta.3", 10), beta("2.0.0b3", 10, "2.0.0")]) {
		__resetRequestUrl();
		const github = mockGitHub([release("2.0.0", 1), outdatedBeta, older]);
		const h = makeHarness({ installed: "1.9.0", releaseChannel: UNTIL_STABLE, minimumReleaseAgeDays: 7 });
		await h.bp.updatePlugin(REPO);
		await h.bp.updatePlugin(REPO);
		assert.equal(h.installedVersion(), "1.9.0", `${outdatedBeta.tag_name} must not be installed`);
		assert.equal(h.tracked().receivedBeta, undefined);
		assert.equal(h.tracked().releaseChannel, UNTIL_STABLE);

		github.releases = [release("2.0.0", 8), outdatedBeta, older];
		await h.bp.updatePlugin(REPO);
		assert.equal(h.installedVersion(), "2.0.0");
		assert.equal(h.tracked().releaseChannel, UNTIL_STABLE);

		github.releases = [NEXT_BETA, ...github.releases];
		await h.bp.updatePlugin(REPO);
		assert.equal(h.installedVersion(), "2.1.0-beta.1");
	}
});

test("a stable release installed by hand is not mistaken for a same-number beta", async () => {
	mockGitHub([release("2.0.0", 1), beta("2.0.0b3", 10, "2.0.0")]);
	const h = makeHarness({ installed: "2.0.0", releaseChannel: UNTIL_STABLE, minimumReleaseAgeDays: 7 });
	await h.bp.updatePlugin(REPO);
	await h.bp.updatePlugin(REPO);
	assert.equal(h.tracked().receivedBeta, undefined);
	assert.equal(h.tracked().releaseChannel, UNTIL_STABLE);
});

test("an installed beta stays while its stable release waits for the minimum age", async () => {
	mockGitHub([release("2.0.0", 1), beta("2.0.0-beta.3", 10), STABLE_1]);
	const h = makeHarness({ installed: "2.0.0-beta.3", releaseChannel: UNTIL_STABLE, minimumReleaseAgeDays: 7 });
	await h.bp.addPlugin(addLatest({ forceReinstall: true }));
	assert.equal(h.installedVersion(), "2.0.0-beta.3");
	await h.bp.updatePlugin(REPO);
	assert.equal(h.installedVersion(), "2.0.0-beta.3");
});

test("a broken newest beta does not let a stable release skip the minimum age, and is not remembered", async () => {
	mockGitHub([beta("9.9.9", 0), release("1.0.1", 1), STABLE_1]);
	const h = makeHarness({ installed: "1.0.0", releaseChannel: UNTIL_STABLE, minimumReleaseAgeDays: 7 });
	await h.bp.updatePlugin(REPO);
	assert.equal(h.installedVersion(), "1.0.0");
	assert.equal(h.tracked().receivedBeta, undefined);
});

test("a broken newest beta with the same number as the installed version is not remembered", async () => {
	for (const reinstall of [false, true]) {
		__resetRequestUrl();
		mockGitHub([beta("9.9.9", 0), release("9.9.9.1", 9)]);
		const h = makeHarness({ installed: "9.9.9.1", releaseChannel: UNTIL_STABLE });
		if (reinstall) await h.bp.addPlugin(addLatest({ forceReinstall: true }));
		else await h.bp.updatePlugin(REPO);
		assert.equal(h.installedVersion(), "9.9.9.1");
		assert.equal(h.tracked().receivedBeta, undefined);
	}
});

test("a broken newer beta does not let an older same-number stable replace the received beta", async () => {
	mockGitHub([beta("9.9.9", 0), release("1.2.3.4", 9)]);
	const h = makeHarness({ installed: "1.2.3.5", releaseChannel: UNTIL_STABLE, receivedBeta: "1.2.3.5" });
	await h.bp.addPlugin(addLatest({ forceReinstall: true }));
	assert.equal(h.installedVersion(), "1.2.3.5");
});

test("a beta tag without a version number is remembered by its manifest version", async () => {
	const nightly = beta("nightly", 2, "2.0.0-beta.1");
	const github = mockGitHub([nightly]);
	const h = makeHarness({ installed: "1.0.0", releaseChannel: UNTIL_STABLE });
	await h.bp.updatePlugin(REPO);
	assert.equal(h.installedVersion(), "2.0.0-beta.1");
	assert.equal(h.tracked().receivedBeta?.version, "2.0.0-beta.1");

	github.releases = [release("1.0.1", 0), nightly];
	await h.bp.updatePlugin(REPO);
	assert.equal(h.tracked().releaseChannel, UNTIL_STABLE);

	github.releases = [STABLE_2, nightly];
	await h.bp.updatePlugin(REPO);
	assert.equal(h.installedVersion(), "2.0.0");
	assert.equal(h.tracked().releaseChannel, "stable");
});

test("a stable release installed by other means ends the period without touching its files", async () => {
	mockGitHub([STABLE_2, BETA_1, STABLE_1]);
	const h = makeHarness({ installed: "2.0.0", releaseChannel: UNTIL_STABLE, receivedBeta: "2.0.0-beta.1" });
	h.files.set(`${FOLDER}/main.js`, "untouched");
	await h.bp.updatePlugin(REPO, true);
	assert.ok(!__notices.some((notice) => /update available for example-plugin/.test(notice.message)));
	assert.equal(h.tracked().releaseChannel, UNTIL_STABLE);

	await h.bp.updatePlugin(REPO);
	assert.equal(h.tracked().releaseChannel, "stable");
	assert.equal(h.files.get(`${FOLDER}/main.js`), "untouched");
});

test("the switch to stable is saved before the updated plugin is reloaded", async () => {
	mockGitHub([STABLE_2, BETA_1]);
	const h = makeHarness({ installed: "2.0.0-beta.1", releaseChannel: UNTIL_STABLE, receivedBeta: "2.0.0-beta.1" });
	await h.bp.updatePlugin(REPO);
	assert.equal(h.installedVersion(), "2.0.0");
	assert.equal(h.channelAtReload(), "stable");
});
