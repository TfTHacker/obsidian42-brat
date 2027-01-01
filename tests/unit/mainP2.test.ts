import { strict as assert } from "node:assert";
import { beforeEach, test } from "node:test";
import type { App, ObsidianProtocolData } from "obsidian";
import { __notices, __resetNotices } from "obsidian";
import BratPlugin from "../../src/main";
import { DEFAULT_SETTINGS, type Settings } from "../../src/settings";
import AddNewPluginModal from "../../src/ui/AddNewPluginModal";
import AddNewTheme from "../../src/ui/AddNewTheme";
import PluginCommands from "../../src/ui/PluginCommands";

function makePlugin(data: unknown = null): BratPlugin {
	const app = {
		vault: { adapter: { write: async () => {}, read: async () => "" } },
		plugins: { manifests: {}, plugins: {} },
		secretStorage: {
			getSecret: () => null,
			setSecret: () => {},
			listSecrets: () => [],
		},
	} as unknown as App;
	const plugin = new BratPlugin(app, {} as never);
	plugin.loadData = async () => data;
	return plugin;
}

function protocolParams(params: Record<string, string>): ObsidianProtocolData {
	return params as ObsidianProtocolData;
}

function captureModalOpens(): {
	pluginModals: AddNewPluginModal[];
	themeModals: AddNewTheme[];
	restore: () => void;
} {
	const pluginModals: AddNewPluginModal[] = [];
	const themeModals: AddNewTheme[] = [];
	const originalPluginOpen = AddNewPluginModal.prototype.open;
	const originalThemeOpen = AddNewTheme.prototype.open;
	AddNewPluginModal.prototype.open = function (this: AddNewPluginModal) {
		pluginModals.push(this);
	};
	AddNewTheme.prototype.open = function (this: AddNewTheme) {
		themeModals.push(this);
	};
	return {
		pluginModals,
		themeModals,
		restore: () => {
			AddNewPluginModal.prototype.open = originalPluginOpen;
			AddNewTheme.prototype.open = originalThemeOpen;
		},
	};
}

beforeEach(() => {
	__resetNotices();
});

test("loadSettings merges partial data over DEFAULT_SETTINGS", async () => {
	const partial: Partial<Settings> = {
		debuggingMode: true,
		pluginList: ["owner/plugin"],
		loggingPath: "custom-log",
	};
	const plugin = makePlugin(partial);

	await plugin.loadSettings();

	assert.deepEqual(plugin.settings, { ...DEFAULT_SETTINGS, ...partial });
	assert.equal(plugin.settings.notificationsEnabled, DEFAULT_SETTINGS.notificationsEnabled);
	assert.equal(plugin.settings.updateAtStartup, DEFAULT_SETTINGS.updateAtStartup);
});

test("loadSettings uses a fresh copy of DEFAULT_SETTINGS for null data", async () => {
	const plugin = makePlugin(null);
	plugin.settings.debuggingMode = true;
	plugin.settings.pluginList.push("owner/old-plugin");

	await plugin.loadSettings();

	assert.deepEqual(plugin.settings, DEFAULT_SETTINGS);
	assert.notEqual(plugin.settings, DEFAULT_SETTINGS);
});

test("loadSettings preserves unrelated fields from loaded data", async () => {
	const plugin = makePlugin({
		debuggingMode: true,
		futureSetting: "preserve-me",
	});

	await plugin.loadSettings();

	assert.equal((plugin.settings as Settings & { futureSetting?: string }).futureSetting, "preserve-me");
	assert.equal(plugin.settings.debuggingMode, true);
});

test("obsidianProtocolHandler shows a toast when neither plugin nor theme is present", () => {
	const plugin = makePlugin();
	const modals = captureModalOpens();
	try {
		plugin.obsidianProtocolHandler(protocolParams({ action: "brat", plugin: "", theme: "" }));
	} finally {
		modals.restore();
	}

	assert.deepEqual(__notices, [
		{
			message: "BRAT\nCould not locate the repository from the URL.\n",
			timeout: 10000,
		},
	]);
	assert.equal(modals.pluginModals.length, 0);
	assert.equal(modals.themeModals.length, 0);
});

test("obsidianProtocolHandler opens AddNewPluginModal with repository and version", () => {
	const plugin = makePlugin();
	const modals = captureModalOpens();
	try {
		plugin.obsidianProtocolHandler(protocolParams({ action: "brat", plugin: "owner/plugin", version: "1.2.3" }));
	} finally {
		modals.restore();
	}

	assert.equal(modals.pluginModals.length, 1);
	assert.equal(modals.themeModals.length, 0);
	const modal = modals.pluginModals[0];
	assert.equal(modal.plugin, plugin);
	assert.equal(modal.betaPlugins, plugin.betaPlugins);
	assert.equal(modal.openSettingsTabAfterwards, true);
	assert.equal(modal.updateVersion, false);
	assert.equal(modal.address, "owner/plugin");
	assert.equal(modal.version, "1.2.3");
	assert.deepEqual(__notices, []);
});

test("obsidianProtocolHandler opens AddNewTheme with the repository address", () => {
	const plugin = makePlugin();
	const modals = captureModalOpens();
	try {
		plugin.obsidianProtocolHandler(protocolParams({ action: "brat", theme: "owner/theme" }));
	} finally {
		modals.restore();
	}

	assert.equal(modals.themeModals.length, 1);
	assert.equal(modals.pluginModals.length, 0);
	assert.equal(modals.themeModals[0].plugin, plugin);
	assert.equal(modals.themeModals[0].address, "owner/theme");
	assert.deepEqual(__notices, []);
});

test("adding from a link or a command refreshes the settings", () => {
	const plugin = makePlugin();
	let refreshes = 0;
	(plugin as unknown as { settingsTab: { update: () => void } }).settingsTab = { update: () => void refreshes++ };
	const { bratCommands } = new PluginCommands(plugin);
	const runCommand = (id: string) => {
		const command = bratCommands.find((candidate) => candidate.id === id);
		assert.ok(command, `command ${id} must exist`);
		command.callback();
	};
	const modals = captureModalOpens();
	try {
		plugin.obsidianProtocolHandler(protocolParams({ action: "brat", plugin: "owner/plugin" }));
		plugin.obsidianProtocolHandler(protocolParams({ action: "brat", theme: "owner/theme" }));
		runCommand("AddBetaPlugin");
		runCommand("GrabBetaTheme");
	} finally {
		modals.restore();
	}

	const opened = [...modals.pluginModals, ...modals.themeModals];
	assert.equal(opened.length, 4);
	for (const [index, modal] of opened.entries()) {
		modal.onSubmitted?.();
		assert.equal(refreshes, index + 1, "a successful add must update the settings lists");
	}
});
