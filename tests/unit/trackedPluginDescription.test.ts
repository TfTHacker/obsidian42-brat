import { strict as assert } from "node:assert";
import { test } from "node:test";
import type { PluginVersion } from "../../src/settings";
import { describeTrackedPlugin } from "../../src/ui/trackedPluginDescription";

const entry = (version: string): PluginVersion => ({ repo: "owner/example", version });

test("shows tracked and installed on one line for a latest-tracking plugin", () => {
	const lines = describeTrackedPlugin(entry("latest"), { state: "installed", version: "1.2.3" }, "", false);
	assert.deepEqual(lines, [{ text: "Tracked version: latest · Installed: 1.2.3" }]);
});

test("warns only when a frozen version differs from the installed one", () => {
	const same = describeTrackedPlugin(entry("1.2.0"), { state: "installed", version: "1.2.0" }, "", false);
	assert.equal(same[0].cls, undefined);
	const differs = describeTrackedPlugin(entry("1.2.0"), { state: "installed", version: "1.3.0" }, "", false);
	assert.equal(differs[0].cls, "mod-warning");
	assert.equal(differs[0].text, "Tracked version: 1.2.0 (frozen) · Installed: 1.3.0");
});

test("reports unknown and missing installed versions", () => {
	assert.match(describeTrackedPlugin(entry("latest"), { state: "unknown" }, "", false)[0].text, /Installed: unknown$/);
	assert.match(describeTrackedPlugin(entry("latest"), { state: "missing" }, "", false)[0].text, /Installed: not found$/);
});

test("shows only the installed text when no tracked version is stored", () => {
	const lines = describeTrackedPlugin(undefined, { state: "installed", version: "1.2.3" }, "", false);
	assert.deepEqual(lines, [{ text: "Installed: 1.2.3" }]);
});

test("keeps the incompatible text between tracked and installed", () => {
	const lines = describeTrackedPlugin({ ...entry("latest"), isIncompatible: true }, { state: "installed", version: "1.2.3" }, "", false);
	assert.equal(lines[0].text, "Tracked version: latest (incompatible) · Installed: 1.2.3");
});

test("keeps the secret warning as a second line", () => {
	const lines = describeTrackedPlugin(entry("latest"), { state: "installed", version: "1.2.3" }, "brat-missing", true);
	assert.equal(lines.length, 2);
	assert.equal(lines[1].cls, "mod-warning");
	assert.match(lines[1].text, /brat-missing/);
});
