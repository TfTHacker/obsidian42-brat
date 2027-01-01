import { strict as assert } from "node:assert";
import { test } from "node:test";
import type { PluginManifest } from "obsidian";
import { installedPluginVersion, installedThemeVersion } from "../../src/ui/installedVersion";

const manifest = (id: string, version: string): PluginManifest => ({ id, name: id, version, minAppVersion: "1.0.0" }) as PluginManifest;

test("returns the installed version when the id is recorded and the manifest exists", () => {
	assert.deepEqual(installedPluginVersion({ "example-plugin": manifest("example-plugin", "1.2.3") }, "example-plugin"), {
		state: "installed",
		version: "1.2.3",
	});
});

test("reports missing when the id is recorded but no manifest exists", () => {
	assert.deepEqual(installedPluginVersion({}, "example-plugin"), { state: "missing" });
});

test("reports unknown when BRAT never recorded an id", () => {
	assert.deepEqual(installedPluginVersion({ "example-plugin": manifest("example-plugin", "1.2.3") }, undefined), {
		state: "unknown",
	});
	assert.deepEqual(installedPluginVersion({}, ""), { state: "unknown" });
});

test("returns the installed version of a theme by its recorded name", () => {
	assert.deepEqual(installedThemeVersion({ "Example Theme": { version: "2.0.1" } }, "Example Theme"), { state: "installed", version: "2.0.1" });
});

test("reports a theme as missing or unknown", () => {
	assert.deepEqual(installedThemeVersion({}, "Example Theme"), { state: "missing" });
	assert.deepEqual(installedThemeVersion({ "Example Theme": { version: "2.0.1" } }, undefined), { state: "unknown" });
});

test("reports unknown when the theme manifest declares no version", () => {
	assert.deepEqual(installedThemeVersion({ "Example Theme": {} }, "Example Theme"), { state: "unknown" });
});
