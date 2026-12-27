import { strict as assert } from "node:assert";
import { afterEach, test } from "node:test";
import {
	__makeResponse,
	__notices,
	__registerRequestUrlHandler,
	__resetNotices,
	__resetRequestUrl,
	type RequestUrlParam,
} from "obsidian";
import BetaPlugins from "../../src/features/BetaPlugins";
import { checksumForString } from "../../src/features/githubUtils";
import { themeDelete, themesCheckAndUpdates } from "../../src/features/themes";
import {
	DEFAULT_PAUSE_EXCEPTIONS,
	isAllowedByPause,
	PAUSE_EXCEPTIONS,
	removeUpdatePause,
	setUpdatePause,
} from "../../src/features/updatePause";
import type BratPlugin from "../../src/main";
import { DEFAULT_SETTINGS, type PauseException, type Settings, type UpdatePause } from "../../src/settings";
import { GenericFuzzySuggester, type SuggesterItem } from "../../src/ui/GenericFuzzySuggester";
import PluginCommands from "../../src/ui/PluginCommands";

const PAUSED_PLUGIN = "owner/paused-plugin";
const FREE_PLUGIN = "owner/free-plugin";
const PAUSED_THEME = "owner/paused-theme";
const FREE_THEME = "owner/free-theme";
const THEME_CSS = "body { color: red; }";
const ALL_EXCEPTIONS: PauseException[] = ["startup", "updateAll", "manual", "notices"];

interface Harness {
	plugin: BratPlugin;
	bp: BetaPlugins;
	settings: Settings;
	logs: string[];
	updated: string[];
	saveSettingsCalls: number;
}

function makeHarness(pausedUpdates: UpdatePause[] = []): Harness {
	const settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS)) as Settings;
	settings.pluginList = [PAUSED_PLUGIN, FREE_PLUGIN];
	settings.pluginSubListFrozenVersion = [
		{ repo: PAUSED_PLUGIN, version: "latest" },
		{ repo: FREE_PLUGIN, version: "latest" },
	];
	// lastUpdate matches the served css, so a theme check fetches but never rewrites files.
	settings.themesList = [
		{ repo: PAUSED_THEME, lastUpdate: checksumForString(THEME_CSS) },
		{ repo: FREE_THEME, lastUpdate: checksumForString(THEME_CSS) },
	];
	settings.preferStableThemeCss = true;
	settings.notifyOnPluginGraduation = false;
	settings.pausedUpdates = pausedUpdates;
	const harness = { settings, logs: [], updated: [], saveSettingsCalls: 0 } as unknown as Harness;
	const plugin = {
		settings,
		log: async (message: string) => {
			harness.logs.push(message);
		},
		saveSettings: async () => {
			harness.saveSettingsCalls++;
		},
		addCommand: () => {},
		app: {
			vault: { configDir: ".obsidian", adapter: {} },
			secretStorage: { getSecret: () => "" },
			plugins: { manifests: {}, plugins: {} },
		},
	} as unknown as BratPlugin;
	const bp = new BetaPlugins(plugin);
	bp.updatePlugin = async (repo: string) => {
		harness.updated.push(repo);
		return true;
	};
	(plugin as { betaPlugins: BetaPlugins }).betaPlugins = bp;
	harness.plugin = plugin;
	harness.bp = bp;
	return harness;
}

function pausePlugin(exceptions: PauseException[]): UpdatePause[] {
	return [{ type: "plugin", repo: PAUSED_PLUGIN, exceptions }];
}

function pauseTheme(exceptions: PauseException[]): UpdatePause[] {
	return [{ type: "theme", repo: PAUSED_THEME, exceptions }];
}

function mockOnline(): void {
	__registerRequestUrlHandler(
		(url: string) => url.startsWith("https://obsidian.md/"),
		() => __makeResponse(200, ""),
	);
}

function mockThemeCss(): string[] {
	const requests: string[] = [];
	__registerRequestUrlHandler(
		(url: string) => url.startsWith("https://raw.githubusercontent.com/"),
		(options: RequestUrlParam) => {
			requests.push(options.url);
			return __makeResponse(200, THEME_CSS);
		},
	);
	return requests;
}

function themeWasChecked(requests: string[], repo: string): boolean {
	return requests.some((url) => url.includes(`/${repo}/`));
}

function noticeMessages(): string[] {
	return __notices.map((notice: { message: string }) => notice.message);
}

function pickerItems(commands: PluginCommands, id: string): Promise<SuggesterItem[] | undefined> {
	const command = commands.bratCommands.find((candidate) => candidate.id === id);
	assert.ok(command, `command ${id} must exist`);
	const proto = GenericFuzzySuggester.prototype as unknown as { open?: () => void };
	const originalOpen = proto.open;
	let items: SuggesterItem[] | undefined;
	proto.open = function (this: GenericFuzzySuggester) {
		items = this.data;
	};
	return Promise.resolve(command.callback())
		.then(() => items)
		.finally(() => {
			proto.open = originalOpen;
		});
}

afterEach(() => {
	__resetRequestUrl();
	__resetNotices();
});

// --- Pause state ----------------------------------------------------------

test("nothing is paused by default and an unpaused repository allows every action", () => {
	assert.deepEqual(DEFAULT_SETTINGS.pausedUpdates, []);
	const h = makeHarness();
	for (const action of ALL_EXCEPTIONS) {
		assert.equal(isAllowedByPause(h.plugin, "plugin", PAUSED_PLUGIN, action), true);
		assert.equal(isAllowedByPause(h.plugin, "theme", PAUSED_THEME, action), true);
	}
});

test("a new pause still allows manual plugin updates and blocks everything else", () => {
	assert.deepEqual(DEFAULT_PAUSE_EXCEPTIONS.plugin, ["manual"]);
	assert.deepEqual(DEFAULT_PAUSE_EXCEPTIONS.theme, []);
	const h = makeHarness(pausePlugin(DEFAULT_PAUSE_EXCEPTIONS.plugin));
	assert.equal(isAllowedByPause(h.plugin, "plugin", PAUSED_PLUGIN, "manual"), true);
	assert.equal(isAllowedByPause(h.plugin, "plugin", PAUSED_PLUGIN, "startup"), false);
	assert.equal(isAllowedByPause(h.plugin, "plugin", PAUSED_PLUGIN, "updateAll"), false);
	assert.equal(isAllowedByPause(h.plugin, "plugin", PAUSED_PLUGIN, "notices"), false);
});

test("themes only offer the startup and update-all exceptions", () => {
	assert.deepEqual(PAUSE_EXCEPTIONS.plugin, ALL_EXCEPTIONS);
	assert.deepEqual(PAUSE_EXCEPTIONS.theme, ["startup", "updateAll"]);
});

test("a plugin pause does not pause a theme with the same repository path", () => {
	const h = makeHarness([{ type: "plugin", repo: "owner/shared", exceptions: [] }]);
	assert.equal(isAllowedByPause(h.plugin, "plugin", "owner/shared", "startup"), false);
	assert.equal(isAllowedByPause(h.plugin, "theme", "owner/shared", "startup"), true);
});

test("setUpdatePause adds, replaces and ends one pause while keeping the others, saving each time", () => {
	const h = makeHarness(pauseTheme([]));
	setUpdatePause(h.plugin, "plugin", PAUSED_PLUGIN, ["manual"]);
	setUpdatePause(h.plugin, "plugin", PAUSED_PLUGIN, ["startup", "notices"]);
	assert.deepEqual(h.settings.pausedUpdates, [
		{ type: "theme", repo: PAUSED_THEME, exceptions: [] },
		{ type: "plugin", repo: PAUSED_PLUGIN, exceptions: ["startup", "notices"] },
	]);
	setUpdatePause(h.plugin, "plugin", PAUSED_PLUGIN, null);
	assert.deepEqual(h.settings.pausedUpdates, [{ type: "theme", repo: PAUSED_THEME, exceptions: [] }]);
	assert.equal(h.saveSettingsCalls, 3);
});

test("removeUpdatePause ends a pause without saving and ignores an unpaused repository", () => {
	const h = makeHarness([...pausePlugin([]), ...pauseTheme([])]);
	removeUpdatePause(h.plugin, "plugin", PAUSED_PLUGIN);
	removeUpdatePause(h.plugin, "plugin", "owner/never-paused");
	assert.deepEqual(h.settings.pausedUpdates, [{ type: "theme", repo: PAUSED_THEME, exceptions: [] }]);
	assert.equal(h.saveSettingsCalls, 0);
});

// --- Plugin update checks -------------------------------------------------

test("a paused plugin is skipped at startup and in update all while other plugins still update", async () => {
	mockOnline();
	for (const trigger of ["startup", "updateAll"] as const) {
		const h = makeHarness(pausePlugin(DEFAULT_PAUSE_EXCEPTIONS.plugin));
		await h.bp.checkForPluginUpdatesAndInstallUpdates(false, false, trigger);
		assert.deepEqual(h.updated, [FREE_PLUGIN], trigger);
	}
});

test("update all is the default trigger for plugin update checks", async () => {
	mockOnline();
	const h = makeHarness(pausePlugin(["updateAll"]));
	await h.bp.checkForPluginUpdatesAndInstallUpdates(false);
	assert.deepEqual(h.updated, [PAUSED_PLUGIN, FREE_PLUGIN]);
});

test("each plugin check lets a paused plugin through only for its own exception", async () => {
	mockOnline();
	const runs = [
		{ label: "startup", args: [false, false, "startup"] as const, allowedBy: "startup" },
		{ label: "update all", args: [false, false, "updateAll"] as const, allowedBy: "updateAll" },
		{ label: "check only", args: [false, true, "updateAll"] as const, allowedBy: "notices" },
	];
	for (const run of runs) {
		for (const exception of ALL_EXCEPTIONS) {
			const h = makeHarness(pausePlugin([exception]));
			await h.bp.checkForPluginUpdatesAndInstallUpdates(...run.args);
			assert.equal(
				h.updated.includes(PAUSED_PLUGIN),
				exception === run.allowedBy,
				`${run.label} with exception ${exception}`,
			);
			assert.ok(h.updated.includes(FREE_PLUGIN), `${run.label} still checks unpaused plugins`);
		}
	}
});

test("the plugin update summary names plugins skipped because updates are paused", async () => {
	mockOnline();
	const h = makeHarness(pausePlugin([]));
	await h.bp.checkForPluginUpdatesAndInstallUpdates(true);
	const summary = `Checking for plugin updates COMPLETED\nSkipped because updates are paused: ${PAUSED_PLUGIN}`;
	assert.ok(h.logs.includes(summary));
	assert.ok(noticeMessages().some((message) => message.includes(summary)));
});

test("the plugin update summary is unchanged when nothing is paused", async () => {
	mockOnline();
	const h = makeHarness();
	await h.bp.checkForPluginUpdatesAndInstallUpdates(false);
	assert.deepEqual(h.updated, [PAUSED_PLUGIN, FREE_PLUGIN]);
	assert.ok(h.logs.includes("Checking for plugin updates COMPLETED"));
});

// --- Theme update checks --------------------------------------------------

test("a paused theme is not fetched at startup or in update all while other themes still are", async () => {
	mockOnline();
	for (const trigger of ["startup", "updateAll"] as const) {
		const requests = mockThemeCss();
		const h = makeHarness(pauseTheme(DEFAULT_PAUSE_EXCEPTIONS.theme));
		await themesCheckAndUpdates(h.plugin, false, trigger);
		assert.equal(themeWasChecked(requests, PAUSED_THEME), false, trigger);
		assert.equal(themeWasChecked(requests, FREE_THEME), true, trigger);
		__resetRequestUrl();
		mockOnline();
	}
});

test("each theme check lets a paused theme through only for its own exception", async () => {
	for (const trigger of ["startup", "updateAll"] as const) {
		for (const exception of PAUSE_EXCEPTIONS.theme) {
			__resetRequestUrl();
			mockOnline();
			const requests = mockThemeCss();
			const h = makeHarness(pauseTheme([exception]));
			await themesCheckAndUpdates(h.plugin, false, trigger);
			assert.equal(themeWasChecked(requests, PAUSED_THEME), exception === trigger, `${trigger} with exception ${exception}`);
		}
	}
});

test("update all is the default trigger for theme update checks", async () => {
	mockOnline();
	const requests = mockThemeCss();
	const h = makeHarness(pauseTheme(["updateAll"]));
	await themesCheckAndUpdates(h.plugin, false);
	assert.equal(themeWasChecked(requests, PAUSED_THEME), true);
});

test("the theme update summary names themes skipped because updates are paused", async () => {
	mockOnline();
	mockThemeCss();
	const h = makeHarness(pauseTheme([]));
	await themesCheckAndUpdates(h.plugin, true);
	const summary = `Checking for theme updates COMPLETED\nSkipped because updates are paused: ${PAUSED_THEME}`;
	assert.ok(h.logs.includes(summary));
	assert.ok(noticeMessages().some((message) => message.includes(summary)));
});

// --- Officially released notices ------------------------------------------

test("officially released notices skip a paused plugin unless notices are allowed", async () => {
	for (const exceptions of [[], ["notices"]] as PauseException[][]) {
		__resetNotices();
		const h = makeHarness(pausePlugin(exceptions));
		h.bp.getOfficiallyReleasedPlugins = async () => [
			{ repo: PAUSED_PLUGIN, installedVersion: "1.0.0", stableVersion: "1.0.0" },
			{ repo: FREE_PLUGIN, installedVersion: "1.0.0", stableVersion: "1.0.0" },
		];
		await h.bp.checkForOfficiallyReleasedPlugins();
		const messages = noticeMessages();
		assert.equal(messages.some((message) => message.includes(PAUSED_PLUGIN)), exceptions.includes("notices"));
		assert.ok(messages.some((message) => message.includes(FREE_PLUGIN)));
	}
});

// --- Removing a plugin or theme -------------------------------------------

test("removing a plugin ends its pause and saves the settings once", async () => {
	const h = makeHarness([...pausePlugin([]), ...pauseTheme([])]);
	h.bp.deletePlugin(PAUSED_PLUGIN);
	await Promise.resolve();
	assert.deepEqual(h.settings.pausedUpdates, [{ type: "theme", repo: PAUSED_THEME, exceptions: [] }]);
	assert.equal(h.saveSettingsCalls, 1);
});

test("removing a theme ends its pause and saves the settings once", async () => {
	const h = makeHarness([...pausePlugin([]), ...pauseTheme([])]);
	themeDelete(h.plugin, PAUSED_THEME);
	await Promise.resolve();
	assert.deepEqual(h.settings.pausedUpdates, [{ type: "plugin", repo: PAUSED_PLUGIN, exceptions: [] }]);
	assert.equal(h.saveSettingsCalls, 1);
});

// --- Updating one plugin by hand ------------------------------------------

test("the single-plugin update and reinstall pickers keep a paused plugin while manual updates are allowed", async () => {
	const h = makeHarness(pausePlugin(DEFAULT_PAUSE_EXCEPTIONS.plugin));
	const commands = new PluginCommands(h.plugin);
	for (const id of ["updateOnePlugin", "reinstallOnePlugin"]) {
		const items = await pickerItems(commands, id);
		assert.deepEqual(items?.map((item) => item.info), [PAUSED_PLUGIN, FREE_PLUGIN], id);
	}
});

test("the single-plugin update and reinstall pickers leave out a plugin paused without manual updates", async () => {
	const h = makeHarness(pausePlugin(["startup", "updateAll", "notices"]));
	const commands = new PluginCommands(h.plugin);
	for (const id of ["updateOnePlugin", "reinstallOnePlugin"]) {
		const items = await pickerItems(commands, id);
		assert.deepEqual(items?.map((item) => item.info), [FREE_PLUGIN], id);
	}
});

test("updating a graduated plugin reports when every graduated plugin is paused without manual updates", async () => {
	const h = makeHarness(pausePlugin([]));
	h.bp.getOfficiallyReleasedPlugins = async () => [
		{ repo: PAUSED_PLUGIN, installedVersion: "1.0.0", stableVersion: "1.0.0" },
	];
	const commands = new PluginCommands(h.plugin);
	const items = await pickerItems(commands, "updateGraduatedToStableAndRemove");
	assert.equal(items, undefined);
	assert.ok(noticeMessages().some((message) => message.includes("Updates are paused for all graduated plugins.")));
});

test("updating a graduated plugin lists only the graduated plugins that may be updated by hand", async () => {
	const h = makeHarness(pausePlugin([]));
	h.bp.getOfficiallyReleasedPlugins = async () => [
		{ repo: PAUSED_PLUGIN, installedVersion: "1.0.0", stableVersion: "1.0.0" },
		{ repo: FREE_PLUGIN, installedVersion: "1.0.0", stableVersion: "1.0.0" },
	];
	const commands = new PluginCommands(h.plugin);
	const items = await pickerItems(commands, "updateGraduatedToStableAndRemove");
	assert.deepEqual(items?.map((item) => item.info), [FREE_PLUGIN]);
});
