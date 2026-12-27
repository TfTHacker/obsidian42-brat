import { strict as assert } from "node:assert";
import { afterEach, test } from "node:test";
import {
	__makeResponse,
	__notices,
	__registerRequestUrlHandler,
	__resetNotices,
	__resetRequestUrl,
	Notice,
	type RequestUrlParam,
} from "obsidian";
import BetaPlugins, { type AddPluginOptions } from "../../src/features/BetaPlugins";
import type BratPlugin from "../../src/main";
import { DEFAULT_SETTINGS, type Settings } from "../../src/settings";

interface UpdateCall {
	repo: string;
	onlyCheckDontUpdate: boolean;
	reportIfNotUpdated: boolean;
	forceReinstall: boolean;
	secretName: string;
}

interface Harness {
	bp: BetaPlugins;
	settings: Settings;
	logs: string[];
	secretReads: string[];
	saveSettingsCalls: number;
	manifests: Record<string, { id: string; name: string; version: string }>;
	plugins: Record<string, { manifest: { id: string; name: string; version: string } }>;
}

function makeHarness(options: {
	secrets?: Record<string, string>;
	manifests?: Record<string, { id: string; name: string; version: string }>;
	plugins?: Record<string, { manifest: { id: string; name: string; version: string } }>;
} = {}): Harness {
	const settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS)) as Settings;
	const logs: string[] = [];
	const secretReads: string[] = [];
	const manifests = options.manifests ?? {};
	const plugins = options.plugins ?? {};
	const harness = {
		settings,
		logs,
		secretReads,
		saveSettingsCalls: 0,
		manifests,
		plugins,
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
			vault: { configDir: ".obsidian" },
			secretStorage: {
				getSecret: (name: string) => {
					secretReads.push(name);
					return options.secrets?.[name] ?? "";
				},
			},
			plugins: { manifests, plugins },
		},
	} as unknown as BratPlugin;
	harness.bp = new BetaPlugins(plugin);
	return harness;
}

function mockCommunity(repos: Array<{ repo: string; id: string }>): void {
	__registerRequestUrlHandler(
		(url: string) => url.includes("community-plugins.json"),
		() => __makeResponse(200, repos),
	);
}

function mockReleases(
	releasesByRepo: Record<string, Array<{ tag: string; prerelease?: boolean }> | Error>,
): RequestUrlParam[] {
	const requests: RequestUrlParam[] = [];
	__registerRequestUrlHandler(
		(url: string) => url.startsWith("https://api.github.com/repos/") && url.endsWith("/releases"),
		(request: RequestUrlParam) => {
			requests.push(request);
			const repo = request.url.slice("https://api.github.com/repos/".length, -"/releases".length);
			const releases = releasesByRepo[repo];
			if (releases instanceof Error) throw releases;
			if (!releases) throw new Error(`Unexpected release request for ${repo}`);
			return __makeResponse(200, releases.map(({ tag, prerelease = false }) => ({
				url: `https://api.github.com/repos/${repo}/releases/1`,
				tag_name: tag,
				name: tag,
				published_at: "2026-01-01T00:00:00Z",
				prerelease,
				assets: [{
					name: "manifest.json",
					url: `https://api.github.com/repos/${repo}/releases/assets/manifest.json`,
					browser_download_url: `https://download.test/${repo}/${tag}/manifest.json`,
				}],
			})));
		},
	);
	return requests;
}

function manifest(id: string, version: string): { id: string; name: string; version: string } {
	return { id, name: id, version };
}

function mockOnline(online = true): void {
	__registerRequestUrlHandler(
		(url: string) => url.startsWith("https://obsidian.md/"),
		() => __makeResponse(online ? 200 : 503, ""),
	);
}

afterEach(() => {
	__resetRequestUrl();
	__resetNotices();
});

test("getOfficiallyReleasedPlugins filters tracked repos and graduates stable versions >= installed", async () => {
	const repos = {
		frozen: "owner/frozen",
		outsider: "owner/outsider",
		missing: "owner/missing",
		older: "owner/older",
		graduated: "owner/graduated",
	};
	mockCommunity([
		{ repo: repos.frozen, id: "frozen-id" },
		{ repo: repos.missing, id: "missing-id" },
		{ repo: repos.older, id: "older-id" },
		{ repo: repos.graduated, id: "community-id" },
	]);
	const requests = mockReleases({
		[repos.missing]: [{ tag: "2.0.0" }],
		[repos.older]: [{ tag: "1.9.0" }],
		[repos.graduated]: [{ tag: "v2.0.0" }],
	});
	const h = makeHarness({
		manifests: {
			"frozen-id": manifest("frozen-id", "1.0.0"),
			"older-id": manifest("older-id", "2.0.0"),
			"community-id": manifest("community-id", "2.0.0"),
			"graduated-id": manifest("graduated-id", "0.1.0"),
		},
	});
	h.settings.pluginList = Object.values(repos);
	h.settings.pluginSubListFrozenVersion = [{ repo: repos.frozen, version: "1.2.3" }];

	assert.deepEqual(await h.bp.getOfficiallyReleasedPlugins(), [{
		repo: repos.graduated,
		installedVersion: "2.0.0",
		stableVersion: "v2.0.0",
	}]);
	assert.deepEqual(requests.map((request) => request.url), [
		`https://api.github.com/repos/${repos.missing}/releases`,
		`https://api.github.com/repos/${repos.older}/releases`,
		`https://api.github.com/repos/${repos.graduated}/releases`,
	]);
});

test("getOfficiallyReleasedPlugins selects the newest stable release instead of a prerelease", async () => {
	const repo = "owner/stable";
	mockCommunity([{ repo, id: "stable-id" }]);
	mockReleases({
		[repo]: [
			{ tag: "3.0.0-beta.1", prerelease: true },
			{ tag: "2.1.0" },
			{ tag: "2.0.0" },
		],
	});
	const h = makeHarness({ manifests: { "stable-id": manifest("stable-id", "2.0.0") } });
	h.settings.pluginList = [repo];

	assert.deepEqual(await h.bp.getOfficiallyReleasedPlugins(), [{
		repo,
		installedVersion: "2.0.0",
		stableVersion: "2.1.0",
	}]);
});

test("getOfficiallyReleasedPlugins uses a per-repo token before the global token", async () => {
	const perRepo = "owner/per-repo";
	const global = "owner/global";
	mockCommunity([
		{ repo: perRepo, id: "per-repo-id" },
		{ repo: global, id: "global-id" },
	]);
	const requests = mockReleases({
		[perRepo]: [{ tag: "2.0.0" }],
		[global]: [{ tag: "2.0.0" }],
	});
	const h = makeHarness({
		secrets: { "repo-secret": "repo-token", "global-secret": "global-token" },
		manifests: {
			"per-repo-id": manifest("per-repo-id", "1.0.0"),
			"global-id": manifest("global-id", "1.0.0"),
		},
	});
	h.settings.pluginList = [perRepo, global];
	h.settings.pluginSubListFrozenVersion = [
		{ repo: perRepo, version: "latest", tokenName: "repo-secret" },
		{ repo: global, version: "latest" },
	];
	h.settings.globalTokenName = "global-secret";

	assert.equal((await h.bp.getOfficiallyReleasedPlugins()).length, 2);
	assert.deepEqual(h.secretReads, ["repo-secret", "global-secret"]);
	assert.deepEqual(requests.map((request) => request.headers?.Authorization), [
		"Token repo-token",
		"Token global-token",
	]);
});

test("getOfficiallyReleasedPlugins returns [] when the community list is unavailable", async () => {
	__registerRequestUrlHandler(
		(url: string) => url.includes("community-plugins.json"),
		() => __makeResponse(404, "not found"),
	);
	const h = makeHarness();
	h.settings.pluginList = ["owner/plugin"];

	assert.deepEqual(await h.bp.getOfficiallyReleasedPlugins(), []);
});

test("getOfficiallyReleasedPlugins swallows one repository error and checks the others", async () => {
	const failing = "owner/failing";
	const working = "owner/working";
	mockCommunity([
		{ repo: failing, id: "failing-id" },
		{ repo: working, id: "working-id" },
	]);
	mockReleases({
		[failing]: new Error("release fetch failed"),
		[working]: [{ tag: "2.0.0" }],
	});
	const h = makeHarness({
		manifests: {
			"failing-id": manifest("failing-id", "1.0.0"),
			"working-id": manifest("working-id", "1.0.0"),
		},
	});
	h.settings.pluginList = [failing, working];

	assert.deepEqual(await h.bp.getOfficiallyReleasedPlugins(), [{
		repo: working,
		installedVersion: "1.0.0",
		stableVersion: "2.0.0",
	}]);
});

test("checkForPluginUpdatesAndInstallUpdates returns early offline without updates or logs", async () => {
	mockOnline(false);
	const h = makeHarness();
	h.settings.pluginList = ["owner/plugin"];
	h.settings.notifyOnPluginGraduation = true;
	let updateCalls = 0;
	let graduationCalls = 0;
	h.bp.updatePlugin = async () => {
		updateCalls++;
		return true;
	};
	h.bp.checkForOfficiallyReleasedPlugins = async () => {
		graduationCalls++;
	};

	await h.bp.checkForPluginUpdatesAndInstallUpdates(true);
	assert.equal(updateCalls, 0);
	assert.equal(graduationCalls, 0);
	assert.deepEqual(h.logs, []);
	assert.deepEqual(__notices, []);
});

test("checkForPluginUpdatesAndInstallUpdates updates eligible repos with arguments and manages notices", async () => {
	mockOnline();
	const h = makeHarness();
	h.settings.pluginList = ["owner/regular", "owner/frozen", "owner/latest"];
	h.settings.pluginSubListFrozenVersion = [
		{ repo: "owner/regular", version: "latest", tokenName: "regular-secret" },
		{ repo: "owner/frozen", version: "1.2.3", tokenName: "frozen-secret" },
		{ repo: "owner/latest", version: "latest" },
	];
	h.settings.notifyOnPluginGraduation = false;
	const updates: UpdateCall[] = [];
	h.bp.updatePlugin = async (
		repo,
		onlyCheckDontUpdate = false,
		reportIfNotUpdated = false,
		forceReinstall = false,
		secretName = "",
	) => {
		updates.push({ repo, onlyCheckDontUpdate, reportIfNotUpdated, forceReinstall, secretName });
		return true;
	};
	const originalHide = Notice.prototype.hide;
	let hideCalls = 0;
	Notice.prototype.hide = function () {
		hideCalls++;
	};
	try {
		await h.bp.checkForPluginUpdatesAndInstallUpdates(true, true);
	} finally {
		Notice.prototype.hide = originalHide;
	}

	assert.deepEqual(updates, [
		{
			repo: "owner/regular",
			onlyCheckDontUpdate: true,
			reportIfNotUpdated: false,
			forceReinstall: false,
			secretName: "regular-secret",
		},
		{
			repo: "owner/latest",
			onlyCheckDontUpdate: true,
			reportIfNotUpdated: false,
			forceReinstall: false,
			secretName: "",
		},
	]);
	assert.deepEqual(h.logs, [
		"Checking for plugin updates STARTED",
		"Checking for plugin updates COMPLETED",
	]);
	assert.deepEqual(__notices.map((notice: { message: string }) => notice.message), [
		"BRAT\nChecking for plugin updates STARTED",
		"BRAT\nChecking for plugin updates COMPLETED\n",
	]);
	assert.equal(hideCalls, 1);
});

test("checkForPluginUpdatesAndInstallUpdates gates graduation checks on its setting", async () => {
	mockOnline();
	const h = makeHarness();
	h.settings.notificationsEnabled = false;
	h.settings.notifyOnPluginGraduation = false;
	h.bp.updatePlugin = async () => true;
	let graduationCalls = 0;
	h.bp.checkForOfficiallyReleasedPlugins = async () => {
		graduationCalls++;
	};

	await h.bp.checkForPluginUpdatesAndInstallUpdates(true);
	assert.equal(graduationCalls, 0);
	assert.deepEqual(__notices, []);

	h.settings.notifyOnPluginGraduation = true;
	await h.bp.checkForPluginUpdatesAndInstallUpdates(false);
	assert.equal(graduationCalls, 1);
});

test("updatePlugin maps its arguments to addPlugin and returns the result", async () => {
	const h = makeHarness();
	let options: AddPluginOptions | undefined;
	h.bp.addPlugin = async (received) => {
		options = received;
		return true;
	};

	assert.equal(await h.bp.updatePlugin("owner/plugin", true, true, true, "repo-secret"), true);
	assert.deepEqual(options, {
		repositoryPath: "owner/plugin",
		updatePluginFiles: true,
		seeIfUpdatedOnly: true,
		reportIfNotUpdated: true,
		forceReinstall: true,
		enableAfterInstall: false,
		secretName: "repo-secret",
	});
	assert.deepEqual(__notices, []);
});

test("updatePlugin toasts a failed update but not a failed check", async () => {
	const h = makeHarness();
	h.bp.addPlugin = async () => false;

	assert.equal(await h.bp.updatePlugin("owner/update", false), false);
	assert.deepEqual(__notices.map((notice: { message: string }) => notice.message), [
		"BRAT\nowner/update\nUpdate of plugin failed.\n",
	]);
	assert.equal(await h.bp.updatePlugin("owner/check", true), false);
	assert.equal(__notices.length, 1);
});

test("deletePlugin removes repository metadata and saves settings", async () => {
	const h = makeHarness();
	h.settings.pluginList = ["owner/remove", "owner/keep"];
	h.settings.pluginSubListFrozenVersion = [
		{ repo: "owner/remove", version: "1.2.3" },
		{ repo: "owner/keep", version: "latest" },
	];

	h.bp.deletePlugin("owner/remove");
	await Promise.resolve();
	assert.deepEqual(h.settings.pluginList, ["owner/keep"]);
	assert.deepEqual(h.settings.pluginSubListFrozenVersion, [{ repo: "owner/keep", version: "latest" }]);
	assert.equal(h.saveSettingsCalls, 1);
	assert.deepEqual(h.logs, ["Removed owner/remove from BRAT plugin list"]);
});

test("getEnabledDisabledPlugins partitions installed manifests by enabled id", () => {
	const enabled = manifest("enabled", "1.0.0");
	const disabled = manifest("disabled", "2.0.0");
	const h = makeHarness({
		manifests: { enabled, disabled },
		plugins: { enabled: { manifest: enabled } },
	});

	assert.deepEqual(h.bp.getEnabledDisabledPlugins(true), [enabled]);
	assert.deepEqual(h.bp.getEnabledDisabledPlugins(false), [disabled]);
});

test("checkIncompatiblePlugins notifies only when incompatible tracked plugins exist", () => {
	const h = makeHarness();
	h.settings.pluginSubListFrozenVersion = [
		{ repo: "owner/first", version: "1.0.0", isIncompatible: true },
		{ repo: "owner/compatible", version: "latest" },
		{ repo: "owner/second", version: "latest", isIncompatible: true },
	];

	h.bp.checkIncompatiblePlugins();
	assert.equal(__notices.length, 1);
	assert.match(__notices[0]?.message ?? "", /owner\/first\nowner\/second/);
	assert.doesNotMatch(__notices[0]?.message ?? "", /owner\/compatible/);

	__resetNotices();
	h.settings.pluginSubListFrozenVersion = [];
	h.bp.checkIncompatiblePlugins();
	assert.deepEqual(__notices, []);
});
