import { strict as assert } from "node:assert";
import { test } from "node:test";
// Importing the mock transitively installs Obsidian's Array/String `.contains`
// polyfills, which addBetaPluginToList and friends rely on at runtime.
import "obsidian";
import type BratPlugin from "../../src/main";
import {
	addBetaPluginToList,
	addBetaThemeToList,
	DEFAULT_SETTINGS,
	existBetaPluginInList,
	existBetaThemeinInList,
	updateBetaThemeLastUpdateChecksum,
	updatePluginTokenName,
	type Settings,
} from "../../src/settings";
import { checksumForString } from "../../src/features/githubUtils";

function makePlugin(): {
	plugin: BratPlugin;
	settings: Settings;
	saves: number[];
} {
	const settings: Settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
	const saves: number[] = [];
	const plugin = {
		settings,
		saveSettings: async () => {
			saves.push(1);
		},
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
	} as unknown as BratPlugin;
	return { plugin, settings, saves };
}

test("addBetaPluginToList dedupes and unshifts", () => {
	const { plugin, settings, saves } = makePlugin();
	addBetaPluginToList(plugin, "a/b");
	addBetaPluginToList(plugin, "c/d");
	addBetaPluginToList(plugin, "a/b"); // duplicate: must not re-add
	assert.deepEqual(settings.pluginList, ["c/d", "a/b"]);
	assert.ok(saves.length >= 3);
});

test("addBetaPluginToList creates a frozen entry with secret name", () => {
	const { plugin, settings } = makePlugin();
	addBetaPluginToList(plugin, "a/b", "1.2.3", false, "my-secret");
	const frozen = settings.pluginSubListFrozenVersion.find((p) => p.repo === "a/b");
	assert.equal(frozen?.version, "1.2.3");
	assert.equal(frozen?.tokenName, "my-secret");
	assert.equal(frozen?.token, undefined);
});

test("addBetaPluginToList updates an existing frozen entry preserving tokenName", () => {
	const { plugin, settings } = makePlugin();
	addBetaPluginToList(plugin, "a/b", "1.0.0", false, "tok");
	addBetaPluginToList(plugin, "a/b", "2.0.0", false, "");
	const frozen = settings.pluginSubListFrozenVersion.find((p) => p.repo === "a/b");
	assert.equal(frozen?.version, "2.0.0");
	assert.equal(frozen?.tokenName, "tok"); // empty secretName keeps existing
	assert.equal(
		settings.pluginSubListFrozenVersion.filter((p) => p.repo === "a/b").length,
		1,
	);
});

test("existBetaPluginInList reports presence", () => {
	const { plugin, settings } = makePlugin();
	settings.pluginList = ["a/b"];
	assert.equal(existBetaPluginInList(plugin, "a/b"), true);
	assert.equal(existBetaPluginInList(plugin, "x/y"), false);
});

test("addBetaThemeToList unshifts with a checksum of the css", () => {
	const { plugin, settings } = makePlugin();
	addBetaThemeToList(plugin, "theme/one", "body{}");
	addBetaThemeToList(plugin, "theme/two", "x");
	assert.equal(settings.themesList.length, 2);
	assert.equal(settings.themesList[0].repo, "theme/two");
	assert.equal(settings.themesList[1].lastUpdate, checksumForString("body{}"));
});

test("updatePluginTokenName sets and clears a token name", () => {
	const { plugin, settings, saves } = makePlugin();
	addBetaPluginToList(plugin, "a/b");
	updatePluginTokenName(plugin, "a/b", "secret1");
	assert.equal(settings.pluginSubListFrozenVersion[0].tokenName, "secret1");
	updatePluginTokenName(plugin, "a/b", "");
	assert.equal(settings.pluginSubListFrozenVersion[0].tokenName, undefined);
	// Non-existent repo does not save
	const before = saves.length;
	updatePluginTokenName(plugin, "nope/repo", "secret2");
	assert.equal(saves.length, before);
});

test("updateBetaThemeLastUpdateChecksum updates all matching entries", () => {
	const { plugin, settings } = makePlugin();
	settings.themesList = [
		{ repo: "a/b", lastUpdate: "1" },
		{ repo: "a/b", lastUpdate: "2" },
		{ repo: "c/d", lastUpdate: "3" },
	];
	updateBetaThemeLastUpdateChecksum(plugin, "a/b", "99");
	assert.deepEqual(
		settings.themesList.map((t) => t.lastUpdate),
		["99", "99", "3"],
	);
});

test("repo identity helpers match case-insensitively and addBetaThemeToList deduplicates", () => {
	const { plugin, settings } = makePlugin();
	addBetaPluginToList(plugin, "Owner/Repo", "1.0.0", false, "tok");
	addBetaPluginToList(plugin, "owner/repo", "2.0.0", false, "");
	assert.deepEqual(settings.pluginList, ["Owner/Repo"]);
	assert.equal(settings.pluginSubListFrozenVersion.length, 1);
	assert.equal(settings.pluginSubListFrozenVersion[0].version, "2.0.0");
	assert.equal(settings.pluginSubListFrozenVersion[0].tokenName, "tok");
	assert.equal(existBetaPluginInList(plugin, "OWNER/REPO"), true);

	addBetaThemeToList(plugin, "Theme/One", "body{}", "One");
	addBetaThemeToList(plugin, "theme/one", "body{color:red}", "One");
	assert.equal(settings.themesList.length, 1);
	assert.equal(settings.themesList[0].lastUpdate, checksumForString("body{color:red}"));
	assert.equal(existBetaThemeinInList(plugin, "THEME/ONE"), true);
});
